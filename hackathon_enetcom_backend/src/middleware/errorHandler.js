const errorHandler = (err, req, res, next) => {
  console.error('Error:', err);

  // Erreur Prisma - Contrainte unique
  if (err.code === 'P2002') {
    const field = err.meta?.target?.[0] || 'field';
    return res.status(409).json({
      success: false,
      message: `Cette valeur de ${field} existe déjà.`
    });
  }

  // Erreur Prisma - Enregistrement non trouvé
  if (err.code === 'P2025') {
    return res.status(404).json({
      success: false,
      message: 'Enregistrement non trouvé.'
    });
  }

  // Erreur par défaut
  res.status(err.status || 500).json({
    success: false,
    message: err.message || 'Erreur interne du serveur'
  });
};

module.exports = errorHandler;