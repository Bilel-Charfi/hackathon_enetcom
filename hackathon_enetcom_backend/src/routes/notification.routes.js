const express = require('express');
const router = express.Router();
const prisma = require('../config/prisma');
const { authenticate } = require('../middleware/auth');
const { paginate, paginatedResponse } = require('../utils/helpers');

/**
 * @route   GET /api/notifications
 * @desc    Obtenir les notifications de l'utilisateur
 * @access  Private
 */
router.get('/', authenticate, async (req, res, next) => {
  try {
    const { page = 1, limit = 20, unreadOnly } = req.query;
    const { take, skip } = paginate(page, limit);

    const where = { userId: req.user.id };
    if (unreadOnly === 'true') where.isRead = false;

    const [notifications, total, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take,
        skip
      }),
      prisma.notification.count({ where }),
      prisma.notification.count({
        where: { userId: req.user.id, isRead: false }
      })
    ]);

    res.json({
      success: true,
      unreadCount,
      ...paginatedResponse(notifications, total, page, limit)
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   PUT /api/notifications/:id/read
 * @desc    Marquer une notification comme lue
 * @access  Private
 */
router.put('/:id/read', authenticate, async (req, res, next) => {
  try {
    const { id } = req.params;

    await prisma.notification.updateMany({
      where: {
        id: parseInt(id),
        userId: req.user.id
      },
      data: { isRead: true }
    });

    res.json({
      success: true,
      message: 'Notification marquée comme lue'
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   PUT /api/notifications/read-all
 * @desc    Marquer toutes les notifications comme lues
 * @access  Private
 */
router.put('/read-all', authenticate, async (req, res, next) => {
  try {
    await prisma.notification.updateMany({
      where: { userId: req.user.id, isRead: false },
      data: { isRead: true }
    });

    res.json({
      success: true,
      message: 'Toutes les notifications marquées comme lues'
    });

  } catch (error) {
    next(error);
  }
});

module.exports = router;