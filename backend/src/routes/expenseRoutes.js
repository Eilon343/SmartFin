const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const expenseController = require('../controllers/expenseController');
const incomeController = require('../controllers/incomeController');
const savingsController = require('../controllers/savingsController');
const insightsController = require('../controllers/insightsController');
const cleanupController = require('../controllers/cleanupController');
const settingsController = require('../controllers/settingsController');
const loansController = require('../controllers/loansController');
const reviewController = require('../controllers/reviewController');
const commitmentsController = require('../controllers/commitmentsController');

// Auth routes moved to routes/authRoutes.js.

// Financial-cycle preferences. Every period in the app is derived from these two days, so
// the frontend loads them before it renders anything month-shaped.
router.get('/settings', auth, settingsController.getSettings);
router.patch('/settings', auth, settingsController.updateSettings);

router.get('/expenses', auth, expenseController.getAllExpenses);
router.post('/expenses', auth, expenseController.addExpense);
router.put('/expenses/:id', auth, expenseController.updateExpense);
router.put('/expenses/:id/one-off', auth, expenseController.setOneOff);
router.get('/expenses/summary', auth, expenseController.getSummary);
router.delete('/expenses/:id', auth, expenseController.deleteExpense);
router.get('/categories', auth, expenseController.getCategories);
router.post('/categories', auth, expenseController.addCategory);
router.get('/budgets', auth, expenseController.getBudgets);
router.post('/budgets', auth, expenseController.upsertBudget);
router.get('/subscriptions', auth, expenseController.getSubscriptions);
router.post('/subscriptions', auth, expenseController.addSubscription);
router.put('/subscriptions/:id', auth, expenseController.updateSubscription);
router.put('/subscriptions/:id/pause', auth, expenseController.togglePauseSubscription);
router.delete('/subscriptions/:id', auth, expenseController.deleteSubscription);
// Approves an auto-detected subscription (removing one is the ordinary DELETE above).
router.put('/subscriptions/:id/confirm', auth, commitmentsController.confirmSubscription);

// Loans (manual entry), card installment plans, and the committed-monthly aggregate.
router.get('/loans', auth, loansController.getLoans);
router.post('/loans', auth, loansController.addLoan);
router.put('/loans/:id', auth, loansController.updateLoan);
router.delete('/loans/:id', auth, loansController.deleteLoan);
router.get('/installments', auth, commitmentsController.getInstallments);
router.get('/recurring', auth, commitmentsController.getRecurring);
router.get('/pnl', auth, expenseController.getPnL);
router.get('/insights', auth, insightsController.getInsights);

// Duplicate cleanup: hand-logged rows that bank/card sync now imports itself.
router.get('/cleanup/duplicates', auth, cleanupController.getDuplicates);
router.post('/cleanup/duplicates', auth, cleanupController.confirmCleanup);
router.get('/cleanup/archive', auth, cleanupController.getArchive);
router.post('/cleanup/restore', auth, cleanupController.restoreCleanup);

router.get('/income', auth, incomeController.getIncome);
router.post('/income', auth, incomeController.addIncome);
router.get('/income/summary', auth, incomeController.getIncomeSummary);
router.put('/income/:id', auth, incomeController.updateIncome);
router.delete('/income/:id', auth, incomeController.deleteIncome);
// What an unusual payment turned out to be.
router.get('/review', auth, reviewController.getReview);
router.post('/income/:id/confirm', auth, incomeController.confirmIncome);
router.post('/income/:id/loan', auth, incomeController.markAsLoan);
router.post('/income/:id/withdrawal', auth, incomeController.markAsWithdrawal);

router.get('/savings', auth, savingsController.getSavingsGoals);
router.post('/savings', auth, savingsController.addSavingsGoal);
router.put('/savings/:id', auth, savingsController.updateSavingsGoal);
router.post('/savings/:id/deposit', auth, savingsController.depositToGoal);
router.get('/savings/:id/history', auth, savingsController.getGoalHistory);
router.delete('/savings/:id', auth, savingsController.deleteGoal);

module.exports = router;
