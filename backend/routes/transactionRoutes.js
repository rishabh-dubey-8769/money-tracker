const express = require('express');
const {
  listTransactions,
  createTransaction,
  settleTransaction,
  deleteTransaction,
  restoreTransaction,
  listTrash,
  permanentlyDeleteTransaction,
} = require('../controllers/transactionController');
const { protect } = require('../middleware/authMiddleware');

const router = express.Router();
router.use(protect);
router.get('/', listTransactions);
router.post('/', createTransaction);
router.post('/:id/settlements', settleTransaction);
router.get('/trash', listTrash);
router.post('/:id/restore', restoreTransaction);
router.delete('/:id', deleteTransaction);
router.delete('/:id/permanent', permanentlyDeleteTransaction);

module.exports = router;
