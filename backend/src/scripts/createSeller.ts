import mongoose from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../config/db.js';
import { AuditLog } from '../modules/audit/auditLog.model.js';
import { User } from '../modules/auth/user.model.js';
import { Seller } from '../models/Seller.js';
import { SellerApplication } from '../modules/seller/sellerApplication.model.js';

const rawPhone = process.argv[2]?.trim() ?? '';
const phone = rawPhone.startsWith('+') ? rawPhone : `+91${rawPhone}`;

if (!/^\+91[6-9]\d{9}$/.test(phone)) {
  throw new Error('Usage: npm run seller:create -- <10-digit-Indian-mobile-or-E.164-number>');
}

try {
  await connectDatabase();
  const session = await mongoose.startSession();
  let provisionedUser;
  try {
    provisionedUser = await session.withTransaction(async () => {
      const existing = await User.findOne({ phoneE164: phone }).session(session);
      if (existing && existing.status !== 'active') {
        throw new Error('The account is disabled. Enable it through the approved account recovery process before assigning a seller role.');
      }
      if (existing && existing.role !== 'customer' && existing.role !== 'seller') {
        throw new Error(`This number already has the "${existing.role}" role. No role was changed.`);
      }

      const user = await User.findOneAndUpdate(
        { phoneE164: phone },
        {
          $set: { role: 'seller', status: 'active', assignedCity: existing?.assignedCity || 'Damoh' },
          $setOnInsert: { phoneE164: phone, name: 'Artisan Seller' },
        },
        { upsert: true, new: true, session, runValidators: true, setDefaultsOnInsert: true },
      );
      if (!user) throw new Error('The seller account could not be provisioned.');

      const sellerName = user.name || 'Artisan Seller';
      const city = user.assignedCity || 'Damoh';

      await Seller.findOneAndUpdate(
        { userId: user._id },
        {
          $setOnInsert: {
            userId: user._id,
            status: 'ACTIVE',
            stepCompleted: 4,
            isOnboardingComplete: true,
            taxDetails: {
              hasGst: false,
              panNumber: 'ABCDE1234F',
              businessName: sellerName,
              email: user.email || 'seller@quicky.org',
            },
            pickupAddress: {
              streetAddress: 'Main Market Hub',
              locality: city,
              city,
              state: 'Madhya Pradesh',
              pincode: '470661',
            },
            bankDetails: {
              accountHolderName: sellerName,
              bankName: 'State Bank of India (SBI)',
              accountNumber: '48219012345',
              ifscCode: 'SBIN0000364',
              accountType: 'SAVINGS',
            },
            supplierDetails: {
              shgCode: 'MP-DMH-1042',
              shgName: sellerName,
              shgLeaderName: sellerName,
              numberOfMembers: 10,
              category: 'HANDICRAFT',
              district: city,
              isFoodSeller: false,
            },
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
          },
          $setOnInsert: {
            shgName: sellerName,
            representative: sellerName,
            registeredAddress: `Main Market Hub, ${city}`,
            primaryCategoryId: 'art-crafts',
            primaryCategoryName: 'Art & Handicrafts',
            primarySubcategoryId: 'handicrafts',
            primarySubcategoryName: 'Handicrafts',
            primaryProductType: 'Artisan Crafts',
            primaryClassificationStatus: 'classified',
            fssaiStatus: 'not_required',
          },
        },
        { upsert: true, new: true, session },
      );

      await AuditLog.create([{
        actorType: 'system',
        action: existing?.role === 'seller' ? 'user.seller_provisioning_confirmed' : 'user.seller_provisioned',
        resourceType: 'user',
        resourceId: user.id,
        metadata: {
          ...(existing ? { previousRole: existing.role } : {}),
          role: 'seller',
          method: 'trusted_cli',
        },
      }], { session });
      return user;
    });
  } finally {
    await session.endSession();
  }
  if (!provisionedUser) throw new Error('The seller account could not be provisioned.');
  console.info('Seller account provisioned. Sign in through the OTP flow.');
} finally {
  await disconnectDatabase();
}
