# StagePass Backend

REST API for StagePass, an event ticketing system. Built with Node.js, Express 5 and MySQL.

## What it does

- Each venue has a seat map split into three price tiers: VIP, STANDARD and BALCONY.
- A user selects exact seats, holds them for ten minutes, then confirms the booking. Holds and confirmations run in SQL transactions with row locks, and a UNIQUE (event_id, seat_id) key backs this up, so two users cannot take the same seat.
- A review is only allowed after an administrator confirms that the user attended the event.
- Prices, totals and seat status are always calculated on the server, never trusted from the client.

## Tech stack

- Node.js 24
- Express 5
- MySQL (server version 26.10) through the mysql2/promise connection pool
- jsonwebtoken, bcrypt (cost 12), express-rate-limit, cors, cookie-parser, dotenv

## Requirements

- Node.js 18 or newer
- MySQL running on localhost port 3306, with a database named stagepass
- A MySQL user with SELECT, INSERT, UPDATE, DELETE, CREATE, INDEX and REFERENCES on that database. DROP is not required.

## Setup

1. npm install
2. Copy .env.example to .env and replace every placeholder with your own values.
3. node server.js

On the first start the app creates all tables, then inserts the admin account, the demo attendee, a venue with 70 seats and three events. Later starts detect the existing users and skip that step.

## Environment variables

- PORT, the HTTP port the server listens on
- DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, the MySQL connection details
- JWT_SECRET, the secret used to sign tokens, at least 32 characters
- JWT_EXPIRES_IN, token lifetime in seconds, between 60 and 86400. 3600 is one hour.
- ADMIN_EMAIL and ADMIN_PASSWORD, the admin account created on the first run
- SEED_USER_EMAIL and SEED_USER_PASSWORD, the attendee account created on the first run

## Authentication

Register and login set a signed JWT in an HttpOnly, SameSite=Strict cookie named jwt. The token never appears in the response body, and no Authorization header is used. Every request must be sent with credentials, which in the browser means fetch with credentials: 'include'. Protected routes verify the cookie and then load the user from the database, so the role cannot be forged in the token.

## API

All routes are under /api and exchange JSON.

Auth
- POST /auth/register
- POST /auth/login
- POST /auth/logout
- PUT /auth/change-password

Users
- GET /users/me
- PUT /users/me
- GET /users (admin)
- GET /users/:id (admin)
- PUT /users/:id (admin)
- DELETE /users/:id (admin)

Events
- GET /events
- GET /events/:eventId
- GET /events/:eventId/seats
- POST /events/:eventId/holds

Bookings
- POST /bookings/confirm
- GET /bookings/my
- PATCH /bookings/:bookingId/cancel

Reviews
- POST /reviews
- GET /reviews/event/:eventId

Admin
- GET /admin/venues
- POST /admin/venues
- POST /admin/events
- PUT /admin/events/:eventId
- DELETE /admin/events/:eventId
- GET /admin/events/:eventId/bookings
- GET /admin/events/:eventId/capacity
- PATCH /admin/bookings/:bookingId/attendance

That is 27 endpoints in six groups.

## Testing with Postman

Import docs/StagePass_repo.postman_collection.json and set the baseUrl variable to http://127.0.0.1:5000. The collection has 28 requests covering the 27 endpoints, with login used twice. Postman's cookie jar keeps one login per host, so the attendee and administrator runs are separate sequences, each starting with its own login. Passwords are not stored in the collection.

## Project structure

- db.js, the connection pool and table creation
- server.js, startup: load the environment, create tables, seed test records, start listening
- index.js, the Express app: middleware and route mounting
- controllers/, request handling
- routes/, route definitions
- middlewares/, token and role checks
- utils/, signToken, validation, withTransaction, venueLayout
    