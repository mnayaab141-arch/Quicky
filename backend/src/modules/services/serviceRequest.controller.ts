import { randomInt } from 'node:crypto';
import type { RequestHandler } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { AppError } from '../../utils/AppError.js';
import { isServiceablePincode, PINCODE_NOT_SERVICEABLE_MESSAGE } from '../../config/serviceability.js';
import { sendData } from '../../utils/apiResponse.js';
import { authenticatedUserId } from '../../utils/authenticatedUser.js';
import { sendMail } from '../../utils/mailer.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { User } from '../auth/user.model.js';
import { CustomerNotification } from '../notifications/customerNotification.model.js';
import {
  LOCAL_SERVICES_CATALOG,
  LOCAL_SERVICE_CATEGORIES,
  findLocalServiceBySlug,
} from './localServicesCatalog.js';
import { SERVICE_REQUEST_STATUS_ENUM, ServiceRequest } from './serviceRequest.model.js';

const normalizedPhoneSchema = z
  .string()
  .trim()
  .transform((value) => {
    const digits = value.replace(/\D/g, '');
    const last10 = digits.slice(-10);
    if (/^[6-9]\d{9}$/.test(last10)) return `+91${last10}`;
    return value.trim();
  })
  .pipe(z.string().regex(/^\+91[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number.'));

const createServiceRequestSchema = z
  .object({
    serviceSlug: z.string().trim().min(1).max(120),
    customerName: z.string().trim().min(2, 'Enter your name.').max(120),
    customerPhone: normalizedPhoneSchema,
    customerEmail: z.string().trim().toLowerCase().email('Enter a valid email address.').optional().or(z.literal('')),
    city: z.string().trim().min(2).max(100).optional(),
    pincode: z.string().trim().regex(/^\d{6}$/, 'Enter a valid 6-digit PIN code.').refine(isServiceablePincode, PINCODE_NOT_SERVICEABLE_MESSAGE),
    locality: z.string().trim().max(120).optional(),
    address: z.string().trim().min(4, 'Enter your address or area.').max(500),
    preferredDate: z.string().trim().max(40).optional(),
    preferredTimeSlot: z.string().trim().max(60).optional(),
    notes: z.string().trim().max(1000).optional(),
  })
  .strict();

const updateServiceRequestSchema = z
  .object({
    status: z.enum(SERVICE_REQUEST_STATUS_ENUM).optional(),
    cityAdminNotes: z.string().trim().max(1000).optional(),
    providerName: z.string().trim().max(120).optional(),
    providerPhone: z.string().trim().max(30).optional(),
    providerAddress: z.string().trim().max(300).optional(),
    providerNotes: z.string().trim().max(1000).optional(),
  })
  .strict();

function generateServiceRequestRef(): string {
  const now = new Date();
  const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  return `SRV-${ymd}-${randomInt(1000, 9999)}`;
}

async function notifyCityAdminsOfNewServiceRequest(reqDoc: {
  requestReference: string;
  serviceName: string;
  serviceCategory: string;
  serviceMode: string;
  customerName: string;
  customerPhoneE164: string;
  customerEmail?: string | null;
  city: string;
  pincode?: string | null;
  locality?: string | null;
  address: string;
  preferredDate?: string | null;
  preferredTimeSlot?: string | null;
  notes?: string | null;
}): Promise<void> {
  const admins = await User.find({
    role: 'city_admin',
    status: 'active',
    email: { $exists: true, $ne: '' },
  })
    .select('email assignedCity')
    .lean();

  const matchingEmails = admins
    .filter((a) => !a.assignedCity || a.assignedCity.toLowerCase() === reqDoc.city.toLowerCase())
    .map((a) => a.email?.trim().toLowerCase())
    .filter((e): e is string => Boolean(e));

  const fallbackEmails = matchingEmails.length > 0
    ? matchingEmails
    : admins.map((a) => a.email?.trim().toLowerCase()).filter((e): e is string => Boolean(e));

  const uniqueEmails = [...new Set(fallbackEmails)];
  if (uniqueEmails.length > 0) {
    await sendMail({
      category: 'admin',
      to: uniqueEmails,
      subject: `New Local Service Request: ${reqDoc.serviceName} (${reqDoc.requestReference})`,
      text: [
        'Hello City Admin,',
        '',
        `A customer has requested a local service in ${reqDoc.city}.`,
        `Request Ref: ${reqDoc.requestReference}`,
        `Service: ${reqDoc.serviceName} (${reqDoc.serviceCategory})`,
        `Service Mode: ${reqDoc.serviceMode}`,
        '',
        `Customer Name: ${reqDoc.customerName}`,
        `Customer Phone: ${reqDoc.customerPhoneE164}`,
        ...(reqDoc.customerEmail ? [`Customer Email: ${reqDoc.customerEmail}`] : []),
        `Address: ${[reqDoc.address, reqDoc.locality, reqDoc.city, reqDoc.pincode].filter(Boolean).join(', ')}`,
        ...(reqDoc.preferredDate ? [`Preferred Date: ${reqDoc.preferredDate}`] : []),
        ...(reqDoc.preferredTimeSlot ? [`Preferred Time: ${reqDoc.preferredTimeSlot}`] : []),
        ...(reqDoc.notes ? [`Customer Notes: ${reqDoc.notes}`] : []),
        '',
        'Please contact the customer and share the verified local service provider details from your City Admin Portal.',
      ].join('\n'),
    });
  }

  if (reqDoc.customerEmail) {
    await sendMail({
      category: 'support',
      to: reqDoc.customerEmail,
      subject: `Service Request Received: ${reqDoc.serviceName} (${reqDoc.requestReference})`,
      text: [
        `Hi ${reqDoc.customerName},`,
        '',
        `We have received your Quicky Local Service request (${reqDoc.requestReference}) for ${reqDoc.serviceName}.`,
        `Service Mode: ${reqDoc.serviceMode}`,
        `Location: ${[reqDoc.address, reqDoc.locality, reqDoc.city, reqDoc.pincode].filter(Boolean).join(', ')}`,
        '',
        'Our City Admin team will contact you shortly and share the verified local service provider details.',
      ].join('\n'),
    });
  }
}

export const listLocalServicesController: RequestHandler = (_req, res) => {
  sendData(res, {
    totalServices: LOCAL_SERVICES_CATALOG.length,
    categories: LOCAL_SERVICE_CATEGORIES,
    services: LOCAL_SERVICES_CATALOG,
  });
};

export const createServiceRequestController: RequestHandler = async (req, res) => {
  const input = createServiceRequestSchema.parse(req.body);
  const service = findLocalServiceBySlug(input.serviceSlug);
  if (!service) {
    throw new AppError(404, 'SERVICE_NOT_FOUND', 'Selected local service was not found.');
  }

  const authUser = (req as { user?: { id?: string; _id?: string; email?: string } }).user;
  const customerIdStr = authUser?.id || authUser?._id;
  const customerEmail = (input.customerEmail || authUser?.email || '').trim().toLowerCase() || undefined;
  const city = input.city?.trim() || 'Damoh';

  const created = await ServiceRequest.create({
    requestReference: generateServiceRequestRef(),
    ...(customerIdStr && mongoose.Types.ObjectId.isValid(customerIdStr)
      ? { customerId: new mongoose.Types.ObjectId(customerIdStr) }
      : {}),
    customerName: input.customerName,
    customerPhoneE164: input.customerPhone,
    ...(customerEmail ? { customerEmail } : {}),
    city,
    pincode: input.pincode,
    ...(input.locality ? { locality: input.locality } : {}),
    address: input.address,
    serviceSno: service.sno,
    serviceSlug: service.slug,
    serviceCategory: service.category,
    serviceName: service.name,
    serviceMode: service.serviceMode,
    ...(input.preferredDate ? { preferredDate: input.preferredDate } : {}),
    ...(input.preferredTimeSlot ? { preferredTimeSlot: input.preferredTimeSlot } : {}),
    ...(input.notes ? { notes: input.notes } : {}),
    status: 'pending',
  });

  if (created.customerId) {
    void CustomerNotification.create({
      userId: created.customerId,
      category: 'order',
      title: `Service Request Submitted (${created.serviceName})`,
      body: `Your request ${created.requestReference} for ${created.serviceName} has been sent to our ${created.city} City Admin. They will contact you and share the service provider details.`,
    }).catch(() => {});
  }

  void notifyCityAdminsOfNewServiceRequest(created.toObject());

  sendData(res, created.toObject(), 201);
};

export const listMyServiceRequestsController: RequestHandler = async (req, res) => {
  const customerId = authenticatedUserId(req);
  const user = await User.findById(customerId).select('phoneE164 email').lean();
  const filter: Record<string, unknown> = user?.phoneE164
    ? { $or: [{ customerId }, { customerPhoneE164: user.phoneE164 }] }
    : { customerId };

  const requests = await ServiceRequest.find(filter).sort({ createdAt: -1 }).limit(50).lean();
  sendData(res, requests);
};

export const listCityAdminServiceRequestsController: RequestHandler = async (req, res) => {
  const actorId = authenticatedUserId(req);
  const admin = await User.findById(actorId).select('assignedCity').lean();
  const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';
  const search = typeof req.query.q === 'string' ? req.query.q.trim() : '';

  const baseFilter: Record<string, unknown> = {};
  if (admin?.assignedCity) {
    baseFilter.city = new RegExp(`^${admin.assignedCity.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
  }

  const queryFilter: Record<string, unknown> = { ...baseFilter };
  if (statusFilter && (SERVICE_REQUEST_STATUS_ENUM as readonly string[]).includes(statusFilter)) {
    queryFilter.status = statusFilter;
  }
  if (search) {
    const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    queryFilter.$or = [
      { requestReference: rx },
      { customerName: rx },
      { customerPhoneE164: rx },
      { serviceName: rx },
      { serviceCategory: rx },
      { address: rx },
    ];
  }

  const [items, countsAgg] = await Promise.all([
    ServiceRequest.find(queryFilter).sort({ createdAt: -1 }).limit(150).lean(),
    ServiceRequest.aggregate<{ _id: string; count: number }>([
      { $match: baseFilter },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
  ]);

  const counts = {
    total: 0,
    pending: 0,
    contacted: 0,
    provider_shared: 0,
    completed: 0,
    cancelled: 0,
  };
  for (const row of countsAgg) {
    counts.total += row.count;
    if (row._id in counts) {
      (counts as Record<string, number>)[row._id] = row.count;
    }
  }

  sendData(res, {
    city: admin?.assignedCity || 'Damoh',
    counts,
    items,
  });
};

export const updateCityAdminServiceRequestController: RequestHandler = async (req, res) => {
  const id = String(req.params.id || '');
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(400, 'INVALID_ID', 'Invalid service request ID.');
  }
  const input = updateServiceRequestSchema.parse(req.body);
  const actorId = authenticatedUserId(req);

  const doc = await ServiceRequest.findById(id);
  if (!doc) {
    throw new AppError(404, 'NOT_FOUND', 'Service request not found.');
  }

  const now = new Date();
  const hasProviderDetails = Boolean(input.providerName?.trim() || input.providerPhone?.trim());

  if (hasProviderDetails || input.providerAddress !== undefined || input.providerNotes !== undefined) {
    doc.assignedProvider = {
      name: input.providerName?.trim() || doc.assignedProvider?.name || null,
      phone: input.providerPhone?.trim() || doc.assignedProvider?.phone || null,
      address: input.providerAddress?.trim() || doc.assignedProvider?.address || null,
      notes: input.providerNotes?.trim() || doc.assignedProvider?.notes || null,
      sharedAt: now,
      sharedBy: new mongoose.Types.ObjectId(actorId),
    };
  }

  if (input.cityAdminNotes !== undefined) {
    doc.cityAdminNotes = input.cityAdminNotes;
  }

  const nextStatus = input.status ?? (hasProviderDetails ? 'provider_shared' : doc.status);
  doc.status = nextStatus;
  doc.handledBy = new mongoose.Types.ObjectId(actorId);
  if (nextStatus === 'contacted' && !doc.contactedAt) doc.contactedAt = now;
  if (nextStatus === 'completed' && !doc.completedAt) doc.completedAt = now;

  await doc.save();

  await AuditLog.create({
    actorId,
    action: 'city_admin.service_request_updated',
    resourceType: 'service_request',
    resourceId: String(doc._id),
    metadata: {
      requestReference: doc.requestReference,
      serviceName: doc.serviceName,
      status: doc.status,
      providerShared: Boolean(doc.assignedProvider?.name || doc.assignedProvider?.phone),
    },
  });

  // Notify customer (in-app + email) when City Admin shares provider details or updates status
  const providerSummary = [
    doc.assignedProvider?.name ? `Provider: ${doc.assignedProvider.name}` : null,
    doc.assignedProvider?.phone ? `Phone: ${doc.assignedProvider.phone}` : null,
    doc.assignedProvider?.address ? `Address: ${doc.assignedProvider.address}` : null,
    doc.assignedProvider?.notes ? `Note: ${doc.assignedProvider.notes}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  if (doc.customerId && (hasProviderDetails || input.status)) {
    void CustomerNotification.create({
      userId: doc.customerId,
      category: 'order',
      title:
        doc.status === 'provider_shared'
          ? `Provider Details Shared — ${doc.serviceName}`
          : `Service Request Update (${doc.serviceName})`,
      body:
        providerSummary ||
        `Your service request ${doc.requestReference} is now marked as ${doc.status.replaceAll('_', ' ')}.${doc.cityAdminNotes ? ` ${doc.cityAdminNotes}` : ''}`,
    }).catch(() => {});
  }

  let recipientEmail = doc.customerEmail?.trim().toLowerCase();
  if (!recipientEmail && doc.customerId) {
    const buyer = await User.findById(doc.customerId).select('email').lean();
    recipientEmail = buyer?.email?.trim().toLowerCase();
  }

  if (recipientEmail && (hasProviderDetails || input.status === 'provider_shared' || input.status === 'contacted' || input.status === 'completed')) {
    void sendMail({
      category: 'support',
      to: recipientEmail,
      subject:
        doc.status === 'provider_shared'
          ? `Service Provider Details for ${doc.serviceName} (${doc.requestReference})`
          : `Update on Your Service Request: ${doc.serviceName} (${doc.requestReference})`,
      text: [
        `Hi ${doc.customerName},`,
        '',
        `Here is an update from Quicky City Admin for your ${doc.serviceName} request (${doc.requestReference}):`,
        `Status: ${doc.status.replaceAll('_', ' ').toUpperCase()}`,
        ...(doc.assignedProvider?.name ? [`Service Provider Name: ${doc.assignedProvider.name}`] : []),
        ...(doc.assignedProvider?.phone ? [`Service Provider Phone: ${doc.assignedProvider.phone}`] : []),
        ...(doc.assignedProvider?.address ? [`Service Provider Address: ${doc.assignedProvider.address}`] : []),
        ...(doc.assignedProvider?.notes ? [`Details / Instructions: ${doc.assignedProvider.notes}`] : []),
        ...(doc.cityAdminNotes ? [`City Admin Note: ${doc.cityAdminNotes}`] : []),
        '',
        'You can contact the service provider directly using the details above.',
      ].join('\n'),
    });
  }

  sendData(res, doc.toObject());
};
