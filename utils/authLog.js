const { pool } = require('../db');

const logAuthEvent = async (userId, email, type, req) => {
  try {
    const emailText = email ? String(email).slice(0, 150) : null;
    const agent = (req.get('user-agent') || '').slice(0, 255) || null;

    await pool.query(
      'INSERT INTO auth_logs (user_id, email_attempted, event_type, ip_address, user_agent) VALUES (?, ?, ?, ?, ?)',
      [userId, emailText, type, req.ip, agent]
    );
  } catch (error) {
    // logging must never break authentication, but failures must be visible
    console.error('Auth log failed:', error.message);
  }
};

module.exports = { logAuthEvent };
