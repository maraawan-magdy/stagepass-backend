const { pool } = require('../db');
const withTransaction = require('../utils/withTransaction');
const HttpError = require('../utils/httpError');

const TIER_MULTIPLIERS = {
  VIP: 1.8,
  STANDARD: 1.0,
  BALCONY: 0.6
};

const MAX_SEATS_PER_ROW = 50;
const MAX_BASE_PRICE = 100000;
const EVENT_STATUSES = ['UPCOMING', 'COMPLETED', 'CANCELLED'];

const handleError = (res, error) => {
  if (error instanceof HttpError) {
    return res.status(error.status).json({ message: error.message });
  }

  if (error.code === 'ER_ROW_IS_REFERENCED_2' || error.code === 'ER_ROW_IS_REFERENCED') {
    return res.status(409).json({ message: 'This record is still used by other data' });
  }

  console.error(error.message);
  return res.status(500).json({ message: 'Database error' });
};

const parseId = (value, field) => {
  const id = Number(value);

  if (!Number.isInteger(id) || id <= 0) {
    throw new HttpError(400, 'Invalid ' + field);
  }

  return id;
};

const parseText = (value, field, maxLength) => {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new HttpError(400, field + ' is required');
  }

  const text = value.trim();

  if (text.length > maxLength) {
    throw new HttpError(400, field + ' must be ' + maxLength + ' characters or fewer');
  }

  return text;
};

const parseBasePrice = (value) => {
  const price = Number(value);

  if (!Number.isFinite(price) || price < 0 || price > MAX_BASE_PRICE) {
    throw new HttpError(400, 'base_price must be a number from 0 to ' + MAX_BASE_PRICE);
  }

  return Math.round(price * 100) / 100;
};

const parseEventDate = (value) => {
  const text = String(value || '').trim();
  const parsed = new Date(text);

  if (!text || Number.isNaN(parsed.getTime())) {
    throw new HttpError(400, 'event_date must be a valid date');
  }

  if (parsed.getTime() <= Date.now()) {
    throw new HttpError(400, 'event_date must be in the future');
  }

  return text.replace('T', ' ').slice(0, 19);
};

const parseRows = (value) => {
  if (!Array.isArray(value) || value.length === 0) {
    throw new HttpError(400, 'rows must be a non-empty array');
  }

  const seen = new Set();
  const rows = value.map((row) => {
    const label = parseText(row && row.label, 'row label', 5).toUpperCase();

    if (seen.has(label)) {
      throw new HttpError(400, 'Row label ' + label + ' is used twice');
    }

    seen.add(label);

    const tier = String((row && row.tier) || '').toUpperCase();

    if (!TIER_MULTIPLIERS[tier]) {
      throw new HttpError(400, 'tier must be VIP, STANDARD or BALCONY');
    }

    const seats = Number(row && row.seats);

    if (!Number.isInteger(seats) || seats < 1 || seats > MAX_SEATS_PER_ROW) {
      throw new HttpError(400, 'seats per row must be a whole number from 1 to ' + MAX_SEATS_PER_ROW);
    }

    return { label, tier, seats };
  });

  return rows;
};

const listVenues = async (req, res) => {
  try {
    const [venues] = await pool.query(
      'SELECT v.id, v.name, v.location, v.total_capacity, COUNT(s.id) AS seats ' +
        'FROM venues v LEFT JOIN seats s ON s.venue_id = v.id ' +
        'GROUP BY v.id, v.name, v.location, v.total_capacity ' +
        'ORDER BY v.id'
    );

    return res.status(200).json({ count: venues.length, venues });
  } catch (error) {
    return handleError(res, error);
  }
};

const createVenueWithLayout = async (connection, name, location, rows) => {
  const totalCapacity = rows.reduce((sum, row) => sum + row.seats, 0);

  const [venue] = await connection.query(
    'INSERT INTO venues (name, location, total_capacity) VALUES (?, ?, ?)',
    [name, location, totalCapacity]
  );

  const venueId = venue.insertId;
  const tierIds = {};

  for (const tierName of Object.keys(TIER_MULTIPLIERS)) {
    const [tier] = await connection.query(
      'INSERT INTO price_tiers (venue_id, tier_name, price_multiplier) VALUES (?, ?, ?)',
      [venueId, tierName, TIER_MULTIPLIERS[tierName]]
    );

    tierIds[tierName] = tier.insertId;
  }

  for (const row of rows) {
    const values = [];

    for (let seatNumber = 1; seatNumber <= row.seats; seatNumber += 1) {
      values.push([venueId, tierIds[row.tier], row.label, seatNumber]);
    }

    await connection.query(
      'INSERT INTO seats (venue_id, tier_id, row_label, seat_number) VALUES ?',
      [values]
    );
  }

  return { venue_id: venueId, total_capacity: totalCapacity, rows: rows.length };
};

const createVenue = async (req, res) => {
  try {
    const name = parseText(req.body.name, 'name', 100);
    const location = parseText(req.body.location, 'location', 100);
    const rows = parseRows(req.body.rows);

    const result = await withTransaction((connection) =>
      createVenueWithLayout(connection, name, location, rows)
    );

    return res.status(201).json({
      message: 'Venue created',
      venue_id: result.venue_id,
      total_capacity: result.total_capacity,
      rows: result.rows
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
        throw new HttpError(404, 'Venue not found');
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
        throw new HttpError(400, 'status must be UPCOMING, COMPLETED or CANCELLED');
      }

      fields.push('status = ?');
      values.push(status);
    }

    if (fields.length === 0) {
      throw new HttpError(400, 'Send at least one field to update');
    }

    values.push(eventId);

    const [result] = await pool.query(
      'UPDATE events SET ' + fields.join(', ') + ' WHERE id = ?',
      values
    );

    if (result.affectedRows === 0) {
      throw new HttpError(404, 'Event not found');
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
        throw new HttpError(404, 'Event not found');
      }

      const [bookings] = await connection.query(
        'SELECT COUNT(*) AS total FROM bookings WHERE event_id = ?',
        [eventId]
      );

      if (bookings[0].total > 0) {
        throw new HttpError(409, 'This event has bookings, cancel it instead');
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
      throw new HttpError(404, 'Event not found');
    }

    const [bookings] = await pool.query(
      'SELECT b.id AS booking_id, u.full_name, u.email, b.total_amount, ' +
        'b.booking_status, b.attendance_status, b.created_at, ' +
        "GROUP_CONCAT(CONCAT(s.row_label, s.seat_number) ORDER BY s.row_label, s.seat_number SEPARATOR ',') AS seats " +
        'FROM bookings b ' +
        'JOIN users u ON u.id = b.user_id ' +
        'LEFT JOIN booking_items bi ON bi.booking_id = b.id ' +
        'LEFT JOIN seats s ON s.id = bi.seat_id ' +
        'WHERE b.event_id = ? ' +
        'GROUP BY b.id, u.full_name, u.email, b.total_amount, b.booking_status, ' +
        'b.attendance_status, b.created_at ' +
        'ORDER BY b.created_at DESC',
      [eventId]
    );

    const shaped = bookings.map((row) => ({
      booking_id: row.booking_id,
      full_name: row.full_name,
      email: row.email,
      seats: row.seats ? row.seats.split(',') : [],
      total_amount: Number(row.total_amount),
      booking_status: row.booking_status,
      attendance_status: row.attendance_status,
      created_at: row.created_at
    }));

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

module.exports = {
  listVenues,
  createVenue,
  createEvent,
  updateEvent,
  deleteEvent,
  listEventBookings
};
