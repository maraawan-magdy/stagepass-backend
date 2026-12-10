const { pool } = require('../db');
const withTransaction = require('../utils/withTransaction');
const HttpError = require('../utils/httpError');

const MAX_SEATS_PER_BOOKING = 6;

const parseEventId = (value) => {
  const id = Number(value);

  if (!Number.isInteger(id) || id <= 0) {
    throw new HttpError(400, 'Invalid event id');
  }

  return id;
};

const parseSeatIds = (value) => {
  if (!Array.isArray(value) || value.length === 0) {
    throw new HttpError(400, 'seat_ids must be a non-empty array');
  }

  const ids = value.map((item) => Number(item));

  if (ids.some((id) => !Number.isInteger(id) || id <= 0)) {
    throw new HttpError(400, 'seat_ids must contain positive integers');
  }

  if (new Set(ids).size !== ids.length) {
    throw new HttpError(400, 'seat_ids must not contain duplicates');
  }

  if (ids.length > MAX_SEATS_PER_BOOKING) {
    throw new HttpError(400, 'You can select at most ' + MAX_SEATS_PER_BOOKING + ' seats');
  }

  return ids;
};

const handleError = (res, error) => {
  if (error instanceof HttpError) {
    return res.status(error.status).json({ message: error.message });
  }

  console.error(error.message);
  return res.status(500).json({ message: 'Database error' });
};

const holdSeats = async (req, res) => {
  try {
    const eventId = parseEventId(req.params.eventId);
    const seatIds = parseSeatIds(req.body.seat_ids);
    const userId = req.user.id;

    const result = await withTransaction(async (connection) => {
      const [events] = await connection.query(
        'SELECT id, status, (event_date <= NOW()) AS started FROM events WHERE id = ?',
        [eventId]
      );

      if (events.length === 0) {
        throw new HttpError(404, 'Event not found');
      }

      if (events[0].status !== 'UPCOMING' || events[0].started) {
        throw new HttpError(409, 'This event is not open for booking');
      }

      const [inventory] = await connection.query(
        'SELECT seat_id, status, held_by, ' +
          '(held_until IS NOT NULL AND held_until < NOW()) AS expired ' +
          'FROM event_seat_inventory ' +
          'WHERE event_id = ? AND seat_id IN (?) ' +
          'ORDER BY seat_id FOR UPDATE',
        [eventId, seatIds]
      );

      if (inventory.length !== seatIds.length) {
        throw new HttpError(400, 'One or more seats do not belong to this event');
      }

      for (const row of inventory) {
        const isAvailable = row.status === 'AVAILABLE';
        const isMine = row.status === 'HELD' && Number(row.held_by) === userId && !row.expired;
        const isExpiredHold = row.status === 'HELD' && Boolean(row.expired);

        if (!isAvailable && !isMine && !isExpiredHold) {
          throw new HttpError(409, 'One of your seats was just taken. Please choose again.');
        }
      }

      await connection.query(
        'UPDATE event_seat_inventory ' +
          'SET status = ?, held_by = ?, held_until = DATE_ADD(NOW(), INTERVAL 10 MINUTE) ' +
          'WHERE event_id = ? AND seat_id IN (?)',
        ['HELD', userId, eventId, seatIds]
      );

      const [totals] = await connection.query(
        'SELECT ROUND(SUM(ROUND(e.base_price * t.price_multiplier, 2)), 2) AS total ' +
          'FROM seats s ' +
          'JOIN price_tiers t ON t.id = s.tier_id ' +
          'JOIN events e ON e.id = ? ' +
          'WHERE s.id IN (?)',
        [eventId, seatIds]
      );

      const [timing] = await connection.query(
        'SELECT TIMESTAMPDIFF(SECOND, NOW(), MAX(held_until)) AS seconds_left ' +
          'FROM event_seat_inventory WHERE event_id = ? AND seat_id IN (?)',
        [eventId, seatIds]
      );

      return {
        seat_ids: seatIds,
        total_amount: Number(totals[0].total),
        seconds_left: timing[0].seconds_left
      };
    });

    return res.status(200).json({
      message: 'Seats held for 10 minutes',
      seat_ids: result.seat_ids,
      total_amount: result.total_amount,
      seconds_left: result.seconds_left
    });
  } catch (error) {
    return handleError(res, error);
  }
};

const confirmBooking = async (req, res) => {
  try {
    const eventId = parseEventId(req.body.event_id);
    const seatIds = parseSeatIds(req.body.seat_ids);
    const userId = req.user.id;

    const result = await withTransaction(async (connection) => {
      const [events] = await connection.query(
        'SELECT id, status, (event_date <= NOW()) AS started FROM events WHERE id = ?',
        [eventId]
      );

      if (events.length === 0) {
        throw new HttpError(404, 'Event not found');
      }

      if (events[0].status !== 'UPCOMING' || events[0].started) {
        throw new HttpError(409, 'This event is not open for booking');
      }

      const [inventory] = await connection.query(
        'SELECT seat_id, status, held_by, ' +
          '(held_until IS NOT NULL AND held_until < NOW()) AS expired ' +
          'FROM event_seat_inventory ' +
          'WHERE event_id = ? AND seat_id IN (?) ' +
          'ORDER BY seat_id FOR UPDATE',
        [eventId, seatIds]
      );

      if (inventory.length !== seatIds.length) {
        throw new HttpError(400, 'One or more seats do not belong to this event');
      }

      for (const row of inventory) {
        if (row.status === 'BOOKED') {
          throw new HttpError(409, 'Those seats are already booked');
        }

        if (row.status !== 'HELD') {
          throw new HttpError(409, 'Those seats are not on hold. Please select them again.');
        }

        if (Number(row.held_by) !== userId) {
          throw new HttpError(409, 'Those seats are held by someone else');
        }

        if (Boolean(row.expired)) {
          throw new HttpError(410, 'Your hold has expired. Please select the seats again.');
        }
      }

      const [priced] = await connection.query(
        'SELECT s.id AS seat_id, ROUND(e.base_price * t.price_multiplier, 2) AS price ' +
          'FROM seats s ' +
          'JOIN price_tiers t ON t.id = s.tier_id ' +
          'JOIN events e ON e.id = ? ' +
          'WHERE s.id IN (?)',
        [eventId, seatIds]
      );

      const totalAmount = Math.round(
        priced.reduce((sum, row) => sum + Number(row.price), 0) * 100
      ) / 100;

      const [booking] = await connection.query(
        'INSERT INTO bookings (user_id, event_id, total_amount, booking_status, attendance_status) ' +
          'VALUES (?, ?, ?, ?, ?)',
        [userId, eventId, totalAmount, 'CONFIRMED', 'PENDING']
      );

      const bookingId = booking.insertId;

      for (const row of priced) {
        await connection.query(
          'INSERT INTO booking_items (booking_id, seat_id, price) VALUES (?, ?, ?)',
          [bookingId, row.seat_id, row.price]
        );
      }

      await connection.query(
        'UPDATE event_seat_inventory ' +
          'SET status = ?, booking_id = ?, held_by = NULL, held_until = NULL ' +
          'WHERE event_id = ? AND seat_id IN (?)',
        ['BOOKED', bookingId, eventId, seatIds]
      );

      return {
        booking_id: bookingId,
        total_amount: totalAmount,
        seat_ids: seatIds
      };
    });

    return res.status(201).json({
      message: 'Booking confirmed',
      booking_id: result.booking_id,
      total_amount: result.total_amount,
      seat_ids: result.seat_ids
    });
  } catch (error) {
    return handleError(res, error);
  }
};

const getMyBookings = async (req, res) => {
  try {
    const userId = req.user.id;

    const [rows] = await pool.query(
      'SELECT b.id AS booking_id, b.total_amount, b.booking_status, b.attendance_status, ' +
        'b.created_at, e.id AS event_id, e.title AS event_title, e.event_date, ' +
        'v.name AS venue_name, ' +
        "GROUP_CONCAT(CONCAT(s.row_label, s.seat_number) ORDER BY s.row_label, s.seat_number SEPARATOR ',') AS seats, " +
        'MAX(r.id) AS review_id, (e.event_date <= NOW()) AS event_past ' +
        'FROM bookings b ' +
        'JOIN events e ON e.id = b.event_id ' +
        'JOIN venues v ON v.id = e.venue_id ' +
        'LEFT JOIN booking_items bi ON bi.booking_id = b.id ' +
        'LEFT JOIN seats s ON s.id = bi.seat_id ' +
        'LEFT JOIN reviews r ON r.booking_id = b.id ' +
        'WHERE b.user_id = ? ' +
        'GROUP BY b.id, b.total_amount, b.booking_status, b.attendance_status, ' +
        'b.created_at, e.id, e.title, e.event_date, v.name ' +
        'ORDER BY b.created_at DESC',
      [userId]
    );

    const bookings = rows.map((row) => ({
      booking_id: row.booking_id,
      event_id: row.event_id,
      event_title: row.event_title,
      event_date: row.event_date,
      venue_name: row.venue_name,
      seats: row.seats ? row.seats.split(',') : [],
      total_amount: Number(row.total_amount),
      booking_status: row.booking_status,
      attendance_status: row.attendance_status,
      created_at: row.created_at,
      can_review:
        row.booking_status === 'CONFIRMED' &&
        row.attendance_status === 'CONFIRMED' &&
        Boolean(row.event_past) &&
        row.review_id === null
    }));

    return res.status(200).json({ count: bookings.length, bookings });
  } catch (error) {
    return handleError(res, error);
  }
};

const cancelBooking = async (req, res) => {
  try {
    const bookingId = Number(req.params.bookingId);

    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      throw new HttpError(400, 'Invalid booking id');
    }

    const userId = req.user.id;

    const result = await withTransaction(async (connection) => {
      const [bookings] = await connection.query(
        'SELECT b.id, b.user_id, b.event_id, b.booking_status, e.event_date ' +
          'FROM bookings b JOIN events e ON e.id = b.event_id ' +
          'WHERE b.id = ? AND b.user_id = ? FOR UPDATE',
        [bookingId, userId]
      );

      if (bookings.length === 0) {
        throw new HttpError(404, 'Booking not found');
      }

      const booking = bookings[0];

      if (booking.booking_status === 'CANCELLED') {
        throw new HttpError(409, 'This booking is already cancelled');
      }

      const [started] = await connection.query(
        'SELECT (event_date <= NOW()) AS started FROM events WHERE id = ?',
        [booking.event_id]
      );

      if (started[0].started) {
        throw new HttpError(409, 'This event has already started, you cannot cancel');
      }

      await connection.query(
        'UPDATE bookings SET booking_status = ? WHERE id = ?',
        ['CANCELLED', bookingId]
      );

      const [released] = await connection.query(
        'UPDATE event_seat_inventory ' +
          'SET status = ?, booking_id = NULL, held_by = NULL, held_until = NULL ' +
          'WHERE booking_id = ?',
        ['AVAILABLE', bookingId]
      );

      return { booking_id: bookingId, seats_released: released.affectedRows };
    });

    return res.status(200).json({
      message: 'Booking cancelled',
      booking_id: result.booking_id,
      seats_released: result.seats_released
    });
  } catch (error) {
    return handleError(res, error);
  }
};

const confirmAttendance = async (req, res) => {
  try {
    const bookingId = Number(req.params.bookingId);

    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      throw new HttpError(400, 'Invalid booking id');
    }

    const status = String(req.body.attendance_status || '').toUpperCase();

    if (status !== 'CONFIRMED' && status !== 'ABSENT') {
      throw new HttpError(400, 'attendance_status must be CONFIRMED or ABSENT');
    }

    const result = await withTransaction(async (connection) => {
      const [bookings] = await connection.query(
        'SELECT id, booking_status FROM bookings WHERE id = ? FOR UPDATE',
        [bookingId]
      );

      if (bookings.length === 0) {
        throw new HttpError(404, 'Booking not found');
      }

      if (bookings[0].booking_status !== 'CONFIRMED') {
        throw new HttpError(409, 'This booking is cancelled');
      }

      await connection.query(
        'UPDATE bookings SET attendance_status = ? WHERE id = ?',
        [status, bookingId]
      );

      return { booking_id: bookingId, attendance_status: status };
    });

    return res.status(200).json({
      message: 'Attendance updated',
      booking_id: result.booking_id,
      attendance_status: result.attendance_status
    });
  } catch (error) {
    return handleError(res, error);
  }
};

module.exports = {
  holdSeats,
  confirmBooking,
  getMyBookings,
  cancelBooking,
  confirmAttendance
};
