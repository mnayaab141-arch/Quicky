import { Router } from 'express';
import { requireAuth } from '../../middleware/requireAuth.js';
import { requireRole } from '../../middleware/requireRole.js';
import { createCityAdminSeller, createCityAdminServiceZoneChangeRequest, listCityAdminRemittanceSummary, settleCityAdminCashRemittance, flagCityAdminProduct, getCityAdminDashboard, getCityAdminProfile, getCityAdminServiceZones, listCityAdminOrders, listCityAdminProducts, listCityAdminSellers, reviewCityAdminProduct, updateCityAdminProductReturnPolicy, startCityAdminSellerEditSession, endCityAdminSellerEditSession, cityAdminAuthorizedUpdateSellerProduct, updateCityAdminDeliveryPartnerStatus, getCityAdminDailyClosing, submitCityAdminDailyClosing, listCityAdminAuditLogs, getCityAdminRemuneration, listCityAdminNotifications } from './cityAdmin.controller.js';
import { getCityAdminDeliveryPartnerDetails, listCityAdminDeliveryPartnerApplications, listCityAdminDeliveryPartners, registerCityAdminDeliveryPartner, reviewCityAdminDeliveryPartnerApplication, updateCityAdminDeliveryPartnerDetails } from './deliveryPartnerApplication.controller.js';
import {
  arbitrateCityAdminReturnDispute,
  assignCityAdminDeliveryPartner,
  assignCityAdminReverseDeliveryPartner,
  escalateCityAdminOrderRefund,
  listCityAdminFailedDeliveries,
  resolveCityAdminDeliveryFailure,
  getCityAdminOrder,
  trackCityAdminOrderPartner,
} from './cityAdminOrder.controller.js';
import {
  listCityAdminSupportTickets,
  createCityAdminSupportTicket,
} from '../support/supportTicket.controller.js';
import {
  getCityAdminCashSettlement,
  recordCityAdminCashCollection,
  submitCityAdminBankDeposit,
  submitCityAdminQuickyTransfer,
} from './cashSettlement.controller.js';
import {
  downloadOrderDocumentPdfController,
  listOrderDocumentsController,
} from '../orders/orderReceipt.controller.js';
import {
  listCityAdminProductChanges,
  listCityAdminSellerActivity,
} from './cityAdminActivity.controller.js';
import {
  listCityAdminServiceRequestsController,
  updateCityAdminServiceRequestController,
} from '../services/serviceRequest.controller.js';

export const cityAdminRoutes = Router();

cityAdminRoutes.use(requireAuth, requireRole('city_admin'));
cityAdminRoutes.get('/profile', getCityAdminProfile);
cityAdminRoutes.get('/dashboard', getCityAdminDashboard);
cityAdminRoutes.get('/service-zones', getCityAdminServiceZones);
cityAdminRoutes.post('/service-zone-change-requests', createCityAdminServiceZoneChangeRequest);
cityAdminRoutes.get('/sellers', listCityAdminSellers);
cityAdminRoutes.post('/sellers', createCityAdminSeller);
cityAdminRoutes.get('/products', listCityAdminProducts);
cityAdminRoutes.get('/product-changes', listCityAdminProductChanges);
cityAdminRoutes.get('/seller-activity', listCityAdminSellerActivity);
cityAdminRoutes.post('/products/:productId/flags', flagCityAdminProduct);
cityAdminRoutes.patch('/products/:productId/review', reviewCityAdminProduct);
cityAdminRoutes.post('/products/:productId/return-policy', updateCityAdminProductReturnPolicy);
cityAdminRoutes.post('/sellers/:sellerId/edit-session', startCityAdminSellerEditSession);
cityAdminRoutes.post('/sellers/:sellerId/edit-session/end', endCityAdminSellerEditSession);
cityAdminRoutes.patch('/sellers/:sellerId/products/:productId', cityAdminAuthorizedUpdateSellerProduct);
cityAdminRoutes.get('/delivery-partners', listCityAdminDeliveryPartners);
cityAdminRoutes.post('/delivery-partners/register', registerCityAdminDeliveryPartner);
cityAdminRoutes.get('/delivery-partners/:partnerId/details', getCityAdminDeliveryPartnerDetails);
cityAdminRoutes.patch('/delivery-partners/:partnerId/details', updateCityAdminDeliveryPartnerDetails);
cityAdminRoutes.patch('/delivery-partners/:partnerId/status', updateCityAdminDeliveryPartnerStatus);
cityAdminRoutes.get('/remittance/summary', listCityAdminRemittanceSummary);
cityAdminRoutes.post('/remittance/settle', settleCityAdminCashRemittance);

// Daily Cash Collection, Bank Deposit & Quicky Main Account Transfer
cityAdminRoutes.get('/cash-settlement', getCityAdminCashSettlement);
cityAdminRoutes.post('/cash-settlement/collections', recordCityAdminCashCollection);
cityAdminRoutes.post('/cash-settlement/bank-deposit', submitCityAdminBankDeposit);
cityAdminRoutes.post('/cash-settlement/quicky-transfer', submitCityAdminQuickyTransfer);

cityAdminRoutes.get('/delivery-partner-applications', listCityAdminDeliveryPartnerApplications);
cityAdminRoutes.patch('/delivery-partner-applications/:applicationId/review', reviewCityAdminDeliveryPartnerApplication);

// City Admin <-> Super Admin support tickets
cityAdminRoutes.get('/support-tickets', listCityAdminSupportTickets);
cityAdminRoutes.post('/support-tickets', createCityAdminSupportTicket);

// Daily closing reports, District audit logs, Private remuneration & Notification centre
cityAdminRoutes.get('/daily-closing', getCityAdminDailyClosing);
cityAdminRoutes.post('/daily-closing', submitCityAdminDailyClosing);
cityAdminRoutes.get('/audit-logs', listCityAdminAuditLogs);
cityAdminRoutes.get('/remuneration', getCityAdminRemuneration);
cityAdminRoutes.get('/notifications', listCityAdminNotifications);
cityAdminRoutes.get('/service-requests', listCityAdminServiceRequestsController);
cityAdminRoutes.patch('/service-requests/:id', updateCityAdminServiceRequestController);

// Static / collection order endpoints MUST precede parameterized :orderId
cityAdminRoutes.get('/orders', listCityAdminOrders);
cityAdminRoutes.get('/orders/escalations', listCityAdminFailedDeliveries);
cityAdminRoutes.get('/orders/:orderId', getCityAdminOrder);
cityAdminRoutes.get('/orders/:orderId/documents', listOrderDocumentsController);
cityAdminRoutes.get('/orders/:orderId/documents/:docId/pdf', downloadOrderDocumentPdfController);
cityAdminRoutes.put('/orders/:orderId/delivery-partner', assignCityAdminDeliveryPartner);
cityAdminRoutes.post('/orders/:orderId/return-arbitration', arbitrateCityAdminReturnDispute);
cityAdminRoutes.put('/orders/:orderId/reverse-partner', assignCityAdminReverseDeliveryPartner);
cityAdminRoutes.post('/orders/:orderId/escalate-refund', escalateCityAdminOrderRefund);
cityAdminRoutes.post('/orders/:orderId/delivery-resolution', resolveCityAdminDeliveryFailure);
cityAdminRoutes.get('/track/partner/:orderId', trackCityAdminOrderPartner);
