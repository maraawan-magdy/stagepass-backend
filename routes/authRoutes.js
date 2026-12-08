const express = require('express');
const rateLimit = require('express-rate-limit');
const {
    registerUser,
    loginUser,
    logoutUser
} = require('../controllers/authController');

const authRouter = express.Router();

// Strict limiter: only for login and signup, to slow down password guessing
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    message: 'Too many attempts, please try again in 15 minutes.'
});

// Register a new user
authRouter.post('/register', authLimiter, registerUser);

// Login a user
authRouter.post('/login', authLimiter, loginUser);

// Logout a user
authRouter.post('/logout', logoutUser);

module.exports = authRouter;