const express = require('express');
const {
  retrieveAllEvents,
  retrieveEventById,
  retrieveEventSeats
} = require('../controllers/eventController');
const { holdSeats } = require('../controllers/bookingController');
const { verifyToken } = require('../middlewares/authMiddlewares');

const eventRouter = express.Router();

eventRouter.get('/', retrieveAllEvents);
eventRouter.get('/:eventId/seats', retrieveEventSeats);
eventRouter.get('/:eventId', retrieveEventById);
eventRouter.post('/:eventId/holds', verifyToken, holdSeats);

module.exports = eventRouter;
