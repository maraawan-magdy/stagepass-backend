const { pool } = require('../db');
const withTransaction = require('../utils/withTransaction');
const httpError = require('../utils/httpError');
const { createVenueWithLayout } = require('../utils/venueLayout');

const TIER_MULTIPLIERS = {
  VIP: 1.8,
  STANDARD: 1.0,
  BALCONY: 0.6
};

const MAX_SEATS_PER_ROW = 50;
const MAX_BASE_PRICE = 100000;
const EVENT_STATUSES = ['UPCOMING', 'COMPLETED', 'CANCELLED'];

const handleError = (res, error) => {
  if (error.status) {
    return res.status(error.status).json({ message: error.message });
  }

  if (error.code === 'ER_ROW_IS_REFERENCED_2' || error.code === 'ER_ROW_IS_REFERENCED') {
    return res.status(409).json({ message: 'This record is still used by other data' });
  }

  if (error.code === 'ER_LOCK_DEADLOCK') {
    return res.status(409).json({ message: 'Another request was processed at the same time. Please try again.' });
  }

  return res.status(500).json({ message: 'Database error' });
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

const parseId = (value, field) => {
  const id = Number(value);

  if (!Number.isInteger(id) || id <= 0) {
    throw httpError(400, 'Invalid ' + field);
  }

  return id;
};

const parseText = (value, field, maxLength) => {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw httpError(400, field + ' is required');
  }

  const text = value.trim();

  if (text.length > maxLength) {
    throw httpError(400, field + ' must be ' + maxLength + ' characters or fewer');
  }

  return text;
};

const parseBasePrice = (value) => {
  const price = Number(value);

  if (!Number.isFinite(price) || price < 0 || price > MAX_BASE_PRICE) {
    throw httpError(400, 'base_price must be a number from 0 to ' + MAX_BASE_PRICE);
  }

  return Math.round(price * 100) / 100;
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/;
const LABEL_PATTERN = /^[A-Z]{1,5}$/;

const parseEventDate = (value) => {
  const text = String(value || '').trim();

  if (!DATE_PATTERN.test(text)) {
    throw httpError(400, 'event_date must look like 2027-02-14 20:00 or 2027-02-14T20:00:00');
  }

  const parsed = new Date(text.replace(' ', 'T'));

  if (Number.isNaN(parsed.getTime())) {
    throw httpError(400, 'event_date must be a valid date');
  }

  if (parsed.getTime() <= Date.now()) {
    throw httpError(400, 'event_date must be in the future');
  }

  return text.replace('T', ' ').slice(0, 19);
};

const parseRows = (value) => {
  if (!Array.isArray(value) || value.length === 0) {
    throw httpError(400, 'rows must be a non-empty array');
  }

  const seen = new Set();
  const rows = value.map((row) => {
    const label = String((row && row.label) || '').trim().toUpperCase();

    if (!LABEL_PATTERN.test(label)) {
      throw httpError(400, 'Row label must be 1 to 5 capital letters, like A or AB');
    }

    if (seen.has(label)) {
      throw httpError(400, 'Row label ' + label + ' is used twice');
    }

    seen.add(label);

    const tier = String((row && row.tier) || '').toUpperCase();

    if (!TIER_MULTIPLIERS[tier]) {
      throw httpError(400, 'tier must be VIP, STANDARD or BALCONY');
    }

    const seats = Number(row && row.seats);

    if (!Number.isInteger(seats) || seats < 1 || seats > MAX_SEATS_PER_ROW) {
      throw httpError(400, 'seats per row must be a whole number from 1 to ' + MAX_SEATS_PER_ROW);
    }

    return { label, tier, seats };
  });

  return rows;
};

const listVenues = async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT v.id, v.name, v.location, v.total_capacity FROM venues v'
    );

    const [seatRows] = await pool.query('SELECT venue_id FROM seats');

    const seatCounts = {};
    for (const row of seatRows) {
      if (!seatCounts[row.venue_id]) {
        seatCounts[row.venue_id] = 0;
      }
      seatCounts[row.venue_id] += 1;
    }

    const venues = rows.map((row) => ({
      id: row.id,
      name: row.name,
      location: row.location,
      total_capacity: row.total_capacity,
      seats: seatCounts[row.id] || 0
    }));

    venues.sort((a, b) => Number(a.id) - Number(b.id));

    return res.status(200).json({ count: venues.length, venues });
  } catch (error) {
    return handleError(res, error);
  }
};

const createVenue = async (req, res) => {
  try {
    const name = parseText(req.body.name, 'name', 100);
    const location = parseText(req.body.location, 'location', 100);
    const rows = parseRows(req.body.rows);

    const result = await withTransaction((connection) =>
      createVenueWithLayout(connection, { name, location, rows })
    );

    const totalCapacity = rows.reduce((sum, row) => sum + row.seats, 0);

    return res.status(201).json({
      message: 'Venue created',
      venue_id: result.venueId,
      total_capacity: totalCapacity,
      rows: rows.length
    });
  } catch (error) {
    return handleError(res, error);
  }
};

const createEvent = async (req, res) => {
  try {
    const venueId = parseId(req.body.venue_id, 'venue id');
    const title = parseText(req.body.title, 'title', 150);
    const basePrice = parseBasePrice(req.body.base_price);
    const eventDate = parseEventDate(req.body.event_date);

    const result = await withTransaction(async (connection) => {
      const [venues] = await connection.query('SELECT id FROM venues WHERE id = ?', [venueId]);

      if (venues.length === 0) {
        throw httpError(404, 'Venue not found');
      }

      const [event] = await connection.query(
        'INSERT INTO events (venue_id, title, event_date, base_price, status) VALUES (?, ?, ?, ?, ?)',
        [venueId, title, eventDate, basePrice, 'UPCOMING']
      );

      const eventId = event.insertId;

      const [inventory] = await connection.query(
        "INSERT INTO event_seat_inventory (event_id, seat_id, status) " +
          "SELECT ?, id, 'AVAILABLE' FROM seats WHERE venue_id = ?",
        [eventId, venueId]
      );

      return { event_id: eventId, seats_created: inventory.affectedRows };
    });

    return res.status(201).json({
      message: 'Event created',
      event_id: result.event_id,
      seats_created: result.seats_created
    });
  } catch (error) {
    return handleError(res, error);
  }
};

const updateEvent = async (req, res) => {
  try {
    const eventId = parseId(req.params.eventId, 'event id');
    const fields = [];
    const values = [];

    if (req.body.title !== undefined) {
      fields.push('title = ?');
      values.push(parseText(req.body.title, 'title', 150));
    }

    if (req.body.event_date !== undefined) {
      fields.push('event_date = ?');
      values.push(parseEventDate(req.body.event_date));
    }

    if (req.body.base_price !== undefined) {
      fields.push('base_price = ?');
      values.push(parseBasePrice(req.body.base_price));
    }

    if (req.body.status !== undefined) {
      const status = String(req.body.status).toUpperCase();

      if (!EVENT_STATUSES.includes(status)) {
        throw httpError(400, 'status must be UPCOMING, COMPLETED or CANCELLED');
      }

      fields.push('status = ?');
      values.push(status);
    }

    if (fields.length === 0) {
      throw httpError(400, 'Send at least one field to update');
    }

    values.push(eventId);

    const [result] = await pool.query(
      'UPDATE events SET ' + fields.join(', ') + ' WHERE id = ?',
      values
    );

    if (result.affectedRows === 0) {
      throw httpError(404, 'Event not found');
    }

    return res.status(200).json({ message: 'Event updated', event_id: eventId });
  } catch (error) {
    return handleError(res, error);
  }
};

const deleteEvent = async (req, res) => {
  try {
    const eventId = parseId(req.params.eventId, 'event id');

    await withTransaction(async (connection) => {
      const [events] = await connection.query(
        'SELECT id FROM events WHERE id = ? FOR UPDATE',
        [eventId]
      );

      if (events.length === 0) {
        throw httpError(404, 'Event not found');
      }

      const [bookings] = await connection.query(
        'SELECT id FROM bookings WHERE event_id = ?',
        [eventId]
      );

      if (bookings.length > 0) {
        throw httpError(409, 'This event has bookings, cancel it instead');
      }

      await connection.query('DELETE FROM reviews WHERE event_id = ?', [eventId]);
      await connection.query('DELETE FROM event_seat_inventory WHERE event_id = ?', [eventId]);
      await connection.query('DELETE FROM events WHERE id = ?', [eventId]);
    });

    return res.status(200).json({ message: 'Event deleted', event_id: eventId });
  } catch (error) {
    return handleError(res, error);
  }
};

const listEventBookings = async (req, res) => {
  try {
    const eventId = parseId(req.params.eventId, 'event id');

    const [events] = await pool.query('SELECT id, title FROM events WHERE id = ?', [eventId]);

    if (events.length === 0) {
      throw httpError(404, 'Event not found');
    }

    const [bookings] = await pool.query(
      'SELECT b.id AS booking_id, u.full_name, u.email, b.total_amount, ' +
        'b.booking_status, b.attendance_status, b.created_at ' +
        'FROM bookings b ' +
        'JOIN users u ON u.id = b.user_id ' +
        'WHERE b.event_id = ?',
      [eventId]
    );

    const bookingIds = bookings.map((row) => row.booking_id);
    const seatsByBooking = {};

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
    }

    const shaped = bookings.map((row) => ({
      booking_id: row.booking_id,
      full_name: row.full_name,
      email: row.email,
      seats: sortSeatLabels(seatsByBooking[row.booking_id] || []),
      total_amount: Number(row.total_amount),
      booking_status: row.booking_status,
      attendance_status: row.attendance_status,
      created_at: row.created_at
    }));

    shaped.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    return res.status(200).json({
      event_id: eventId,
      event_title: events[0].title,
      count: shaped.length,
      bookings: shaped
    });
  } catch (error) {
    return handleError(res, error);
  }
};

const eventCapacity = async (req, res) => {
  try {
    const eventId = parseId(req.params.eventId, 'event id');

    const [events] = await pool.query('SELECT id, title FROM events WHERE id = ?', [eventId]);

    if (events.length === 0) {
      throw httpError(404, 'Event not found');
    }

    const [rows] = await pool.query(
      'SELECT seat_id, status, held_until FROM event_seat_inventory WHERE event_id = ?',
      [eventId]
    );

    const now = Date.now();
    let available = 0;
    let activeHolds = 0;
    let expiredHolds = 0;
    let booked = 0;

    for (const row of rows) {
      if (row.status === 'AVAILABLE') {
        available += 1;
      } else if (row.status === 'BOOKED') {
        booked += 1;
      } else if (row.status === 'HELD') {
        const heldUntil = row.held_until === null ? null : new Date(row.held_until).getTime();

        if (heldUntil !== null && heldUntil >= now) {
          activeHolds += 1;
        } else {
          expiredHolds += 1;
        }
      }
    }

    return res.status(200).json({
      event_id: eventId,
      event_title: events[0].title,
      total: rows.length,
      available,
      active_holds: activeHolds,
      expired_holds: expiredHolds,
      booked
    });
  } catch (error) {
    return handleError(res, error);
  }
};

module.exports = {
  listVenues,
  createVenue,
  createEvent,
  updateEvent,
  deleteEvent,
  listEventBookings,
  eventCapacity
};
