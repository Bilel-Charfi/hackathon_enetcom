const express = require('express');
const router = express.Router();
const prisma = require('../config/prisma');
const { authenticate, isAdmin } = require('../middleware/auth');

/**
 * @route   GET /api/filieres
 * @desc    Obtenir toutes les filières
 * @access  Public
 */
router.get('/', async (req, res, next) => {
  try {
    const filieres = await prisma.filiere.findMany({
      include: {
        _count: { select: { students: true } }
      },
      orderBy: { designation: 'asc' }
    });

    res.json({
      success: true,
      data: filieres
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   POST /api/filieres
 * @desc    Créer une filière
 * @access  Private (Admin)
 */
router.post('/', authenticate, isAdmin, async (req, res, next) => {
  try {
    const { designation, description } = req.body;

    if (!designation) {
      return res.status(400).json({
        success: false,
        message: 'La désignation est requise'
      });
    }

    const filiere = await prisma.filiere.create({
      data: { designation, description }
    });

    res.status(201).json({
      success: true,
      message: 'Filière créée avec succès',
      data: filiere
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   PUT /api/filieres/:id
 * @desc    Modifier une filière
 * @access  Private (Admin)
 */
router.put('/:id', authenticate, isAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;
    const { designation, description } = req.body;

    const filiere = await prisma.filiere.update({
      where: { id: parseInt(id) },
      data: { designation, description }
    });

    res.json({
      success: true,
      message: 'Filière modifiée avec succès',
      data: filiere
    });

  } catch (error) {
    next(error);
  }
});

/**
 * @route   DELETE /api/filieres/:id
 * @desc    Supprimer une filière
 * @access  Private (Admin)
 */
router.delete('/:id', authenticate, isAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;

    await prisma.filiere.delete({
      where: { id: parseInt(id) }
    });

    res.json({
      success: true,
      message: 'Filière supprimée avec succès'
    });

  } catch (error) {
    next(error);
  }
});

module.exports = router;