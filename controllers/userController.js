const { pool } = require('../db');
const withTransaction = require('../utils/withTransaction');
const {
  sanitizeInput,
  sanitizeText,
  validateName,
  validateEmail
} = require('../utils/validation');

const PUBLIC_FIELDS = 'id, full_name, email, role';
const ROLES = ['ADMIN', 'ATTENDEE'];

const findPublicUser = async (id) => {
  const [rows] = await pool.query(
    'SELECT ' + PUBLIC_FIELDS + ' FROM users WHERE id = ?',
    [id]
  );

  return rows.length > 0 ? rows[0] : null;
};

const getMe = async (req, res) => {
  try {
    const user = await findPublicUser(req.user.id);

    if (!user) {
      return res.status(401).json({ message: 'Your account is no longer active' });
    }

    return res.status(200).json(user);
  } catch (error) {
    return res.status(500).json({ message: 'Database error' });
  }
};

const updateMe = async (req, res) => {
  const fields = [];
  const values = [];

  if (req.body.full_name !== undefined) {
    if (typeof req.body.full_name !== 'string') {
      return res.status(400).json({ message: 'full_name must be text' });
    }

    const fullName = sanitizeText(req.body.full_name);
    const nameError = validateName(fullName);

    if (nameError) {
      return res.status(400).json({ message: nameError });
    }

    fields.push('full_name = ?');
    values.push(fullName);
  }

  if (req.body.email !== undefined) {
    if (typeof req.body.email !== 'string') {
      return res.status(400).json({ message: 'email must be text' });
    }

    const email = sanitizeInput(req.body.email);
    const emailError = validateEmail(email);

    if (emailError) {
      return res.status(400).json({ message: emailError });
    }

    fields.push('email = ?');
    values.push(email);
  }

  if (fields.length === 0) {
    return res.status(400).json({ message: 'Send full_name or email to update' });
  }

  try {
    values.push(req.user.id);

    await pool.query('UPDATE users SET ' + fields.join(', ') + ' WHERE id = ?', values);

    const user = await findPublicUser(req.user.id);

    return res.status(200).json({ message: 'Profile updated', user });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'Email already exists' });
    }

    return res.status(500).json({ message: 'Database error' });
  }
};

const retrieveAllUsers = async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT ' + PUBLIC_FIELDS + ' FROM users'
    );

    const users = rows.slice();

    users.sort((a, b) => Number(a.id) - Number(b.id));

    return res.status(200).json(users);
  } catch (error) {
    return res.status(500).json({ message: 'Database error' });
  }
};

const retrieveUserById = async (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ message: 'Invalid user id' });
  }

  try {
    const user = await findPublicUser(id);

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    return res.status(200).json(user);
  } catch (error) {
    return res.status(500).json({ message: 'Database error' });
  }
};

const updateUserById = async (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ message: 'Invalid user id' });
  }

  const fields = [];
  const values = [];

  if (req.body.full_name !== undefined) {
    if (typeof req.body.full_name !== 'string') {
      return res.status(400).json({ message: 'full_name must be text' });
    }

    const fullName = sanitizeText(req.body.full_name);
    const nameError = validateName(fullName);

    if (nameError) {
      return res.status(400).json({ message: nameError });
    }

    fields.push('full_name = ?');
    values.push(fullName);
  }

  if (req.body.email !== undefined) {
    if (typeof req.body.email !== 'string') {
      return res.status(400).json({ message: 'email must be text' });
    }

    const email = sanitizeInput(req.body.email);
    const emailError = validateEmail(email);

    if (emailError) {
      return res.status(400).json({ message: emailError });
    }

    fields.push('email = ?');
    values.push(email);
  }

  if (req.body.role !== undefined) {
    const role = String(req.body.role).toUpperCase();

    if (!ROLES.includes(role)) {
      return res.status(400).json({ message: 'Role must be ADMIN or ATTENDEE' });
    }

    if (id === req.user.id && role !== 'ADMIN') {
      return res.status(400).json({ message: 'You cannot change your own role' });
    }

    fields.push('role = ?');
    values.push(role);
  }

  if (fields.length === 0) {
    return res.status(400).json({ message: 'Nothing to update' });
  }

  try {
    values.push(id);

    const [result] = await pool.query(
      'UPDATE users SET ' + fields.join(', ') + ' WHERE id = ?',
      values
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'User not found' });
    }

    const user = await findPublicUser(id);

    return res.status(200).json({ message: 'User updated', user });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'Email already exists' });
    }

    return res.status(500).json({ message: 'Database error' });
  }
};

const deleteUserById = async (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ message: 'Invalid user id' });
  }

  if (id === req.user.id) {
    return res.status(400).json({ message: 'You cannot delete your own account' });
  }

  try {
    const deleted = await withTransaction(async (connection) => {
      const [users] = await connection.query(
        'SELECT id FROM users WHERE id = ? FOR UPDATE',
        [id]
      );

      if (users.length === 0) {
        return false;
      }

      const [bookings] = await connection.query(
        'SELECT id FROM bookings WHERE user_id = ?',
        [id]
      );

      const bookingIds = bookings.map((row) => row.id);

      if (bookingIds.length > 0) {
        await connection.query(
          'DELETE FROM booking_items WHERE booking_id IN (?)',
          [bookingIds]
        );
      }

      await connection.query('DELETE FROM reviews WHERE user_id = ?', [id]);

      await connection.query(
        'UPDATE event_seat_inventory ' +
          'SET status = ?, held_by = NULL, held_until = NULL ' +
          'WHERE held_by = ?',
        ['AVAILABLE', id]
      );

      if (bookingIds.length > 0) {
        await connection.query(
          'UPDATE event_seat_inventory SET status = ?, booking_id = NULL WHERE booking_id IN (?)',
          ['AVAILABLE', bookingIds]
        );

        await connection.query('DELETE FROM bookings WHERE id IN (?)', [bookingIds]);
      }

      await connection.query('DELETE FROM users WHERE id = ?', [id]);

      return true;
    });

    if (!deleted) {
      return res.status(404).json({ message: 'User not found' });
    }

    return res.status(200).json({ message: 'User deleted' });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ message: error.message });
    }

    if (error.code === 'ER_ROW_IS_REFERENCED_2' || error.code === 'ER_ROW_IS_REFERENCED') {
      return res.status(409).json({ message: 'This user has bookings and cannot be deleted' });
    }

    return res.status(500).json({ message: 'Database error' });
  }
};

module.exports = {
  getMe,
  updateMe,
  retrieveAllUsers,
  retrieveUserById,
  updateUserById,
  deleteUserById
};
