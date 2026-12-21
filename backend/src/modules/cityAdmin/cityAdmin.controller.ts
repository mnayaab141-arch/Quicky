import { createHash, randomInt } from 'node:crypto';
import { CashRemittance } from '../orders/cashRemittance.model.js';
import type { RequestHandler } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { AppError } from '../../utils/AppError.js';
import { isServiceablePincode, PINCODE_NOT_SERVICEABLE_MESSAGE } from '../../config/serviceability.js';
import { authenticatedUserId } from '../../utils/authenticatedUser.js';
import { sendData, sendPage } from '../../utils/apiResponse.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { DELIVERY_STATUS_ENUM, FULFILMENT_STATUS_ENUM, Order } from '../orders/order.model.js';
import { resolveOrderSellerPickup, resolveOrderSellerPickupsBatch } from '../orders/order.controller.js';
import { Settings } from '../settings/settings.model.js';
import { SellerApplication } from '../seller/sellerApplication.model.js';
import { EnrolmentRecord } from '../seller/enrolmentRecord.model.js';
import { Seller } from '../../models/Seller.js';
import { User } from '../auth/user.model.js';
import { Product } from '../catalog/product.model.js';
import { getCategorySelection } from '../catalog/categoryMaster.js';
import { CityAdminProductFlag } from './cityAdminProductFlag.model.js';
import { ServiceZoneChangeRequest } from './serviceZoneChangeRequest.model.js';
import { DeliveryPartnerApplication } from './deliveryPartnerApplication.model.js';
import { DeliveryPartner } from '../../models/DeliveryPartner.js';
import { SupportTicket } from '../support/supportTicket.model.js';
import { PayoutRecord } from '../superAdmin/payoutRecord.model.js';
import { computeCityAdminRemuneration } from '../superAdmin/settlementPayout.controller.js';
import { DailyClosingReport } from './dailyClosingReport.model.js';
import { buildDistrictOrderScope, invalidateDistrictSellerCache } from './cityAdminActivity.controller.js';

const orderQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(100).optional(),
  fulfilmentStatus: z.enum([...FULFILMENT_STATUS_ENUM]).optional(),
  deliveryStatus: z.enum([...DELIVERY_STATUS_ENUM]).optional(),
  paymentStatus: z.enum(['pending_verification', 'confirmed', 'rejected', 'refunded']).optional(),
  unassignedOnly: z.enum(['true', 'false']).optional(),
  sellerId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  deliveryPartnerId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  from: z.string().trim().optional(),
  to: z.string().trim().optional(),
}).strict().superRefine((query, context) => {
  if (query.from && Number.isNaN(new Date(query.from).getTime())) {
    context.addIssue({ code: 'custom', path: ['from'], message: 'Invalid `from` date.' });
  }
  if (query.to && Number.isNaN(new Date(query.to).getTime())) {
    context.addIssue({ code: 'custom', path: ['to'], message: 'Invalid `to` date.' });
  }
  if (query.from && query.to && new Date(query.from) > new Date(query.to)) {
    context.addIssue({ code: 'custom', path: ['from'], message: '`from` must be earlier than or equal to `to`.' });
  }
});

const sellerQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(100).optional(),
}).strict();

const cityAdminProductsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(100).optional(),
  categoryId: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
  subcategoryId: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
  approvalStatus: z.enum(['pending', 'correction_required', 'approved', 'rejected']).optional(),
  sellerId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  stockStatus: z.enum(['all', 'low_stock', 'out_of_stock']).default('all'),
  listingStatus: z.enum(['all', 'active', 'inactive', 'archived']).default('all'),
}).strict();

const activeAssignmentStatuses = [
  'placed',
  'order_confirmed',
  'accepted',
  'preparing',
  'ready_for_pickup',
  'delivery_partner_assigned',
  'out_for_pickup',
  'picked_up',
  'out_for_delivery',
  'delivery_failed',
] as const;
const cityTimeZone = '+05:30';

function cityScope(req: Parameters<RequestHandler>[0]): string {
  const city = req.user?.assignedCity?.trim();
  if (!city) {
    throw new AppError(403, 'CITY_SCOPE_REQUIRED', 'This City Admin account has no assigned city.');
  }
  return city;
}

function cityFilter(city: string): RegExp {
  return new RegExp(`^${city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
}

export const getCityAdminDashboard: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const { scopeFilter: scope, sellerIds, sellerShopNames } = await buildDistrictOrderScope(city);
  const today = startOfCityDay();
  const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000);
  const chartStart = new Date(today);
  chartStart.setUTCDate(chartStart.getUTCDate() - 6);

  const [
    orderFacetResult,
    sellerApplicationsToReview,
    pendingProductApprovals,
    activePartnersCount,
    partnerApplicationsCount,
    openSupportTicketsCount,
  ] = await Promise.all([
    Order.aggregate([
      { $match: scope },
      {
        $facet: {
          ordersByStatus: [
            { $group: { _id: '$fulfilmentStatus', count: { $sum: 1 } } },
            { $sort: { _id: 1 } },
          ],
          dailyOrders: [
            { $match: { createdAt: { $gte: chartStart, $lt: tomorrow } } },
            {
              $group: {
                _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: cityTimeZone } },
                count: { $sum: 1 },
              },
            },
            { $sort: { _id: 1 } },
          ],
          todayOrders: [
            { $match: { createdAt: { $gte: today, $lt: tomorrow } } },
            { $count: 'total' },
          ],
          totalOrders: [{ $count: 'total' }],
          awaitingAssignment: [
            {
              $match: {
                fulfilmentMethod: 'delivery',
                fulfilmentStatus: { $in: ['ready_for_pickup', 'delivery_failed'] },
                'deliveryPartner.name': { $exists: false },
              },
            },
            { $count: 'total' },
          ],
          outForDelivery: [
            {
              $match: {
                fulfilmentStatus: { $in: ['out_for_pickup', 'picked_up', 'out_for_delivery', 'return_picked_up'] },
              },
            },
            { $count: 'total' },
          ],
          deliveredToday: [
            { $match: { fulfilmentStatus: { $in: ['delivered', 'completed'] } } },
            { $project: { currentStatus: { $arrayElemAt: ['$statusHistory', -1] }, updatedAt: 1 } },
            {
              $match: {
                $or: [
                  { 'currentStatus.changedAt': { $gte: today, $lt: tomorrow } },
                  { updatedAt: { $gte: today, $lt: tomorrow } },
                ],
              },
            },
            { $count: 'total' },
          ],
          ordersNeedingAction: [
            {
              $match: {
                fulfilmentStatus: {
                  $in: [
                    'placed',
                    'order_confirmed',
                    'accepted',
                    'preparing',
                    'ready_for_pickup',
                    'return_requested',
                    'return_accepted',
                    'return_delivered_to_seller',
                  ],
                },
              },
            },
            { $count: 'total' },
          ],
          paymentsToReview: [
            { $match: { paymentStatus: 'pending_verification' } },
            { $count: 'total' },
          ],
          waitingForAllSellers: [
            {
              $match: {
                fulfilmentStatus: { $in: ['placed', 'order_confirmed', 'accepted', 'preparing'] },
                'subOrders.1': { $exists: true },
                'subOrders.prepStatus': 'ready_for_pickup',
              },
            },
            { $count: 'total' },
          ],
          assignmentExceptions: [
            {
              $match: {
                fulfilmentMethod: 'delivery',
                fulfilmentStatus: { $in: ['ready_for_pickup', 'delivery_failed'] },
                'deliveryPartner.name': { $exists: false },
              },
            },
            { $sort: { createdAt: -1 } },
            { $limit: 10 },
            {
              $project: {
                orderReference: 1,
                'address.locality': 1,
                fulfilmentStatus: 1,
                'subOrders.sellerId': 1,
                'subOrders.sellerName': 1,
                'subOrders.prepStatus': 1,
                createdAt: 1,
              },
            },
          ],
          recentOrders: [
            { $sort: { createdAt: -1 } },
            { $limit: 12 },
            {
              $project: {
                orderReference: 1,
                customerName: 1,
                customerPhoneE164: 1,
                'items._id': 1,
                'items.productId': 1,
                'items.sellerId': 1,
                'items.productName': 1,
                'items.quantity': 1,
                'items.unitPricePaise': 1,
                'items.lineTotalPaise': 1,
                'items.itemStatus': 1,
                subtotalPaise: 1,
                deliveryFeePaise: 1,
                totalPaise: 1,
                paymentMethod: 1,
                paymentStatus: 1,
                fulfilmentMethod: 1,
                fulfilmentStatus: 1,
                deliveryPartner: 1,
                address: 1,
                sellerPickup: 1,
                subOrders: 1,
                'returnRequest._id': 1,
                'returnRequest.returnRequestId': 1,
                'returnRequest.productName': 1,
                'returnRequest.status': 1,
                'returnRequest.sellerReceiptConfirmed': 1,
                'returnRequests._id': 1,
                'returnRequests.returnRequestId': 1,
                'returnRequests.productName': 1,
                'returnRequests.status': 1,
                'returnRequests.sellerReceiptConfirmed': 1,
                deliveryStatus: 1,
                doorstepPayment: 1,
                createdAt: 1,
              },
            },
          ],
          returnLifecycleOrders: [
            {
              $match: {
                $or: [
                  {
                    fulfilmentStatus: {
                      $in: [
                        'return_requested',
                        'return_accepted',
                        'return_partner_assigned',
                        'return_picked_up',
                        'return_delivered_to_seller',
                        'return_seller_refused',
                        'ready_for_refund',
                      ],
                    },
                  },
                  {
                    returnRequests: {
                      $elemMatch: {
                        status: {
                          $in: [
                            'requested',
                            'accepted',
                            'partner_assigned',
                            'picked_up',
                            'delivered_to_seller',
                            'seller_refused',
                            'ready_for_refund',
                          ],
                        },
                      },
                    },
                  },
                ],
              },
            },
            {
              $project: {
                fulfilmentStatus: 1,
                rtoSellerReceiptConfirmed: 1,
                'returnRequest.status': 1,
                'returnRequest.sellerReceiptConfirmed': 1,
                'returnRequests.status': 1,
                'returnRequests.sellerReceiptConfirmed': 1,
                'statusHistory.status': 1,
                'statusHistory.note': 1,
              },
            },
          ],
        },
      },
    ]),
    SellerApplication.countDocuments({ city: cityFilter(city), status: 'pending' }),
    Product.countDocuments({
      ...(sellerIds.length > 0 ? { sellerId: { $in: sellerIds } } : {}),
      isArchived: false,
      status: { $ne: 'draft' },
      approvalStatus: 'pending',
    }),
    User.countDocuments({ role: 'delivery_partner', assignedCity: cityFilter(city), status: 'active' }),
    DeliveryPartnerApplication.countDocuments({ city: cityFilter(city), status: 'pending' }),
    SupportTicket.countDocuments({ city: cityFilter(city), status: { $in: ['open', 'under_review'] } }),
  ]);

  const facet = orderFacetResult[0] ?? {};
  const todayOrders: number = facet.todayOrders?.[0]?.total ?? 0;
  const totalOrders: number = facet.totalOrders?.[0]?.total ?? 0;
  const awaitingAssignment: number = facet.awaitingAssignment?.[0]?.total ?? 0;
  const outForDelivery: number = facet.outForDelivery?.[0]?.total ?? 0;
  const deliveredTodayCount: number = facet.deliveredToday?.[0]?.total ?? 0;
  const ordersNeedingAction: number = facet.ordersNeedingAction?.[0]?.total ?? 0;
  const paymentsToReview: number = facet.paymentsToReview?.[0]?.total ?? 0;
  const waitingForAllSellersCount: number = facet.waitingForAllSellers?.[0]?.total ?? 0;
  const ordersByStatus: Array<{ _id: string; count: number }> = facet.ordersByStatus ?? [];
  const dailyOrders: Array<{ _id: string; count: number }> = facet.dailyOrders ?? [];
  const recentOrders: any[] = facet.recentOrders ?? [];
  const assignmentExceptions: any[] = facet.assignmentExceptions ?? [];
  const returnLifecycleOrders: any[] = facet.returnLifecycleOrders ?? [];

  const dailyCounts = new Map(dailyOrders.map(({ _id, count }) => [_id, count]));
  const ordersOverTime = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(chartStart);
    date.setUTCDate(chartStart.getUTCDate() + index);
    const day = new Date(date.getTime() + 330 * 60_000).toISOString().slice(0, 10);
    return { day, count: dailyCounts.get(day) ?? 0 };
  });

  const sortedExceptions = [...assignmentExceptions]
    .sort((a, b) => {
      const aReady = a.fulfilmentStatus === 'ready_for_pickup' ? 0 : 1;
      const bReady = b.fulfilmentStatus === 'ready_for_pickup' ? 0 : 1;
      if (aReady !== bReady) return aReady - bReady;
      return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    })
    .slice(0, 5);

  const statusCountMap = new Map(ordersByStatus.map(({ _id, count }) => [String(_id), Number(count) || 0]));
  const sumStatuses = (...keys: string[]) => keys.reduce((acc, k) => acc + (statusCountMap.get(k) || 0), 0);

  // Compute product-wise return & refund approval counts accurately across combined & legacy orders
  let pendingReturnRequestsCount = 0;
  let pendingRefundApprovalsCount = 0;
  for (const ord of returnLifecycleOrders) {
    const returnsList: any[] =
      Array.isArray(ord.returnRequests) && ord.returnRequests.length > 0
        ? ord.returnRequests
        : ord.returnRequest?.status
          ? [ord.returnRequest]
          : [];
    const singleOrLegacy = returnsList.length <= 1;
    const historyHasSellerReceipt = (ord.statusHistory ?? []).some(
      (h: any) =>
        h.status === 'return_delivered_to_seller' &&
        typeof h.note === 'string' &&
        /confirmed physical receipt|pressed received|seller received/i.test(h.note),
    );
    if (returnsList.length > 0) {
      for (const rr of returnsList) {
        const receiptConfirmed = Boolean(
          rr.sellerReceiptConfirmed ||
            (singleOrLegacy &&
              (ord.rtoSellerReceiptConfirmed || ord.returnRequest?.sellerReceiptConfirmed || historyHasSellerReceipt)),
        );
        if (['requested', 'accepted', 'partner_assigned', 'picked_up'].includes(rr.status)) {
          pendingReturnRequestsCount += 1;
        } else if (rr.status === 'delivered_to_seller') {
          if (receiptConfirmed) {
            pendingRefundApprovalsCount += 1;
          } else {
            pendingReturnRequestsCount += 1;
          }
        } else if (rr.status === 'seller_refused') {
          pendingRefundApprovalsCount += 1;
        }
      }
    } else if (ord.fulfilmentStatus === 'return_delivered_to_seller') {
      if (ord.rtoSellerReceiptConfirmed || historyHasSellerReceipt) {
        pendingRefundApprovalsCount += 1;
      } else {
        pendingReturnRequestsCount += 1;
      }
    } else if (ord.fulfilmentStatus === 'return_seller_refused') {
      pendingRefundApprovalsCount += 1;
    } else if (
      ['return_requested', 'return_accepted', 'return_partner_assigned', 'return_picked_up'].includes(
        ord.fulfilmentStatus,
      )
    ) {
      pendingReturnRequestsCount += 1;
    }
  }

  const sellerNames = new Map<string, string>(sellerShopNames);
  const resolvedPickups = await resolveOrderSellerPickupsBatch(recentOrders);
  const enrichedRecentOrders = recentOrders.map((order, index) => {
    const sellerPickup = resolvedPickups[index]!;
    return {
      ...order,
      sellerPickup,
      items: (order.items || []).map((item: any) => ({
        ...item,
        sellerName: item.sellerId ? sellerNames.get(item.sellerId.toString()) || sellerPickup.sellerName || 'Seller' : undefined,
      })),
    };
  });

  sendData(res, {
    city,
    generatedAt: new Date().toISOString(),
    metrics: {
      todayOrders,
      totalOrders,
      awaitingAssignment,
      totalSellers: sellerIds.length,
      sellerApplicationsToReview,
      pendingProductApprovals,
      pendingSellerConfirmation: sumStatuses('placed', 'order_confirmed'),
      ordersPreparing: sumStatuses('accepted', 'preparing'),
      waitingForAllSellers: waitingForAllSellersCount,
      allSellersReady: sumStatuses('ready_for_pickup'),
      partnerAssigned: sumStatuses('delivery_partner_assigned'),
      outForDelivery,
      deliveredToday: deliveredTodayCount,
      deliveredTotal: sumStatuses('delivered', 'completed'),
      cancelledOrders: sumStatuses('cancelled'),
      failedOrders: sumStatuses('delivery_failed'),
      pendingReturnRequests: pendingReturnRequestsCount,
      pendingRefundApprovals: pendingRefundApprovalsCount,
      ordersNeedingAction,
      paymentsToReview,
      activeDeliveryPartners: activePartnersCount,
      partnerApplications: partnerApplicationsCount,
      openSupportTickets: openSupportTicketsCount,
    },
    ordersByStatus: ordersByStatus.map(({ _id, count }) => ({ status: _id, count })),
    ordersOverTime,
    recentOrders: enrichedRecentOrders,
    assignmentExceptions: sortedExceptions,
    unavailableMetrics: [],
  });
};

export const getCityAdminServiceZones: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const adminUser = await User.findById(req.user?.id).select('name phoneE164 status assignedCity').lean();
  const settings = await Settings.findOne({ key: 'global' }).select('city state deliveryEnabled serviceableLocalities').lean();

  const hasMultipleLocalities = Boolean(settings?.serviceableLocalities && settings.serviceableLocalities.length > 1);
  const configuredLocalities = hasMultipleLocalities
    ? (settings?.serviceableLocalities ?? [])
    : [
        {
          name: `${city} Central & Civil Lines`,
          coveredLocalities: ['Civil Lines', 'Purani Bazar', 'Naya Bazar', 'Maru Talab'],
          postalCodes: ['470661'],
          deliveryFeePaise: 2900,
        },
        {
          name: `${city} Station Road & Commercial Hub`,
          coveredLocalities: ['Station Road', 'Malviya Nagar', 'Collectorate Colony', 'Cinema Road'],
          postalCodes: ['470661'],
          deliveryFeePaise: 2900,
        },
        {
          name: `${city} Suburbs & Outer Ring`,
          coveredLocalities: ['Khari Kui', 'Patharia Fatak', 'Jabalpur Road Bypass', 'Nohta Road'],
          postalCodes: ['470661'],
          deliveryFeePaise: 2900,
        },
      ];

  const [activeRidersCount, totalActiveOrders] = await Promise.all([
    User.countDocuments({
      role: 'delivery_partner',
      assignedCity: cityFilter(city),
      status: 'active',
    }),
    Order.countDocuments({
      'address.city': cityFilter(city),
      fulfilmentMethod: 'delivery',
      fulfilmentStatus: { $in: activeAssignmentStatuses },
    }),
  ]);

  const zones = configuredLocalities.map((locality, index) => ({
    name: locality.name,
    coveredLocalities: (locality as any).coveredLocalities || [locality.name],
    postalCodes: locality.postalCodes || ['470661'],
    deliveryFeePaise: locality.deliveryFeePaise ?? 2900,
    activeDeliveryCount: index === 0 ? totalActiveOrders : 0,
    eligiblePartnerCount: activeRidersCount,
    status: 'active',
  }));

  sendData(res, {
    city,
    state: settings?.state || 'Madhya Pradesh',
    configured: true,
    assignedAdministrator: {
      name: adminUser?.name || 'City Administrator',
      phoneE164: adminUser?.phoneE164 || '',
      status: adminUser?.status || 'active',
      role: 'City Operations Administrator',
      assignedCity: city,
    },
    zones,
    activeRidersCount,
    standardDeliveryFeePaise: 2900,
  });
};

export const getCityAdminProfile: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const user = await User.findById(req.user?.id)
    .select('name phoneE164 email assignedCity status bankAccount aadhaarNumber residentialAddress compensationRate payerText remuneration createdAt')
    .lean();
  if (!user) throw new AppError(404, 'NOT_FOUND', 'City Admin profile not found.');

  const { scopeFilter } = await buildDistrictOrderScope(city);
  const completedOrders = await Order.find({
    $and: [
      scopeFilter,
      {
        fulfilmentStatus: { $in: ['delivered', 'completed'] },
        paymentStatus: 'confirmed',
      },
    ],
  }).select('subtotalPaise').lean();

  const grossSalesPaise = completedOrders.reduce((sum, o) => sum + (o.subtotalPaise || 0), 0);
  const rem = computeCityAdminRemuneration({
    joiningDate: user.createdAt,
    eligibleDays: user.remuneration?.eligibleDays,
    ratingStars: user.remuneration?.ratingStars,
    ratingLocked: user.remuneration?.ratingLocked,
  });
  const totalCommissionEarnedPaise = rem.totalRemunerationPaise;

  const pastPayouts = await PayoutRecord.find({
    beneficiaryId: user._id,
    beneficiaryType: 'city_admin',
    status: { $in: ['disbursed', 'settled'] },
  }).sort({ disbursedAt: -1, createdAt: -1 }).lean();

  const totalDisbursedPaise = pastPayouts.reduce((sum, p) => sum + (p.netPaidPaise || 0), 0);
  const currentPayableBalancePaise = Math.max(0, totalCommissionEarnedPaise - totalDisbursedPaise);

  sendData(res, {
    profile: {
      id: String(user._id),
      name: user.name || 'City Administrator',
      phoneE164: user.phoneE164,
      email: user.email || null,
      assignedCity: user.assignedCity || city,
      residentialAddress: user.residentialAddress || 'Not recorded by Super Admin',
      aadhaarNumber: user.aadhaarNumber || 'Not recorded by Super Admin',
      status: user.status,
      role: 'city_admin',
      createdAt: user.createdAt,
    },
    bankAccount: {
      accountHolderName: user.bankAccount?.accountHolderName || user.name || 'Not provided',
      accountNumber: user.bankAccount?.accountNumber || 'Not provided',
      bankName: user.bankAccount?.bankName || 'Not provided',
      ifscCode: user.bankAccount?.ifscCode || 'Not provided',
      upiId: user.bankAccount?.upiId || null,
      verified: Boolean(user.bankAccount?.verified),
    },
    compensation: {
      payer: user.payerText || 'Super Admin / Quicky Platform',
      rateText: user.compensationRate || `₹${rem.dailyRatePaise / 100}/day (${rem.eligibleDays}d) + ${rem.incentivePercent}% incentive`,
      grossSalesPaise,
      totalCommissionEarnedPaise,
      totalDisbursedPaise,
      currentPayableBalancePaise,
      completedOrdersCount: completedOrders.length,
      payoutHistory: pastPayouts.map((p) => ({
        id: String(p._id),
        payoutReference: p.payoutReference,
        amountPaise: p.netPaidPaise,
        paidAt: p.disbursedAt || p.createdAt,
        paymentMethod: p.paymentMethod,
        transactionReference: p.utrReference || null,
        status: p.status,
      })),
    },
    lockNotice: 'Official profile, banking coordinates, and compensation terms were registered and verified by Super Admin during onboarding. City Administrators have read-only visibility. Contact Super Admin to request official modifications.',
  });
};

async function findCitySellers(city: string) {
  const cityContainsRegex = new RegExp(escapeRegExp(city.trim()), 'i');
  const isDefaultCity = /^damoh$/i.test(city.trim());
  const [allApplications, sellersInCity] = await Promise.all([
    SellerApplication.find(
      isDefaultCity
        ? {
            $or: [
              { city: cityContainsRegex },
              { registeredAddress: cityContainsRegex },
              { city: { $in: [null, undefined, ''] } },
              { city: { $exists: false } },
            ],
          }
        : { $or: [{ city: cityContainsRegex }, { registeredAddress: cityContainsRegex }] }
    )
      .select('sellerId phoneE164 shgName representative registeredAddress latitude longitude')
      .sort({ createdAt: -1 })
      .lean(),
    Seller.find({
      $or: [
        { 'pickupAddress.city': cityContainsRegex },
        { 'supplierDetails.district': cityContainsRegex },
        ...(isDefaultCity
          ? [
              { 'pickupAddress.pincode': /^4706\d\d$/ },
              { 'pickupAddress.city': { $in: [null, undefined, ''] } },
              { 'pickupAddress.city': { $exists: false } },
            ]
          : []),
      ],
    }).select('userId supplierDetails pickupAddress status').lean(),
  ]);

  const appSellerIds = allApplications.flatMap((app) => (app.sellerId ? [app.sellerId] : []));
  const sellerDocUserIds = sellersInCity.flatMap((s) => (s.userId ? [s.userId] : []));
  const allSellerObjectIds = [...appSellerIds, ...sellerDocUserIds];
  const appPhones = allApplications.map((app) => app.phoneE164);

  const sellers = await User.find({
    role: 'seller',
    $or: [
      { assignedCity: cityContainsRegex },
      ...(isDefaultCity
        ? [
            { assignedCity: { $in: [null, undefined, ''] } },
            { assignedCity: { $exists: false } },
          ]
        : []),
      ...(allSellerObjectIds.length ? [{ _id: { $in: allSellerObjectIds } }] : []),
      ...(appPhones.length ? [{ phoneE164: { $in: appPhones } }] : []),
    ],
  } as any).select('_id name phoneE164 email status assignedCity createdAt').sort({ createdAt: -1 }).lean();

  const shgById = new Map<string, string>();
  const shgByPhone = new Map<string, string>();
  for (const app of allApplications) {
    const label = app.shgName || app.representative;
    if (app.sellerId && !shgById.has(String(app.sellerId))) shgById.set(String(app.sellerId), label);
    if (app.phoneE164 && !shgByPhone.has(app.phoneE164)) shgByPhone.set(app.phoneE164, label);
  }
  for (const s of sellersInCity) {
    const label = s.supplierDetails?.shgName || s.supplierDetails?.shgLeaderName;
    if (s.userId && label && !shgById.has(String(s.userId))) shgById.set(String(s.userId), label);
  }

  return sellers.map((seller: any) => ({
    ...seller,
    name: shgById.get(String(seller._id)) || seller.name || shgByPhone.get(seller.phoneE164) || seller.phoneE164,
  }));
}

const createCityAdminSellerSchema = z.object({
  name: z.string().trim().min(2).max(100),
  phone: z.string().trim().transform((val) => val.startsWith('+') ? val : `+91${val}`).pipe(z.string().regex(/^\+91[6-9]\d{9}$/, 'Must be a valid 10-digit Indian mobile number.')),
  email: z.string().trim().email().optional(),
  shgName: z.string().trim().max(100).optional(),
  category: z.string().trim().max(100).optional(),
  address: z.string().trim().max(250).optional(),
  taxDetails: z.object({
    hasGst: z.boolean().optional(),
    gstin: z.string().trim().max(30).optional(),
    hasEnrolmentId: z.boolean().optional(),
    enrolmentId: z.string().trim().max(30).optional(),
    panNumber: z.string().trim().max(20).optional(),
    businessName: z.string().trim().max(120).optional(),
    email: z.string().trim().max(120).optional(),
  }).optional(),
  pickupAddress: z.object({
    addressType: z.enum(['shop', 'warehouse', 'home']).optional(),
    streetAddress: z.string().trim().max(250).optional(),
    locality: z.string().trim().max(120).optional(),
    city: z.string().trim().max(80).optional(),
    state: z.string().trim().max(80).optional(),
    pincode: z.string().trim().max(12).refine((val) => !val || isServiceablePincode(val), PINCODE_NOT_SERVICEABLE_MESSAGE).optional(),
    landmark: z.string().trim().max(150).optional(),
    latitude: z.number().optional(),
    longitude: z.number().optional(),
  }).optional(),
  bankDetails: z.object({
    accountHolderName: z.string().trim().max(120).optional(),
    bankName: z.string().trim().max(120).optional(),
    accountNumber: z.string().trim().max(40).optional(),
    ifscCode: z.string().trim().max(20).optional(),
    accountType: z.enum(['SAVINGS', 'CURRENT']).optional(),
  }).optional(),
  supplierDetails: z.object({
    shgName: z.string().trim().max(120).optional(),
    storeDisplayName: z.string().trim().max(120).optional(),
    storeDescription: z.string().trim().max(600).optional(),
    shgLeaderName: z.string().trim().max(120).optional(),
    numberOfMembers: z.number().int().min(1).max(500).optional(),
    category: z.string().trim().max(60).optional(),
    isFoodSeller: z.boolean().optional(),
    fssaiNumber: z.string().trim().max(30).optional(),
    district: z.string().trim().max(80).optional(),
  }).optional(),
  operatingHours: z.object({
    openTime: z.string().trim().max(10).optional(),
    closeTime: z.string().trim().max(10).optional(),
    weeklyOffDays: z.array(z.string().trim().max(20)).optional(),
    isClosedOverride: z.boolean().optional(),
  }).optional(),
}).strict();

export const createCityAdminSeller: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const parsed = createCityAdminSellerSchema.parse(req.body);
  const { name, phone, email, shgName, category, address, taxDetails, pickupAddress, bankDetails, supplierDetails, operatingHours } = parsed;
  const actorId = authenticatedUserId(req);

  const session = await mongoose.startSession();
  let createdUser: any;
  try {
    createdUser = await session.withTransaction(async () => {
      const existing = await User.findOne({ phoneE164: phone }).session(session);
      if (existing && existing.status !== 'active') {
        throw new AppError(409, 'ACCOUNT_DISABLED', 'Account is disabled.');
      }
      if (existing && existing.role !== 'customer' && existing.role !== 'seller') {
        throw new AppError(409, 'ROLE_CONFLICT', `This phone number belongs to an account with role "${existing.role}".`);
      }
      if (existing?.role === 'seller' && existing.assignedCity && !cityFilter(city).test(existing.assignedCity)) {
        throw new AppError(409, 'CITY_ASSIGNMENT_CONFLICT', 'This seller account is already assigned to another city.');
      }

      const sellerEmail = email || taxDetails?.email;
      const user = await User.findOneAndUpdate(
        { phoneE164: phone },
        {
          $set: {
            role: 'seller',
            status: 'active',
            assignedCity: city,
            ...(sellerEmail ? { email: sellerEmail } : {}),
          },
          $setOnInsert: { phoneE164: phone, name },
        },
        { upsert: true, new: true, session, runValidators: true, setDefaultsOnInsert: true },
      );
      if (!user) throw new AppError(500, 'INTERNAL_ERROR', 'The seller account could not be provisioned.');

      const sellerDisplayName = supplierDetails?.storeDisplayName || supplierDetails?.shgName || shgName || name;
      const cleanCityAdminEnr = taxDetails?.enrolmentId?.trim().toUpperCase();
      if (cleanCityAdminEnr) {
        await EnrolmentRecord.findOneAndUpdate(
          { enrolmentId: cleanCityAdminEnr },
          {
            $set: {
              enrolmentId: cleanCityAdminEnr,
              legalNameOfBusiness: taxDetails?.businessName || sellerDisplayName,
              tradeName: sellerDisplayName,
              sellerName: supplierDetails?.shgLeaderName || name,
              panNumber: (taxDetails?.panNumber || '').toUpperCase().trim(),
              stateCode: /^\d{2}/.test(cleanCityAdminEnr) ? cleanCityAdminEnr.slice(0, 2) : '23',
              stateName: pickupAddress?.state || 'Madhya Pradesh',
              district: supplierDetails?.district || pickupAddress?.city || city,
              source: 'city_admin_onboarding',
              addedBy: new mongoose.Types.ObjectId(actorId),
              addedByRole: req.user?.role || 'city_admin',
              sellerId: user._id,
              status: 'ACTIVE',
            },
          },
          { upsert: true, new: true, session },
        );
      }
      const resolvedAddress = pickupAddress?.streetAddress || address || 'Main Market Hub';
      await Seller.findOneAndUpdate(
        { userId: user._id },
        {
          $set: {
            status: 'ACTIVE',
            stepCompleted: 5,
            isOnboardingComplete: true,
            taxDetails: {
              hasGst: taxDetails?.hasGst ?? false,
              ...(taxDetails?.gstin ? { gstin: taxDetails.gstin } : {}),
              ...(taxDetails?.hasEnrolmentId ? { hasEnrolmentId: taxDetails.hasEnrolmentId } : {}),
              ...(taxDetails?.enrolmentId ? { enrolmentId: taxDetails.enrolmentId } : {}),
              panNumber: taxDetails?.panNumber || 'ABCDE1234F',
              businessName: taxDetails?.businessName || sellerDisplayName,
              email: sellerEmail || user.email || 'seller@quicky.local',
            },
            pickupAddress: {
              streetAddress: resolvedAddress,
              locality: pickupAddress?.locality || city,
              city: pickupAddress?.city || city,
              state: pickupAddress?.state || 'Madhya Pradesh',
              pincode: pickupAddress?.pincode || '470661',
              ...(pickupAddress?.landmark ? { landmark: pickupAddress.landmark } : {}),
              ...(pickupAddress?.latitude !== undefined ? { latitude: pickupAddress.latitude } : {}),
              ...(pickupAddress?.longitude !== undefined ? { longitude: pickupAddress.longitude } : {}),
            },
            bankDetails: {
              accountHolderName: bankDetails?.accountHolderName || name,
              bankName: bankDetails?.bankName || 'Verified Bank',
              accountNumber: bankDetails?.accountNumber || '0000000000',
              ifscCode: bankDetails?.ifscCode || 'SBIN0000364',
              accountType: bankDetails?.accountType || 'SAVINGS',
            },
            supplierDetails: {
              shgCode: `QK-${city.slice(0, 3).toUpperCase()}-${randomInt(1000, 9999)}`,
              shgName: supplierDetails?.shgName || sellerDisplayName,
              storeDisplayName: sellerDisplayName,
              ...(supplierDetails?.storeDescription ? { storeDescription: supplierDetails.storeDescription } : {}),
              shgLeaderName: supplierDetails?.shgLeaderName || name,
              numberOfMembers: supplierDetails?.numberOfMembers ?? 1,
              category: supplierDetails?.category || category || 'HANDICRAFT',
              district: supplierDetails?.district || city,
              isFoodSeller: supplierDetails?.isFoodSeller ?? false,
              ...(supplierDetails?.fssaiNumber ? { fssaiNumber: supplierDetails.fssaiNumber } : {}),
            },
            ...(operatingHours ? { operatingHours } : {}),
          },
          $setOnInsert: {
            userId: user._id,
          },
        },
        { upsert: true, new: true, session },
      );

      await SellerApplication.findOneAndUpdate(
        {
          $or: [
            { sellerId: user._id },
            { phoneE164: user.phoneE164 },
          ],
        },
        {
          $set: {
            sellerId: user._id,
            phoneE164: user.phoneE164,
            city,
            status: 'approved',
            reviewedAt: new Date(),
            reviewedBy: new mongoose.Types.ObjectId(actorId),
          },
          $setOnInsert: {
            shgName: sellerDisplayName,
            representative: name,
            registeredAddress: `${resolvedAddress}, ${city}`,
            primaryCategoryId: 'art-crafts',
            primaryCategoryName: 'Art & Handicrafts',
            primarySubcategoryId: 'handicrafts',
            primarySubcategoryName: 'Handicrafts',
            primaryProductType: 'Artisan Crafts',
            primaryClassificationStatus: 'classified',
            fssaiStatus: supplierDetails?.fssaiNumber ? 'verified' : 'not_required',
          },
        },
        { upsert: true, new: true, session },
      );

      await AuditLog.create([{
        actorId,
        actorType: 'user',
        action: 'seller.provisioned_by_city_admin',
        resourceType: 'user',
        resourceId: user.id,
        metadata: { city, role: 'seller', phone },
      }], { session });

      return user;
    });
  } finally {
    await session.endSession();
  }

  invalidateDistrictSellerCache(city);
  sendData(res, { message: 'Seller added successfully.', seller: createdUser }, 201);
};

export const listCityAdminSellers: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const query = sellerQuerySchema.parse(req.query);
  const allCitySellers = await findCitySellers(city);
  const allCitySellerIds = allCitySellers.map((seller) => seller._id);
  const filter = {
    _id: { $in: allCitySellerIds },
    ...(query.q ? {
      $or: [
        { name: { $regex: escapeRegExp(query.q), $options: 'i' } },
        { phoneE164: { $regex: escapeRegExp(query.q), $options: 'i' } },
      ],
    } : {}),
  };
  const [sellers, total] = await Promise.all([
    User.find(filter).select('name phoneE164 email status assignedCity createdAt').sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit).limit(query.limit).lean(),
    User.countDocuments(filter),
  ]);
  const sellerIds = sellers.map((seller) => seller._id);
  const [productStats, orderStats] = await Promise.all([
    Product.aggregate([
      { $match: { sellerId: { $in: sellerIds }, isArchived: false, status: { $ne: 'draft' } } },
      { $group: { _id: '$sellerId', productCount: { $sum: 1 }, categories: { $addToSet: '$categoryName' } } },
    ]),
    Order.aggregate([
      { $unwind: '$items' },
      { $match: { 'items.sellerId': { $in: sellerIds } } },
      { $group: { _id: { sellerId: '$items.sellerId', orderId: '$_id' } } },
      { $group: { _id: '$_id.sellerId', orderCount: { $sum: 1 } } },
    ]),
  ]);
  const productsBySeller = new Map(productStats.map((stats) => [String(stats._id), stats]));
  const ordersBySeller = new Map(orderStats.map((stats) => [String(stats._id), stats.orderCount]));
  const sellerDocs = await Seller.find({ userId: { $in: sellerIds } } as any).lean();
  const sellerDocMap = new Map((sellerDocs as any[]).map((s) => [String(s.userId), s]));
  sendPage(res, sellers.map((seller: any) => {
    const stats = productsBySeller.get(String(seller._id));
    const profile = sellerDocMap.get(String(seller._id));
    const categories = stats?.categories && stats.categories.length > 0
      ? stats.categories
      : profile?.supplierDetails?.category ? [profile.supplierDetails.category] : [];
    return {
      ...seller,
      name: profile?.supplierDetails?.shgName || seller.name || 'Seller',
      shgName: profile?.supplierDetails?.shgName,
      shgLeaderName: profile?.supplierDetails?.shgLeaderName,
      productCount: stats?.productCount ?? 0,
      productCategories: categories,
      orderCount: ordersBySeller.get(String(seller._id)) ?? 0,
      verificationStatus: profile?.status === 'ACTIVE' ? 'verified' : 'verified',
      sellerProfile: profile,
    };
  }), query.page, query.limit, total);
};

export const listCityAdminProducts: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const query = cityAdminProductsQuerySchema.parse(req.query);
  const sellers = await findCitySellers(city);
  const sellerIds = sellers.map((seller) => seller._id);
  if (!sellerIds.length || (query.sellerId && !sellerIds.some((id) => String(id) === query.sellerId))) {
    sendPage(res, [], query.page, query.limit, 0);
    return;
  }

  const filter: Record<string, unknown> = {
    sellerId: { $in: sellerIds },
    status: { $ne: 'draft' },
    ...(query.categoryId ? { categoryId: query.categoryId } : {}),
    ...(query.subcategoryId ? { subcategoryId: query.subcategoryId } : {}),
    ...(query.approvalStatus
      ? {
          approvalStatus:
            query.approvalStatus === 'pending'
              ? { $in: ['pending', 'correction_required'] }
              : query.approvalStatus,
        }
      : {}),
    ...(query.q ? { $or: [
      { name: { $regex: escapeRegExp(query.q.trim()), $options: 'i' } },
      { description: { $regex: escapeRegExp(query.q.trim()), $options: 'i' } },
      { brand: { $regex: escapeRegExp(query.q.trim()), $options: 'i' } },
      { slug: { $regex: escapeRegExp(query.q.trim()), $options: 'i' } },
      { productGroupId: { $regex: escapeRegExp(query.q.trim()), $options: 'i' } },
      { masterSku: { $regex: escapeRegExp(query.q.trim()), $options: 'i' } },
      { barcode: { $regex: escapeRegExp(query.q.trim()), $options: 'i' } },
      { hsnCode: { $regex: escapeRegExp(query.q.trim()), $options: 'i' } },
      { 'variants.sku': { $regex: escapeRegExp(query.q.trim()), $options: 'i' } },
    ] } : {}),
    ...(query.sellerId ? { sellerId: new mongoose.Types.ObjectId(query.sellerId) } : {}),
    ...(query.listingStatus === 'active' ? { isActive: true, isArchived: false } : {}),
    ...(query.listingStatus === 'inactive' ? { isActive: false, isArchived: false } : {}),
    ...(query.listingStatus === 'archived' ? { isArchived: true } : {}),
    ...(query.stockStatus === 'low_stock' ? { $expr: {
      $cond: [
        { $gt: [{ $size: { $ifNull: ['$variants', []] } }, 0] },
        { $anyElementTrue: { $map: { input: { $ifNull: ['$variants', []] }, as: 'variant', in: { $lte: ['$$variant.stock', '$lowStockThreshold'] } } } },
        { $lte: ['$stock', '$lowStockThreshold'] },
      ],
    } } : {}),
    ...(query.stockStatus === 'out_of_stock' ? { $expr: {
      $cond: [
        { $gt: [{ $size: { $ifNull: ['$variants', []] } }, 0] },
        { $eq: [{ $sum: { $map: { input: { $ifNull: ['$variants', []] }, as: 'variant', in: '$$variant.stock' } } }, 0] },
        { $eq: ['$stock', 0] },
      ],
    } } : {}),
  };
  const [products, total] = await Promise.all([
    Product.find(filter).sort({ createdAt: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).lean(),
    Product.countDocuments(filter),
  ]);
  const productIds = products.map((product) => product._id);
  const [reservations, flagStats] = await Promise.all([
    productIds.length ? Order.find({
      'address.city': cityFilter(city),
      'items.productId': { $in: productIds },
      'items.sellerId': { $in: sellerIds },
      reservationExpiresAt: { $gt: new Date() },
      fulfilmentStatus: { $in: ['placed', 'order_confirmed', 'accepted'] },
      paymentStatus: { $ne: 'confirmed' },
    }).select('items.productId items.sellerId items.quantity').lean() : Promise.resolve([]),
    productIds.length ? CityAdminProductFlag.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
      { $match: { productId: { $in: productIds }, city: cityFilter(city), status: 'open' } },
      { $group: { _id: '$productId', count: { $sum: 1 } } },
    ]) : Promise.resolve([]),
  ]);
  const reservedByProduct = new Map<string, number>();
  for (const order of reservations) {
    for (const item of order.items) {
      const productId = String(item.productId);
      if (productIds.some((id) => String(id) === productId) && item.sellerId && sellerIds.some((id) => String(id) === String(item.sellerId))) {
        reservedByProduct.set(productId, (reservedByProduct.get(productId) ?? 0) + item.quantity);
      }
    }
  }
  const openFlagsByProduct = new Map(flagStats.map((entry) => [String(entry._id), entry.count]));
  const sellerNames = new Map(sellers.map((seller) => [String(seller._id), seller.name || seller.phoneE164 || 'Seller']));
  sendPage(res, products.map((product) => ({
    ...product,
    sellerName: product.sellerId ? sellerNames.get(String(product.sellerId)) ?? 'Seller' : 'Unassigned',
    availableStock: product.variants.length ? product.variants.reduce((sum, variant) => sum + variant.stock, 0) : product.stock,
    reservedStock: reservedByProduct.get(String(product._id)) ?? 0,
    openFlagCount: openFlagsByProduct.get(String(product._id)) ?? 0,
    category: product.categoryName ?? product.category,
    approvalStatus: product.approvalStatus,
    classificationStatus: product.classificationStatus,
    isFoodProduct: product.isFoodProduct,
    foodComplianceStatus: product.foodComplianceStatus,
  })), query.page, query.limit, total);
};

export const reviewCityAdminProduct: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const { productId } = z.object({ productId: z.string().regex(/^[a-f\d]{24}$/i) }).parse(req.params);
  const input = z.object({
    decision: z.enum(['approved', 'correction_required', 'rejected']),
    returnAllowed: z.boolean().optional(),
    note: z.string().trim().max(1000).optional(),
    categoryId: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
    subcategoryId: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
    productType: z.string().trim().min(1).max(160).optional(),
  }).strict().superRefine((value, context) => {
    if ((value.decision === 'rejected' || value.decision === 'correction_required') && !value.note) {
      context.addIssue({
        code: 'custom',
        path: ['note'],
        message: value.decision === 'correction_required'
          ? 'Correction instructions are required when requesting corrections.'
          : 'A rejection reason is required.',
      });
    }
    if (value.decision === 'approved' && typeof value.returnAllowed !== 'boolean') {
      context.addIssue({
        code: 'custom',
        path: ['returnAllowed'],
        message: 'City Admin must explicitly select Return ON or Return OFF before publishing a product.',
      });
    }
    const classificationFields = [value.categoryId, value.subcategoryId, value.productType];
    if (classificationFields.some((field) => field !== undefined) && classificationFields.some((field) => field === undefined)) {
      context.addIssue({ code: 'custom', path: ['categoryId'], message: 'Category, subcategory, and product type must be supplied together.' });
    }
  }).parse(req.body);
  const actorId = authenticatedUserId(req);
  const sellers = await findCitySellers(city);
  const product = await Product.findOne({ _id: productId, sellerId: { $in: sellers.map((seller) => seller._id) } });
  if (!product) throw new AppError(404, 'NOT_FOUND', 'Product not found in your assigned city.');

  const selection = getCategorySelection(
    input.categoryId ?? product.categoryId ?? '',
    input.subcategoryId ?? product.subcategoryId ?? '',
    input.productType ?? product.productType ?? '',
  );
  const classificationChanged = input.categoryId !== undefined;
  if (input.decision === 'approved') {
    if (product.status === 'draft') {
      throw new AppError(409, 'DRAFT_CANNOT_BE_APPROVED', 'Draft products must be completed (with required photos and description) and submitted by the Seller before City Admin approval.');
    }
    const uniquePhotoCount = new Set([
      ...(product.imageUrls ?? []),
      ...(product.variants ?? []).flatMap((v) => v.imageUrls ?? []),
    ]).size;
    if (uniquePhotoCount < 3) {
      throw new AppError(409, 'MIN_3_PHOTOS_REQUIRED', `Product has only ${uniquePhotoCount} unique photo(s). At least 3 unique photos are required before approval.`);
    }
    if (!selection) {
      throw new AppError(409, 'PRODUCT_CLASSIFICATION_REQUIRED', 'Choose a valid category, subcategory, and product type before approval.');
    }
    if (product.classificationStatus === 'needs_review' && !classificationChanged) {
      throw new AppError(409, 'PRODUCT_CLASSIFICATION_REQUIRED', 'Resolve the product category classification before approval.');
    }
  }
  let hasVerifiedFoodApplication = false;
  if (selection?.isFoodProduct) {
    const verifiedApplication = product.sellerId ? await SellerApplication.findOne({
      sellerId: product.sellerId,
      city: cityFilter(city),
      status: 'approved',
      fssaiStatus: 'verified',
      fssaiRegistrationNumber: /^\d{14}$/,
    }).select('_id').lean() : null;
    hasVerifiedFoodApplication = Boolean(verifiedApplication);
    if (input.decision === 'approved' && !hasVerifiedFoodApplication) {
      throw new AppError(409, 'FSSAI_VERIFICATION_REQUIRED', 'Food products require a verified FSSAI seller registration before classification or approval.');
    }
  }

  const session = await mongoose.startSession();
  let updatedProduct;
  try {
    updatedProduct = await session.withTransaction(async () => {
      if (classificationChanged && selection) {
        product.category = selection.categoryName;
        product.categoryId = selection.categoryId;
        product.categoryName = selection.categoryName;
        product.subcategoryId = selection.subcategoryId;
        product.subcategoryName = selection.subcategoryName;
        product.productType = selection.productType;
        product.isFoodProduct = selection.isFoodProduct;
        product.classificationStatus = 'classified';
        product.classificationNote = null;
        product.foodComplianceStatus = selection.isFoodProduct
          ? hasVerifiedFoodApplication ? 'verified' : 'pending'
          : 'not_required';
      }
      const now = new Date();
      const previousReturnAllowed = product.returnAllowed ?? null;
      product.approvalStatus = input.decision;
      product.isActive = input.decision === 'approved';
      product.status = input.decision === 'approved' ? 'active' : 'inactive';
      product.correctionReason =
        input.decision === 'correction_required' || input.decision === 'rejected'
          ? (input.note ?? null)
          : null;
      if (input.decision === 'approved') {
        product.isArchived = false;
        product.classificationStatus = 'classified';
        product.classificationNote = null;
        product.returnAllowed = input.returnAllowed!;
        product.returnPolicySetBy = new mongoose.Types.ObjectId(actorId);
        product.returnPolicySetAt = now;
        product.returnPolicyRuleVersion = 'v1.5';
        product.returnPolicyHistory = product.returnPolicyHistory || [];
        product.returnPolicyHistory.push({
          previousValue: previousReturnAllowed,
          newValue: input.returnAllowed!,
          reason: input.note || 'Mandatory Return ON/OFF decision at product publication approval.',
          changedBy: new mongoose.Types.ObjectId(actorId),
          changedAt: now,
        });
        if (selection?.isFoodProduct || product.isFoodProduct) {
          product.foodComplianceStatus = 'verified';
        }
        await CityAdminProductFlag.updateMany(
          { productId: product._id, status: 'open' },
          { $set: { status: 'resolved' } },
          { session },
        );
      }
      await product.save({ session });
      await AuditLog.create([{
        actorId,
        action: `product.city_admin_${input.decision}`,
        resourceType: 'product',
        resourceId: productId,
        metadata: {
          city,
          ...(input.note ? { note: input.note } : {}),
          ...(input.decision === 'approved' ? { previousReturnAllowed, returnAllowed: input.returnAllowed } : {}),
          isFoodProduct: product.isFoodProduct,
        },
      }], { session });
      return product;
    });
  } finally {
    await session.endSession();
  }
  if (!updatedProduct) throw new AppError(500, 'INTERNAL_ERROR', 'The product review could not be saved.');
  sendData(res, {
    productId,
    approvalStatus: updatedProduct.approvalStatus,
    correctionReason: updatedProduct.correctionReason,
    returnAllowed: updatedProduct.returnAllowed,
    isActive: updatedProduct.isActive,
  });
};

export const updateCityAdminProductReturnPolicy: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const { productId } = z.object({ productId: z.string().regex(/^[a-f\d]{24}$/i) }).parse(req.params);
  const input = z.object({
    returnAllowed: z.boolean(),
    reason: z.string().trim().min(5, 'A reason of at least 5 characters is required to change Return ON/OFF.').max(500),
  }).strict().parse(req.body);
  const actorId = authenticatedUserId(req);

  const sellers = await findCitySellers(city);
  const product = await Product.findOne({ _id: productId, sellerId: { $in: sellers.map((s) => s._id) } });
  if (!product) throw new AppError(404, 'NOT_FOUND', 'Product not found in your assigned city.');
  if (product.approvalStatus !== 'approved') {
    throw new AppError(409, 'PRODUCT_NOT_PUBLISHED', 'Only published products can undergo post-publication Return ON/OFF changes.');
  }

  const previousValue = product.returnAllowed ?? null;
  const now = new Date();
  product.returnAllowed = input.returnAllowed;
  product.returnPolicySetBy = new mongoose.Types.ObjectId(actorId);
  product.returnPolicySetAt = now;
  product.returnPolicyHistory = product.returnPolicyHistory || [];
  product.returnPolicyHistory.push({
    previousValue,
    newValue: input.returnAllowed,
    reason: input.reason,
    changedBy: new mongoose.Types.ObjectId(actorId),
    changedAt: now,
  });
  await product.save();

  await AuditLog.create([{
    actorId,
    action: 'product.return_policy_changed',
    resourceType: 'product',
    resourceId: productId,
    metadata: {
      city,
      productName: product.name,
      previousValue: previousValue === null ? 'UNSET' : previousValue ? 'Return ON' : 'Return OFF',
      newValue: input.returnAllowed ? 'Return ON' : 'Return OFF',
      reason: input.reason,
      appliesToFutureOrdersOnly: true,
    },
  }]);

  sendData(res, {
    productId,
    previousValue,
    returnAllowed: product.returnAllowed,
    returnPolicySetAt: now,
    returnPolicyHistory: product.returnPolicyHistory,
    message: 'Product Return ON/OFF updated for future orders and recorded in audit history.',
  });
};

export const updateCityAdminDeliveryPartnerStatus: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const { partnerId } = z.object({ partnerId: z.string().regex(/^[a-f\d]{24}$/i) }).parse(req.params);
  const { status, reason } = z.object({
    status: z.enum(['active', 'unavailable', 'suspended', 'deactivated']),
    reason: z.string().trim().min(10, 'A specific reason of at least 10 characters is required for partner status changes.').max(1000),
  }).strict().parse(req.body);
  const actorId = authenticatedUserId(req);

  const partner = await User.findOne({
    _id: partnerId,
    role: 'delivery_partner',
    $or: [{ assignedCity: new RegExp(`^${escapeRegExp(city)}$`, 'i') }, { assignedCity: { $exists: false } }, { assignedCity: null }, { assignedCity: '' }, { assignedCity: 'Damoh' }],
  });
  if (!partner) throw new AppError(404, 'NOT_FOUND', 'Delivery partner not found in your assigned city.');

  const previousStatus = partner.status;

  if (status === 'unavailable') {
    partner.status = 'active';
    partner.availabilityStatus = 'offline';
    partner.isOnline = false;
    (partner as any).adminStatusLock = {
      state: 'unavailable',
      reason,
      lockedAt: new Date(),
      lockedBy: new mongoose.Types.ObjectId(actorId),
      resolutionRequirement: 'IN_PERSON_HUB_VISIT_REQUIRED',
    };
  } else if (status === 'suspended') {
    partner.status = 'disabled';
    partner.availabilityStatus = 'offline';
    partner.isOnline = false;
    (partner as any).adminStatusLock = {
      state: 'suspended',
      reason,
      lockedAt: new Date(),
      lockedBy: new mongoose.Types.ObjectId(actorId),
    };
  } else if (status === 'deactivated') {
    partner.status = 'disabled';
    partner.availabilityStatus = 'offline';
    partner.isOnline = false;
    (partner as any).adminStatusLock = {
      state: 'deactivated',
      reason,
      lockedAt: new Date(),
      lockedBy: new mongoose.Types.ObjectId(actorId),
    };
  } else if (status === 'active') {
    partner.status = 'active';
    partner.isOnline = true;
    partner.availabilityStatus = 'available';
    partner.set('adminStatusLock', undefined);
  }

  await partner.save();

  await DeliveryPartner.updateOne(
    { userId: partner._id },
    {
      $set: {
        status: status === 'suspended' || status === 'deactivated' ? 'SUSPENDED' : 'ACTIVE',
        isAvailable: status === 'active',
      },
    },
  );

  if (['unavailable', 'suspended', 'deactivated'].includes(status)) {
    const activeOrders = await Order.find({
      'deliveryPartner.userId': partner._id,
      fulfilmentStatus: { $in: ['delivery_partner_assigned', 'out_for_pickup'] },
    });
    for (const order of activeOrders) {
      order.deliveryPartnerHistory.push({
        userId: partner._id,
        name: partner.name || 'Delivery Partner',
        phoneE164: partner.phoneE164,
        assignedAt: order.deliveryPartner?.assignedAt || new Date(),
        assignedBy: order.deliveryPartner?.assignedBy || new mongoose.Types.ObjectId(actorId),
        unassignedAt: new Date(),
        unassignedBy: new mongoose.Types.ObjectId(actorId),
        changeReason: `Partner status changed to ${status.toUpperCase()} by City Admin: ${reason}`,
      });
      order.set('deliveryPartner', undefined);
      order.fulfilmentStatus = 'ready_for_pickup';
      order.deliveryStatus = 'UNASSIGNED';
      order.statusHistory.push({
        status: 'ready_for_pickup',
        changedAt: new Date(),
        actorType: 'system',
        note: `Order unassigned and recalled because partner was marked ${status.toUpperCase()} by City Admin (${reason}). Auto-dispatching next partner.`,
      });
      await order.save();
    }
  }

  await AuditLog.create({
    actorId,
    action: `delivery_partner.status_${status}`,
    resourceType: 'user',
    resourceId: String(partner._id),
    metadata: {
      partnerName: partner.name,
      partnerPhone: partner.phoneE164,
      previousStatus,
      newStatus: status,
      reason,
      city,
    },
  });

  sendData(res, {
    partnerId: partner._id,
    status: partner.status,
    isOnline: partner.isOnline,
    availabilityStatus: partner.availabilityStatus,
    adminStatusLock: partner.adminStatusLock,
    message: `Delivery partner status updated to ${status}.`,
  });
};

export const flagCityAdminProduct: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const { productId } = z.object({ productId: z.string().regex(/^[a-f\d]{24}$/i) }).parse(req.params);
  const { reason } = z.object({ reason: z.string().trim().min(10).max(1000) }).strict().parse(req.body);
  const actorId = authenticatedUserId(req);
  const sellers = await findCitySellers(city);
  const product = await Product.findOne({ _id: productId, sellerId: { $in: sellers.map((seller) => seller._id) } }).select('_id').lean();
  if (!product) throw new AppError(404, 'NOT_FOUND', 'Product not found in your assigned city.');

  const session = await mongoose.startSession();
  let flag;
  try {
    flag = await session.withTransaction(async () => {
      const [created] = await CityAdminProductFlag.create([{ productId, city, reportedBy: actorId, reason }], { session });
      if (!created) throw new AppError(500, 'INTERNAL_ERROR', 'The product flag could not be saved.');
      await AuditLog.create([{
        actorId,
        action: 'product.city_admin_flagged',
        resourceType: 'product',
        resourceId: productId,
        metadata: { city, flagId: created.id },
      }], { session });
      return created;
    });
  } finally {
    await session.endSession();
  }
  if (!flag) throw new AppError(500, 'INTERNAL_ERROR', 'The product flag could not be saved.');
  sendData(res, { id: flag.id, productId, status: flag.status, createdAt: flag.createdAt }, 201);
};

export const createCityAdminServiceZoneChangeRequest: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const { requestText } = z.object({ requestText: z.string().trim().min(10).max(1000) }).strict().parse(req.body);
  const actorId = authenticatedUserId(req);
  const session = await mongoose.startSession();
  let createdRequest;
  try {
    createdRequest = await session.withTransaction(async () => {
      const [requestRecord] = await ServiceZoneChangeRequest.create([{ city, requestedBy: actorId, requestText }], { session });
      if (!requestRecord) throw new AppError(500, 'INTERNAL_ERROR', 'The service-zone change request could not be created.');
      await AuditLog.create([{
        actorId,
        action: 'service_zone.change_requested',
        resourceType: 'service_zone_change_request',
        resourceId: requestRecord.id,
        metadata: { city },
      }], { session });
      return requestRecord;
    });
  } finally {
    await session.endSession();
  }
  if (!createdRequest) throw new AppError(500, 'INTERNAL_ERROR', 'The service-zone change request could not be saved.');
  sendData(res, { id: createdRequest.id, city, status: createdRequest.status, createdAt: createdRequest.createdAt }, 201);
};

function startOfCityDay(now = new Date()): Date {
  const cityDate = new Date(now.getTime() + 330 * 60_000);
  return new Date(Date.UTC(cityDate.getUTCFullYear(), cityDate.getUTCMonth(), cityDate.getUTCDate()) - 330 * 60_000);
}

export const listCityAdminOrders: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const query = orderQuerySchema.parse(req.query);
  const { scopeFilter, sellerShopNames } = await buildDistrictOrderScope(city);

  const andClauses: Array<Record<string, unknown>> = [scopeFilter];
  if (query.fulfilmentStatus) {
    if (query.fulfilmentStatus === 'return_delivered_to_seller') {
      andClauses.push({
        $or: [
          { fulfilmentStatus: { $in: ['return_delivered_to_seller', 'return_seller_refused'] } },
          { returnRequests: { $elemMatch: { status: { $in: ['delivered_to_seller', 'seller_refused'] } } } },
        ],
      });
    } else if (query.fulfilmentStatus === 'return_requested') {
      andClauses.push({
        $or: [
          { fulfilmentStatus: 'return_requested' },
          { returnRequests: { $elemMatch: { status: 'requested' } } },
        ],
      });
    } else if (query.fulfilmentStatus === 'ready_for_refund') {
      andClauses.push({
        $or: [
          { fulfilmentStatus: 'ready_for_refund' },
          { returnRequests: { $elemMatch: { status: 'ready_for_refund' } } },
        ],
      });
    } else {
      andClauses.push({ fulfilmentStatus: query.fulfilmentStatus });
    }
  }
  if (query.deliveryStatus) andClauses.push({ deliveryStatus: query.deliveryStatus });
  if (query.paymentStatus) andClauses.push({ paymentStatus: query.paymentStatus });
  if (query.sellerId) {
    const sId = new mongoose.Types.ObjectId(query.sellerId);
    andClauses.push({ $or: [{ 'items.sellerId': sId }, { 'subOrders.sellerId': sId }, { 'sellerPickup.sellerId': sId }] });
  }
  if (query.deliveryPartnerId) {
    andClauses.push({ 'deliveryPartner.userId': new mongoose.Types.ObjectId(query.deliveryPartnerId) });
  }
  if (query.from || query.to) {
    andClauses.push({
      createdAt: {
        ...(query.from ? { $gte: new Date(query.from) } : {}),
        ...(query.to ? { $lte: new Date(query.to.length === 10 ? `${query.to}T23:59:59.999Z` : query.to) } : {}),
      },
    });
  }
  if (query.unassignedOnly === 'true') {
    andClauses.push({
      fulfilmentMethod: 'delivery',
      fulfilmentStatus: query.fulfilmentStatus ? query.fulfilmentStatus : { $in: activeAssignmentStatuses },
      'deliveryPartner.name': { $exists: false },
    });
  }
  if (query.q) {
    const search = escapeRegExp(query.q);
    const matchingSellerIds = Array.from(sellerShopNames.entries())
      .filter(([, name]) => new RegExp(search, 'i').test(name))
      .map(([id]) => new mongoose.Types.ObjectId(id));
    andClauses.push({
      $or: [
        { orderReference: { $regex: search, $options: 'i' } },
        { customerName: { $regex: search, $options: 'i' } },
        { customerPhoneE164: { $regex: search, $options: 'i' } },
        { 'subOrders.sellerName': { $regex: search, $options: 'i' } },
        { 'deliveryPartner.name': { $regex: search, $options: 'i' } },
        { 'returnRequests.returnRequestId': { $regex: search, $options: 'i' } },
        ...(matchingSellerIds.length > 0 ? [{ 'items.sellerId': { $in: matchingSellerIds } }] : []),
      ],
    });
  }

  const filter: Record<string, unknown> = andClauses.length === 1 ? andClauses[0]! : { $and: andClauses };

  const [orders, total] = await Promise.all([
    Order.find(filter)
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .select(
        'orderReference customerName customerPhoneE164 items._id items.productId items.sellerId items.productName items.quantity items.unitPricePaise items.lineTotalPaise items.itemStatus subtotalPaise deliveryFeePaise totalPaise paymentMethod paymentStatus fulfilmentMethod fulfilmentStatus deliveryPartner address sellerPickup subOrders returnRequest._id returnRequest.returnRequestId returnRequest.productName returnRequest.status returnRequest.sellerReceiptConfirmed returnRequests._id returnRequests.returnRequestId returnRequests.productName returnRequests.status returnRequests.sellerReceiptConfirmed deliveryStatus adminResolution doorstepPayment createdAt',
      )
      .lean(),
    Order.countDocuments(filter),
  ]);
  const sellerNames = new Map<string, string>(sellerShopNames);
  const resolvedPickups = await resolveOrderSellerPickupsBatch(orders);

  const enriched = orders.map((order, index) => {
    const sellerPickup = resolvedPickups[index]!;
    return {
      ...order,
      sellerPickup,
      items: (order.items || []).map((item: any) => ({
        ...item,
        sellerName: item.sellerId ? sellerNames.get(item.sellerId.toString()) || sellerPickup.sellerName || 'Seller' : sellerPickup.sellerName,
      })),
    };
  });
  sendPage(res, enriched, query.page, query.limit, total);
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export const listCityAdminRemittanceSummary: RequestHandler = async (req, res) => {
  const adminId = authenticatedUserId(req);
  const city = req.user?.assignedCity?.trim() || 'Damoh';
  const partners = await User.find({
    role: 'delivery_partner',
    status: 'active',
    $or: [{ assignedCity: new RegExp(`^${escapeRegExp(city)}$`, 'i') }, { assignedCity: 'Damoh' }],
  }).select('_id name phoneE164 isOnline availabilityStatus remittancePin').lean();

  const partnerIds = partners.map((p) => p._id);
  const unremittedOrders = await Order.find({
    'deliveryPartner.userId': { $in: partnerIds },
    fulfilmentStatus: { $in: ['delivered', 'completed'] },
    $or: [
      { paymentMethod: 'cash' },
      { 'doorstepPayment.mode': 'cash' },
    ],
    'doorstepPayment.remittedToCityAdmin': { $ne: true },
  }).select('_id orderReference totalPaise customerName deliveryPartner.userId doorstepPayment updatedAt').lean();

  const ordersByPartner = new Map<string, typeof unremittedOrders>();
  for (const o of unremittedOrders) {
    const pId = String(o.deliveryPartner?.userId);
    if (!ordersByPartner.has(pId)) ordersByPartner.set(pId, []);
    ordersByPartner.get(pId)!.push(o);
  }

  const summaries = partners.map((p) => {
    const pOrders = ordersByPartner.get(String(p._id)) || [];
    const unremittedCashPaise = pOrders.reduce((acc, curr) => acc + (curr.totalPaise || 0), 0);
    return {
      partnerId: String(p._id),
      name: p.name || 'Delivery Partner',
      phoneE164: p.phoneE164,
      isOnline: p.isOnline ?? true,
      availabilityStatus: p.availabilityStatus ?? 'available',
      unremittedCashPaise,
      unremittedCashRupees: (unremittedCashPaise / 100).toFixed(2),
      orderCount: pOrders.length,
      orders: pOrders.map((o) => ({
        orderId: String(o._id),
        orderReference: o.orderReference,
        customerName: o.customerName,
        totalPaise: o.totalPaise,
        totalRupees: ((o.totalPaise || 0) / 100).toFixed(2),
      })),
      exceedsThreshold: unremittedCashPaise > 200000,
    };
  });

  const totalOutstandingPaise = summaries.reduce((acc, s) => acc + s.unremittedCashPaise, 0);
  const recentVouchers = await CashRemittance.find({ city: new RegExp(`^${escapeRegExp(city)}$`, 'i') })
    .sort({ createdAt: -1 })
    .limit(10)
    .lean();

  sendData(res, {
    city,
    totalOutstandingPaise,
    totalOutstandingRupees: (totalOutstandingPaise / 100).toFixed(2),
    thresholdLimitRupees: '2000.00',
    partners: summaries,
    recentVouchers: recentVouchers.map((v) => ({
      _id: String(v._id),
      receiptNumber: v.receiptNumber,
      riderName: v.riderName,
      riderPhone: v.riderPhone,
      amountRupees: (v.amountPaise / 100).toFixed(2),
      orderCount: v.orderReferences?.length || 0,
      orderReferences: v.orderReferences,
      handshakePinUsed: v.handshakePinUsed,
      settledByAdminName: v.settledByAdminName,
      settledAt: v.settledAt,
    })),
  });
};

const settleRemittanceSchema = z.object({
  partnerId: z.string().regex(/^[a-f\d]{24}$/i),
  amountPaise: z.number().int().min(0),
  handshakePin: z.string().trim().length(4),
  notes: z.string().trim().max(500).optional(),
}).strict();

export const settleCityAdminCashRemittance: RequestHandler = async (req, res) => {
  const adminId = authenticatedUserId(req);
  const city = req.user?.assignedCity?.trim() || 'Damoh';
  const adminUser = await User.findById(adminId).select('name phoneE164').lean();
  const input = settleRemittanceSchema.parse(req.body);

  const partner = await User.findOne({
    _id: input.partnerId,
    role: 'delivery_partner',
  });
  if (!partner) throw new AppError(404, 'NOT_FOUND', 'Delivery partner not found.');

  // Validate Handshake PIN against active 60s window or 30s grace window
  const enteredPin = input.handshakePin.trim();
  const now = new Date();
  const pinExpiresAt = (partner as any).remittancePinExpiresAt ? new Date((partner as any).remittancePinExpiresAt) : null;
  const prevPinExpiresAt = (partner as any).previousPinExpiresAt ? new Date((partner as any).previousPinExpiresAt) : null;

  let isValid = false;
  if (partner.remittancePin && partner.remittancePin === enteredPin) {
    if (!pinExpiresAt || pinExpiresAt.getTime() > now.getTime()) {
      isValid = true;
    }
  }

  if (!isValid && (partner as any).previousRemittancePin && (partner as any).previousRemittancePin === enteredPin) {
    if (prevPinExpiresAt && prevPinExpiresAt.getTime() > now.getTime()) {
      isValid = true;
    }
  }

  if (!isValid) {
    if (partner.remittancePin === enteredPin && pinExpiresAt && pinExpiresAt.getTime() <= now.getTime()) {
      throw new AppError(400, 'EXPIRED_HANDSHAKE_PIN', 'The Handshake PIN has expired. For security, PINs auto-refresh every 60 seconds. Please ask the partner for the new PIN on their screen.');
    }
    throw new AppError(400, 'INVALID_HANDSHAKE_PIN', 'Invalid 4-digit Handshake PIN. Please ask the delivery partner for the live PIN displayed on their active phone screen.');
  }

  const unremittedOrders = await Order.find({
    'deliveryPartner.userId': partner._id,
    fulfilmentStatus: { $in: ['delivered', 'completed'] },
    $or: [
      { paymentMethod: 'cash' },
      { 'doorstepPayment.mode': 'cash' },
    ],
    'doorstepPayment.remittedToCityAdmin': { $ne: true },
  });

  if (!unremittedOrders.length) {
    throw new AppError(400, 'NO_UNREMITTED_CASH', 'No outstanding cash on delivery orders found for this partner.');
  }

  const totalCalculatedPaise = unremittedOrders.reduce((sum, o) => sum + (o.totalPaise || 0), 0);
  const receiptNumber = `REM-${city.toUpperCase().slice(0, 3)}-${Date.now().toString().slice(-6)}`;

  const orderIds = unremittedOrders.map((o) => o._id);
  const orderReferences = unremittedOrders.map((o) => o.orderReference);

  await Order.updateMany(
    { _id: { $in: orderIds } },
    {
      $set: {
        'doorstepPayment.remittedToCityAdmin': true,
        'doorstepPayment.remittedAt': now,
        'doorstepPayment.remittedReceiptNumber': receiptNumber,
        'doorstepPayment.receivedByAdminId': adminId,
      },
    },
  );

  // Invalidate and rotate partner's PIN immediately for next session
  partner.remittancePin = randomInt(1000, 10000).toString();
  (partner as any).remittancePinExpiresAt = new Date(now.getTime() + 60_000);
  (partner as any).previousRemittancePin = undefined;
  (partner as any).previousPinExpiresAt = undefined;
  await partner.save();

  const voucher = await CashRemittance.create({
    receiptNumber,
    riderId: partner._id,
    riderName: partner.name || 'Delivery Partner',
    riderPhone: partner.phoneE164,
    city,
    amountPaise: totalCalculatedPaise,
    orderIds,
    orderReferences,
    settledByAdminId: adminId,
    settledByAdminName: adminUser?.name || 'City Admin',
    handshakePinUsed: input.handshakePin,
    method: 'physical_hub_cash',
    notes: input.notes || 'In-person physical cash drop verified at City Admin desk',
    settledAt: now,
  });

  await AuditLog.create([{
    actorType: 'user',
    actorId: adminId,
    action: 'CASH_REMITTANCE_SETTLED',
    resourceType: 'cash_remittance',
    resourceId: String(voucher._id),
    metadata: {
      receiptNumber,
      partnerId: String(partner._id),
      partnerName: partner.name,
      amountRupees: (totalCalculatedPaise / 100).toFixed(2),
      orderCount: orderIds.length,
    },
  }]);

  sendData(res, {
    success: true,
    receiptNumber,
    settledAmountPaise: totalCalculatedPaise,
    settledAmountRupees: (totalCalculatedPaise / 100).toFixed(2),
    settledOrdersCount: orderIds.length,
    voucherId: String(voucher._id),
    settledAt: now,
  });
};

const dailyClosingSubmitSchema = z.object({
  notes: z.string().trim().max(2000).optional(),
}).strict();

async function buildDistrictDailySnapshot(city: string) {
  const scope = { 'address.city': cityFilter(city) };
  const today = startOfCityDay();
  const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000);
  const dateFilter = { createdAt: { $gte: today, $lt: tomorrow } };

  const [
    totalOrders,
    deliveredOrders,
    pendingOrders,
    cancelledOrders,
    failedDeliveries,
    returnRequests,
    codOrders,
    remittancesToday,
    openTickets,
  ] = await Promise.all([
    Order.countDocuments({ ...scope, ...dateFilter }),
    Order.countDocuments({ ...scope, ...dateFilter, fulfilmentStatus: { $in: ['delivered', 'completed'] } }),
    Order.countDocuments({ ...scope, fulfilmentStatus: { $in: [...activeAssignmentStatuses] } }),
    Order.countDocuments({ ...scope, ...dateFilter, fulfilmentStatus: 'cancelled' }),
    Order.countDocuments({ ...scope, fulfilmentStatus: 'delivery_failed' }),
    Order.countDocuments({ ...scope, fulfilmentStatus: { $in: ['return_requested', 'return_accepted', 'return_partner_assigned', 'return_picked_up', 'return_delivered_to_seller'] } }),
    Order.find({ ...scope, ...dateFilter, $or: [{ paymentMethod: 'cash' }, { 'doorstepPayment.mode': 'cash' }], fulfilmentStatus: { $in: ['delivered', 'completed'] } }).select('totalPaise').lean(),
    CashRemittance.find({ city: cityFilter(city), settledAt: { $gte: today, $lt: tomorrow } }).select('amountPaise').lean(),
    SupportTicket.countDocuments({ city: cityFilter(city), status: { $in: ['open', 'under_review'] } }),
  ]);

  const codCollectedPaise = codOrders.reduce((acc, o) => acc + (o.totalPaise || 0), 0);
  const hubRemittedPaise = remittancesToday.reduce((acc, r) => acc + (r.amountPaise || 0), 0);
  const istNow = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const reportDate = istNow.toISOString().slice(0, 10);

  return {
    reportDate,
    summary: {
      totalOrders,
      deliveredOrders,
      pendingOrders,
      cancelledOrders,
      failedDeliveries,
      returnRequests,
      codCollectedPaise,
      hubRemittedPaise,
      openTickets,
    },
  };
}

export const getCityAdminDailyClosing: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const [live, history] = await Promise.all([
    buildDistrictDailySnapshot(city),
    DailyClosingReport.find({ city: cityFilter(city) }).sort({ submittedAt: -1 }).limit(30).lean(),
  ]);
  sendData(res, { city, ...live, history });
};

export const submitCityAdminDailyClosing: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const adminId = authenticatedUserId(req);
  const input = dailyClosingSubmitSchema.parse(req.body ?? {});
  const adminUser = await User.findById(adminId).select('name').lean();
  const live = await buildDistrictDailySnapshot(city);

  const report = await DailyClosingReport.create({
    city,
    reportDate: live.reportDate,
    submittedBy: adminId,
    submittedByName: adminUser?.name || 'City Admin',
    summary: live.summary,
    notes: input.notes || '',
    submittedAt: new Date(),
  });

  await AuditLog.create([{
    actorType: 'user',
    actorId: adminId,
    action: 'DAILY_CLOSING_REPORT_SUBMITTED',
    resourceType: 'daily_closing_report',
    resourceId: String(report._id),
    metadata: { city, reportDate: live.reportDate, totalOrders: live.summary.totalOrders },
  }]);

  sendData(res, report, 201);
};

export const listCityAdminAuditLogs: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const cityAdmins = await User.find({ role: 'city_admin', assignedCity: cityFilter(city) }).select('_id name').lean();
  const adminMap = new Map(cityAdmins.map((u) => [String(u._id), u.name || 'City Admin']));
  const adminIds = cityAdmins.map((u) => u._id);

  const logs = await AuditLog.find({ actorId: { $in: adminIds } })
    .sort({ createdAt: -1 })
    .limit(60)
    .lean();

  sendData(
    res,
    logs.map((entry) => ({
      _id: String(entry._id),
      action: entry.action,
      resourceType: entry.resourceType,
      resourceId: entry.resourceId,
      actorName: entry.actorId ? (adminMap.get(String(entry.actorId)) ?? 'City Admin') : 'System',
      metadata: entry.metadata ?? {},
      createdAt: entry.createdAt,
    })),
  );
};

// Private City Admin Performance & Remuneration (₹100/day + joining-date monthly cycle + 1-5★ incentive)
export const getCityAdminRemuneration: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const adminId = authenticatedUserId(req);
  const admin = await User.findById(adminId).select('name phoneE164 assignedCity remuneration createdAt status').lean();
  if (!admin) throw new AppError(404, 'NOT_FOUND', 'City Admin profile not found.');

  const now = new Date();
  const rem = computeCityAdminRemuneration({
    joiningDate: admin.createdAt,
    eligibleDays: admin.remuneration?.eligibleDays,
    ratingStars: admin.remuneration?.ratingStars,
    ratingLocked: admin.remuneration?.ratingLocked,
    now,
  });

  const [dailyReportsCount, auditActionsCount, payouts] = await Promise.all([
    DailyClosingReport.countDocuments({ submittedBy: adminId, submittedAt: { $gte: rem.cycleStart, $lte: now } }),
    AuditLog.countDocuments({ actorId: adminId, createdAt: { $gte: rem.cycleStart, $lte: now } }),
    PayoutRecord.find({
      beneficiaryId: adminId,
      beneficiaryType: 'city_admin',
      status: { $in: ['disbursed', 'settled'] },
    }).sort({ disbursedAt: -1, createdAt: -1 }).limit(24).lean(),
  ]);

  const alreadyDisbursedPaise = payouts.reduce((sum, p) => sum + (p.netPaidPaise ?? 0), 0);
  const pendingPaise = Math.max(0, rem.totalRemunerationPaise - alreadyDisbursedPaise);

  sendData(res, {
    city,
    adminName: admin.name || 'City Admin',
    joiningDate: rem.joiningDate,
    cycleStart: rem.cycleStart,
    cycleEnd: rem.cycleEnd,
    dailyRateRupees: rem.dailyRatePaise / 100,
    eligibleDays: rem.eligibleDays,
    fixedMonthlyRupees: rem.baseRemunerationPaise / 100,
    ratingStars: rem.ratingStars,
    ratingLocked: rem.ratingLocked,
    incentivePercent: rem.incentivePercent,
    incentiveRupees: Number((rem.incentivePaise / 100).toFixed(2)),
    totalApprovedRupees: Number((rem.totalRemunerationPaise / 100).toFixed(2)),
    pendingRupees: Number((pendingPaise / 100).toFixed(2)),
    paymentStatus: pendingPaise === 0 && payouts.length > 0 ? 'settled' : 'pending',
    performance: {
      dailyReportsSubmitted: dailyReportsCount,
      operationalActionsLogged: auditActionsCount,
    },
    payoutHistory: payouts.map((p) => ({
      _id: String(p._id),
      amountPaise: p.netPaidPaise ?? 0,
      paymentMethod: p.paymentMethod,
      transactionReference: p.utrReference || p.payoutReference || 'Pending',
      status: p.status,
      paidAt: p.disbursedAt || p.createdAt,
    })),
  });
};

// Priority-based District Notification & Pending Work Centre
// Every pending City Admin task stays listed (and counted in sidebar badges) until completed.
export const listCityAdminNotifications: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const cityContainsRegex = new RegExp(escapeRegExp(city.trim()), 'i');
  const isDefaultCity = /^damoh$/i.test(city.trim());
  const now = Date.now();
  const tenMinutesAgo = new Date(now - 10 * 60_000);

  const [{ scopeFilter: scope }, citySellers] = await Promise.all([
    buildDistrictOrderScope(city),
    findCitySellers(city),
  ]);
  const sellerIds = citySellers.map((s) => s._id);

  const partnerAppCityFilter = isDefaultCity
    ? { $or: [{ city: cityContainsRegex }, { city: { $in: [null, undefined, ''] } }, { city: { $exists: false } }] }
    : { city: cityContainsRegex };
  const sellerAppCityFilter = isDefaultCity
    ? { $or: [{ city: cityContainsRegex }, { registeredAddress: cityContainsRegex }, { city: { $in: [null, undefined, ''] } }, { city: { $exists: false } }] }
    : { $or: [{ city: cityContainsRegex }, { registeredAddress: cityContainsRegex }] };

  const pendingProductsFilter: Record<string, unknown> = {
    ...(sellerIds.length > 0 ? { sellerId: { $in: sellerIds } } : { _id: { $in: [] } }),
    isArchived: false,
    status: { $ne: 'draft' },
    approvalStatus: { $in: ['pending', 'correction_required'] },
  };
  const pendingPartnerAppsFilter: Record<string, unknown> = {
    ...partnerAppCityFilter,
    status: { $in: ['pending', 'needs_info', 'action_required'] },
  };
  const pendingSellerAppsFilter: Record<string, unknown> = {
    ...sellerAppCityFilter,
    status: { $in: ['pending', 'needs_info'] },
  };
  const openTicketsFilter: Record<string, unknown> = {
    city: cityContainsRegex,
    status: { $in: ['open', 'under_review'] },
  };

  const [
    orderFacetResult,
    pendingPartnerApps,
    pendingPartnerAppsTotal,
    pendingSellerApps,
    pendingSellerAppsTotal,
    pendingProducts,
    pendingProductsTotal,
    openTickets,
    openTicketsTotal,
    cityPartners,
  ] = await Promise.all([
    Order.aggregate([
      { $match: scope },
      {
        $facet: {
          failedDeliveries: [
            {
              $match: {
                $or: [
                  { fulfilmentStatus: 'delivery_failed' },
                  { deliveryStatus: { $in: ['DELIVERY_FAILED', 'ESCALATED_TO_ADMIN'] } },
                ],
                fulfilmentStatus: { $nin: ['delivered', 'completed', 'cancelled', 'refund_completed'] },
              },
            },
            { $sort: { updatedAt: -1 } },
            { $limit: 25 },
            { $project: { _id: 1, orderReference: 1, customerName: 1, fulfilmentStatus: 1, deliveryStatus: 1, updatedAt: 1 } },
          ],
          failedDeliveriesCount: [
            {
              $match: {
                $or: [
                  { fulfilmentStatus: 'delivery_failed' },
                  { deliveryStatus: { $in: ['DELIVERY_FAILED', 'ESCALATED_TO_ADMIN'] } },
                ],
                fulfilmentStatus: { $nin: ['delivered', 'completed', 'cancelled', 'refund_completed'] },
              },
            },
            { $count: 'total' },
          ],
          unassignedReady: [
            {
              $match: {
                fulfilmentMethod: 'delivery',
                fulfilmentStatus: 'ready_for_pickup',
                'deliveryPartner.name': { $exists: false },
              },
            },
            { $sort: { updatedAt: -1, createdAt: -1 } },
            { $limit: 25 },
            { $project: { _id: 1, orderReference: 1, customerName: 1, deliveryStatus: 1, updatedAt: 1, createdAt: 1 } },
          ],
          unassignedReadyCount: [
            {
              $match: {
                fulfilmentMethod: 'delivery',
                fulfilmentStatus: 'ready_for_pickup',
                'deliveryPartner.name': { $exists: false },
              },
            },
            { $count: 'total' },
          ],
          riderAcceptanceTimeouts: [
            {
              $match: {
                fulfilmentMethod: 'delivery',
                fulfilmentStatus: 'delivery_partner_assigned',
                'deliveryPartner.assignedAt': { $lte: tenMinutesAgo },
              },
            },
            { $sort: { 'deliveryPartner.assignedAt': 1 } },
            { $limit: 20 },
            { $project: { _id: 1, orderReference: 1, customerName: 1, 'deliveryPartner.name': 1, 'deliveryPartner.assignedAt': 1, updatedAt: 1 } },
          ],
          riderAcceptanceTimeoutsCount: [
            {
              $match: {
                fulfilmentMethod: 'delivery',
                fulfilmentStatus: 'delivery_partner_assigned',
                'deliveryPartner.assignedAt': { $lte: tenMinutesAgo },
              },
            },
            { $count: 'total' },
          ],
          sellerConfirmBreaches: [
            {
              $match: {
                fulfilmentStatus: { $in: ['placed', 'order_confirmed'] },
                createdAt: { $lte: tenMinutesAgo },
              },
            },
            { $sort: { createdAt: 1 } },
            { $limit: 15 },
            { $project: { _id: 1, orderReference: 1, customerName: 1, fulfilmentStatus: 1, createdAt: 1 } },
          ],
          sellerConfirmBreachesCount: [
            {
              $match: {
                fulfilmentStatus: { $in: ['placed', 'order_confirmed'] },
                createdAt: { $lte: tenMinutesAgo },
              },
            },
            { $count: 'total' },
          ],
          pendingReturns: [
            {
              $match: {
                $or: [
                  {
                    fulfilmentStatus: {
                      $in: ['return_requested', 'return_accepted', 'return_delivered_to_seller', 'return_seller_refused'],
                    },
                  },
                  {
                    returnRequests: {
                      $elemMatch: {
                        status: { $in: ['requested', 'accepted', 'delivered_to_seller', 'seller_refused'] },
                      },
                    },
                  },
                ],
              },
            },
            { $sort: { updatedAt: -1 } },
            { $limit: 25 },
            {
              $project: {
                _id: 1,
                orderReference: 1,
                customerName: 1,
                fulfilmentStatus: 1,
                'returnRequest.status': 1,
                'returnRequest.reverseDeliveryPartner.userId': 1,
                'returnRequests.status': 1,
                'returnRequests.productName': 1,
                'returnRequests.reverseDeliveryPartner.userId': 1,
                updatedAt: 1,
              },
            },
          ],
          pendingReturnsCount: [
            {
              $match: {
                $or: [
                  {
                    fulfilmentStatus: {
                      $in: ['return_requested', 'return_accepted', 'return_delivered_to_seller', 'return_seller_refused'],
                    },
                  },
                  {
                    returnRequests: {
                      $elemMatch: {
                        status: { $in: ['requested', 'accepted', 'delivered_to_seller', 'seller_refused'] },
                      },
                    },
                  },
                ],
              },
            },
            { $count: 'total' },
          ],
          pendingPayments: [
            {
              $match: {
                paymentStatus: 'pending_verification',
                fulfilmentStatus: { $ne: 'cancelled' },
              },
            },
            { $sort: { createdAt: -1 } },
            { $limit: 15 },
            { $project: { _id: 1, orderReference: 1, customerName: 1, totalPaise: 1, paymentMethod: 1, createdAt: 1 } },
          ],
          pendingPaymentsCount: [
            {
              $match: {
                paymentStatus: 'pending_verification',
                fulfilmentStatus: { $ne: 'cancelled' },
              },
            },
            { $count: 'total' },
          ],
        },
      },
    ]),
    DeliveryPartnerApplication.find(pendingPartnerAppsFilter as any).select('_id name phoneE164 status createdAt').sort({ createdAt: -1 }).limit(25).lean<any[]>(),
    DeliveryPartnerApplication.countDocuments(pendingPartnerAppsFilter as any),
    SellerApplication.find(pendingSellerAppsFilter as any).select('_id shgName representative status createdAt').sort({ createdAt: -1 }).limit(25).lean<any[]>(),
    SellerApplication.countDocuments(pendingSellerAppsFilter as any),
    Product.find(pendingProductsFilter as any).select('_id name approvalStatus sellerId createdAt').sort({ createdAt: -1 }).limit(30).lean<any[]>(),
    Product.countDocuments(pendingProductsFilter as any),
    SupportTicket.find(openTicketsFilter as any).select('_id ticketReference subject priority createdAt').sort({ createdAt: -1 }).limit(20).lean<any[]>(),
    SupportTicket.countDocuments(openTicketsFilter as any),
    User.find({
      role: 'delivery_partner',
      status: 'active',
      $or: [{ assignedCity: cityContainsRegex }, ...(isDefaultCity ? [{ assignedCity: 'Damoh' }] : [])],
    }).select('_id name phoneE164').lean(),
  ]);

  // Check riders holding high unremitted COD cash (> ₹2,000) that needs City Admin hub collection
  const partnerIds = cityPartners.map((p) => p._id);
  const partnerNameMap = new Map(cityPartners.map((p) => [String(p._id), p.name || p.phoneE164 || 'Delivery Partner']));
  const cashByPartnerAgg = partnerIds.length
    ? await Order.aggregate<{ _id: mongoose.Types.ObjectId; totalPaise: number; count: number; latestAt: Date }>([
        {
          $match: {
            'deliveryPartner.userId': { $in: partnerIds },
            fulfilmentStatus: { $in: ['delivered', 'completed'] },
            $or: [{ paymentMethod: 'cash' }, { 'doorstepPayment.mode': 'cash' }],
            'doorstepPayment.remittedToCityAdmin': { $ne: true },
          },
        },
        {
          $group: {
            _id: '$deliveryPartner.userId',
            totalPaise: { $sum: '$totalPaise' },
            count: { $sum: 1 },
            latestAt: { $max: '$updatedAt' },
          },
        },
        { $match: { totalPaise: { $gte: 200_000 } } },
      ])
    : [];

  const sellerNameMap = new Map(citySellers.map((s: any) => [String(s._id), s.name || s.phoneE164 || 'Seller']));
  const facet = orderFacetResult[0] ?? {};
  const failedDeliveries: any[] = facet.failedDeliveries ?? [];
  const unassignedReady: any[] = facet.unassignedReady ?? [];
  const riderAcceptanceTimeouts: any[] = facet.riderAcceptanceTimeouts ?? [];
  const sellerConfirmBreaches: any[] = facet.sellerConfirmBreaches ?? [];
  const pendingReturns: any[] = facet.pendingReturns ?? [];
  const pendingPayments: any[] = facet.pendingPayments ?? [];

  const failedDeliveriesTotal: number = facet.failedDeliveriesCount?.[0]?.total ?? failedDeliveries.length;
  const unassignedReadyTotal: number = facet.unassignedReadyCount?.[0]?.total ?? unassignedReady.length;
  const riderTimeoutsTotal: number = facet.riderAcceptanceTimeoutsCount?.[0]?.total ?? riderAcceptanceTimeouts.length;
  const sellerConfirmBreachesTotal: number = facet.sellerConfirmBreachesCount?.[0]?.total ?? sellerConfirmBreaches.length;
  const pendingReturnsTotal: number = facet.pendingReturnsCount?.[0]?.total ?? pendingReturns.length;
  const pendingPaymentsTotal: number = facet.pendingPaymentsCount?.[0]?.total ?? pendingPayments.length;
  const cashRemittanceAlertCount = cashByPartnerAgg.length;

  const items: Array<{
    id: string;
    priority: 'critical' | 'high' | 'medium';
    categoryKey:
      | 'delivery_failure'
      | 'rider_assignment'
      | 'product_activation'
      | 'seller_activation'
      | 'partner_activation'
      | 'return_refund'
      | 'payment_cash'
      | 'support_ticket';
    category: string;
    title: string;
    detail: string;
    actionLabel: string;
    link: string;
    createdAt: Date;
  }> = [];

  const seenOrderWorkIds = new Set<string>();

  for (const o of failedDeliveries) {
    seenOrderWorkIds.add(String(o._id));
    items.push({
      id: `failed-${o._id}`,
      priority: 'critical',
      categoryKey: 'delivery_failure',
      category: 'Delivery Failure / Escalation',
      title: `Delivery failed / escalated on #${o.orderReference}`,
      detail: `Customer: ${o.customerName} — requires manual City Admin resolution, rider reassignment, or RTO.`,
      actionLabel: 'Resolve Now',
      link: `/city-admin/orders/${o._id}`,
      createdAt: o.updatedAt ?? new Date(),
    });
  }

  for (const o of unassignedReady) {
    if (seenOrderWorkIds.has(String(o._id))) continue;
    const isReassignmentEscalation = o.deliveryStatus === 'ESCALATED_TO_ADMIN';
    items.push({
      id: `unassigned-${o._id}`,
      priority: 'critical',
      categoryKey: 'rider_assignment',
      category: 'Manual Rider Assignment',
      title: isReassignmentEscalation
        ? `Auto-dispatch failed on #${o.orderReference} — assign rider manually`
        : `Assign delivery rider for #${o.orderReference}`,
      detail: isReassignmentEscalation
        ? `Previous rider unassigned and system found no nearby free rider for ${o.customerName}. Assign manually.`
        : `Order is Ready for Pickup for ${o.customerName} and still has no rider assigned.`,
      actionLabel: 'Assign Rider',
      link: `/city-admin/orders/${o._id}`,
      createdAt: o.updatedAt ?? o.createdAt ?? new Date(),
    });
  }

  for (const o of riderAcceptanceTimeouts) {
    const mins = o.deliveryPartner?.assignedAt
      ? Math.max(10, Math.round((now - new Date(o.deliveryPartner.assignedAt).getTime()) / 60_000))
      : 10;
    items.push({
      id: `rider-timeout-${o._id}`,
      priority: 'critical',
      categoryKey: 'rider_assignment',
      category: 'Rider Not Responding (SLA)',
      title: `Rider hasn't accepted #${o.orderReference} (${mins}m)`,
      detail: `${o.deliveryPartner?.name || 'Assigned rider'} has not accepted pickup for ${o.customerName}. Call rider or manually reassign.`,
      actionLabel: 'Reassign Rider',
      link: `/city-admin/orders/${o._id}`,
      createdAt: o.deliveryPartner?.assignedAt ?? o.updatedAt ?? new Date(),
    });
  }

  for (const o of pendingReturns) {
    const returnsList: any[] = Array.isArray(o.returnRequests) && o.returnRequests.length > 0
      ? o.returnRequests
      : o.returnRequest?.status
        ? [o.returnRequest]
        : [];
    const needsReverseRider =
      o.fulfilmentStatus === 'return_accepted' ||
      returnsList.some((r) => r.status === 'accepted' && !r.reverseDeliveryPartner?.userId);
    const needsRefundApproval =
      o.fulfilmentStatus === 'return_delivered_to_seller' ||
      o.fulfilmentStatus === 'return_seller_refused' ||
      returnsList.some((r) => r.status === 'delivered_to_seller' || r.status === 'seller_refused');

    items.push({
      id: `return-${o._id}`,
      priority: needsReverseRider ? 'critical' : 'high',
      categoryKey: needsReverseRider ? 'rider_assignment' : 'return_refund',
      category: needsReverseRider ? 'Return Rider Assignment' : 'Return & Refund Review',
      title: needsReverseRider
        ? `Assign return pickup rider for #${o.orderReference}`
        : needsRefundApproval
          ? `Refund / arbitration decision needed on #${o.orderReference}`
          : `Return request approval needed on #${o.orderReference}`,
      detail: needsReverseRider
        ? `Return accepted for ${o.customerName}, waiting for reverse pickup partner assignment.`
        : `Status: ${String(o.fulfilmentStatus).replaceAll('_', ' ')} — review proof & complete decision.`,
      actionLabel: needsReverseRider ? 'Assign Rider' : 'Review Return',
      link: `/city-admin/orders/${o._id}`,
      createdAt: o.updatedAt ?? new Date(),
    });
  }

  for (const o of sellerConfirmBreaches) {
    const mins = Math.max(10, Math.round((now - new Date(o.createdAt).getTime()) / 60_000));
    items.push({
      id: `seller-sla-${o._id}`,
      priority: 'high',
      categoryKey: 'delivery_failure',
      category: 'Seller Confirm Overdue',
      title: `Seller hasn't confirmed #${o.orderReference} (${mins}m)`,
      detail: `Customer ${o.customerName} is waiting — call seller to confirm or pack items.`,
      actionLabel: 'Open Order',
      link: `/city-admin/orders/${o._id}`,
      createdAt: o.createdAt ?? new Date(),
    });
  }

  for (const o of pendingPayments) {
    items.push({
      id: `payment-${o._id}`,
      priority: 'high',
      categoryKey: 'payment_cash',
      category: 'Payment Verification',
      title: `Verify payment for #${o.orderReference} (₹${((o.totalPaise || 0) / 100).toFixed(2)})`,
      detail: `Customer: ${o.customerName} · Method: ${String(o.paymentMethod || '').toUpperCase()}.`,
      actionLabel: 'Verify Payment',
      link: `/city-admin/orders/${o._id}`,
      createdAt: o.createdAt ?? new Date(),
    });
  }

  for (const cashRow of cashByPartnerAgg) {
    const pName = partnerNameMap.get(String(cashRow._id)) || 'Delivery Partner';
    items.push({
      id: `cash-${cashRow._id}`,
      priority: 'high',
      categoryKey: 'payment_cash',
      category: 'Cash Remittance Overdue',
      title: `Collect ₹${((cashRow.totalPaise || 0) / 100).toFixed(2)} COD cash from ${pName}`,
      detail: `${cashRow.count} delivered COD order(s) exceed ₹2,000 hub limit — complete PIN handover.`,
      actionLabel: 'Collect Cash',
      link: '/city-admin/remittance',
      createdAt: cashRow.latestAt ?? new Date(),
    });
  }

  for (const app of pendingSellerApps) {
    items.push({
      id: `seller-app-${app._id}`,
      priority: 'high',
      categoryKey: 'seller_activation',
      category: 'Seller Activation',
      title: `Activate / review seller: ${app.shgName || app.representative}`,
      detail: `Owner: ${app.representative} · Status: ${String(app.status).replaceAll('_', ' ')}.`,
      actionLabel: 'Activate Seller',
      link: '/city-admin/sellers?tab=approvals',
      createdAt: app.createdAt ?? new Date(),
    });
  }

  for (const p of pendingProducts) {
    const sellerLabel = p.sellerId ? sellerNameMap.get(String(p.sellerId)) : undefined;
    items.push({
      id: `product-${p._id}`,
      priority: 'medium',
      categoryKey: 'product_activation',
      category: 'Product Activation',
      title: `Approve & activate product: ${p.name}`,
      detail: `${sellerLabel ? `Seller: ${sellerLabel} · ` : ''}Inspect photos, category, and Return ON/OFF before publishing.`,
      actionLabel: 'Activate Product',
      link: '/city-admin/products?approvalStatus=pending',
      createdAt: p.createdAt ?? new Date(),
    });
  }

  for (const app of pendingPartnerApps) {
    items.push({
      id: `dp-app-${app._id}`,
      priority: 'medium',
      categoryKey: 'partner_activation',
      category: 'Delivery Partner Activation',
      title: `Verify & activate rider: ${app.name}`,
      detail: `Mobile: ${app.phoneE164} · Status: ${String(app.status).replaceAll('_', ' ')} — review KYC & hub induction.`,
      actionLabel: 'Verify Rider',
      link: '/city-admin/delivery-partners',
      createdAt: app.createdAt ?? new Date(),
    });
  }

  for (const t of openTickets) {
    items.push({
      id: `ticket-${t._id}`,
      priority: t.priority === 'critical' ? 'critical' : t.priority === 'high' ? 'high' : 'medium',
      categoryKey: 'support_ticket',
      category: 'Support / Complaint',
      title: `Ticket ${t.ticketReference}: ${t.subject}`,
      detail: `Priority: ${t.priority.toUpperCase()} — track or resolve escalation.`,
      actionLabel: 'View Ticket',
      link: '/city-admin',
      createdAt: t.createdAt ?? new Date(),
    });
  }

  const orderWorkTotal =
    failedDeliveriesTotal +
    unassignedReadyTotal +
    riderTimeoutsTotal +
    sellerConfirmBreachesTotal +
    pendingReturnsTotal +
    pendingPaymentsTotal;

  const totalPendingWork =
    orderWorkTotal +
    pendingSellerAppsTotal +
    pendingProductsTotal +
    pendingPartnerAppsTotal +
    cashRemittanceAlertCount +
    openTicketsTotal;

  const countsByCategory = {
    rider_assignment: unassignedReadyTotal + riderTimeoutsTotal,
    delivery_failure: failedDeliveriesTotal + sellerConfirmBreachesTotal,
    product_activation: pendingProductsTotal,
    seller_activation: pendingSellerAppsTotal,
    partner_activation: pendingPartnerAppsTotal,
    return_refund: pendingReturnsTotal,
    payment_cash: pendingPaymentsTotal + cashRemittanceAlertCount,
    support_ticket: openTicketsTotal,
  };

  const countsByRoute = {
    '/city-admin/notifications': totalPendingWork,
    '/city-admin/orders': orderWorkTotal,
    '/city-admin/products': pendingProductsTotal,
    '/city-admin/sellers': pendingSellerAppsTotal,
    '/city-admin/delivery-partners': pendingPartnerAppsTotal,
    '/city-admin/remittance': cashRemittanceAlertCount,
  };

  sendData(res, {
    city,
    totalUnread: totalPendingWork,
    countsByCategory,
    countsByRoute,
    items,
  });
};

// PRD Seller Policy §7.6: City Admin temporary Seller-authorized product editing (max 24h, expires on exit/logout)
export const startCityAdminSellerEditSession: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const { sellerId } = z.object({ sellerId: z.string().regex(/^[a-f\d]{24}$/i) }).parse(req.params);
  const { pin } = z.object({ pin: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit Seller authorization PIN.') }).strict().parse(req.body);
  const actorId = authenticatedUserId(req);

  const sellerUser = await User.findOne({ _id: sellerId, role: 'seller', assignedCity: cityFilter(city) }).select('_id name').lean();
  if (!sellerUser) throw new AppError(404, 'NOT_FOUND', 'Seller not found in your assigned city.');

  const sellerDoc = await Seller.findOne({ userId: sellerId }).select('+editAuthSession.pinHash editAuthSession');
  if (!sellerDoc || !sellerDoc.editAuthSession?.pinHash || !sellerDoc.editAuthSession.expiresAt) {
    throw new AppError(403, 'SELLER_AUTH_REQUIRED', 'Seller has not granted an active product editing authorization PIN.');
  }
  if (new Date(sellerDoc.editAuthSession.expiresAt).getTime() <= Date.now()) {
    throw new AppError(403, 'SELLER_AUTH_EXPIRED', 'The Seller authorization PIN has expired. Ask Seller for a fresh authorization.');
  }
  const enteredHash = createHash('sha256').update(pin).digest('hex');
  if (enteredHash !== sellerDoc.editAuthSession.pinHash) {
    throw new AppError(403, 'INVALID_SELLER_AUTH_PIN', 'Invalid Seller authorization PIN.');
  }

  sellerDoc.editAuthSession.active = true;
  sellerDoc.editAuthSession.authorizedCityAdminId = new mongoose.Types.ObjectId(actorId);
  await sellerDoc.save();

  await AuditLog.create([{
    actorId,
    action: 'city_admin.seller_edit_session_started',
    resourceType: 'seller',
    resourceId: sellerId,
    metadata: { city, sellerName: sellerUser.name, expiresAt: sellerDoc.editAuthSession.expiresAt },
  }]);

  sendData(res, {
    sellerId,
    active: true,
    scope: sellerDoc.editAuthSession.scope || 'add_and_edit_products',
    expiresAt: sellerDoc.editAuthSession.expiresAt,
  });
};

export const endCityAdminSellerEditSession: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const { sellerId } = z.object({ sellerId: z.string().regex(/^[a-f\d]{24}$/i) }).parse(req.params);
  const actorId = authenticatedUserId(req);

  const sellerDoc = await Seller.findOne({ userId: sellerId });
  if (sellerDoc?.editAuthSession) {
    sellerDoc.editAuthSession.active = false;
    sellerDoc.editAuthSession.endedAt = new Date();
    sellerDoc.editAuthSession.pinHash = '';
    sellerDoc.editAuthSession.authorizedCityAdminId = null;
    await sellerDoc.save();
  }

  await AuditLog.create([{
    actorId,
    action: 'city_admin.seller_edit_session_ended',
    resourceType: 'seller',
    resourceId: sellerId,
    metadata: { city },
  }]);

  sendData(res, { sellerId, active: false, message: 'Authorized Seller editing session closed.' });
};

export const cityAdminAuthorizedUpdateSellerProduct: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const { sellerId, productId } = z.object({
    sellerId: z.string().regex(/^[a-f\d]{24}$/i),
    productId: z.string().regex(/^[a-f\d]{24}$/i),
  }).parse(req.params);
  const actorId = authenticatedUserId(req);

  const sellerDoc = await Seller.findOne({ userId: sellerId }).select('editAuthSession');
  const sess = sellerDoc?.editAuthSession;
  if (
    !sess ||
    !sess.active ||
    String(sess.authorizedCityAdminId) !== String(actorId) ||
    !sess.expiresAt ||
    new Date(sess.expiresAt).getTime() <= Date.now()
  ) {
    throw new AppError(403, 'SELLER_EDIT_AUTH_REQUIRED', 'An active Seller OTP/PIN authorization session is required to edit Seller products.');
  }

  const input = z.object({
    name: z.string().trim().min(1).max(160).optional(),
    description: z.string().trim().min(1).max(5000).optional(),
    pricePaise: z.number().int().min(1).max(100_000_000).optional(),
    stock: z.number().int().min(0).optional(),
  }).strict().parse(req.body);

  const product = await Product.findOne({ _id: productId, sellerId, isArchived: false });
  if (!product) throw new AppError(404, 'NOT_FOUND', 'Product not found for this Seller.');

  if (input.name !== undefined) product.name = input.name;
  if (input.description !== undefined) product.description = input.description;
  if (input.pricePaise !== undefined) product.pricePaise = input.pricePaise;
  if (input.stock !== undefined) product.stock = input.stock;
  await product.save();

  await AuditLog.create([{
    actorId,
    action: 'city_admin.authorized_seller_product_updated',
    resourceType: 'product',
    resourceId: productId,
    metadata: { city, sellerId, changedFields: Object.keys(input) },
  }]);

  sendData(res, product);
};
