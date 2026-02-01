const express = require('express');
const router = express.Router();
const prisma = require('../config/prisma');
const { authenticate, isStudent, isCompany, isAdmin } = require('../middleware/auth');
const { paginate, paginatedResponse } = require('../utils/helpers');

/**
 * @route   POST /api/applications
 * @desc    Postuler à une offre
 * @access  Private (Student)
 */
router.post('/', authenticate, isStudent, async (req, res, next) => {
  try {
    const { offerId, coverLetter, cvId } = req.body;

    if (!offerId) {
      return res.status(400).json({
        success: false,
        message: 'L\'ID de l\'offre est requis'
      });
    }

    const offer = await prisma.offer.findUnique({
      where: { id: parseInt(offerId) },
      include: { company: true }
    });

    if (!offer) {
      return res.status(404).json({
        success: false,
        message: 'Offre non trouvée'
      });
    }

    if (offer.status !== 'PUBLISHED') {
      return res.status(400).json({
        success: false,
        message: 'Cette offre n\'est plus disponible'
      });
    }

    if (new Date(offer.deadline) < new Date()) {
      return res.status(400).json({
        success: false,
        message: 'La date limite de candidature est dépassée'
      });
    }

    // Vérifier si l'étudiant a déjà postulé
    const existingApplication = await prisma.application.findUnique({
      where: {
        unique_application: {
          studentId: req.user.student.id,
          offerId: parseInt(offerId)
        }
      }
    });

    if (existingApplication) {
      return res.status(409).json({
        success: false,
        message: 'Vous avez déjà postulé à cette offre'
      });
    }

    // Créer la candidature
    const application = await prisma.application.create({
      data: {
        studentId: req.user.student.id,
        offerId: parseInt(offerId),
        coverLetter,
        cvId: cvId ? parseInt(cvId) : null,
        status: 'PENDING'
      },
      include: {
        offer: {
          include: {
            company: {
              select: { id: true, name: true, logo: true }
            }
          }
        },
        cv: true
      }
    });

    // Créer une notification pour l'entreprise
    await prisma.notification.create({
      data: {
        userId: offer.company.userId,
        title: 'Nouvelle candidature',
        content: `${req.user.firstName} ${req.user.lastName} a postulé à votre offre "${offer.title}"`,
        type: 'APPLICATION_RECEIVED',
        link: `/company/applications/${application.id}`
      }
    });

    res.status(201).json({
      success: true,
      message: 'Candidature envoyée avec succès',
      data: application
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   GET /api/applications/my-applications
 * @desc    Obtenir les candidatures de l'étudiant connecté
 * @access  Private (Student)
 */
router.get('/my-applications', authenticate, isStudent, async (req, res, next) => {
  try {
    const { page = 1, limit = 10, status } = req.query;
    const { take, skip } = paginate(page, limit);

    const where = { studentId: req.user.student.id };
    if (status) where.status = status;

    const [applications, total] = await Promise.all([
      prisma.application.findMany({
        where,
        include: {
          offer: {
            include: {
              company: {
                select: { id: true, name: true, logo: true }
              }
            }
          },
          cv: true
        },
        orderBy: { appliedAt: 'desc' },
        take,
        skip
      }),
      prisma.application.count({ where })
    ]);

    res.json({
      success: true,
      ...paginatedResponse(applications, total, page, limit)
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   GET /api/applications/offer/:offerId
 * @desc    Obtenir les candidatures pour une offre (Company)
 * @access  Private (Company)
 */
router.get('/offer/:offerId', authenticate, isCompany, async (req, res, next) => {
  try {
    const { offerId } = req.params;
    const { page = 1, limit = 10, status } = req.query;
    const { take, skip } = paginate(page, limit);

    // Vérifier que l'offre appartient à l'entreprise
    const offer = await prisma.offer.findUnique({
      where: { id: parseInt(offerId) }
    });

    if (!offer || offer.companyId !== req.user.company.id) {
      return res.status(403).json({
        success: false,
        message: 'Accès non autorisé à cette offre'
      });
    }

    const where = { offerId: parseInt(offerId) };
    if (status) where.status = status;

    const [applications, total] = await Promise.all([
      prisma.application.findMany({
        where,
        include: {
          student: {
            include: {
              user: {
                select: {
                  id: true,
                  firstName: true,
                  lastName: true,
                  email: true,
                  phone: true
                }
              },
              filiere: true
            }
          },
          cv: true
        },
        orderBy: { appliedAt: 'desc' },
        take,
        skip
      }),
      prisma.application.count({ where })
    ]);

    res.json({
      success: true,
      ...paginatedResponse(applications, total, page, limit)
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   PUT /api/applications/:id/status
 * @desc    Mettre à jour le statut d'une candidature
 * @access  Private (Company)
 */
router.put('/:id/status', authenticate, isCompany, async (req, res, next) => {
  try {
    const { id } = req.params;
    const { status, feedback } = req.body;

    if (!status || !['ACCEPTED', 'REJECTED', 'PENDING'].includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Statut invalide. Utilisez: ACCEPTED, REJECTED ou PENDING'
      });
    }

    // Récupérer la candidature avec l'offre
    const application = await prisma.application.findUnique({
      where: { id: parseInt(id) },
      include: {
        offer: true,
        student: {
          include: { user: true }
        }
      }
    });

    if (!application) {
      return res.status(404).json({
        success: false,
        message: 'Candidature non trouvée'
      });
    }

    // Vérifier que l'offre appartient à l'entreprise
    if (application.offer.companyId !== req.user.company.id) {
      return res.status(403).json({
        success: false,
        message: 'Vous n\'êtes pas autorisé à modifier cette candidature'
      });
    }

    // Mettre à jour la candidature
    const updatedApplication = await prisma.application.update({
      where: { id: parseInt(id) },
      data: {
        status,
        feedback,
        viewedAt: application.viewedAt || new Date()
      }
    });

    // Notifier l'étudiant
    const statusMessages = {
      ACCEPTED: 'a été acceptée',
      REJECTED: 'a été refusée',
      PENDING: 'est en attente'
    };

    await prisma.notification.create({
      data: {
        userId: application.student.user.id,
        title: 'Mise à jour de votre candidature',
        content: `Votre candidature pour "${application.offer.title}" ${statusMessages[status]}`,
        type: 'STATUS_CHANGE',
        link: `/student/applications/${application.id}`
      }
    });

    res.json({
      success: true,
      message: 'Statut de la candidature mis à jour',
      data: updatedApplication
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   DELETE /api/applications/:id
 * @desc    Retirer une candidature (Student)
 * @access  Private (Student)
 */
router.delete('/:id', authenticate, isStudent, async (req, res, next) => {
  try {
    const { id } = req.params;

    const application = await prisma.application.findUnique({
      where: { id: parseInt(id) }
    });

    if (!application) {
      return res.status(404).json({
        success: false,
        message: 'Candidature non trouvée'
      });
    }

    if (application.studentId !== req.user.student.id) {
      return res.status(403).json({
        success: false,
        message: 'Vous n\'êtes pas autorisé à supprimer cette candidature'
      });
    }

    if (application.status !== 'PENDING') {
      return res.status(400).json({
        success: false,
        message: 'Vous ne pouvez retirer qu\'une candidature en attente'
      });
    }

    await prisma.application.update({
      where: { id: parseInt(id) },
      data: { status: 'WITHDRAWN' }
    });

    res.json({
      success: true,
      message: 'Candidature retirée avec succès'
    });

  } catch (error) {
    next(error);
  }
});

module.exports = router;