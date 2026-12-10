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
        'SELECT ROUND(SUM(e.base_price * t.price_multiplier), 2) AS total ' +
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
        total_amount: totals[0].total,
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

module.exports = {
  holdSeats,
  confirmBooking
};
