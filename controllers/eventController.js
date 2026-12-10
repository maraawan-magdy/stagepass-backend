const { pool } = require('../db');

const countAvailableSeats = (inventoryRows) => {
  const now = new Date();
  let available = 0;

  for (const row of inventoryRows) {
    if (row.status === 'AVAILABLE') {
      available += 1;
    } else if (row.status === 'HELD' && row.held_until !== null &&
               new Date(row.held_until).getTime() < now.getTime()) {
      available += 1;
    }
  }

  return available;
};

const seatPrice = (row) => {
  const value = Math.round(Number(row.base_price) * Number(row.price_multiplier) * 100) / 100;

  // the driver hands DECIMAL columns back as strings, so keep the same JSON type as before
  if (typeof row.base_price === 'string' || typeof row.price_multiplier === 'string') {
    return value.toFixed(2);
  }

  return value;
};

const retrieveAllEvents = async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT e.id, e.title, e.event_date, e.base_price, e.status, ' +
        'v.name AS venue_name, v.location ' +
        'FROM events e ' +
        'JOIN venues v ON v.id = e.venue_id'
    );

    const [inventory] = await pool.query(
      'SELECT event_id, status, held_until FROM event_seat_inventory'
    );

    const inventoryByEvent = {};
    for (const row of inventory) {
      if (!inventoryByEvent[row.event_id]) {
        inventoryByEvent[row.event_id] = [];
      }
      inventoryByEvent[row.event_id].push(row);
    }

    const events = rows.map((row) => ({
      id: row.id,
      title: row.title,
      event_date: row.event_date,
      base_price: row.base_price,
      status: row.status,
      venue_name: row.venue_name,
      location: row.location,
      available_seats: countAvailableSeats(inventoryByEvent[row.id] || [])
    }));

    events.sort((a, b) => new Date(a.event_date).getTime() - new Date(b.event_date).getTime());

    return res.status(200).json(events);
  } catch (error) {
    return res.status(500).json({ message: 'Database error' });
  }
};

const retrieveEventSeats = async (req, res) => {
  const eventId = Number(req.params.eventId);

  if (!Number.isInteger(eventId) || eventId <= 0) {
    return res.status(400).json({ message: 'Invalid event id' });
  }

  try {
    const [events] = await pool.query('SELECT id FROM events WHERE id = ?', [eventId]);

    if (events.length === 0) {
      return res.status(404).json({ message: 'Event not found' });
    }

    const [rows] = await pool.query(
      'SELECT s.id AS seat_id, s.row_label, s.seat_number, t.tier_name, ' +
        'i.status, i.held_until, e.base_price, t.price_multiplier ' +
        'FROM event_seat_inventory i ' +
        'JOIN seats s ON s.id = i.seat_id ' +
        'JOIN price_tiers t ON t.id = s.tier_id ' +
        'JOIN events e ON e.id = i.event_id ' +
        'WHERE i.event_id = ?',
      [eventId]
    );

    const now = new Date();

    const seats = rows.map((row) => {
      const holdExpired = row.status === 'HELD' && row.held_until !== null &&
        new Date(row.held_until).getTime() < now.getTime();

      return {
        seat_id: row.seat_id,
        row_label: row.row_label,
        seat_number: row.seat_number,
        tier_name: row.tier_name,
        price: seatPrice(row),
        status: holdExpired ? 'AVAILABLE' : row.status
      };
    });

    seats.sort((a, b) => {
      if (a.row_label < b.row_label) {
        return -1;
      }
      if (a.row_label > b.row_label) {
        return 1;
      }
      return Number(a.seat_number) - Number(b.seat_number);
    });

    return res.status(200).json(seats);
  } catch (error) {
    return res.status(500).json({ message: 'Database error' });
  }
};

const retrieveEventById = async (req, res) => {
  const eventId = Number(req.params.eventId);

  if (!Number.isInteger(eventId) || eventId <= 0) {
    return res.status(400).json({ message: 'Invalid event id' });
  }

  try {
    const [rows] = await pool.query(
      'SELECT e.id, e.title, e.event_date, e.base_price, e.status, ' +
        'v.name AS venue_name, v.location ' +
        'FROM events e JOIN venues v ON v.id = e.venue_id WHERE e.id = ?',
      [eventId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ message: 'Event not found' });
    }

    const [inventory] = await pool.query(
      'SELECT status, held_until FROM event_seat_inventory WHERE event_id = ?',
      [eventId]
    );

    const row = rows[0];

    return res.status(200).json({
      id: row.id,
      title: row.title,
      event_date: row.event_date,
      base_price: row.base_price,
      status: row.status,
      venue_name: row.venue_name,
      location: row.location,
      available_seats: countAvailableSeats(inventory)
    });
  } catch (error) {
    return res.status(500).json({ message: 'Database error' });
  }
};

module.exports = {
  retrieveAllEvents,
  retrieveEventById,
  retrieveEventSeats
};
