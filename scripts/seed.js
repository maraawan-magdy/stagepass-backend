
const dotenv = require('dotenv');
const { db } = require('../db');
const withTransaction = require('../utils/withTransaction');
const { hashPassword } = require('../utils/passwords');
const { createVenueWithLayout } = require('../services/venueService');

dotenv.config();

async function main() {
    const [existing] = await db.query('SELECT COUNT(*) AS total FROM users');

    if (existing[0].total > 0) {
        console.log('Users already exist. Run npm run db:init first, then seed again.');
        await db.end();
        return;
    }

    const adminHash = await hashPassword(process.env.ADMIN_PASSWORD);
    const attendeeHash = await hashPassword(process.env.SEED_USER_PASSWORD);

    const summary = await withTransaction(async (conn) => {
        await conn.query(
            'INSERT INTO users (full_name, email, password_hash, role) VALUES (?, ?, ?, ?)',
            ['StagePass Admin', process.env.ADMIN_EMAIL, adminHash, 'ADMIN']
        );

        const [attendeeResult] = await conn.query(
            'INSERT INTO users (full_name, email, password_hash, role) VALUES (?, ?, ?, ?)',
            ['Demo Attendee', process.env.SEED_USER_EMAIL, attendeeHash, 'ATTENDEE']
        );

        const { venueId, seatCount } = await createVenueWithLayout(conn, {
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
            const [eventResult] = await conn.query(
                'INSERT INTO events (venue_id, title, event_date, base_price, status) VALUES (?, ?, ?, ?, ?)',
                [venueId, event.title, event.date, event.price, event.status]
            );
            eventIds.push(eventResult.insertId);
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
        const totalAmount = items.reduce((total, item) => total + item.price, 0);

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

        return { venueId, seatCount, eventIds, bookingId, totalAmount };
    });

    console.log('Seed complete.');
    console.log('Venue id: ' + summary.venueId + ' with ' + summary.seatCount + ' seats');
    console.log('Event ids: ' + summary.eventIds.join(', '));
    console.log('Demo booking id: ' + summary.bookingId + ' for ' + summary.totalAmount);
    console.log('Admin login: ' + process.env.ADMIN_EMAIL);
    console.log('Attendee login: ' + process.env.SEED_USER_EMAIL);

    await db.end();
}

main().catch(async (error) => {
    console.error('Seed failed:', error.message);
    await db.end();
    process.exitCode = 1;
});