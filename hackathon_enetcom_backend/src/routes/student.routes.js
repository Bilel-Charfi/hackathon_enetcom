const express = require('express');
const router = express.Router();
const prisma = require('../config/prisma');
const { authenticate, isStudent } = require('../middleware/auth');
const { paginate, paginatedResponse } = require('../utils/helpers');

/**
 * @route   GET /api/students/profile
 * @desc    Obtenir le profil de l'étudiant connecté
 * @access  Private (Student)
 */
router.get('/profile', authenticate, isStudent, async (req, res, next) => {
  try {
    const student = await prisma.student.findUnique({
      where: { id: req.user.student.id },
      include: {
        user: {
          select: {
            email: true,
            firstName: true,
            lastName: true,
            phone: true,
            createdAt: true
          }
        },
        filiere: true,
        cvs: true,
        _count: { select: { applications: true } }
      }
    });

    res.json({
      success: true,
      data: student
    });
  } catch (error) {
    next(error);
  }
});

/**
 * @route   PUT /api/students/profile
 * @desc    Mettre à jour le profil étudiant
 * @access  Private (Student)
 */
router.put('/profile', authenticate, isStudent, async (req, res, next) => {
  try {
    const {
      firstName,
      lastName,
      phone,
      level,
      bio,
      linkedinUrl,
      githubUrl,
      portfolioUrl,
      filiereId,
      gender,
      dateOfBirth
    } = req.body;

    const result = await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: req.user.id },
        data: { firstName, lastName, phone }
      });

      const student = await tx.student.update({
        where: { id: req.user.student.id },
        data: {
          level,
          bio,
          linkedinUrl,
          githubUrl,
          portfolioUrl,
          filiereId: filiereId ? parseInt(filiereId) : undefined,
          gender,
          dateOfBirth: dateOfBirth ? new Date(dateOfBirth) : undefined
        },
        include: {
          user: {
            select: {
              email: true,
              firstName: true,
              lastName: true,
              phone: true
            }
          },
          filiere: true
        }
      });

      return student;
    });

    res.json({
      success: true,
      message: 'Profil mis à jour avec succès',
      data: result
    });
  } catch (error) {
    next(error);
  }
});

/**
 * @route   GET /api/students/dashboard/stats
 * @desc    Obtenir les statistiques du dashboard étudiant
 * @access  Private (Student)
 */
router.get('/dashboard/stats', authenticate, isStudent, async (req, res, next) => {
  try {
    const studentId = req.user.student.id;

    const [
      totalApplications,
      pendingApplications,
      acceptedApplications,
      rejectedApplications,
      recentApplications,
      availableOffers
    ] = await Promise.all([
      prisma.application.count({ where: { studentId } }),
      prisma.application.count({ where: { studentId, status: 'PENDING' } }),
      prisma.application.count({ where: { studentId, status: 'ACCEPTED' } }),
      prisma.application.count({ where: { studentId, status: 'REJECTED' } }),
      prisma.application.findMany({
        where: { studentId },
        include: {
          offer: {
            include: {
              company: { select: { name: true, logo: true } }
            }
          }
        },
        orderBy: { appliedAt: 'desc' },
        take: 5
      }),
      prisma.offer.count({
        where: {
          status: 'PUBLISHED',
          deadline: { gte: new Date() }
        }
      })
    ]);

    res.json({
      success: true,
      data: {
        applications: {
          total: totalApplications,
          pending: pendingApplications,
          accepted: acceptedApplications,
          rejected: rejectedApplications
        },
        availableOffers,
        recentApplications
      }
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;