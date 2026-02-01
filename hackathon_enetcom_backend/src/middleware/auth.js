const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');

const authenticate = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ 
        success: false, 
        message: 'Token d\'authentification requis' 
      });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    
    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      include: {
        student: true,
        company: true
      }
    });

    if (!user || !user.isActive) {
      return res.status(401).json({ 
        success: false, 
        message: 'Utilisateur non trouvé ou désactivé' 
      });
    }

    req.user = user;
    next();
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ 
        success: false, 
        message: 'Token expiré' 
      });
    }
    return res.status(401).json({ 
      success: false, 
      message: 'Token invalide' 
    });
  }
};

const isAdmin = (req, res, next) => {
  if (req.user?.role !== 'ADMIN') {
    return res.status(403).json({ 
      success: false, 
      message: 'Accès refusé. Droits administrateur requis.' 
    });
  }
  next();
};

const isStudent = (req, res, next) => {
  if (req.user?.role !== 'STUDENT') {
    return res.status(403).json({ 
      success: false, 
      message: 'Accès refusé. Réservé aux étudiants.' 
    });
  }
  next();
};

const isCompany = (req, res, next) => {
  if (req.user?.role !== 'COMPANY') {
    return res.status(403).json({ 
      success: false, 
      message: 'Accès refusé. Réservé aux entreprises.' 
    });
  }
  next();
};

const isStudentOrCompany = (req, res, next) => {
  if (req.user?.role !== 'STUDENT' && req.user?.role !== 'COMPANY') {
    return res.status(403).json({ 
      success: false, 
      message: 'Accès refusé.' 
    });
  }
  next();
};

module.exports = { 
  authenticate, 
  isAdmin, 
  isStudent, 
  isCompany,
  isStudentOrCompany 
};