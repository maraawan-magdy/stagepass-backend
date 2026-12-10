const express = require('express');
const { verifyToken, verifyAdmin } = require('../middlewares/authMiddlewares');
const {
  listVenues,
  createVenue,
  createEvent,
  updateEvent,
  deleteEvent,
  listEventBookings
} = require('../controllers/adminController');

const adminRouter = express.Router();

adminRouter.use(verifyToken, verifyAdmin);

adminRouter.get('/venues', listVenues);
adminRouter.post('/venues', createVenue);
adminRouter.post('/events', createEvent);
adminRouter.put('/events/:eventId', updateEvent);
adminRouter.delete('/events/:eventId', deleteEvent);
adminRouter.get('/events/:eventId/bookings', listEventBookings);

module.exports = adminRouter;
