const bcrypt = require('bcrypt');
const { pool } = require('../db');
const {
  sanitizeInput,
  validateRequired,
  validateEmail,
  validatePassword
} = require('../utils/validation');

const SALT_ROUNDS = 12;
const PUBLIC_FIELDS = 'id, full_name, email, role';
const ROLES = ['ADMIN', 'ATTENDEE'];

const retrieveAllUsers = async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT ' + PUBLIC_FIELDS + ' FROM users ORDER BY id');
    return res.status(200).json(rows);
  } catch (error) {
    console.error(error.message);
    return res.status(500).json({ message: 'Database error' });
  }
};

const retrieveUserById = async (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ message: 'Invalid user id' });
  }

  try {
    const [rows] = await pool.query('SELECT ' + PUBLIC_FIELDS + ' FROM users WHERE id = ?', [id]);

    if (rows.length === 0) {
      return res.status(404).json({ message: 'User not found' });
    }

    return res.status(200).json(rows[0]);
  } catch (error) {
    console.error(error.message);
    return res.status(500).json({ message: 'Database error' });
  }
};

const createUser = async (req, res) => {
  const fullName = sanitizeInput(req.body.full_name || '');
  const email = sanitizeInput(req.body.email || '');
  const password = req.body.password || '';
  const role = String(req.body.role || 'ATTENDEE').toUpperCase();

  const requiredError = validateRequired(
    { full_name: fullName, email, password },
    ['full_name', 'email', 'password']
  );

  if (requiredError) {
    return res.status(400).json({ message: requiredError });
  }

  const emailError = validateEmail(email);
  if (emailError) {
    return res.status(400).json({ message: emailError });
  }

  const passwordError = validatePassword(password);
  if (passwordError) {
    return res.status(400).json({ message: passwordError });
  }

  if (!ROLES.includes(role)) {
    return res.status(400).json({ message: 'Role must be ADMIN or ATTENDEE' });
  }

  try {
    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

    const [result] = await pool.query(
      'INSERT INTO users (full_name, email, password_hash, role) VALUES (?, ?, ?, ?)',
      [fullName, email, passwordHash, role]
    );

    return res.status(201).json({
      message: 'User created',
      user: { id: result.insertId, full_name: fullName, email, role }
    });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'Email already exists' });
    }

    console.error(error.message);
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
    const fullName = sanitizeInput(String(req.body.full_name));
    if (!fullName) {
      return res.status(400).json({ message: 'full_name cannot be empty' });
    }
    fields.push('full_name = ?');
    values.push(fullName);
  }

  if (req.body.email !== undefined) {
    const email = sanitizeInput(String(req.body.email));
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
    fields.push('role = ?');
    values.push(role);
  }

  if (req.body.password !== undefined) {
    const password = String(req.body.password);
    const passwordError = validatePassword(password);
    if (passwordError) {
      return res.status(400).json({ message: passwordError });
    }
    fields.push('password_hash = ?');
    values.push(await bcrypt.hash(password, SALT_ROUNDS));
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

    return res.status(200).json({ message: 'User updated' });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'Email already exists' });
    }

    console.error(error.message);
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
    const [result] = await pool.query('DELETE FROM users WHERE id = ?', [id]);

    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'User not found' });
    }

    return res.status(200).json({ message: 'User deleted' });
  } catch (error) {
    if (error.code === 'ER_ROW_IS_REFERENCED_2') {
      return res.status(409).json({ message: 'This user has bookings and cannot be deleted' });
    }

    console.error(error.message);
    return res.status(500).json({ message: 'Database error' });
  }
};

module.exports = {
  retrieveAllUsers,
  createUser,
  retrieveUserById,
  updateUserById,
  deleteUserById
};
