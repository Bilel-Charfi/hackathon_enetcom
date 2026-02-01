const express = require('express');
const router = express.Router();
const prisma = require('../config/prisma');
const { authenticate, isCompany, isAdmin } = require('../middleware/auth');
const { paginate, paginatedResponse } = require('../utils/helpers');

/**
 * @route   GET /api/offers
 * @desc    Obtenir toutes les offres publiées (avec filtres)
 * @access  Public
 */
router.get('/', async (req, res, next) => {
  try {
    const { 
      page = 1, 
      limit = 10, 
      type, 
      location, 
      search,
      companyId,
      sortBy = 'createdAt',
      order = 'desc'
    } = req.query;

    const { take, skip } = paginate(page, limit);

    // Construire les filtres
    const where = {
      status: 'PUBLISHED',
      deadline: { gte: new Date() }
    };

    if (type) where.type = type;
    if (location) where.location = { contains: location };
    if (companyId) where.companyId = parseInt(companyId);
    if (search) {
      where.OR = [
        { title: { contains: search } },
        { description: { contains: search } },
        { requirements: { contains: search } }
      ];
    }

    const [offers, total] = await Promise.all([
      prisma.offer.findMany({
        where,
        include: {
          company: {
            select: {
              id: true,
              name: true,
              logo: true,
              isVerified: true
              // Removed: sector (doesn't exist in schema)
            }
          },
          _count: {
            select: { applications: true }
          }
        },
        orderBy: { [sortBy]: order },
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

/**
 * @route   GET /api/offers/:id
 * @desc    Obtenir une offre par ID
 * @access  Public
 */
router.get('/:id', async (req, res, next) => {
  try {
    const { id } = req.params;

    const offer = await prisma.offer.findUnique({
      where: { id: parseInt(id) },
      include: {
        company: {
          select: {
            id: true,
            name: true,
            logo: true,
            description: true,
            website: true,
            address: true,
            isVerified: true
            // Removed: sector (doesn't exist in schema)
          }
        },
        _count: {
          select: { applications: true }
        }
      }
    });

    if (!offer) {
      return res.status(404).json({
        success: false,
        message: 'Offre non trouvée'
      });
    }

    // Incrémenter le compteur de vues
    await prisma.offer.update({
      where: { id: parseInt(id) },
      data: { viewCount: { increment: 1 } }
    });

    res.json({
      success: true,
      data: offer
    });

  } catch (error) {
    next(error);
  }
});
router.post('/', authenticate, isCompany, async (req, res, next) => {
  try {
    const {
      title,
      description,
      type,
      requirements,
      location,
      startDate,
      deadline,
      salary,
      numberOfPositions,
      status = 'DRAFT'
    } = req.body;
    if (!title || !description || !type || !location || !deadline) {
      return res.status(400).json({
        success: false,
        message: 'Titre, description, type, localisation et date limite sont requis'
      });
    }

    // Vérifier que l'entreprise est vérifiée
    if (!req.user.company.isVerified) {
      return res.status(403).json({
        success: false,
        message: 'Votre entreprise doit être vérifiée pour publier des offres'
      });
    }

    const offer = await prisma.offer.create({
      data: {
        title,
        description,
        type,
        requirements,
        location,
        startDate: startDate ? new Date(startDate) : null,
        deadline: new Date(deadline),
        salary: salary ? parseFloat(salary) : null,
        numberOfPositions: numberOfPositions || 1,
        status,
        companyId: req.user.company.id
      },
      include: {
        company: {
          select: {
            id: true,
            name: true,
            logo: true
          }
        }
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
 * @route   PUT /api/offers/:id
 * @desc    Modifier une offre
 * @access  Private (Company owner)
 */
router.put('/:id', authenticate, isCompany, async (req, res, next) => {
  try {
    const { id } = req.params;
    const {
      title,
      description,
      type,
      requirements,
      location,
      startDate,
      deadline,
      salary,
      numberOfPositions,
      status
    } = req.body;

    // Vérifier que l'offre appartient à l'entreprise
    const existingOffer = await prisma.offer.findUnique({
      where: { id: parseInt(id) }
    });

    if (!existingOffer) {
      return res.status(404).json({
        success: false,
        message: 'Offre non trouvée'
      });
    }

    if (existingOffer.companyId !== req.user.company.id) {
      return res.status(403).json({
        success: false,
        message: 'Vous n\'êtes pas autorisé à modifier cette offre'
      });
    }

    const offer = await prisma.offer.update({
      where: { id: parseInt(id) },
      data: {
        title,
        description,
        type,
        requirements,
        location,
        startDate: startDate ? new Date(startDate) : undefined,
        deadline: deadline ? new Date(deadline) : undefined,
        salary: salary !== undefined ? parseFloat(salary) : undefined,
        numberOfPositions,
        status
      },
      include: {
        company: {
          select: {
            id: true,
            name: true,
            logo: true
          }
        }
      }
    });

    res.json({
      success: true,
      message: 'Offre modifiée avec succès',
      data: offer
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   DELETE /api/offers/:id
 * @desc    Supprimer une offre
 * @access  Private (Company owner or Admin)
 */
router.delete('/:id', authenticate, async (req, res, next) => {
  try {
    const { id } = req.params;

    const offer = await prisma.offer.findUnique({
      where: { id: parseInt(id) }
    });

    if (!offer) {
      return res.status(404).json({
        success: false,
        message: 'Offre non trouvée'
      });
    }

    // Vérifier les droits (propriétaire ou admin)
    const isOwner = req.user.role === 'COMPANY' && req.user.company?.id === offer.companyId;
    const isAdminUser = req.user.role === 'ADMIN';

    if (!isOwner && !isAdminUser) {
      return res.status(403).json({
        success: false,
        message: 'Vous n\'êtes pas autorisé à supprimer cette offre'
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
 * @route   GET /api/offers/company/my-offers
 * @desc    Obtenir les offres de l'entreprise connectée
 * @access  Private (Company)
 */
router.get('/company/my-offers', authenticate, isCompany, async (req, res, next) => {
  try {
    const { page = 1, limit = 10, status } = req.query;
    const { take, skip } = paginate(page, limit);

    const where = { companyId: req.user.company.id };
    if (status) where.status = status;

    const [offers, total] = await Promise.all([
      prisma.offer.findMany({
        where,
        include: {
          _count: {
            select: { applications: true }
          }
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