const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const dotenv = require('dotenv');

dotenv.config();

const schemaPath = path.join(__dirname, '..', 'database', 'schema.sql');

const dropTables = [
    'SET FOREIGN_KEY_CHECKS = 0;',
    'DROP TABLE IF EXISTS auth_logs;',
    'DROP TABLE IF EXISTS booking_items;',
    'DROP TABLE IF EXISTS reviews;',
    'DROP TABLE IF EXISTS event_seat_inventory;',
    'DROP TABLE IF EXISTS bookings;',
    'DROP TABLE IF EXISTS events;',
    'DROP TABLE IF EXISTS seats;',
    'DROP TABLE IF EXISTS price_tiers;',
    'DROP TABLE IF EXISTS venues;',
    'DROP TABLE IF EXISTS users;',
    'SET FOREIGN_KEY_CHECKS = 1;'
].join(' ');

async function main() {
    const schema = fs.readFileSync(schemaPath, 'utf8');

    const connection = await mysql.createConnection({
        host: process.env.HOSTNAME || 'localhost',
        port: 3306,
        user: process.env.DB_ADMIN_USER,
        password: process.env.DB_ADMIN_PASSWORD,
        database: process.env.DB_NAME,
        multipleStatements: true
    });

    try {
        console.log('Dropping existing tables...');
        await connection.query(dropTables);

        console.log('Creating tables from schema.sql...');
        await connection.query(schema);

        const [rows] = await connection.query('SHOW TABLES');
        console.log('Done. Tables now in the database: ' + rows.length);
    } finally {
        await connection.end();
    }
}

main().catch((error) => {
    console.error('Database init failed:', error.message);
    process.exitCode = 1;
});