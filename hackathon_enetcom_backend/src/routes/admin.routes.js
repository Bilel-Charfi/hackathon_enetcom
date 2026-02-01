const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const prisma = require('../config/prisma');
const { authenticate, isAdmin } = require('../middleware/auth');
const { paginate, paginatedResponse, hashPassword } = require('../utils/helpers');
const { sendEmail } = require('../utils/mailer'); // You'll need to create this

// Generate random password
const generatePassword = () => {
  return crypto.randomBytes(8).toString('hex'); // 16 characters
};

/**
 * @route   GET /api/admin/statistics
 * @desc    Obtenir les statistiques globales
 * @access  Private (Admin)
 */
router.get('/statistics', authenticate, isAdmin, async (req, res, next) => {
  try {
    const [
      totalStudents,
      totalCompanies,
      verifiedCompanies,
      totalOffers,
      publishedOffers,
      totalApplications,
      applicationsByStatus
    ] = await Promise.all([
      prisma.student.count(),
      prisma.company.count(),
      prisma.company.count({ where: { isVerified: true } }),
      prisma.offer.count(),
      prisma.offer.count({ where: { status: 'PUBLISHED' } }),
      prisma.application.count(),
      prisma.application.groupBy({
        by: ['status'],
        _count: { status: true }
      })
    ]);

    const offersByType = await prisma.offer.groupBy({
      by: ['type'],
      _count: { type: true }
    });

    const lastWeek = new Date();
    lastWeek.setDate(lastWeek.getDate() - 7);
    
    const recentApplications = await prisma.application.count({
      where: { appliedAt: { gte: lastWeek } }
    });

    res.json({
      success: true,
      data: {
        users: {
          totalStudents,
          totalCompanies,
          verifiedCompanies,
          unverifiedCompanies: totalCompanies - verifiedCompanies
        },
        offers: {
          total: totalOffers,
          published: publishedOffers,
          byType: offersByType.reduce((acc, item) => {
            acc[item.type] = item._count.type;
            return acc;
          }, {})
        },
        applications: {
          total: totalApplications,
          recentWeek: recentApplications,
          byStatus: applicationsByStatus.reduce((acc, item) => {
            acc[item.status] = item._count.status;
            return acc;
          }, {})
        }
      }
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   GET /api/admin/users
 * @desc    Obtenir tous les utilisateurs
 * @access  Private (Admin)
 */
router.get('/users', authenticate, isAdmin, async (req, res, next) => {
  try {
    const { page = 1, limit = 10, role, search, isActive } = req.query;
    const { take, skip } = paginate(page, limit);

    const where = {};
    if (role) where.role = role;
    if (isActive !== undefined) where.isActive = isActive === 'true';
    if (search) {
      where.OR = [
        { email: { contains: search } },
        { firstName: { contains: search } },
        { lastName: { contains: search } }
      ];
    }

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          phone: true,
          role: true,
          isActive: true,
          createdAt: true,
          student: { 
            select: { 
              id: true, 
              studentId: true, 
              level: true,
              filiere: { select: { id: true, designation: true } }
            } 
          },
          company: { select: { id: true, name: true, isVerified: true } }
        },
        orderBy: { createdAt: 'desc' },
        take,
        skip
      }),
      prisma.user.count({ where })
    ]);

    res.json({
      success: true,
      ...paginatedResponse(users, total, page, limit)
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   POST /api/admin/users/student
 * @desc    Créer un étudiant (Admin) - Auto-generate password
 * @access  Private (Admin)
 */
router.post('/users/student', authenticate, isAdmin, async (req, res, next) => {
  try {
    const { email, firstName, lastName, phone, level, filiereId } = req.body;

    if (!email || !firstName || !lastName) {
      return res.status(400).json({
        success: false,
        message: 'Email, prénom et nom sont requis'
      });
    }

    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: 'Un compte avec cet email existe déjà'
      });
    }

    // Generate random password
    const plainPassword = generatePassword();
    const hashedPassword = await hashPassword(plainPassword);

    const user = await prisma.user.create({
      data: {
        email,
        password: hashedPassword,
        firstName,
        lastName,
        phone,
        role: 'STUDENT',
        student: {
          create: {
            studentId: `STU${Date.now()}`,
            level: level || 'L1',
            filiereId: filiereId ? parseInt(filiereId) : null
          }
        }
      },
      include: {
        student: { include: { filiere: true } }
      }
    });

    // Send email with credentials
    try {
      await sendEmail({
        to: email,
        subject: 'Votre compte Forum ENET\'COM a été créé',
        html: `
          <h2>Bienvenue sur Forum ENET'COM !</h2>
          <p>Bonjour ${firstName} ${lastName},</p>
          <p>Votre compte étudiant a été créé par l'administrateur.</p>
          <p><strong>Vos identifiants de connexion :</strong></p>
          <ul>
            <li><strong>Email :</strong> ${email}</li>
            <li><strong>Mot de passe :</strong> ${plainPassword}</li>
          </ul>
          <p>Nous vous recommandons de changer votre mot de passe après votre première connexion.</p>
          <p>Cordialement,<br>L'équipe Forum ENET'COM</p>
        `
      });
    } catch (emailError) {
      console.error('Error sending email:', emailError);
      // Don't fail the request if email fails
    }

    const { password: _, ...userWithoutPassword } = user;

    res.status(201).json({
      success: true,
      message: 'Étudiant créé avec succès. Un email avec les identifiants a été envoyé.',
      data: userWithoutPassword
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   PUT /api/admin/users/:id
 * @desc    Modifier un utilisateur (Admin)
 * @access  Private (Admin)
 */
router.put('/users/:id', authenticate, isAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;
    const { firstName, lastName, phone, email, level, filiereId } = req.body;

    const user = await prisma.user.findUnique({
      where: { id: parseInt(id) },
      include: { student: true, company: true }
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'Utilisateur non trouvé'
      });
    }

    const result = await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: parseInt(id) },
        data: { firstName, lastName, phone, email }
      });

      if (user.student) {
        await tx.student.update({
          where: { id: user.student.id },
          data: {
            level,
            filiereId: filiereId ? parseInt(filiereId) : null
          }
        });
      }

      return tx.user.findUnique({
        where: { id: parseInt(id) },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          phone: true,
          role: true,
          isActive: true,
          student: { 
            include: { filiere: true } 
          }
        }
      });
    });

    res.json({
      success: true,
      message: 'Utilisateur modifié avec succès',
      data: result
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   DELETE /api/admin/users/:id
 * @desc    Supprimer un utilisateur (Admin)
 * @access  Private (Admin)
 */
router.delete('/users/:id', authenticate, isAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;

    const user = await prisma.user.findUnique({
      where: { id: parseInt(id) }
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'Utilisateur non trouvé'
      });
    }

    if (user.role === 'ADMIN') {
      return res.status(400).json({
        success: false,
        message: 'Impossible de supprimer un administrateur'
      });
    }

    await prisma.user.delete({
      where: { id: parseInt(id) }
    });

    res.json({
      success: true,
      message: 'Utilisateur supprimé avec succès'
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   PUT /api/admin/users/:id/toggle-active
 * @desc    Activer/Désactiver un utilisateur
 * @access  Private (Admin)
 */
router.put('/users/:id/toggle-active', authenticate, isAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;

    const user = await prisma.user.findUnique({
      where: { id: parseInt(id) }
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'Utilisateur non trouvé'
      });
    }

    if (user.role === 'ADMIN') {
      return res.status(400).json({
        success: false,
        message: 'Impossible de désactiver un administrateur'
      });
    }

    const updatedUser = await prisma.user.update({
      where: { id: parseInt(id) },
      data: { isActive: !user.isActive },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        isActive: true
      }
    });

    res.json({
      success: true,
      message: `Utilisateur ${updatedUser.isActive ? 'activé' : 'désactivé'} avec succès`,
      data: updatedUser
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   GET /api/admin/companies
 * @desc    Obtenir toutes les entreprises
 * @access  Private (Admin)
 */
router.get('/companies', authenticate, isAdmin, async (req, res, next) => {
  try {
    const { page = 1, limit = 10, isVerified, search } = req.query;
    const { take, skip } = paginate(page, limit);

    const where = {};
    if (isVerified !== undefined) where.isVerified = isVerified === 'true';
    if (search) {
      where.OR = [
        { name: { contains: search } },
        { description: { contains: search } }
      ];
    }

    const [companies, total] = await Promise.all([
      prisma.company.findMany({
        where,
        include: {
          user: {
            select: { id: true, email: true, phone: true, isActive: true, firstName: true, lastName: true }
          },
          _count: { select: { offers: true } }
        },
        orderBy: { user: { createdAt: 'desc' } },
        take,
        skip
      }),
      prisma.company.count({ where })
    ]);

    res.json({
      success: true,
      ...paginatedResponse(companies, total, page, limit)
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   POST /api/admin/companies
 * @desc    Créer une entreprise (Admin) - Auto-generate password
 * @access  Private (Admin)
 */
router.post('/companies', authenticate, isAdmin, async (req, res, next) => {
  try {
    const { email, firstName, lastName, phone, name, address, website, description } = req.body;

    if (!email || !firstName || !lastName || !name) {
      return res.status(400).json({
        success: false,
        message: 'Email, prénom, nom et nom d\'entreprise sont requis'
      });
    }

    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: 'Un compte avec cet email existe déjà'
      });
    }

    // Generate random password
    const plainPassword = generatePassword();
    const hashedPassword = await hashPassword(plainPassword);

    const user = await prisma.user.create({
      data: {
        email,
        password: hashedPassword,
        firstName,
        lastName,
        phone,
        role: 'COMPANY',
        company: {
          create: {
            companyId: `CMP${Date.now()}`,
            name,
            address,
            website,
            description,
            isVerified: true
          }
        }
      },
      include: {
        company: true
      }
    });

    // Send email with credentials
    try {
      await sendEmail({
        to: email,
        subject: 'Votre compte entreprise Forum ENET\'COM a été créé',
        html: `
          <h2>Bienvenue sur Forum ENET'COM !</h2>
          <p>Bonjour ${firstName} ${lastName},</p>
          <p>Votre compte entreprise <strong>${name}</strong> a été créé et vérifié par l'administrateur.</p>
          <p><strong>Vos identifiants de connexion :</strong></p>
          <ul>
            <li><strong>Email :</strong> ${email}</li>
            <li><strong>Mot de passe :</strong> ${plainPassword}</li>
          </ul>
          <p>Vous pouvez dès maintenant publier des offres de stage et d'emploi.</p>
          <p>Nous vous recommandons de changer votre mot de passe après votre première connexion.</p>
          <p>Cordialement,<br>L'équipe Forum ENET'COM</p>
        `
      });
    } catch (emailError) {
      console.error('Error sending email:', emailError);
    }

    const { password: _, ...userWithoutPassword } = user;

    res.status(201).json({
      success: true,
      message: 'Entreprise créée avec succès. Un email avec les identifiants a été envoyé.',
      data: userWithoutPassword
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   PUT /api/admin/companies/:id
 * @desc    Modifier une entreprise (Admin)
 * @access  Private (Admin)
 */
router.put('/companies/:id', authenticate, isAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;
    const { name, address, website, description, phone, firstName, lastName } = req.body;

    const company = await prisma.company.findUnique({
      where: { id: parseInt(id) },
      include: { user: true }
    });

    if (!company) {
      return res.status(404).json({
        success: false,
        message: 'Entreprise non trouvée'
      });
    }

    const result = await prisma.$transaction(async (tx) => {
      if (firstName || lastName || phone) {
        await tx.user.update({
          where: { id: company.userId },
          data: { firstName, lastName, phone }
        });
      }

      return tx.company.update({
        where: { id: parseInt(id) },
        data: { name, address, website, description },
        include: {
          user: {
            select: { id: true, email: true, phone: true, firstName: true, lastName: true }
          },
          _count: { select: { offers: true } }
        }
      });
    });

    res.json({
      success: true,
      message: 'Entreprise modifiée avec succès',
      data: result
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   PUT /api/admin/companies/:id/verify
 */
router.put('/companies/:id/verify', authenticate, isAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;
    const { isVerified } = req.body;

    const company = await prisma.company.update({
      where: { id: parseInt(id) },
      data: { isVerified: isVerified !== undefined ? isVerified : true },
      include: {
        user: { select: { id: true, email: true } }
      }
    });

    await prisma.notification.create({
      data: {
        userId: company.user.id,
        title: company.isVerified ? 'Compte vérifié' : 'Vérification retirée',
        content: company.isVerified 
          ? 'Votre entreprise a été vérifiée. Vous pouvez maintenant publier des offres.'
          : 'La vérification de votre entreprise a été retirée.',
        type: 'SYSTEM_ALERT'
      }
    });

    res.json({
      success: true,
      message: `Entreprise ${company.isVerified ? 'vérifiée' : 'non vérifiée'}`,
      data: company
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   DELETE /api/admin/companies/:id
 */
router.delete('/companies/:id', authenticate, isAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;

    const company = await prisma.company.findUnique({
      where: { id: parseInt(id) }
    });

    if (!company) {
      return res.status(404).json({
        success: false,
        message: 'Entreprise non trouvée'
      });
    }

    await prisma.user.delete({
      where: { id: company.userId }
    });

    res.json({
      success: true,
      message: 'Entreprise supprimée avec succès'
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   GET /api/admin/applications
 */
router.get('/applications', authenticate, isAdmin, async (req, res, next) => {
  try {
    const { page = 1, limit = 10, status, offerId } = req.query;
    const { take, skip } = paginate(page, limit);

    const where = {};
    if (status) where.status = status;
    if (offerId) where.offerId = parseInt(offerId);

    const [applications, total] = await Promise.all([
      prisma.application.findMany({
        where,
        include: {
          student: {
            include: {
              user: {
                select: { firstName: true, lastName: true, email: true }
              }
            }
          },
          offer: {
            include: {
              company: { select: { name: true } }
            }
          }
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
 * @route   GET /api/admin/offers
 */
router.get('/offers', authenticate, isAdmin, async (req, res, next) => {
  try {
    const { page = 1, limit = 10, status, type, companyId } = req.query;
    const { take, skip } = paginate(page, limit);

    const where = {};
    if (status) where.status = status;
    if (type) where.type = type;
    if (companyId) where.companyId = parseInt(companyId);

    const [offers, total] = await Promise.all([
      prisma.offer.findMany({
        where,
        include: {
          company: { select: { id: true, name: true, isVerified: true } },
          _count: { select: { applications: true } }
        },
        orderBy: { createdAt: 'desc' },
        take,
        skip
      }),
      prisma.offer.count({ where })
    ]);

    res.json({
      success: true,
      ...paginatedResponse(offers, total, page, limit)
    });

  } catch (error) {
    next(error);
  }
});

module.exports = router;