const jwt = require('jsonwebtoken');
const { pool } = require('../db');
const { logAuthEvent } = require('../utils/authLog');

const verifyToken = async (req, res, next) => {
  const token = req.cookies.jwt;

  if (!token) {
    return res.status(401).json({ message: 'Authentication required: No token provided' });
  }

  let decoded;

  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch (error) {
    return res.status(401).json({ message: 'Invalid or expired token' });
  }

  try {
    const [rows] = await pool.query(
      'SELECT id, full_name, email, role FROM users WHERE id = ?',
      [decoded.id]
    );

    if (rows.length === 0) {
      return res.status(401).json({ message: 'Invalid or expired token' });
    }

    req.user = rows[0];
    return next();
  } catch (error) {
    return next(error);
  }
};

const verifyAdmin = (req, res, next) => {
  if (!req.user || req.user.role !== 'ADMIN') {
    logAuthEvent(req.user ? req.user.id : null, req.user ? req.user.email : null, 'ACCESS_DENIED', req);
    return res.status(403).json({ message: 'Access denied: admin only' });
  }

  return next();
};

module.exports = { verifyToken, verifyAdmin };
