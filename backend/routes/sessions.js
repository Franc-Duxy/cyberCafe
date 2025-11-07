// backend/routes/sessions.js
const express = require('express');
const router = express.Router();
const db = require('../config/database'); // Connexion SQLite

// ==================================================================
// GET - Récupérer toutes les sessions (avec filtres)
// ==================================================================
router.get('/', async (req, res) => {
  try {
    const { status, station_id, client_id, date_from, date_to } = req.query;
    let query = `
      SELECT s.*, 
             st.name AS station_name,
             c.name AS client_name,
             c.phone AS client_phone
      FROM sessions s
      LEFT JOIN stations st ON s.station_id = st.id
      LEFT JOIN clients c ON s.client_id = c.id
      WHERE 1=1
    `;
    const params = [];

    // Filtre par statut
    if (status) {
      query += ' AND s.status = ?';
      params.push(status);
    }

    // Filtre par poste
    if (station_id) {
      query += ' AND s.station_id = ?';
      params.push(station_id);
    }

    // Filtre par client
    if (client_id) {
      query += ' AND s.client_id = ?';
      params.push(client_id);
    }

    // Filtre par date de début
    if (date_from) {
      query += ' AND DATE(s.start_time) >= ?';
      params.push(date_from);
    }

    if (date_to) {
      query += ' AND DATE(s.start_time) <= ?';
      params.push(date_to);
    }

    query += ' ORDER BY s.start_time DESC';

    // Exécution sécurisée
    const sessions = await new Promise((resolve, reject) => {
      db.all(query, params, (err, rows) => {
        if (err) return reject(err);
        resolve(rows);
      });
    });

    res.json({
      success: true,
      data: sessions,
      count: sessions.length
    });
  } catch (error) {
    console.error('Erreur GET /sessions:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching sessions',
      error: error.message
    });
  }
});

// ==================================================================
// GET - Récupérer une session par ID (avec services)
// ==================================================================
router.get('/:id', async (req, res) => {
  try {
    const sessionId = req.params.id;

    // Récupérer la session avec détails
    const session = await new Promise((resolve, reject) => {
      db.get(
        `SELECT s.*, 
                st.name AS station_name,
                st.type AS station_type,
                st.hourly_rate AS station_rate,
                c.name AS client_name,
                c.phone AS client_phone,
                c.email AS client_email
         FROM sessions s
         LEFT JOIN stations st ON s.station_id = st.id
         LEFT JOIN clients c ON s.client_id = c.id
         WHERE s.id = ?`,
        [sessionId],
        (err, row) => err ? reject(err) : resolve(row)
      );
    });

    if (!session) {
      return res.status(404).json({
        success: false,
        message: 'Session not found'
      });
    }

    // Récupérer les services associés
    const services = await new Promise((resolve, reject) => {
      db.all(
        `SELECT ss.*, srv.name AS service_name
         FROM session_services ss
         LEFT JOIN services srv ON ss.service_id = srv.id
         WHERE ss.session_id = ?`,
        [sessionId],
        (err, rows) => err ? reject(err) : resolve(rows)
      );
    });

    res.json({
      success: true,
      data: { ...session, services }
    });
  } catch (error) {
    console.error('Erreur GET /sessions/:id:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching session',
      error: error.message
    });
  }
});

// ==================================================================
// POST - Créer une nouvelle session (démarrer un poste)
// ==================================================================
router.post('/', async (req, res) => {
  try {
    const { station_id, client_id, notes, duration } = req.body;

    // Validation obligatoire
    if (!station_id || !duration) {
      return res.status(400).json({
        success: false,
        message: 'Le poste et la durée sont obligatoires.'
      });
    }

    // Vérifier que le poste existe
    const station = await new Promise((resolve, reject) => {
      db.get('SELECT id, status FROM stations WHERE id = ?', [station_id], (err, row) => {
        if (err) return reject(err);
        resolve(row);
      });
    });

    if (!station) {
      return res.status(404).json({
        success: false,
        message: 'Poste non trouvé'
      });
    }

    if (station.status !== 'disponible') {
      return res.status(400).json({
        success: false,
        message: 'Poste déjà occupé'
      });
    }

    const now = new Date().toISOString();

    // Insertion de la session
    const insertResult = await new Promise((resolve, reject) => {
      db.run(
        `INSERT INTO sessions (station_id, client_id, start_time, notes, duration, status)
         VALUES (?, ?, ?, ?, ?, 'active')`,
        [station_id, client_id || null, now, notes || '', duration],
        function (err) {
          if (err) return reject(err);
          resolve({ lastID: this.lastID });
        }
      );
    });

    // Mettre à jour le poste
    await new Promise((resolve, reject) => {
      db.run(
        'UPDATE stations SET status = "occupé", updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [station_id],
        (err) => err ? reject(err) : resolve()
      );
    });

    // Récupérer la session créée
    const newSession = await new Promise((resolve, reject) => {
      db.get(
        `SELECT s.*, st.name AS station_name, c.name AS client_name
         FROM sessions s
         LEFT JOIN stations st ON s.station_id = st.id
         LEFT JOIN clients c ON s.client_id = c.id
         WHERE s.id = ?`,
        [insertResult.lastID],
        (err, row) => err ? reject(err) : resolve(row)
      );
    });

    res.status(201).json({
      success: true,
      message: 'Session démarrée avec succès',
      data: newSession
    });
  } catch (err) {
    console.error('Erreur création session :', err);
    res.status(500).json({
      success: false,
      message: 'Erreur serveur',
      error: err.message
    });
  }
});

// ==================================================================
// PUT - Mettre à jour une session (client, notes, etc.)
// ==================================================================
router.put('/:id', async (req, res) => {
  try {
    const { client_id, notes, payment_status } = req.body;
    const updates = [];
    const params = [];

    if (client_id !== undefined) { updates.push('client_id = ?'); params.push(client_id); }
    if (notes !== undefined) { updates.push('notes = ?'); params.push(notes); }
    if (payment_status !== undefined) { updates.push('payment_status = ?'); params.push(payment_status); }

    if (updates.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Aucun champ à mettre à jour'
      });
    }

    updates.push('updated_at = CURRENT_TIMESTAMP');
    params.push(req.params.id);

    const result = await new Promise((resolve, reject) => {
      db.run(
        `UPDATE sessions SET ${updates.join(', ')} WHERE id = ?`,
        params,
        function (err) {
          if (err) return reject(err);
          resolve({ changes: this.changes });
        }
      );
    });

    if (result.changes === 0) {
      return res.status(404).json({
        success: false,
        message: 'Session non trouvée'
      });
    }

    const updatedSession = await new Promise((resolve, reject) => {
      db.get(
        `SELECT s.*, st.name AS station_name, c.name AS client_name
         FROM sessions s
         LEFT JOIN stations st ON s.station_id = st.id
         LEFT JOIN clients c ON s.client_id = c.id
         WHERE s.id = ?`,
        [req.params.id],
        (err, row) => err ? reject(err) : resolve(row)
      );
    });

    res.json({
      success: true,
      message: 'Session mise à jour',
      data: updatedSession
    });
  } catch (error) {
    console.error('Erreur PUT /sessions/:id:', error);
    res.status(500).json({
      success: false,
      message: 'Error updating session',
      error: error.message
    });
  }
});

// ==================================================================
// POST - Clôturer une session (calculer prix, libérer poste)
// ==================================================================
router.post('/:id/close', async (req, res) => {
  try {
    const sessionId = req.params.id;
    const { payment_status = 'pending' } = req.body;

    // Récupérer session + tarif horaire
    const session = await new Promise((resolve, reject) => {
      db.get(
        `SELECT s.*, st.hourly_rate
         FROM sessions s
         LEFT JOIN stations st ON s.station_id = st.id
         WHERE s.id = ? AND s.status = 'active'`,
        [sessionId],
        (err, row) => err ? reject(err) : resolve(row)
      );
    });

    if (!session) {
      return res.status(404).json({
        success: false,
        message: 'Session non trouvée ou déjà clôturée'
      });
    }

    const startTime = new Date(session.start_time);
    const endTime = new Date();
    const durationMinutes = Math.ceil((endTime - startTime) / (1000 * 60));
    const basePrice = (durationMinutes / 60) * session.hourly_rate;

    // Prix des services
    const servicesResult = await new Promise((resolve, reject) => {
      db.get(
        'SELECT COALESCE(SUM(total_price), 0) AS services_price FROM session_services WHERE session_id = ?',
        [sessionId],
        (err, row) => err ? reject(err) : resolve(row)
      );
    });

    const totalPrice = basePrice + servicesResult.services_price;

    // Clôturer la session
    await new Promise((resolve, reject) => {
      db.run(
        `UPDATE sessions 
         SET end_time = datetime('now'),
             duration_minutes = ?,
             base_price = ?,
             services_price = ?,
             total_price = ?,
             status = 'completed',
             payment_status = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [durationMinutes, basePrice, servicesResult.services_price, totalPrice, payment_status, sessionId],
        (err) => err ? reject(err) : resolve()
      );
    });

    // Libérer le poste
    await new Promise((resolve, reject) => {
      db.run(
        'UPDATE stations SET status = "disponible", updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [session.station_id],
        (err) => err ? reject(err) : resolve()
      );
    });

    // Mettre à jour stats client
    if (session.client_id) {
      await new Promise((resolve, reject) => {
        db.run(
          `UPDATE clients 
           SET total_spent = total_spent + ?,
               visit_count = visit_count + 1,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [totalPrice, session.client_id],
          (err) => err ? reject(err) : resolve()
        );
      });
    }

    const closedSession = await new Promise((resolve, reject) => {
      db.get(
        `SELECT s.*, st.name AS station_name, c.name AS client_name
         FROM sessions s
         LEFT JOIN stations st ON s.station_id = st.id
         LEFT JOIN clients c ON s.client_id = c.id
         WHERE s.id = ?`,
        [sessionId],
        (err, row) => err ? reject(err) : resolve(row)
      );
    });

    res.json({
      success: true,
      message: 'Session clôturée avec succès',
      data: { ...closedSession, total_price: totalPrice }
    });
  } catch (error) {
    console.error('Erreur clôture session:', error);
    res.status(500).json({
      success: false,
      message: 'Error closing session',
      error: error.message
    });
  }
});

// ==================================================================
// POST - Ajouter un service à une session
// ==================================================================
router.post('/:id/services', async (req, res) => {
  try {
    const sessionId = req.params.id;
    const { service_id, quantity = 1 } = req.body;

    if (!service_id || quantity < 1) {
      return res.status(400).json({
        success: false,
        message: 'service_id et quantity (≥1) requis'
      });
    }

    // Vérifier session active
    const session = await new Promise((resolve, reject) => {
      db.get('SELECT id FROM sessions WHERE id = ? AND status = "active"', [sessionId], (err, row) => {
        if (err) return reject(err);
        resolve(row);
      });
    });

    if (!session) {
      return res.status(404).json({
        success: false,
        message: 'Session non trouvée ou clôturée'
      });
    }

    // Vérifier service
    const service = await new Promise((resolve, reject) => {
      db.get('SELECT id, price, name FROM services WHERE id = ? AND is_active = 1', [service_id], (err, row) => {
        if (err) return reject(err);
        resolve(row);
      });
    });

    if (!service) {
      return res.status(404).json({
        success: false,
        message: 'Service non trouvé ou inactif'
      });
    }

    const totalPrice = service.price * quantity;

    // Ajouter le service
    const insertResult = await new Promise((resolve, reject) => {
      db.run(
        `INSERT INTO session_services (session_id, service_id, quantity, unit_price, total_price)
         VALUES (?, ?, ?, ?, ?)`,
        [sessionId, service_id, quantity, service.price, totalPrice],
        function (err) {
          if (err) return reject(err);
          resolve({ lastID: this.lastID });
        }
      );
    });

    const newSale = await new Promise((resolve, reject) => {
      db.get(
        `SELECT ss.*, srv.name AS service_name
         FROM session_services ss
         LEFT JOIN services srv ON ss.service_id = srv.id
         WHERE ss.id = ?`,
        [insertResult.lastID],
        (err, row) => err ? reject(err) : resolve(row)
      );
    });

    res.status(201).json({
      success: true,
      message: 'Service ajouté',
      data: newSale
    });
  } catch (error) {
    console.error('Erreur ajout service:', error);
    res.status(500).json({
      success: false,
      message: 'Error adding service to session',
      error: error.message
    });
  }
});

// ==================================================================
// DELETE - Supprimer un service d'une session
// ==================================================================
router.delete('/:id/services/:service_id', async (req, res) => {
  try {
    const result = await new Promise((resolve, reject) => {
      db.run(
        'DELETE FROM session_services WHERE session_id = ? AND id = ?',
        [req.params.id, req.params.service_id],
        function (err) {
          if (err) return reject(err);
          resolve({ changes: this.changes });
        }
      );
    });

    if (result.changes === 0) {
      return res.status(404).json({
        success: false,
        message: 'Service non trouvé dans la session'
      });
    }

    res.json({
      success: true,
      message: 'Service retiré'
    });
  } catch (error) {
    console.error('Erreur suppression service:', error);
    res.status(500).json({
      success: false,
      message: 'Error removing service',
      error: error.message
    });
  }
});

// ==================================================================
// GET - Sessions actives (pour tableau de bord)
// ==================================================================
router.get('/active/all', async (req, res) => {
  try {
    const sessions = await new Promise((resolve, reject) => {
      db.all(
        `SELECT s.*, 
                st.name AS station_name,
                st.type AS station_type,
                c.name AS client_name
         FROM sessions s
         LEFT JOIN stations st ON s.station_id = st.id
         LEFT JOIN clients c ON s.client_id = c.id
         WHERE s.status = 'active'
         ORDER BY s.start_time`,
        [],
        (err, rows) => err ? reject(err) : resolve(rows)
      );
    });

    res.json({
      success: true,
      data: sessions,
      count: sessions.length
    });
  } catch (error) {
    console.error('Erreur GET /sessions/active/all:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching active sessions',
      error: error.message
    });
  }
});

module.exports = router;