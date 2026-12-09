const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const { db } = require('../db');
const dotenv = require('dotenv');
const {
    sanitizeInput,
    validateRequired,
    validateEmail,
    validatePassword
} = require('../utils/validation');
const signToken = require('../utils/signToken')

dotenv.config();

// One place for the cookie settings, used by register, login and logout
const cookieOptions = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production', // TODO(step 5): always true once HTTPS works
    sameSite: 'strict',
    maxAge: 60 * 60 * 1000
};

const registerUser = async (req, res) => {
    const { username, email, password } = req.body;

    const cleanUsername = sanitizeInput(username);
    const cleanEmail = sanitizeInput(email);
    const cleanPassword = password;

    const requiredError = validateRequired(
        {
            username: cleanUsername,
            email: cleanEmail,
            password: cleanPassword
        },
        ['username', 'email', 'password']
    );

    if (requiredError) {
        return res.status(400).json({
            message: requiredError
        });
    }

    const emailError = validateEmail(cleanEmail);

    if (emailError) {
        return res.status(400).json({
            message: emailError
        });
    }

    const passwordError = validatePassword(cleanPassword);

    if (passwordError) {
        return res.status(400).json({
            message: passwordError
        });
    }

    try {
        const hashedPassword = await bcrypt.hash(cleanPassword, 12);

        const query = 'INSERT INTO USERS (USERNAME, EMAIL, PASSWORD, ROLE) VALUES (?, ?, ?, ?)';

        const [result] = await db.query(query, [
            cleanUsername,
            cleanEmail,
            hashedPassword,
            'user'
        ]);

        const token = signToken(result.insertId, 'user');

        res.cookie('jwt', token, cookieOptions);

        return res.status(201).json({
            message: 'User registered successfully'
        });

    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({
                message: 'Email already exists'
            });
        }

        return res.status(500).json({
            message: 'Registration error'
        });
    }
};

const loginUser = async (req, res) => {
    const { email, password } = req.body;

    const cleanEmail = sanitizeInput(email);

    if (!cleanEmail || !password) {
        return res.status(400).json({
            message: 'Please provide both email and password.'
        });
    }

    const query = 'SELECT * FROM USERS WHERE EMAIL = ?';

    try {
        const [users] = await db.query(query, [
            cleanEmail
        ]);

        if (users.length === 0) {
            return res.status(401).json({
                message: 'Invalid email or password.'
            });
        }

        const user = users[0];

        const isMatch = await bcrypt.compare(
            password,
            user.PASSWORD
        );

        if (!isMatch) {
            return res.status(401).json({
                message: 'Invalid email or password.'
            });
        }

        const token = signToken(user.ID, user.ROLE);

        res.cookie('jwt', token, cookieOptions);

        return res.status(200).json({
            message: 'User logged in successfully',
            user: {
                id: user.ID,
                username: user.USERNAME,
                email: user.EMAIL,
                role: user.ROLE
            }
        });

    } catch (error) {
        return res.status(500).json({
            message: 'Login error'
        });
    }
};

const logoutUser = (req, res) => {
    res.clearCookie('jwt', cookieOptions);

    return res.status(200).json({
        message: 'User logged out successfully'
    });
}

module.exports = {
    registerUser,
    loginUser,
    logoutUser
};