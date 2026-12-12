import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { requireAuth } from '../../middleware/requireAuth.js';
import { requireRole } from '../../middleware/requireRole.js';
import {
  listFailedNotifications,
  listMyNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  registerPushToken,
  removePushToken,
  retryFailedNotification,
} from './notification.controller.js';

export const pushNotificationRoutes = Router();
export const adminNotificationRoutes = Router();

const pushTokenLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'RATE_LIMIT_EXCEEDED', message: 'Too many push token changes. Try again later.' },
  },
});

pushNotificationRoutes.get('/', requireAuth, listMyNotifications);
pushNotificationRoutes.post('/read-all', requireAuth, markAllNotificationsRead);
pushNotificationRoutes.patch('/:id/read', requireAuth, markNotificationRead);

pushNotificationRoutes.post('/push-token', requireAuth, requireRole('customer', 'seller', 'delivery_partner'), pushTokenLimiter, registerPushToken);
pushNotificationRoutes.delete('/push-token', requireAuth, requireRole('customer', 'seller', 'delivery_partner'), pushTokenLimiter, removePushToken);

adminNotificationRoutes.use(requireAuth, requireRole('admin', 'super_admin'));
adminNotificationRoutes.get('/', listFailedNotifications);
adminNotificationRoutes.post('/:id/retry', retryFailedNotification);
