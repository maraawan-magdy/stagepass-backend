const express = require('express');
const { verifyToken, verifyAdmin } = require('../middlewares/authMiddlewares');
const { confirmAttendance } = require('../controllers/bookingController');
const {
  listVenues,
  createVenue,
  createEvent,
  updateEvent,
  deleteEvent,
  listEventBookings,
  eventCapacity
} = require('../controllers/adminController');

const adminRouter = express.Router();

adminRouter.use(verifyToken, verifyAdmin);

adminRouter.get('/venues', listVenues);
adminRouter.post('/venues', createVenue);
adminRouter.post('/events', createEvent);
adminRouter.put('/events/:eventId', updateEvent);
adminRouter.delete('/events/:eventId', deleteEvent);
adminRouter.get('/events/:eventId/bookings', listEventBookings);
adminRouter.get('/events/:eventId/capacity', eventCapacity);
adminRouter.patch('/bookings/:bookingId/attendance', confirmAttendance);

module.exports = adminRouter;
