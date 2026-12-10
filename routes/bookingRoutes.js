const express = require('express');
const {
  confirmBooking,
  getMyBookings,
  cancelBooking,
  confirmAttendance
} = require('../controllers/bookingController');
const { verifyToken, verifyAdmin } = require('../middlewares/authMiddlewares');

const bookingRouter = express.Router();

bookingRouter.get('/my', verifyToken, getMyBookings);
bookingRouter.post('/confirm', verifyToken, confirmBooking);
bookingRouter.patch('/:bookingId/cancel', verifyToken, cancelBooking);
bookingRouter.patch('/:bookingId/attendance', verifyToken, verifyAdmin, confirmAttendance);

module.exports = bookingRouter;
