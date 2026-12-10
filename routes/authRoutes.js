const express = require('express');
const rateLimit = require('express-rate-limit');
const {
  registerUser,
  loginUser,
  logoutUser,
  changePassword
} = require('../controllers/authController');
const { verifyToken } = require('../middlewares/authMiddlewares');

const authRouter = express.Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  message: { message: 'Too many attempts, please try again in 15 minutes.' }
});

authRouter.post('/register', authLimiter, registerUser);
authRouter.post('/login', authLimiter, loginUser);
authRouter.post('/logout', logoutUser);
authRouter.put('/change-password', verifyToken, changePassword);

module.exports = authRouter;
