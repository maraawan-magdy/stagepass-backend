const { pool } = require('../db');
const withTransaction = require('../utils/withTransaction');
const httpError = require('../utils/httpError');

const MAX_SEATS_PER_BOOKING = 6;
const HOLD_MINUTES = 10;

const parseEventId = (value) => {
  const id = Number(value);

  if (!Number.isInteger(id) || id <= 0) {
    throw httpError(400, 'Invalid event id');
  }

  return id;
};

const parseSeatIds = (value) => {
  if (!Array.isArray(value) || value.length === 0) {
    throw httpError(400, 'seat_ids must be a non-empty array');
  }

  const ids = value.map((item) => Number(item));

  if (ids.some((id) => !Number.isInteger(id) || id <= 0)) {
    throw httpError(400, 'seat_ids must contain positive integers');
  }

  if (new Set(ids).size !== ids.length) {
    throw httpError(400, 'seat_ids must not contain duplicates');
  }

  if (ids.length > MAX_SEATS_PER_BOOKING) {
    throw httpError(400, 'You can select at most ' + MAX_SEATS_PER_BOOKING + ' seats');
  }

  // Sort ascending so two requests lock the same seats in the same order.
  // This replaces the ORDER BY that the lab rules do not allow.
  ids.sort((a, b) => a - b);

  return ids;
};

const isHoldExpired = (row, now) => {
  if (row.held_until === null) {
    return false;
  }

  return new Date(row.held_until).getTime() < now;
};

const seatPrice = (row) => Math.round(Number(row.base_price) * Number(row.price_multiplier) * 100) / 100;

const handleError = (res, error) => {
  if (error.status) {
    return res.status(error.status).json({ message: error.message });
  }

  if (error.code === 'ER_LOCK_DEADLOCK') {
    return res.status(409).json({ message: 'Another booking was processed at the same time. Please try again.' });
  }

  return res.status(500).json({ message: 'Database error' });
};

const holdSeats = async (req, res) => {
  try {
    const eventId = parseEventId(req.params.eventId);
    const seatIds = parseSeatIds(req.body.seat_ids);
    const userId = req.user.id;

    const result = await withTransaction(async (connection) => {
      const [events] = await connection.query(
        'SELECT id, status, event_date FROM events WHERE id = ?',
        [eventId]
      );

      if (events.length === 0) {
        throw httpError(404, 'Event not found');
      }

      const eventStarted = new Date(events[0].event_date).getTime() <= Date.now();

      if (events[0].status !== 'UPCOMING' || eventStarted) {
        throw httpError(409, 'This event is not open for booking');
      }

      const [inventory] = await connection.query(
        'SELECT seat_id, status, held_by, held_until ' +
          'FROM event_seat_inventory ' +
          'WHERE event_id = ? AND seat_id IN (?) ' +
          'FOR UPDATE',
        [eventId, seatIds]
      );

      if (inventory.length !== seatIds.length) {
        throw httpError(400, 'One or more seats do not belong to this event');
      }

      const now = Date.now();

      for (const row of inventory) {
        const expired = isHoldExpired(row, now);
        const isAvailable = row.status === 'AVAILABLE';
        const isMine = row.status === 'HELD' && Number(row.held_by) === userId && !expired;
        const isExpiredHold = row.status === 'HELD' && expired;

        if (!isAvailable && !isMine && !isExpiredHold) {
          throw httpError(409, 'One of your seats was just taken. Please choose again.');
        }
      }

      // One user must not be able to hold the whole show with several requests.
      // The counting is done here in JavaScript, not in the SQL.
      const [otherHolds] = await connection.query(
        'SELECT seat_id, held_until FROM event_seat_inventory ' +
          'WHERE event_id = ? AND held_by = ? AND status = ?',
        [eventId, userId, 'HELD']
      );

      let heldElsewhere = 0;

      for (const row of otherHolds) {
        const isOneOfThese = seatIds.includes(row.seat_id);

        if (!isOneOfThese && !isHoldExpired(row, now)) {
          heldElsewhere += 1;
        }
      }

      if (heldElsewhere + seatIds.length > MAX_SEATS_PER_BOOKING) {
        throw httpError(409, 'You already hold other seats for this event');
      }

      const heldUntil = new Date(Date.now() + HOLD_MINUTES * 60 * 1000);

      await connection.query(
        'UPDATE event_seat_inventory ' +
          'SET status = ?, held_by = ?, held_until = ? ' +
          'WHERE event_id = ? AND seat_id IN (?)',
        ['HELD', userId, heldUntil, eventId, seatIds]
      );

      const [priced] = await connection.query(
        'SELECT s.id AS seat_id, e.base_price, t.price_multiplier ' +
          'FROM seats s ' +
          'JOIN price_tiers t ON t.id = s.tier_id ' +
          'JOIN events e ON e.id = ? ' +
          'WHERE s.id IN (?)',
        [eventId, seatIds]
      );

      let total = 0;
      for (const row of priced) {
        total += seatPrice(row);
      }

      const totalAmount = Math.round(total * 100) / 100;

      const [timing] = await connection.query(
        'SELECT seat_id, held_until FROM event_seat_inventory WHERE event_id = ? AND seat_id IN (?)',
        [eventId, seatIds]
      );

      let latestHold = null;
      for (const row of timing) {
        if (row.held_until !== null) {
          const value = new Date(row.held_until).getTime();
          if (latestHold === null || value > latestHold) {
            latestHold = value;
          }
        }
      }

      const secondsLeft = latestHold === null ? null : Math.round((latestHold - Date.now()) / 1000);

      return {
        seat_ids: seatIds,
        total_amount: totalAmount,
        seconds_left: secondsLeft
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
        'SELECT id, status, event_date FROM events WHERE id = ?',
        [eventId]
      );

      if (events.length === 0) {
        throw httpError(404, 'Event not found');
      }

      const eventStarted = new Date(events[0].event_date).getTime() <= Date.now();

      if (events[0].status !== 'UPCOMING' || eventStarted) {
        throw httpError(409, 'This event is not open for booking');
      }

      const [inventory] = await connection.query(
        'SELECT seat_id, status, held_by, held_until ' +
          'FROM event_seat_inventory ' +
          'WHERE event_id = ? AND seat_id IN (?) ' +
          'FOR UPDATE',
        [eventId, seatIds]
      );

      if (inventory.length !== seatIds.length) {
        throw httpError(400, 'One or more seats do not belong to this event');
      }

      const now = Date.now();

      for (const row of inventory) {
        if (row.status === 'BOOKED') {
          throw httpError(409, 'Those seats are already booked');
        }

        if (row.status !== 'HELD') {
          throw httpError(409, 'Those seats are not on hold. Please select them again.');
        }

        if (Number(row.held_by) !== userId) {
          throw httpError(409, 'Those seats are held by someone else');
        }

        if (isHoldExpired(row, now)) {
          throw httpError(410, 'Your hold has expired. Please select the seats again.');
        }
      }

      const [priced] = await connection.query(
        'SELECT s.id AS seat_id, e.base_price, t.price_multiplier ' +
          'FROM seats s ' +
          'JOIN price_tiers t ON t.id = s.tier_id ' +
          'JOIN events e ON e.id = ? ' +
          'WHERE s.id IN (?)',
        [eventId, seatIds]
      );

      const items = priced.map((row) => ({
        seat_id: row.seat_id,
        price: seatPrice(row)
      }));

      let total = 0;
      for (const item of items) {
        total += item.price;
      }

      const totalAmount = Math.round(total * 100) / 100;

      const [booking] = await connection.query(
        'INSERT INTO bookings (user_id, event_id, total_amount, booking_status, attendance_status) ' +
          'VALUES (?, ?, ?, ?, ?)',
        [userId, eventId, totalAmount, 'CONFIRMED', 'PENDING']
      );

      const bookingId = booking.insertId;

      for (const item of items) {
        await connection.query(
          'INSERT INTO booking_items (booking_id, seat_id, price) VALUES (?, ?, ?)',
          [bookingId, item.seat_id, item.price]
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

const sortSeatLabels = (seatRows) => {
  const sorted = seatRows.slice();

  sorted.sort((a, b) => {
    if (a.row_label < b.row_label) {
      return -1;
    }
    if (a.row_label > b.row_label) {
      return 1;
    }
    return Number(a.seat_number) - Number(b.seat_number);
  });

  return sorted.map((row) => String(row.row_label) + String(row.seat_number));
};

const getMyBookings = async (req, res) => {
  try {
    const userId = req.user.id;

    const [rows] = await pool.query(
      'SELECT b.id AS booking_id, b.total_amount, b.booking_status, b.attendance_status, ' +
        'b.created_at, e.id AS event_id, e.title AS event_title, e.event_date, ' +
        'e.status AS event_status, ' +
        'v.name AS venue_name ' +
        'FROM bookings b ' +
        'JOIN events e ON e.id = b.event_id ' +
        'JOIN venues v ON v.id = e.venue_id ' +
        'WHERE b.user_id = ?',
      [userId]
    );

    const bookingIds = rows.map((row) => row.booking_id);
    const seatsByBooking = {};
    const reviewByBooking = {};

    if (bookingIds.length > 0) {
      const [seatRows] = await pool.query(
        'SELECT bi.booking_id, s.row_label, s.seat_number ' +
          'FROM booking_items bi ' +
          'JOIN seats s ON s.id = bi.seat_id ' +
          'WHERE bi.booking_id IN (?)',
        [bookingIds]
      );

      for (const row of seatRows) {
        if (!seatsByBooking[row.booking_id]) {
          seatsByBooking[row.booking_id] = [];
        }
        seatsByBooking[row.booking_id].push(row);
      }

      const [reviewRows] = await pool.query(
        'SELECT id, booking_id FROM reviews WHERE booking_id IN (?)',
        [bookingIds]
      );

      for (const row of reviewRows) {
        const current = reviewByBooking[row.booking_id];

        if (current === undefined || Number(row.id) > Number(current)) {
          reviewByBooking[row.booking_id] = row.id;
        }
      }
    }

    const now = Date.now();

    const bookings = rows.map((row) => {
      const reviewId = reviewByBooking[row.booking_id] === undefined
        ? null
        : reviewByBooking[row.booking_id];
      const eventPast = new Date(row.event_date).getTime() <= now;

      return {
        booking_id: row.booking_id,
        event_id: row.event_id,
        event_title: row.event_title,
        event_date: row.event_date,
        venue_name: row.venue_name,
        seats: sortSeatLabels(seatsByBooking[row.booking_id] || []),
        total_amount: Number(row.total_amount),
        booking_status: row.booking_status,
        attendance_status: row.attendance_status,
        created_at: row.created_at,
        can_review:
          row.booking_status === 'CONFIRMED' &&
          row.attendance_status === 'CONFIRMED' &&
          row.event_status !== 'CANCELLED' &&
          (row.event_status === 'COMPLETED' || eventPast) &&
          reviewId === null
      };
    });

    bookings.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    return res.status(200).json({ count: bookings.length, bookings });
  } catch (error) {
    return handleError(res, error);
  }
};

const cancelBooking = async (req, res) => {
  try {
    const bookingId = Number(req.params.bookingId);

    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      throw httpError(400, 'Invalid booking id');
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
        throw httpError(404, 'Booking not found');
      }

      const booking = bookings[0];

      if (booking.booking_status === 'CANCELLED') {
        throw httpError(409, 'This booking is already cancelled');
      }

      const eventStarted = new Date(booking.event_date).getTime() <= Date.now();

      if (eventStarted) {
        throw httpError(409, 'This event has already started, you cannot cancel');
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
      throw httpError(400, 'Invalid booking id');
    }

    const status = String(req.body.attendance_status || '').toUpperCase();

    if (status !== 'CONFIRMED' && status !== 'ABSENT') {
      throw httpError(400, 'attendance_status must be CONFIRMED or ABSENT');
    }

    const result = await withTransaction(async (connection) => {
      const [bookings] = await connection.query(
        'SELECT id, booking_status FROM bookings WHERE id = ? FOR UPDATE',
        [bookingId]
      );

      if (bookings.length === 0) {
        throw httpError(404, 'Booking not found');
      }

      if (bookings[0].booking_status !== 'CONFIRMED') {
        throw httpError(409, 'This booking is cancelled');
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
