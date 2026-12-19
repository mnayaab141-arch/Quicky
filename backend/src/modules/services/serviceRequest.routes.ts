import { Router } from 'express';
import { optionalAuth, requireAuth } from '../../middleware/requireAuth.js';
import {
  createServiceRequestController,
  listLocalServicesController,
  listMyServiceRequestsController,
} from './serviceRequest.controller.js';

export const serviceRoutes = Router();

serviceRoutes.get('/', listLocalServicesController);
serviceRoutes.post('/requests', optionalAuth, createServiceRequestController);
serviceRoutes.get('/requests/mine', requireAuth, listMyServiceRequestsController);
