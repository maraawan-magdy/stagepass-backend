const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { pool } = require('../db');
const signToken = require('../utils/signToken');
const { logAuthEvent } = require('../utils/authLog');
const {
  sanitizeInput,
  sanitizeText,
  validateRequired,
  validateName,
  validateEmail,
  validatePassword
} = require('../utils/validation');

const SALT_ROUNDS = 12;
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', SALT_ROUNDS);

const cookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'strict',
  maxAge: Number(process.env.JWT_EXPIRES_IN) * 1000
});

const registerUser = async (req, res) => {
  if (typeof req.body.full_name !== 'string' ||
      typeof req.body.email !== 'string' ||
      typeof req.body.password !== 'string') {
    return res.status(400).json({ message: 'full_name, email and password must be text' });
  }

  const fullName = sanitizeText(req.body.full_name);
  const email = sanitizeInput(req.body.email);
  const password = req.body.password;

  const requiredError = validateRequired(
    { full_name: fullName, email, password },
    ['full_name', 'email', 'password']
  );

  if (requiredError) {
    return res.status(400).json({ message: requiredError });
  }

  const nameError = validateName(fullName);
  if (nameError) {
    return res.status(400).json({ message: nameError });
  }

  const emailError = validateEmail(email);
  if (emailError) {
    return res.status(400).json({ message: emailError });
  }

  const passwordError = validatePassword(password);
  if (passwordError) {
    return res.status(400).json({ message: passwordError });
  }

  try {
    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

    const [result] = await pool.query(
      'INSERT INTO users (full_name, email, password_hash, role) VALUES (?, ?, ?, ?)',
      [fullName, email, passwordHash, 'ATTENDEE']
    );

    const token = signToken(result.insertId);
    res.cookie('jwt', token, cookieOptions());

    await logAuthEvent(result.insertId, email, 'SIGNUP', req);

    return res.status(201).json({ message: 'User registered successfully' });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'Email already exists' });
    }

    console.error(error.message);
    return res.status(500).json({ message: 'Registration error' });
  }
};

const loginUser = async (req, res) => {
  if (typeof req.body.email !== 'string' || typeof req.body.password !== 'string') {
    return res.status(400).json({ message: 'Please provide both email and password.' });
  }

  const email = sanitizeInput(req.body.email);
  const password = req.body.password;

  if (!email || !password) {
    return res.status(400).json({ message: 'Please provide both email and password.' });
  }

  try {
    const [rows] = await pool.query(
      'SELECT id, full_name, email, password_hash, role FROM users WHERE email = ?',
      [email]
    );

    const user = rows.length > 0 ? rows[0] : null;
    const hashToCheck = user ? user.password_hash : DUMMY_HASH;
    const isMatch = await bcrypt.compare(password, hashToCheck);

    if (!user || !isMatch) {
      await logAuthEvent(user ? user.id : null, email, 'LOGIN_FAILURE', req);
      return res.status(401).json({ message: 'Invalid email or password.' });
    }

    const token = signToken(user.id);
    res.cookie('jwt', token, cookieOptions());

    await logAuthEvent(user.id, email, 'LOGIN_SUCCESS', req);

    return res.status(200).json({
      message: 'User logged in successfully',
      user: {
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        role: user.role
      }
    });
  } catch (error) {
    console.error(error.message);
    return res.status(500).json({ message: 'Login error' });
  }
};

const logoutUser = async (req, res) => {
  const token = req.cookies && req.cookies.jwt;

  if (token) {
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
      await logAuthEvent(decoded.id, null, 'LOGOUT', req);
    } catch (error) {
      // an invalid or expired token still logs out, it is just not recorded
    }
  }

  const options = cookieOptions();
  delete options.maxAge;

  res.clearCookie('jwt', options);

  return res.status(200).json({ message: 'User logged out successfully' });
};

const changePassword = async (req, res) => {
  if (typeof req.body.current_password !== 'string' ||
      typeof req.body.new_password !== 'string') {
    return res.status(400).json({ message: 'current_password and new_password must be text' });
  }

  const currentPassword = req.body.current_password;
  const newPassword = req.body.new_password;

  const passwordError = validatePassword(newPassword);
  if (passwordError) {
    return res.status(400).json({ message: passwordError });
  }

  try {
    const [rows] = await pool.query(
      'SELECT email, password_hash FROM users WHERE id = ?',
      [req.user.id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ message: 'User not found' });
    }

    const isMatch = await bcrypt.compare(currentPassword, rows[0].password_hash);

    if (!isMatch) {
      await logAuthEvent(req.user.id, rows[0].email, 'ACCESS_DENIED', req);
      return res.status(401).json({ message: 'Current password is incorrect' });
    }

    const passwordHash = await bcrypt.hash(newPassword, SALT_ROUNDS);

    await pool.query(
      'UPDATE users SET password_hash = ? WHERE id = ?',
      [passwordHash, req.user.id]
    );

    await logAuthEvent(req.user.id, rows[0].email, 'PASSWORD_CHANGE', req);

    return res.status(200).json({ message: 'Password updated' });
  } catch (error) {
    console.error(error.message);
    return res.status(500).json({ message: 'Password change error' });
  }
};

module.exports = {
  registerUser,
  loginUser,
  logoutUser,
  changePassword
};
