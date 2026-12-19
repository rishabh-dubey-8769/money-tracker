const express = require('express');
const {
  listTransactions,
  createTransaction,
  settleTransaction,
  deleteTransaction,
  restoreTransaction,
  listTrash,
  permanentlyDeleteTransaction,
  streamUserSync,
} = require('../controllers/transactionController');
const { protect } = require('../middleware/authMiddleware');

const router = express.Router();
router.use(protect);
router.get('/events', streamUserSync);
router.get('/', listTransactions);
router.post('/', createTransaction);
router.post('/:id/settlements', settleTransaction);
router.get('/trash', listTrash);
router.post('/:id/restore', restoreTransaction);
router.delete('/:id', deleteTransaction);
router.delete('/:id/permanent', permanentlyDeleteTransaction);

module.exports = router;
