const express = require('express');
const { createReview, getEventReviews } = require('../controllers/reviewController');
const { verifyToken } = require('../middlewares/authMiddlewares');

const reviewRouter = express.Router();

reviewRouter.post('/', verifyToken, createReview);
reviewRouter.get('/event/:eventId', getEventReviews);

module.exports = reviewRouter;
