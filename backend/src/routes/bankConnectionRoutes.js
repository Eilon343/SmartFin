const express = require('express');
const dataHealthController = require('../controllers/dataHealthController');
const router = express.Router();
const auth = require('../middleware/auth');
const bankConnectionController = require('../controllers/bankConnectionController');

router.get('/bank-connections/companies', auth, bankConnectionController.listCompanies);
router.get('/bank-connections', auth, bankConnectionController.listConnections);
// The real account balance reported by the bank on the latest sync.
router.get('/data-health', auth, dataHealthController.getDataHealth);
router.get('/bank-connections/balances', auth, bankConnectionController.getBalances);
router.post('/bank-connections', auth, bankConnectionController.createConnection);
router.post('/bank-connections/:id/sync', auth, bankConnectionController.triggerSync);
router.delete('/bank-connections/:id', auth, bankConnectionController.deleteConnection);

module.exports = router;
