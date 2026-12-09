const createVenueWithLayout = async (conn, { name, location, rows }) => {
    const seatCount = rows.reduce((total, row) => total + row.seats, 0);

    const [venueResult] = await conn.query(
        'INSERT INTO venues (name, location, total_capacity) VALUES (?, ?, ?)',
        [name, location, seatCount]
    );

    const venueId = venueResult.insertId;

    const tiers = [
        { tier_name: 'VIP', price_multiplier: 1.8 },
        { tier_name: 'STANDARD', price_multiplier: 1.0 },
        { tier_name: 'BALCONY', price_multiplier: 0.6 }
    ];

    for (const tier of tiers) {
        await conn.query(
            'INSERT INTO price_tiers (venue_id, tier_name, price_multiplier) VALUES (?, ?, ?)',
            [venueId, tier.tier_name, tier.price_multiplier]
        );
    }

    const [tierRows] = await conn.query(
        'SELECT id, tier_name FROM price_tiers WHERE venue_id = ?',
        [venueId]
    );

    const tierIdByName = {};
    for (const tierRow of tierRows) {
        tierIdByName[tierRow.tier_name] = tierRow.id;
    }

    const seatRows = [];
    for (const row of rows) {
        for (let seatNumber = 1; seatNumber <= row.seats; seatNumber++) {
            seatRows.push([venueId, tierIdByName[row.tier], row.label, seatNumber]);
        }
    }

    await conn.query(
        'INSERT INTO seats (venue_id, tier_id, row_label, seat_number) VALUES ?',
        [seatRows]
    );

    return { venueId, seatCount };
};

module.exports = { createVenueWithLayout };