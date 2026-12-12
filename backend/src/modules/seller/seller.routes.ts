import { Router } from 'express';
import { requireAuth, optionalAuth } from '../../middleware/requireAuth.js';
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

export const sellerRoutes = Router();

sellerRoutes.post('/verify-pan', verifyPanHandler);
sellerRoutes.post('/generate-enrolment-id', generateEnrolmentId);
sellerRoutes.post('/initiate-enrolment', initiateEnrolmentHandler);
sellerRoutes.post('/confirm-enrolment', confirmEnrolmentHandler);
sellerRoutes.post('/verify-enrolment-id', verifyEnrolmentIdHandler);
sellerRoutes.post('/verify-gstin', verifyGstinHandler);
sellerRoutes.post('/verify-ifsc', verifyIfscHandler);
sellerRoutes.post('/onboard', optionalAuth, completeSellerOnboarding);
sellerRoutes.get('/shg-lookup/:code', lookupShgCode);
sellerRoutes.get('/shg/:code', lookupShgCode);

sellerRoutes.use(requireAuth, requireRole('seller'));
sellerRoutes.get('/profile', getSellerProfile);
sellerRoutes.get('/dashboard', getSellerDashboard);
sellerRoutes.patch('/availability', updateSellerAvailability);
sellerRoutes.get('/settlements', getSellerSettlements);
sellerRoutes.patch('/profile', updateSellerProfile);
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
sellerRoutes.post('/products/:productId/inventory-adjustments', adjustSellerInventory);
sellerRoutes.get('/products/:productId/inventory-adjustments', listSellerInventoryHistory);
sellerRoutes.get('/orders', listSellerOrders);
sellerRoutes.post('/orders/:orderId/items/:itemId/confirm', confirmSellerOrderItem);
sellerRoutes.post('/orders/:orderId/items/:itemId/reject', rejectSellerOrderItem);
sellerRoutes.post('/orders/:orderId/reject-all', rejectAllSellerOrderItems);
sellerRoutes.post('/orders/:orderId/inspection-images', uploadSellerOrderInspectionImages);
sellerRoutes.post('/orders/:orderId/return-receipt', confirmSellerReturnReceipt);
sellerRoutes.patch('/orders/:orderId/status', updateSellerOrderStatus);
