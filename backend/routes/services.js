// backend/routes/services.js
const express = require('express');
const router = express.Router();
const db = require('../config/database'); // Connexion à la base SQLite

// ==================================================================
// GET - Récupérer tous les services (avec filtres optionnels)
// ==================================================================
router.get('/', async (req, res) => {
  try {
    const { category, is_active } = req.query; // Filtres via query params
    let query = 'SELECT * FROM services WHERE 1=1'; // Base de la requête
    const params = []; // Paramètres pour éviter les injections SQL

    // Filtre par catégorie
    if (category) {
      query += ' AND category = ?';
      params.push(category);
    }

    // Filtre par statut actif/inactif
    if (is_active !== undefined) {
      query += ' AND is_active = ?';
      params.push(is_active === 'true' ? 1 : 0);
    }

    // Tri par catégorie puis nom
    query += ' ORDER BY category, name';

    // Exécution sécurisée avec paramètres
    const services = await new Promise((resolve, reject) => {
      db.all(query, params, (err, rows) => {
        if (err) return reject(err);
        resolve(rows);
      });
    });

    res.json({
      success: true,
      data: services,
      count: services.length
    });
  } catch (error) {
    console.error('Erreur GET /services:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching services',
      error: error.message
    });
  }
});

// ==================================================================
// GET - Récupérer un service par ID
// ==================================================================
router.get('/:id', async (req, res) => {
  try {
    const service = await new Promise((resolve, reject) => {
      db.get('SELECT * FROM services WHERE id = ?', [req.params.id], (err, row) => {
        if (err) return reject(err);
        resolve(row);
      });
    });

    if (!service) {
      return res.status(404).json({
        success: false,
        message: 'Service not found'
      });
    }

    res.json({
      success: true,
      data: service
    });
  } catch (error) {
    console.error('Erreur GET /services/:id:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching service',
      error: error.message
    });
  }
});

// ==================================================================
// POST - Créer un nouveau service
// ==================================================================
router.post('/', async (req, res) => {
  try {
    const { name, description, price, category } = req.body;

    // Validation des champs obligatoires
    if (!name || !price) {
      return res.status(400).json({
        success: false,
        message: 'Name and price are required'
      });
    }

    // Insertion avec callback pour récupérer lastID
    const insertResult = await new Promise((resolve, reject) => {
      db.run(
        `INSERT INTO services (name, description, price, category, is_active)
         VALUES (?, ?, ?, ?, 1)`,
        [name, description || null, price, category || null],
        function (err) {
          if (err) return reject(err);
          resolve({ lastID: this.lastID }); // ID du nouvel enregistrement
        }
      );
    });

    // Récupérer le service créé avec toutes ses données
    const newService = await new Promise((resolve, reject) => {
      db.get('SELECT * FROM services WHERE id = ?', [insertResult.lastID], (err, row) => {
        if (err) return reject(err);
        resolve(row);
      });
    });

    res.status(201).json({
      success: true,
      message: 'Service created successfully',
      data: newService
    });
  } catch (error) {
    console.error('Erreur POST /services:', error);
    res.status(500).json({
      success: false,
      message: 'Error creating service',
      error: error.message
    });
  }
});

// ==================================================================
// PUT - Mettre à jour un service
// ==================================================================
router.put('/:id', async (req, res) => {
  try {
    const { name, description, price, category, is_active } = req.body;
    const updates = [];
    const params = [];

    // Construire dynamiquement les champs à mettre à jour
    if (name !== undefined) { updates.push('name = ?'); params.push(name); }
    if (description !== undefined) { updates.push('description = ?'); params.push(description); }
    if (price !== undefined) { updates.push('price = ?'); params.push(price); }
    if (category !== undefined) { updates.push('category = ?'); params.push(category); }
    if (is_active !== undefined) { updates.push('is_active = ?'); params.push(is_active ? 1 : 0); }

    // Aucun champ à mettre à jour
    if (updates.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No fields to update'
      });
    }

    // Ajouter la date de mise à jour + l'ID
    updates.push('updated_at = CURRENT_TIMESTAMP');
    params.push(req.params.id);

    // Exécuter la mise à jour
    const result = await new Promise((resolve, reject) => {
      db.run(
        `UPDATE services SET ${updates.join(', ')} WHERE id = ?`,
        params,
        function (err) {
          if (err) return reject(err);
          resolve({ changes: this.changes });
        }
      );
    });

    // Vérifier si une ligne a été modifiée
    if (result.changes === 0) {
      return res.status(404).json({
        success: false,
        message: 'Service not found'
      });
    }

    // Récupérer le service mis à jour
    const updatedService = await new Promise((resolve, reject) => {
      db.get('SELECT * FROM services WHERE id = ?', [req.params.id], (err, row) => {
        if (err) return reject(err);
        resolve(row);
      });
    });

    res.json({
      success: true,
      message: 'Service updated successfully',
      data: updatedService
    });
  } catch (error) {
    console.error('Erreur PUT /services/:id:', error);
    res.status(500).json({
      success: false,
      message: 'Error updating service',
      error: error.message
    });
  }
});

// ==================================================================
// DELETE - Supprimer un service
// ==================================================================
router.delete('/:id', async (req, res) => {
  try {
    const result = await new Promise((resolve, reject) => {
      db.run('DELETE FROM services WHERE id = ?', [req.params.id], function (err) {
        if (err) return reject(err);
        resolve({ changes: this.changes });
      });
    });

    if (result.changes === 0) {
      return res.status(404).json({
        success: false,
        message: 'Service not found'
      });
    }

    res.json({
      success: true,
      message: 'Service deleted successfully'
    });
  } catch (error) {
    console.error('Erreur DELETE /services/:id:', error);
    res.status(500).json({
      success: false,
      message: 'Error deleting service',
      error: error.message
    });
  }
});

// ==================================================================
// GET - Lister toutes les catégories uniques
// ==================================================================
router.get('/categories/list', async (req, res) => {
  try {
    const categories = await new Promise((resolve, reject) => {
      db.all(
        'SELECT DISTINCT category FROM services WHERE category IS NOT NULL ORDER BY category',
        [],
        (err, rows) => {
          if (err) return reject(err);
          resolve(rows);
        }
      );
    });

    res.json({
      success: true,
      data: categories.map(c => c.category)
    });
  } catch (error) {
    console.error('Erreur GET /services/categories/list:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching categories',
      error: error.message
    });
  }
});

// Export du routeur
module.exports = router;