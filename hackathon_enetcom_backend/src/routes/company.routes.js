const express = require('express');
const router = express.Router();
const prisma = require('../config/prisma');
const { authenticate, isCompany } = require('../middleware/auth');
const { paginate, paginatedResponse } = require('../utils/helpers');

// ============ SPECIFIC ROUTES FIRST ============

/**
 * @route   GET /api/companies/profile/me
 */
router.get('/profile/me', authenticate, isCompany, async (req, res, next) => {
  try {
    const company = await prisma.company.findUnique({
      where: { id: req.user.company.id },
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
        _count: {
          select: { offers: true }
        }
      }
    });

    if (!company) {
      return res.status(404).json({
        success: false,
        message: 'Profil entreprise non trouvé'
      });
    }

    const applicationStats = await prisma.application.groupBy({
      by: ['status'],
      where: {
        offer: { companyId: req.user.company.id }
      },
      _count: { status: true }
    });

    res.json({
      success: true,
      data: {
        ...company,
        applicationStats: applicationStats.reduce((acc, item) => {
          acc[item.status] = item._count.status;
          return acc;
        }, {})
      }
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   GET /api/companies/dashboard/stats
 */
router.get('/dashboard/stats', authenticate, isCompany, async (req, res, next) => {
  try {
    const companyId = req.user.company.id;

    const [
      totalOffers,
      publishedOffers,
      totalApplications,
      pendingApplications,
      recentApplications
    ] = await Promise.all([
      prisma.offer.count({ where: { companyId } }),
      prisma.offer.count({ where: { companyId, status: 'PUBLISHED' } }),
      prisma.application.count({
        where: { offer: { companyId } }
      }),
      prisma.application.count({
        where: { offer: { companyId }, status: 'PENDING' }
      }),
      prisma.application.findMany({
        where: { offer: { companyId } },
        include: {
          student: {
            include: {
              user: {
                select: { firstName: true, lastName: true }
              }
            }
          },
          offer: { select: { title: true } }
        },
        orderBy: { appliedAt: 'desc' },
        take: 5
      })
    ]);

    const applicationsByStatus = await prisma.application.groupBy({
      by: ['status'],
      where: { offer: { companyId } },
      _count: { status: true }
    });

    res.json({
      success: true,
      data: {
        offers: {
          total: totalOffers,
          published: publishedOffers
        },
        applications: {
          total: totalApplications,
          pending: pendingApplications,
          byStatus: applicationsByStatus.reduce((acc, item) => {
            acc[item.status] = item._count.status;
            return acc;
          }, {})
        },
        recentApplications
      }
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   PUT /api/companies/profile
 */
router.put('/profile', authenticate, isCompany, async (req, res, next) => {
  try {
    const { firstName, lastName, phone, name, description, website, address, logo } = req.body;

    const result = await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: req.user.id },
        data: { firstName, lastName, phone }
      });

      const company = await tx.company.update({
        where: { id: req.user.company.id },
        data: { name, description, website, address, logo },
        include: {
          user: {
            select: { email: true, firstName: true, lastName: true, phone: true }
          }
        }
      });

      return company;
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
 * @route   GET /api/companies/offers/my
 * @desc    Get current company's offers
 */
router.get('/offers/my', authenticate, isCompany, async (req, res, next) => {
  try {
    const { page = 1, limit = 20, status } = req.query;
    const { take, skip } = paginate(page, limit);
    const companyId = req.user.company.id;

    const where = { companyId };
    if (status) where.status = status;

    const [offers, total] = await Promise.all([
      prisma.offer.findMany({
        where,
        include: {
          _count: { select: { applications: true } }
        },
        orderBy: { createdAt: 'desc' },
        take,
        skip
      }),
      prisma.offer.count({ where })
    ]);

    // Get pending applications count for each offer
    const offersWithStats = await Promise.all(
      offers.map(async (offer) => {
        const pendingCount = await prisma.application.count({
          where: { offerId: offer.id, status: 'PENDING' }
        });
        return { ...offer, pendingApplications: pendingCount };
      })
    );

    res.json({
      success: true,
      ...paginatedResponse(offersWithStats, total, page, limit)
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   POST /api/companies/offers
 * @desc    Create a new offer
 */
router.post('/offers', authenticate, isCompany, async (req, res, next) => {
  try {
     console.log('Content-Type:', req.headers['content-type']);
    console.log('Body:', req.body);
    console.log('Body type:', typeof req.body);
    const { title, description, type, requirements, location, deadline, startDate, salary, numberOfPositions, status } = req.body;

    if (!title || !description || !type || !location || !deadline) {
      return res.status(400).json({
        success: false,
        message: 'Titre, description, type, localisation et date limite sont requis'
      });
    }

    const offer = await prisma.offer.create({
      data: {
        title,
        description,
        type,
        requirements: Array.isArray(requirements) ? requirements.join(',') : requirements,
        location,
        deadline: new Date(deadline),
        startDate: startDate ? new Date(startDate) : null,
        salary: salary ? parseFloat(salary) : null,
        numberOfPositions: numberOfPositions || 1,
        status: status || 'DRAFT',
        companyId: req.user.company.id
      }
    });

    res.status(201).json({
      success: true,
      message: 'Offre créée avec succès',
      data: offer
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   GET /api/companies/offers/:id
 * @desc    Get a specific offer (company's own)
 */
router.get('/offers/:id', authenticate, isCompany, async (req, res, next) => {
  try {
    const { id } = req.params;

    const offer = await prisma.offer.findFirst({
      where: {
        id: parseInt(id),
        companyId: req.user.company.id
      },
      include: {
        _count: { select: { applications: true } }
      }
    });

    if (!offer) {
      return res.status(404).json({
        success: false,
        message: 'Offre non trouvée'
      });
    }

    res.json({
      success: true,
      data: offer
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   PUT /api/companies/offers/:id
 * @desc    Update an offer
 */
router.put('/offers/:id', authenticate, isCompany, async (req, res, next) => {
  try {
    const { id } = req.params;
    const { title, description, type, requirements, location, deadline, startDate, salary, numberOfPositions, status } = req.body;

    const existingOffer = await prisma.offer.findFirst({
      where: { id: parseInt(id), companyId: req.user.company.id }
    });

    if (!existingOffer) {
      return res.status(404).json({
        success: false,
        message: 'Offre non trouvée'
      });
    }

    const offer = await prisma.offer.update({
      where: { id: parseInt(id) },
      data: {
        title,
        description,
        type,
        requirements: Array.isArray(requirements) ? requirements.join(',') : requirements,
        location,
        deadline: deadline ? new Date(deadline) : undefined,
        startDate: startDate ? new Date(startDate) : null,
        salary: salary ? parseFloat(salary) : null,
        numberOfPositions,
        status
      }
    });

    res.json({
      success: true,
      message: 'Offre mise à jour avec succès',
      data: offer
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   DELETE /api/companies/offers/:id
 * @desc    Delete an offer
 */
router.delete('/offers/:id', authenticate, isCompany, async (req, res, next) => {
  try {
    const { id } = req.params;

    const offer = await prisma.offer.findFirst({
      where: { id: parseInt(id), companyId: req.user.company.id }
    });

    if (!offer) {
      return res.status(404).json({
        success: false,
        message: 'Offre non trouvée'
      });
    }

    await prisma.offer.delete({
      where: { id: parseInt(id) }
    });

    res.json({
      success: true,
      message: 'Offre supprimée avec succès'
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   PUT /api/companies/offers/:id/status
 * @desc    Toggle offer status
 */
router.put('/offers/:id/status', authenticate, isCompany, async (req, res, next) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    const offer = await prisma.offer.findFirst({
      where: { id: parseInt(id), companyId: req.user.company.id }
    });

    if (!offer) {
      return res.status(404).json({
        success: false,
        message: 'Offre non trouvée'
      });
    }

    const updatedOffer = await prisma.offer.update({
      where: { id: parseInt(id) },
      data: { status }
    });

    res.json({
      success: true,
      message: `Offre ${status === 'PUBLISHED' ? 'publiée' : 'mise en brouillon'}`,
      data: updatedOffer
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   GET /api/companies/applications
 * @desc    Get all applications for company's offers
 */
router.get('/applications', authenticate, isCompany, async (req, res, next) => {
  try {
    const { page = 1, limit = 20, status, offerId } = req.query;
    const { take, skip } = paginate(page, limit);
    const companyId = req.user.company.id;

    const where = { offer: { companyId } };
    if (status) where.status = status;
    if (offerId) where.offerId = parseInt(offerId);

    const [applications, total] = await Promise.all([
      prisma.application.findMany({
        where,
        include: {
          student: {
            include: {
              user: {
                select: { firstName: true, lastName: true, email: true, phone: true }
              },
              filiere: { select: { designation: true } },
              cvs: { orderBy: { uploadedAt: 'desc' }, take: 1 }
            }
          },
          offer: { select: { id: true, title: true, type: true } }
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
 * @route   PUT /api/companies/applications/:id/status
 * @desc    Update application status
 */
router.put('/applications/:id/status', authenticate, isCompany, async (req, res, next) => {
  try {
    const { id } = req.params;
    const { status, feedback } = req.body;

    const application = await prisma.application.findFirst({
      where: {
        id: parseInt(id),
        offer: { companyId: req.user.company.id }
      },
      include: { student: { include: { user: true } }, offer: true }
    });

    if (!application) {
      return res.status(404).json({
        success: false,
        message: 'Candidature non trouvée'
      });
    }

    const updated = await prisma.application.update({
      where: { id: parseInt(id) },
      data: { status, feedback, viewedAt: new Date() }
    });

    // Create notification for student
    await prisma.notification.create({
      data: {
        userId: application.student.user.id,
        title: status === 'ACCEPTED' ? 'Candidature acceptée !' : 'Mise à jour de candidature',
        content: status === 'ACCEPTED'
          ? `Votre candidature pour "${application.offer.title}" a été acceptée !`
          : `Votre candidature pour "${application.offer.title}" a été ${status === 'REJECTED' ? 'refusée' : 'mise à jour'}.`,
        type: 'STATUS_CHANGE',
        link: '/student/applications'
      }
    });

    res.json({
      success: true,
      message: `Candidature ${status === 'ACCEPTED' ? 'acceptée' : status === 'REJECTED' ? 'refusée' : 'mise à jour'}`,
      data: updated
    });

  } catch (error) {
    next(error);
  }
});

// ============ PUBLIC ROUTES ============

router.get('/', async (req, res, next) => {
  try {
    const { page = 1, limit = 10, search } = req.query;
    const { take, skip } = paginate(page, limit);

    const where = { isVerified: true };
    if (search) {
      where.OR = [
        { name: { contains: search } },
        { description: { contains: search } }
      ];
    }

    const [companies, total] = await Promise.all([
      prisma.company.findMany({
        where,
        select: {
          id: true,
          name: true,
          logo: true,
          description: true,
          website: true,
          address: true,
          _count: { select: { offers: { where: { status: 'PUBLISHED' } } } }
        },
        orderBy: { name: 'asc' },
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

router.get('/:id', async (req, res, next) => {
  try {
    const { id } = req.params;

    if (isNaN(parseInt(id))) {
      return res.status(400).json({ success: false, message: 'ID invalide' });
    }

    const company = await prisma.company.findUnique({
      where: { id: parseInt(id) },
      select: {
        id: true,
        name: true,
        logo: true,
        description: true,
        website: true,
        address: true,
        isVerified: true,
        offers: {
          where: { status: 'PUBLISHED' },
          select: { id: true, title: true, type: true, location: true, deadline: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
          take: 10
        },
        _count: { select: { offers: { where: { status: 'PUBLISHED' } } } }
      }
    });

    if (!company) {
      return res.status(404).json({ success: false, message: 'Entreprise non trouvée' });
    }

    res.json({ success: true, data: company });

  } catch (error) {
    next(error);
  }
});

module.exports = router;