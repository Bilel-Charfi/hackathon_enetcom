const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs'); // <-- Use bcryptjs, NOT bcrypt

// Générer un token d'accès
const generateAccessToken = (userId, role) => {
  return jwt.sign(
    { userId, role },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '1d' }
  );
};

// Générer un refresh token
const generateRefreshToken = (userId) => {
  return jwt.sign(
    { userId },
    process.env.JWT_REFRESH_SECRET,
    { expiresIn: '7d' }
  );
};

// Hasher un mot de passe
const hashPassword = async (password) => {
  const salt = await bcrypt.genSalt(10); // <-- Use 10 to match existing hash
  return bcrypt.hash(password, salt);
};

// Comparer les mots de passe
const comparePassword = async (password, hashedPassword) => {
  return bcrypt.compare(password, hashedPassword);
};

// Générer un ID unique (ex: STU2024001)
const generateUniqueId = (prefix) => {
  const year = new Date().getFullYear();
  const random = Math.floor(Math.random() * 10000).toString().padStart(4, '0');
  return `${prefix}${year}${random}`;
};

// Pagination helper
const paginate = (page = 1, limit = 10) => {
  const take = Math.min(Math.max(parseInt(limit), 1), 100);
  const skip = (Math.max(parseInt(page), 1) - 1) * take;
  return { take, skip };
};

// Formater la réponse paginée
const paginatedResponse = (data, total, page, limit) => {
  const totalPages = Math.ceil(total / limit);
  return {
    data,
    pagination: {
      total,
      page: parseInt(page),
      limit: parseInt(limit),
      totalPages,
      hasNext: page < totalPages,
      hasPrev: page > 1
    }
  };
};

module.exports = {
  generateAccessToken,
  generateRefreshToken,
  hashPassword,
  comparePassword,
  generateUniqueId,
  paginate,
  paginatedResponse
};