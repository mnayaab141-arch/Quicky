import { Router } from 'express';
import { requireAuth } from '../../middleware/requireAuth.js';
import { requireRole } from '../../middleware/requireRole.js';
import {
  getMySellerApplication,
  listSellerApplications,
  reviewSellerApplication,
  submitSellerApplication,
} from './sellerApplication.controller.js';
import { completeSellerOnboarding } from './seller.controller.js';

export const sellerApplicationRoutes = Router();

// Strictly enforced: public/customer self-registration as a seller is disabled.
// Only City Admin may onboard/register new sellers.
sellerApplicationRoutes.post('/', requireAuth, requireRole('city_admin'), submitSellerApplication);
sellerApplicationRoutes.get('/me', requireAuth, getMySellerApplication);
sellerApplicationRoutes.post('/onboard', requireAuth, requireRole('city_admin'), completeSellerOnboarding);
sellerApplicationRoutes.get('/', requireAuth, requireRole('city_admin'), listSellerApplications);
sellerApplicationRoutes.patch('/:applicationId/review', requireAuth, requireRole('city_admin'), reviewSellerApplication);
