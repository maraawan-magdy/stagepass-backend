const sanitizeInput = (value) => {
    if (typeof value !== 'string') return '';
    return value.trim().toLowerCase();
};

const sanitizeText = (value) => {
    if (typeof value !== 'string') return '';
    return value.trim();
};

const isValidEmail = (email) => {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return typeof email === 'string' && emailRegex.test(email);
};

const isStrongPassword = (password) => {
    if (typeof password !== 'string') return false;

    const passRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[\W_]).{8,}$/;
    return passRegex.test(password);
};

const validateRequired = (fields, requiredKeys) => {
    for (const key of requiredKeys) {
        if (typeof fields[key] !== 'string' ||
            !fields[key].trim()) {
            return `${key} is required`;
        }
    }
    return null;
};

const validateName = (name) => {
    if (!name) return 'full_name is required';
    if (name.length > 100) return 'full_name must be 100 characters or fewer';
    return null;
};

const validateEmail = (email) => {
    if (!email) return 'Email is required';
    if (email.length > 150) return 'Email must be 150 characters or fewer';
    if (!isValidEmail(email)) return 'Invalid email format';
    return null;
};

const validatePassword = (password) => {
    if (!password) return 'Password is required';
    if (Buffer.byteLength(password) > 72) return 'Password must be 72 bytes or fewer';
    if (!isStrongPassword(password)) {
        return 'Password must have 8+ chars, upper, lower, number, and special char';
    }
    return null;
};

module.exports = {
    sanitizeInput,
    sanitizeText,
    isValidEmail,
    isStrongPassword,
    validateRequired,
    validateName,
    validateEmail,
    validatePassword
};
