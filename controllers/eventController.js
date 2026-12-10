const { pool } = require('../db');

const retrieveAllEvents = async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT e.id, e.title, e.event_date, e.base_price, e.status, ' +
        'v.name AS venue_name, v.location, ' +
        '(SELECT COUNT(*) FROM event_seat_inventory i WHERE i.event_id = e.id ' +
        "AND (i.status = 'AVAILABLE' OR (i.status = 'HELD' AND i.held_until < NOW()))) AS available_seats " +
        'FROM events e ' +
        'JOIN venues v ON v.id = e.venue_id ' +
        'ORDER BY e.event_date'
    );

    return res.status(200).json(rows);
  } catch (error) {
    console.error(error.message);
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
        'ROUND(e.base_price * t.price_multiplier, 2) AS price, ' +
        "CASE WHEN i.status = 'HELD' AND i.held_until < NOW() THEN 'AVAILABLE' ELSE i.status END AS status " +
        'FROM event_seat_inventory i ' +
        'JOIN seats s ON s.id = i.seat_id ' +
        'JOIN price_tiers t ON t.id = s.tier_id ' +
        'JOIN events e ON e.id = i.event_id ' +
        'WHERE i.event_id = ? ' +
        'ORDER BY s.row_label, s.seat_number',
      [eventId]
    );

    return res.status(200).json(rows);
  } catch (error) {
    console.error(error.message);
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
        'v.name AS venue_name, v.location, ' +
        '(SELECT COUNT(*) FROM event_seat_inventory i WHERE i.event_id = e.id ' +
        "AND (i.status = 'AVAILABLE' OR (i.status = 'HELD' AND i.held_until < NOW()))) AS available_seats " +
        'FROM events e JOIN venues v ON v.id = e.venue_id WHERE e.id = ?',
      [eventId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ message: 'Event not found' });
    }

    return res.status(200).json(rows[0]);
  } catch (error) {
    console.error(error.message);
    return res.status(500).json({ message: 'Database error' });
  }
};

module.exports = {
  retrieveAllEvents,
  retrieveEventById,
  retrieveEventSeats
};
