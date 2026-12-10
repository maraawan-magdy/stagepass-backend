const { pool } = require('../db');

const logAuthEvent = async (userId, email, type, req) => {
  try {
    await pool.query(
      'INSERT INTO auth_logs (user_id, email_attempted, event_type, ip_address, user_agent) VALUES (?, ?, ?, ?, ?)',
      [userId, email, type, req.ip, req.get('user-agent') || null]
    );
  } catch (error) {
    // logging must never break authentication
  }
};

module.exports = { logAuthEvent };
