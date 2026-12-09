const dotenv = require('dotenv');
dotenv.config();

const bcrypt = require('bcrypt');
const { app } = require('./index.js');
const { pool, initializeTables } = require('./db');
const withTransaction = require('./utils/withTransaction');
const { createVenueWithLayout } = require('./utils/venueLayout');

const PORT = process.env.PORT || 5000;
const HOST = process.env.HOSTNAME || 'localhost';
const SALT_ROUNDS = 12;

function checkConfig() {
  const secret = process.env.JWT_SECRET || '';
  if (secret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters');
  }

  const expires = Number(process.env.JWT_EXPIRES_IN);
  if (!Number.isInteger(expires) || expires < 60 || expires > 86400) {
    throw new Error('JWT_EXPIRES_IN must be whole seconds between 60 and 86400');
  }
}

async function insertTestRecords() {
  const [rows] = await pool.query('SELECT COUNT(*) AS total FROM users');
  if (rows[0].total > 0) {
    console.log('Test records already exist, skipping.');
    return;
  }

  const adminHash = await bcrypt.hash(process.env.ADMIN_PASSWORD, SALT_ROUNDS);
  const attendeeHash = await bcrypt.hash(process.env.SEED_USER_PASSWORD, SALT_ROUNDS);

  await withTransaction(async (conn) => {
    await conn.query(
      'INSERT INTO users (full_name, email, password_hash, role) VALUES (?, ?, ?, ?)',
      ['StagePass Admin', process.env.ADMIN_EMAIL, adminHash, 'ADMIN']
    );

    const [attendeeResult] = await conn.query(
      'INSERT INTO users (full_name, email, password_hash, role) VALUES (?, ?, ?, ?)',
      ['Demo Attendee', process.env.SEED_USER_EMAIL, attendeeHash, 'ATTENDEE']
    );

    const { venueId } = await createVenueWithLayout(conn, {
      name: 'Grand Opera Hall',
      location: 'Downtown Arts District',
      rows: [
        { label: 'A', seats: 10, tier: 'VIP' },
        { label: 'B', seats: 10, tier: 'VIP' },
        { label: 'C', seats: 10, tier: 'STANDARD' },
        { label: 'D', seats: 10, tier: 'STANDARD' },
        { label: 'E', seats: 10, tier: 'STANDARD' },
        { label: 'F', seats: 10, tier: 'BALCONY' },
        { label: 'G', seats: 10, tier: 'BALCONY' }
      ]
    });

    const events = [
      { title: 'Cairo Symphony Night', date: '2026-11-20 20:00:00', price: 50.0, status: 'COMPLETED' },
      { title: 'Stand-Up Comedy Special', date: '2026-12-20 21:00:00', price: 40.0, status: 'UPCOMING' },
      { title: 'New Year Jazz Gala', date: '2027-01-10 20:30:00', price: 60.0, status: 'UPCOMING' }
    ];

    const eventIds = [];
    for (const event of events) {
      const [result] = await conn.query(
        'INSERT INTO events (venue_id, title, event_date, base_price, status) VALUES (?, ?, ?, ?, ?)',
        [venueId, event.title, event.date, event.price, event.status]
      );
      eventIds.push(result.insertId);
    }

    for (const eventId of eventIds) {
      await conn.query(
        'INSERT INTO event_seat_inventory (event_id, seat_id, status) SELECT ?, id, ? FROM seats WHERE venue_id = ?',
        [eventId, 'AVAILABLE', venueId]
      );
    }

    const pastEventId = eventIds[0];
    const [pastEventRows] = await conn.query(
      'SELECT base_price FROM events WHERE id = ?',
      [pastEventId]
    );
    const basePrice = Number(pastEventRows[0].base_price);

    const [seatRows] = await conn.query(
      'SELECT s.id AS seat_id, t.price_multiplier FROM seats s JOIN price_tiers t ON t.id = s.tier_id WHERE s.venue_id = ? AND s.row_label = ? ORDER BY s.seat_number LIMIT 2',
      [venueId, 'A']
    );

    const items = seatRows.map((row) => ({
      seatId: row.seat_id,
      price: Math.round(basePrice * Number(row.price_multiplier) * 100) / 100
    }));
    const totalAmount = items.reduce((total, item) => total + item.price, 0)
    const [bookingResult] = await conn.query(
      'INSERT INTO bookings (user_id, event_id, total_amount, booking_status, attendance_status) VALUES (?, ?, ?, ?, ?)',
      [attendeeResult.insertId, pastEventId, totalAmount, 'CONFIRMED', 'PENDING']
    );
    const bookingId = bookingResult.insertId;

    const itemRows = items.map((item) => [bookingId, item.seatId, item.price]);
    await conn.query('INSERT INTO booking_items (booking_id, seat_id, price) VALUES ?', [itemRows]);

    const seatIds = items.map((item) => item.seatId);
    await conn.query(
      'UPDATE event_seat_inventory SET status = ?, booking_id = ? WHERE event_id = ? AND seat_id IN (?)',
      ['BOOKED', bookingId, pastEventId, seatIds]
    );

    console.log('Test records inserted.');
  });
}

async function start() {
  checkConfig();
  await initializeTables();
  await insertTestRecords();

  app.listen(PORT, HOST, () => {
    console.log('Server is running at http://' + HOST + ':' + PORT);
  });
}

start().catch((error) => {
  console.error('Startup failed:', error.message);
  process.exit(1);
});