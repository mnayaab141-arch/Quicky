import { Router } from 'express';
import { requireAuth } from '../../middleware/requireAuth.js';
import { requireRole } from '../../middleware/requireRole.js';
import {
  getAdminDeliveryPricing,
  getAdminCommissionRates,
  getAdminSettings,
  getPublicCommissionRates,
  getPublicServiceArea,
  updateAdminCommissionRates,
  updateAdminDeliveryPricing,
  updateAdminSettings,
} from './settings.controller.js';

export const settingsRoutes = Router();
export const commissionRatesRoutes = Router();
export const adminSettingsRoutes = Router();

settingsRoutes.get('/', getPublicServiceArea);
commissionRatesRoutes.get('/', getPublicCommissionRates);
adminSettingsRoutes.use(requireAuth, requireRole('admin', 'super_admin'));
adminSettingsRoutes.get('/', getAdminSettings);
adminSettingsRoutes.put('/', updateAdminSettings);
adminSettingsRoutes.get('/commission-rates', requireRole('super_admin'), getAdminCommissionRates);
adminSettingsRoutes.put('/commission-rates', requireRole('super_admin'), updateAdminCommissionRates);
adminSettingsRoutes.get('/delivery-pricing', getAdminDeliveryPricing);
adminSettingsRoutes.put('/delivery-pricing', updateAdminDeliveryPricing);
