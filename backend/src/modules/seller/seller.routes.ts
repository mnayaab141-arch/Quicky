import { Router } from 'express';
import { optionalAuth, requireAuth } from '../../middleware/requireAuth.js';
import { requireRole } from '../../middleware/requireRole.js';
import {
  archiveSellerProduct,
  backfillSellerProductSkusController,
  bulkSellerProductAction,
  createSellerProduct,
  deleteSellerProduct,
  duplicateSellerProduct,
  exportSellerCatalogue,
  generateSkuPreviewController,
  getSellerProduct,
  updateProduct,
} from '../catalog/product.controller.js';
import {
  confirmBulkImport,
  downloadBulkImportReport,
  downloadBulkTemplate,
  listSellerBulkImports,
  previewBulkInventoryUpdate,
  previewBulkProductImport,
  receiveBulkUploadFiles,
} from '../catalog/bulkImport.controller.js';
import { receiveProductImage, saveProductImage } from '../catalog/productImageUpload.js';
import {
  adjustSellerInventory,
  completeSellerOnboarding,
  confirmSellerOrderItem,
  confirmSellerReturnReceipt,
  generateSellerEditAuthPin,
  generateEnrolmentId,
  initiateEnrolmentHandler,
  confirmEnrolmentHandler,
  verifyEnrolmentIdHandler,
  verifyGstinHandler,
  verifyIfscHandler,
  verifyPanHandler,
  lookupShgCode,
  getSellerProfile,
  getSellerDashboard,
  getSellerSettlements,
  listSellerInventoryHistory,
  listSellerOrders,
  listSellerProducts,
  rejectAllSellerOrderItems,
  rejectSellerOrderItem,
  updateSellerAvailability,
  updateSellerOrderStatus,
  updateSellerProfile,
  uploadSellerOrderInspectionImages,
  seedSellerSampleProducts,
} from './seller.controller.js';
import {
  confirmSellerReturnReceived,
  createSellerSupportTicket,
  getSellerHandoverPin,
  getSellerInventory,
  getSellerOrderDetail,
  getSellerProductDetail,
  getSellerRegistrationStatus,
  getSellerSupportTicketDetail,
  getSellerTempAccessStatus,
  listSellerNotifications,
  listSellerReturns,
  listSellerSupportTickets,
  markAllSellerNotificationsRead,
  markSellerNotificationRead,
  refuseSellerReturnReceipt,
  replySellerSupportTicket,
  reportSellerHandoverFailure,
  requestSellerAccountDeletion,
  requestSellerComplianceChange,
  requestSellerEmailChange,
  revokeTempAccess,
  saveSellerRegistrationDraft,
  sellerAuthorizeTempAccess,
  submitSellerProductForApproval,
  submitSellerRegistration,
  updateSellerProduct,
  updateSellerSubOrderWorkflow,
  verifySellerEmailChange,
  verifySellerHandover,
} from './sellerExtended.controller.js';

export const sellerRoutes = Router();

sellerRoutes.post('/verify-pan', verifyPanHandler);
sellerRoutes.post('/generate-enrolment-id', generateEnrolmentId);
sellerRoutes.post('/initiate-enrolment', initiateEnrolmentHandler);
sellerRoutes.post('/confirm-enrolment', confirmEnrolmentHandler);
sellerRoutes.post('/verify-enrolment-id', optionalAuth, verifyEnrolmentIdHandler);
sellerRoutes.post('/verify-gstin', optionalAuth, verifyGstinHandler);
sellerRoutes.post('/verify-ifsc', verifyIfscHandler);
sellerRoutes.post('/onboard', requireAuth, requireRole('city_admin'), completeSellerOnboarding);
sellerRoutes.get('/shg-lookup/:code', lookupShgCode);
sellerRoutes.get('/shg/:code', lookupShgCode);

sellerRoutes.use(requireAuth, requireRole('seller'));
sellerRoutes.get('/profile', getSellerProfile);
sellerRoutes.get('/dashboard', getSellerDashboard);
sellerRoutes.patch('/availability', updateSellerAvailability);
sellerRoutes.get('/settlements', getSellerSettlements);
sellerRoutes.patch('/profile', updateSellerProfile);
sellerRoutes.post('/profile/compliance-change', requestSellerComplianceChange);

// Products & Inventory
sellerRoutes.get('/products', listSellerProducts);
sellerRoutes.get('/products/export', exportSellerCatalogue);
sellerRoutes.post('/products/bulk-action', bulkSellerProductAction);
sellerRoutes.post('/products/generate-sku', generateSkuPreviewController);
sellerRoutes.post('/products/backfill-skus', backfillSellerProductSkusController);
sellerRoutes.post('/products/images', receiveProductImage, saveProductImage);
sellerRoutes.post('/products', createSellerProduct);
sellerRoutes.get('/products/:id', getSellerProduct);
sellerRoutes.post('/products/:id/duplicate', duplicateSellerProduct);
sellerRoutes.patch('/products/:id/archive', archiveSellerProduct);
sellerRoutes.patch('/products/:id', updateProduct);
sellerRoutes.delete('/products/:id', deleteSellerProduct);
sellerRoutes.get('/bulk-imports/template', downloadBulkTemplate);
sellerRoutes.post('/bulk-imports/products/preview', receiveBulkUploadFiles, previewBulkProductImport);
sellerRoutes.post('/bulk-imports/inventory/preview', receiveBulkUploadFiles, previewBulkInventoryUpdate);
sellerRoutes.post('/bulk-imports/:importId/confirm', confirmBulkImport);
sellerRoutes.get('/bulk-imports', listSellerBulkImports);
sellerRoutes.get('/bulk-imports/:importId/report', downloadBulkImportReport);
sellerRoutes.post('/edit-authorization', generateSellerEditAuthPin);
sellerRoutes.post('/seed-sample-products', seedSellerSampleProducts);
sellerRoutes.get('/inventory', getSellerInventory);
sellerRoutes.post('/products/:productId/inventory-adjustments', adjustSellerInventory);
sellerRoutes.get('/products/:productId/inventory-adjustments', listSellerInventoryHistory);

// Orders, Sub-order 30-min Workflow & Handover Verification
sellerRoutes.get('/orders', listSellerOrders);
sellerRoutes.post('/orders/:orderId/items/:itemId/confirm', confirmSellerOrderItem);
sellerRoutes.post('/orders/:orderId/items/:itemId/reject', rejectSellerOrderItem);
sellerRoutes.post('/orders/:orderId/reject-all', rejectAllSellerOrderItems);
sellerRoutes.post('/orders/:orderId/inspection-images', uploadSellerOrderInspectionImages);
sellerRoutes.post('/orders/:orderId/return-receipt', confirmSellerReturnReceipt);
sellerRoutes.patch('/orders/:orderId/status', updateSellerOrderStatus);
sellerRoutes.patch('/orders/:orderId/workflow', updateSellerSubOrderWorkflow);
sellerRoutes.get('/orders/:orderId/handover-pin', getSellerHandoverPin);
sellerRoutes.post('/orders/:orderId/handover/verify', verifySellerHandover);
sellerRoutes.post('/orders/:orderId/handover/fail', reportSellerHandoverFailure);

// Returns Coordination
sellerRoutes.get('/returns', listSellerReturns);
sellerRoutes.post('/returns/:orderId/received', confirmSellerReturnReceived);
sellerRoutes.post('/returns/:orderId/refuse', refuseSellerReturnReceipt);

// Notifications Centre
sellerRoutes.get('/notifications', listSellerNotifications);
sellerRoutes.post('/notifications/read-all', markAllSellerNotificationsRead);
sellerRoutes.patch('/notifications/:id/read', markSellerNotificationRead);

// Seller Support Tickets
sellerRoutes.get('/support-tickets', listSellerSupportTickets);
sellerRoutes.post('/support-tickets', createSellerSupportTicket);
sellerRoutes.get('/support-tickets/:ticketId', getSellerSupportTicketDetail);
sellerRoutes.post('/support-tickets/:ticketId/reply', replySellerSupportTicket);

// Account Security, Email Change, Temp City Admin Access & Deletion Request
sellerRoutes.post('/security/email-change/request', requestSellerEmailChange);
sellerRoutes.post('/security/email-change/verify', verifySellerEmailChange);
sellerRoutes.get('/security/temp-access', getSellerTempAccessStatus);
sellerRoutes.post('/security/temp-access/authorize', sellerAuthorizeTempAccess);
sellerRoutes.post('/security/temp-access/revoke', revokeTempAccess);
sellerRoutes.post('/account/deletion-request', requestSellerAccountDeletion);
