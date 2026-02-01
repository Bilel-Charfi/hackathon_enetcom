const express = require('express');
const router = express.Router();
const prisma = require('../config/prisma');
const { authenticate, isStudent } = require('../middleware/auth');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

// Configuration Multer pour upload de fichiers
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = 'uploads/cvs';
    // Créer le dossier s'il n'existe pas
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    const ext = path.extname(file.originalname);
    cb(null, `cv-${req.user.student.id}-${uniqueSuffix}${ext}`);
  }
});

const fileFilter = (req, file, cb) => {
  const allowedTypes = ['.pdf', '.doc', '.docx'];
  const ext = path.extname(file.originalname).toLowerCase();
  
  if (allowedTypes.includes(ext)) {
    cb(null, true);
  } else {
    cb(new Error('Format de fichier non supporté. Utilisez PDF, DOC ou DOCX.'), false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 5 * 1024 * 1024 // 5MB max
  }
});

/**
 * @route   GET /api/cvs
 * @desc    Obtenir tous les CVs de l'étudiant connecté
 * @access  Private (Student)
 */
router.get('/', authenticate, isStudent, async (req, res, next) => {
  try {
    const cvs = await prisma.cV.findMany({
      where: { studentId: req.user.student.id },
      orderBy: { uploadedAt: 'desc' }
    });

    res.json({
      success: true,
      data: cvs
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   POST /api/cvs
 * @desc    Uploader un nouveau CV
 * @access  Private (Student)
 */
router.post('/', authenticate, isStudent, upload.single('cv'), async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'Aucun fichier fourni'
      });
    }

    const cv = await prisma.cV.create({
      data: {
        fileName: req.file.originalname,
        url: req.file.path,
        fileSize: req.file.size,
        studentId: req.user.student.id
      }
    });

    res.status(201).json({
      success: true,
      message: 'CV uploadé avec succès',
      data: cv
    });

  } catch (error) {
    // Supprimer le fichier en cas d'erreur
    if (req.file) {
      fs.unlinkSync(req.file.path);
    }
    next(error);
  }
});

/**
 * @route   GET /api/cvs/:id
 * @desc    Obtenir un CV par ID
 * @access  Private (Student owner)
 */
router.get('/:id', authenticate, isStudent, async (req, res, next) => {
  try {
    const { id } = req.params;

    const cv = await prisma.cV.findUnique({
      where: { id: parseInt(id) }
    });

    if (!cv) {
      return res.status(404).json({
        success: false,
        message: 'CV non trouvé'
      });
    }

    if (cv.studentId !== req.user.student.id) {
      return res.status(403).json({
        success: false,
        message: 'Accès non autorisé'
      });
    }

    res.json({
      success: true,
      data: cv
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   DELETE /api/cvs/:id
 * @desc    Supprimer un CV
 * @access  Private (Student owner)
 */
router.delete('/:id', authenticate, isStudent, async (req, res, next) => {
  try {
    const { id } = req.params;

    const cv = await prisma.cV.findUnique({
      where: { id: parseInt(id) }
    });

    if (!cv) {
      return res.status(404).json({
        success: false,
        message: 'CV non trouvé'
      });
    }

    if (cv.studentId !== req.user.student.id) {
      return res.status(403).json({
        success: false,
        message: 'Accès non autorisé'
      });
    }

    // Vérifier si le CV est utilisé dans des candidatures
    const applicationsCount = await prisma.application.count({
      where: { cvId: parseInt(id) }
    });

    if (applicationsCount > 0) {
      return res.status(400).json({
        success: false,
        message: `Ce CV est utilisé dans ${applicationsCount} candidature(s). Impossible de le supprimer.`
      });
    }

    // Supprimer le fichier physique
    if (fs.existsSync(cv.url)) {
      fs.unlinkSync(cv.url);
    }

    // Supprimer de la base de données
    await prisma.cV.delete({
      where: { id: parseInt(id) }
    });

    res.json({
      success: true,
      message: 'CV supprimé avec succès'
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   GET /api/cvs/:id/download
 * @desc    Télécharger un CV
 * @access  Private
 */
router.get('/:id/download', authenticate, async (req, res, next) => {
  try {
    const { id } = req.params;

    const cv = await prisma.cV.findUnique({
      where: { id: parseInt(id) },
      include: { student: true }
    });

    if (!cv) {
      return res.status(404).json({
        success: false,
        message: 'CV non trouvé'
      });
    }

    // Vérifier les permissions (propriétaire, admin, ou entreprise avec candidature)
    const isOwner = req.user.role === 'STUDENT' && req.user.student?.id === cv.studentId;
    const isAdminUser = req.user.role === 'ADMIN';
    
    let isCompanyWithAccess = false;
    if (req.user.role === 'COMPANY') {
      // Vérifier si l'entreprise a reçu une candidature avec ce CV
      const application = await prisma.application.findFirst({
        where: {
          cvId: parseInt(id),
          offer: { companyId: req.user.company.id }
        }
      });
      isCompanyWithAccess = !!application;
    }

    if (!isOwner && !isAdminUser && !isCompanyWithAccess) {
      return res.status(403).json({
        success: false,
        message: 'Accès non autorisé'
      });
    }

    if (!fs.existsSync(cv.url)) {
      return res.status(404).json({
        success: false,
        message: 'Fichier non trouvé'
      });
    }

    res.download(cv.url, cv.fileName);

  } catch (error) {
    next(error);
  }
});

module.exports = router;