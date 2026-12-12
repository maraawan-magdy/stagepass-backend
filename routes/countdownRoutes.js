const express = require('express');
const { getCountdown } = require('../controllers/countdownController');

const countdownRouter = express.Router();

countdownRouter.get('/', getCountdown);

module.exports = countdownRouter;