const { pool } = require('../db');
const HttpError = require('../utils/httpError');

const parseEventId = (value) => {
  const id = Number(value);

  if (!Number.isInteger(id) || id <= 0) {
    throw new HttpError(400, 'Invalid event id');
  }

  return id;
};

const parseBookingId = (value) => {
  const id = Number(value);

  if (!Number.isInteger(id) || id <= 0) {
    throw new HttpError(400, 'booking_id is required');
  }

  return id;
};

const parseRating = (value) => {
  const rating = Number(value);

  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new HttpError(400, 'rating must be a whole number from 1 to 5');
  }

  return rating;
};

const parseComment = (value) => {
  if (typeof value !== 'string') {
    throw new HttpError(400, 'comment is required');
  }

  const comment = value.trim();

  if (comment.length === 0) {
    throw new HttpError(400, 'comment is required');
  }

  if (comment.length > 500) {
    throw new HttpError(400, 'comment must be 500 characters or fewer');
  }

  return comment;
};

const handleError = (res, error) => {
  if (error instanceof HttpError) {
    return res.status(error.status).json({ message: error.message });
  }

  if (error.code === 'ER_DUP_ENTRY') {
    return res.status(409).json({ message: 'You already reviewed this booking' });
  }

  console.error(error.message);
  return res.status(500).json({ message: 'Database error' });
};

const createReview = async (req, res) => {
  try {
    const bookingId = parseBookingId(req.body.booking_id);
    const rating = parseRating(req.body.rating);
    const comment = parseComment(req.body.comment);
    const userId = req.user.id;

    const [bookings] = await pool.query(
      'SELECT b.id, b.user_id, b.event_id, b.booking_status, b.attendance_status, ' +
        'e.status AS event_status, (e.event_date <= NOW()) AS event_past ' +
        'FROM bookings b JOIN events e ON e.id = b.event_id WHERE b.id = ?',
      [bookingId]
    );

    if (bookings.length === 0) {
      throw new HttpError(404, 'Booking not found');
    }

    const booking = bookings[0];

    if (Number(booking.user_id) !== userId) {
      throw new HttpError(403, 'You can only review your own bookings');
    }

    if (booking.booking_status !== 'CONFIRMED') {
      throw new HttpError(409, 'This booking was cancelled');
    }

    if (booking.attendance_status !== 'CONFIRMED') {
      throw new HttpError(403, 'You can only review an event you attended');
    }

    if (booking.event_status !== 'COMPLETED' && !booking.event_past) {
      throw new HttpError(403, 'You can only review an event that has already happened');
    }

    const [existing] = await pool.query(
      'SELECT id FROM reviews WHERE booking_id = ?',
      [bookingId]
    );

    if (existing.length > 0) {
      throw new HttpError(409, 'You already reviewed this booking');
    }

    const [result] = await pool.query(
      'INSERT INTO reviews (event_id, user_id, booking_id, rating, comment) ' +
        'VALUES (?, ?, ?, ?, ?)',
      [booking.event_id, userId, bookingId, rating, comment]
    );

    return res.status(201).json({
      message: 'Review saved',
      review_id: result.insertId,
      event_id: booking.event_id,
      rating
    });
  } catch (error) {
    return handleError(res, error);
  }
};

const getEventReviews = async (req, res) => {
  try {
    const eventId = parseEventId(req.params.eventId);

    const [events] = await pool.query('SELECT id FROM events WHERE id = ?', [eventId]);

    if (events.length === 0) {
      throw new HttpError(404, 'Event not found');
    }

    const [reviews] = await pool.query(
      'SELECT r.id, r.rating, r.comment, r.created_at, u.full_name AS user_name ' +
        'FROM reviews r JOIN users u ON u.id = r.user_id ' +
        'WHERE r.event_id = ? ORDER BY r.created_at DESC',
      [eventId]
    );

    const [summary] = await pool.query(
      'SELECT COUNT(*) AS total, ROUND(AVG(rating), 2) AS average_rating ' +
        'FROM reviews WHERE event_id = ?',
      [eventId]
    );

    return res.status(200).json({
      event_id: eventId,
      count: summary[0].total,
      average_rating: summary[0].average_rating === null ? null : Number(summary[0].average_rating),
      reviews
    });
  } catch (error) {
    return handleError(res, error);
  }
};

module.exports = {
  createReview,
  getEventReviews
};
