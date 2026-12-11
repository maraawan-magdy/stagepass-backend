const { pool } = require('../db');
const httpError = require('../utils/httpError');

const parseEventId = (value) => {
  const id = Number(value);

  if (!Number.isInteger(id) || id <= 0) {
    throw httpError(400, 'Invalid event id');
  }

  return id;
};

const parseBookingId = (value) => {
  const id = Number(value);

  if (!Number.isInteger(id) || id <= 0) {
    throw httpError(400, 'booking_id is required');
  }

  return id;
};

const parseRating = (value) => {
  const rating = Number(value);

  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw httpError(400, 'rating must be a whole number from 1 to 5');
  }

  return rating;
};

const parseComment = (value) => {
  if (typeof value !== 'string') {
    throw httpError(400, 'comment is required');
  }

  const comment = value.trim();

  if (comment.length === 0) {
    throw httpError(400, 'comment is required');
  }

  if (comment.length > 500) {
    throw httpError(400, 'comment must be 500 characters or fewer');
  }

  return comment;
};

const handleError = (res, error) => {
  if (error.status) {
    return res.status(error.status).json({ message: error.message });
  }

  if (error.code === 'ER_DUP_ENTRY') {
    return res.status(409).json({ message: 'You already reviewed this booking' });
  }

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
        'e.status AS event_status, e.event_date ' +
        'FROM bookings b JOIN events e ON e.id = b.event_id WHERE b.id = ?',
      [bookingId]
    );

    if (bookings.length === 0) {
      throw httpError(404, 'Booking not found');
    }

    const booking = bookings[0];
    const eventPast = new Date(booking.event_date).getTime() <= Date.now();

    if (Number(booking.user_id) !== userId) {
      throw httpError(403, 'You can only review your own bookings');
    }

    if (booking.booking_status !== 'CONFIRMED') {
      throw httpError(409, 'This booking was cancelled');
    }

    if (booking.attendance_status !== 'CONFIRMED') {
      throw httpError(403, 'You can only review an event you attended');
    }

    if (booking.event_status === 'CANCELLED') {
      throw httpError(403, 'This event was cancelled, so it cannot be reviewed');
    }

    if (booking.event_status !== 'COMPLETED' && !eventPast) {
      throw httpError(403, 'You can only review an event that has already happened');
    }

    const [existing] = await pool.query(
      'SELECT id FROM reviews WHERE booking_id = ?',
      [bookingId]
    );

    if (existing.length > 0) {
      throw httpError(409, 'You already reviewed this booking');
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
      throw httpError(404, 'Event not found');
    }

    const [reviews] = await pool.query(
      'SELECT r.id, r.rating, r.comment, r.created_at, u.full_name AS user_name ' +
        'FROM reviews r JOIN users u ON u.id = r.user_id ' +
        'WHERE r.event_id = ?',
      [eventId]
    );

    const [ratingRows] = await pool.query(
      'SELECT rating FROM reviews WHERE event_id = ?',
      [eventId]
    );

    let ratingTotal = 0;
    for (const row of ratingRows) {
      ratingTotal += Number(row.rating);
    }

    const total = ratingRows.length;
    const averageRating = total === 0 ? null : Math.round((ratingTotal / total) * 100) / 100;

    reviews.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    return res.status(200).json({
      event_id: eventId,
      count: total,
      average_rating: averageRating,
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
