const express = require('express');
const {
  retrieveAllEvents,
  retrieveEventSeats
} = require('../controllers/eventController');

const eventRouter = express.Router();

eventRouter.get('/', retrieveAllEvents);
eventRouter.get('/:eventId/seats', retrieveEventSeats);

module.exports = eventRouter;
