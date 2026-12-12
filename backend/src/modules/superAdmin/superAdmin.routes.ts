import { Router } from 'express';
import { requireAuth } from '../../middleware/requireAuth.js';
import { requireRole } from '../../middleware/requireRole.js';
import {
  addSuperAdminCityZone,
  updateSuperAdminCityZone,
  deleteSuperAdminCityZone,
  createSuperAdminCityAdmin,
  getSuperAdminCity,
  getSuperAdminCityAdmin,
  getSuperAdminCityAdmins,
  getSuperAdminSeller,
  getSuperAdminSellers,
  createSuperAdminSeller,
  getSuperAdminSettlementsLedger,
  listSuperAdminAuditLogs,
  listSuperAdminCities,
  listSuperAdminOrders,
  getSuperAdminOverview,
  processSuperAdminOrderRefund,
  settleSuperAdminPenalty,
  updateSuperAdminCityAdmin,
} from './superAdmin.controller.js';
import {
  listSuperAdminSupportTickets,
  resolveSuperAdminSupportTicket,
} from '../support/supportTicket.controller.js';
import {
  getSuperAdminCityAdminSettlements,
  getSuperAdminSellerSettlements,
  getSuperAdminPartnerSettlements,
  recordSuperAdminDisbursement,
  updateSuperAdminCityAdminRemuneration,
} from './settlementPayout.controller.js';
import {
  listSuperAdminCashSettlements,
  verifySuperAdminCashSettlement,
} from '../cityAdmin/cashSettlement.controller.js';
import {
  downloadOrderDocumentPdfController,
  listOrderDocumentsController,
} from '../orders/orderReceipt.controller.js';

export const superAdminRoutes = Router();

superAdminRoutes.use(requireAuth, requireRole('super_admin'));
superAdminRoutes.get('/overview', getSuperAdminOverview);
superAdminRoutes.get('/settlements', getSuperAdminSettlementsLedger);
superAdminRoutes.get('/settlements/city-admins', getSuperAdminCityAdminSettlements);
superAdminRoutes.get('/settlements/sellers', getSuperAdminSellerSettlements);
superAdminRoutes.get('/settlements/delivery-partners', getSuperAdminPartnerSettlements);
superAdminRoutes.post('/settlements/disburse', recordSuperAdminDisbursement);
superAdminRoutes.post('/payouts/record-disbursement', recordSuperAdminDisbursement);
superAdminRoutes.get('/cash-settlements', listSuperAdminCashSettlements);
superAdminRoutes.patch('/cash-settlements/:settlementId/verify', verifySuperAdminCashSettlement);
superAdminRoutes.get('/support-tickets', listSuperAdminSupportTickets);
superAdminRoutes.patch('/support-tickets/:ticketId/resolve', resolveSuperAdminSupportTicket);
superAdminRoutes.get('/orders', listSuperAdminOrders);
superAdminRoutes.get('/orders/:orderId/documents', listOrderDocumentsController);
superAdminRoutes.get('/orders/:orderId/documents/:docId/pdf', downloadOrderDocumentPdfController);
superAdminRoutes.post('/orders/:orderId/process-refund', processSuperAdminOrderRefund);
superAdminRoutes.patch('/penalties/:penaltyId/settle', settleSuperAdminPenalty);
superAdminRoutes.get('/cities', listSuperAdminCities);
superAdminRoutes.get('/cities/:city', getSuperAdminCity);
superAdminRoutes.post('/cities/:city/zones', addSuperAdminCityZone);
superAdminRoutes.put('/cities/:city/zones/:index', updateSuperAdminCityZone);
superAdminRoutes.delete('/cities/:city/zones/:index', deleteSuperAdminCityZone);
superAdminRoutes.get('/city-admins', getSuperAdminCityAdmins);
superAdminRoutes.get('/city-admins/:userId', getSuperAdminCityAdmin);
superAdminRoutes.post('/city-admins', createSuperAdminCityAdmin);
superAdminRoutes.patch('/city-admins/:userId', updateSuperAdminCityAdmin);
superAdminRoutes.patch('/city-admins/:userId/remuneration', updateSuperAdminCityAdminRemuneration);
superAdminRoutes.get('/sellers', getSuperAdminSellers);
superAdminRoutes.post('/sellers', createSuperAdminSeller);
superAdminRoutes.get('/sellers/:userId', getSuperAdminSeller);
superAdminRoutes.get('/audit-logs', listSuperAdminAuditLogs);
