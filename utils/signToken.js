const jwt = require('jsonwebtoken');

const signToken = (id) => {
  return jwt.sign({ id }, process.env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: Number(process.env.JWT_EXPIRES_IN)
  });
};

module.exports = signToken;
