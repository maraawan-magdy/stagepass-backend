const express = require('express');
const { confirmBooking } = require('../controllers/bookingController');
const { verifyToken } = require('../middlewares/authMiddlewares');

const bookingRouter = express.Router();

bookingRouter.post('/confirm', verifyToken, confirmBooking);

module.exports = bookingRouter;
