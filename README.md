# StagePass Backend

Backend API for StagePass, an event ticketing system. Built with Node.js, Express 5 and MySQL 8.

## Features

- User registration and login with JWT access tokens
- Passwords hashed with bcrypt (cost factor 12)
- Role based access control with ADMIN and ATTENDEE roles
- Rate limiting on the auth endpoints (10 attempts per 15 minutes)
- Database schema created automatically on startup
- Test records inserted on the first run only

## Tech stack

- Node.js 24
- Express 5
- MySQL 8.4 through the mysql2 connection pool
- jsonwebtoken, bcrypt, express-rate-limit, cors, cookie-parser, dotenv

## Requirements

- Node.js 18 or newer
- MySQL 8 running on localhost port 3306
- A database named stagepass
- A MySQL user with SELECT, INSERT, UPDATE, DELETE, CREATE, INDEX and REFERENCES on that database

## Setup

1. npm install
2. Copy .env.example to .env
3. Fill in the values in .env
4. node server.js

On the first start the app creates all tables, then inserts the admin user, the demo attendee and the sample venue and event data. Later starts detect the existing users and skip that step.

## Environment variables

PORT, HTTP port the server listens on
DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, MySQL connection details
JWT_SECRET, secret used to sign access tokens
JWT_EXPIRES_IN, token lifetime
ADMIN_EMAIL and ADMIN_PASSWORD, the admin account created on first run
SEED_USER_EMAIL and SEED_USER_PASSWORD, the attendee account created on first run

## API

### Authentication, /api/auth

POST /register, create a new attendee account
POST /login, returns a JWT and the user object
POST /logout, clears the auth cookie
PUT /change-password, requires a valid token

### Users, /api/users, admin only

POST /, create a user
GET /, list all users
GET /managers, list employees with their managers
GET /:id, get one user
PUT /:id, update one user
DELETE /:id, delete one user

## Testing with Postman

1. POST /api/auth/login with the admin email and password from .env
2. Copy the token from the response
3. On other requests add the header Authorization with the value Bearer followed by the token
4. GET /api/users returns the user list for an admin, and 403 for an attendee

## Project structure

db.js, connection pool and table creation
server.js, startup: load env, create tables, seed test records, start listening
index.js, Express app: middleware, route mounting, 404 and error handlers
controllers/, request handling
routes/, route definitions
middlewares/, token and role checks
utils/, signToken, validation, withTransaction, venueLayout