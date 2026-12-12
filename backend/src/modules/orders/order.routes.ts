import { Router } from 'express';
import { requireAuth, optionalAuth } from '../../middleware/requireAuth.js';
import { requireRole } from '../../middleware/requireRole.js';
import { completeDeliveryPartnerOnboarding } from '../cityAdmin/deliveryPartnerApplication.controller.js';
import {
  downloadOrderDocumentPdfController,
  listOrderDocumentsController,
} from './orderReceipt.controller.js';
import {
  addInternalNote,
  assignDeliveryPartner,
  broadcastPartnerOrderLocation,
  bulkAssignDeliveryPartner,
  cancelCustomerReturnRequest,
  cancelOrderDirect,
  createOrderController,
  getAdminOrder,
  getCustomerBankAccount,
  getMyOrder,
  getPartnerProfile,
  getPartnerSettlements,
  listAdminOrders,
  listAssignedPartnerOrders,
  listPartnerDeliveryHistory,
  listMyOrders,
  requestOrderCancellation,
  reviewCancellation,
  reviewPayment,
  submitCustomerReturnRequest,
  updateFulfilmentStatus,
  updatePartnerAvailability,
  reportPartnerDeliveryFailure,
  reportPartnerEmergency,
  reportPartnerPickupFailure,
  unassignPartnerOrder,
  updatePartnerOrderStatus,
  updatePartnerReverseOrderStatus,
  partnerRemitCashViaUpi,
  regeneratePartnerRemittancePin,
  upsertCustomerBankAccount,
} from './order.controller.js';

export const customerOrderRoutes = Router();
export const adminOrderRoutes = Router();
export const deliveryPartnerRoutes = Router();

customerOrderRoutes.use(requireAuth);
customerOrderRoutes.get('/bank-account', getCustomerBankAccount);
customerOrderRoutes.put('/bank-account', upsertCustomerBankAccount);
customerOrderRoutes.post('/', createOrderController);
customerOrderRoutes.get('/', listMyOrders);
customerOrderRoutes.get('/:id', getMyOrder);
customerOrderRoutes.get('/:id/documents', listOrderDocumentsController);
customerOrderRoutes.get('/:id/documents/:docId/pdf', downloadOrderDocumentPdfController);
customerOrderRoutes.post('/:id/cancellation-requests', requestOrderCancellation);
customerOrderRoutes.post('/:id/cancel-direct', cancelOrderDirect);
customerOrderRoutes.post('/:id/return-request', submitCustomerReturnRequest);
customerOrderRoutes.post('/:id/return-request/cancel', cancelCustomerReturnRequest);

deliveryPartnerRoutes.post('/onboard', optionalAuth, completeDeliveryPartnerOnboarding);
deliveryPartnerRoutes.use(requireAuth, requireRole('delivery_partner'));
deliveryPartnerRoutes.get('/profile', getPartnerProfile);
deliveryPartnerRoutes.patch('/availability', updatePartnerAvailability);
deliveryPartnerRoutes.post('/remit-cash-upi', partnerRemitCashViaUpi);
deliveryPartnerRoutes.post('/remittance-pin/regenerate', regeneratePartnerRemittancePin);
deliveryPartnerRoutes.get('/orders', listAssignedPartnerOrders);
deliveryPartnerRoutes.get('/orders/history', listPartnerDeliveryHistory);
deliveryPartnerRoutes.get('/settlements', getPartnerSettlements);
deliveryPartnerRoutes.patch('/orders/:id/status', updatePartnerOrderStatus);
deliveryPartnerRoutes.post('/orders/:id/delivery-failure', reportPartnerDeliveryFailure);
deliveryPartnerRoutes.post('/orders/:id/unassign', unassignPartnerOrder);
deliveryPartnerRoutes.post('/orders/:id/pickup-failure', reportPartnerPickupFailure);
deliveryPartnerRoutes.post('/orders/:id/emergency', reportPartnerEmergency);
deliveryPartnerRoutes.patch('/orders/:id/reverse-status', updatePartnerReverseOrderStatus);
deliveryPartnerRoutes.post('/orders/:id/location', broadcastPartnerOrderLocation);

adminOrderRoutes.use(requireAuth, requireRole('admin', 'staff', 'super_admin'));
adminOrderRoutes.get('/', listAdminOrders);
adminOrderRoutes.get('/:id', getAdminOrder);
adminOrderRoutes.post('/delivery-partner-assignments', bulkAssignDeliveryPartner);
adminOrderRoutes.patch('/:id/fulfilment', updateFulfilmentStatus);
adminOrderRoutes.put('/:id/delivery-partner', assignDeliveryPartner);
adminOrderRoutes.post('/:id/notes', requireRole('admin', 'staff', 'super_admin'), addInternalNote);
adminOrderRoutes.post('/:id/payment-review', requireRole('admin', 'super_admin'), reviewPayment);
adminOrderRoutes.post('/:id/cancellation-review', requireRole('admin', 'super_admin'), reviewCancellation);
