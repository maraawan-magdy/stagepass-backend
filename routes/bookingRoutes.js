const express = require('express');
const {
  confirmBooking,
  getMyBookings,
  cancelBooking
} = require('../controllers/bookingController');
const { verifyToken } = require('../middlewares/authMiddlewares');

const bookingRouter = express.Router();

bookingRouter.get('/my', verifyToken, getMyBookings);
bookingRouter.post('/confirm', verifyToken, confirmBooking);
bookingRouter.patch('/:bookingId/cancel', verifyToken, cancelBooking);

module.exports = bookingRouter;
