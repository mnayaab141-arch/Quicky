import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Mail, MapPin, MessageCircle, Phone, RotateCcw, ShieldCheck, Store, Truck } from 'lucide-react';
import { api } from '../../api';
import type { ServiceArea } from '../../types';
import { QuickyStatusBadge } from './QuickyPrimitives';

function InfoPageShell({
  eyebrow,
  title,
  subtitle,
  children,
}: {
  eyebrow: string;
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="q-page-narrow">
      <Link to="/" className="q-btn q-btn-ghost q-btn-sm" style={{ marginBottom: '0.75rem' }}>
        <ArrowLeft size={14} />
        <span>Back to Home</span>
      </Link>
      <div style={{ marginBottom: '1.4rem' }}>
        <span className="q-eyebrow">{eyebrow}</span>
        <h1 className="q-display-title" style={{ margin: '0 0 0.4rem', fontSize: 'clamp(1.7rem, 3vw, 2.3rem)' }}>
          {title}
        </h1>
        <p style={{ margin: 0, color: 'var(--q-text-body)', fontSize: '0.94rem', lineHeight: 1.6 }}>
          {subtitle}
        </p>
      </div>
      <div style={{ display: 'grid', gap: '1.1rem' }}>{children}</div>
    </div>
  );
}

export function QuickyAboutPage() {
  return (
    <InfoPageShell
      eyebrow="About Quicky"
      title="Your Local Market, Delivered to Your Doorstep"
      subtitle="Quicky is a hyperlocal multi-seller marketplace connecting neighbourhood retail shops directly with customers across your city."
    >
      <section className="q-card" style={{ padding: '1.35rem', display: 'grid', gap: '0.75rem', fontSize: '0.92rem', color: 'var(--q-text-body)', lineHeight: 1.65 }}>
        <p style={{ margin: 0 }}>
          Shop daily essentials, groceries, apparel, electronics, home &amp; living, beauty, hardware, toys, and books directly from verified local shops near your locality—or browse the entire city in one tap.
        </p>
        <p style={{ margin: 0 }}>
          Customers can combine items from multiple neighbourhood shops into a single Quicky cart and receive one combined doorstep delivery with live status tracking and transparent return arbitration.
        </p>
      </section>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem' }}>
        <div className="q-card" style={{ padding: '1.15rem', display: 'grid', gap: '0.4rem' }}>
          <Store size={20} style={{ color: 'var(--q-purple)' }} />
          <strong>Verified Local Shops</strong>
          <span style={{ fontSize: '0.84rem', color: 'var(--q-text-body)' }}>Every storefront is reviewed and approved by the local City Admin before going live.</span>
        </div>
        <div className="q-card" style={{ padding: '1.15rem', display: 'grid', gap: '0.4rem' }}>
          <Truck size={20} style={{ color: 'var(--q-purple)' }} />
          <strong>Combined Doorstep Delivery</strong>
          <span style={{ fontSize: '0.84rem', color: 'var(--q-text-body)' }}>One forward delivery fee applies across all shops included in a single checkout.</span>
        </div>
        <div className="q-card" style={{ padding: '1.15rem', display: 'grid', gap: '0.4rem' }}>
          <ShieldCheck size={20} style={{ color: 'var(--q-success)' }} />
          <strong>Transparent Order Rules</strong>
          <span style={{ fontSize: '0.84rem', color: 'var(--q-text-body)' }}>Live shop hours, stock checks, SMS/message OTP verification for prepaid orders, and clear return tracking.</span>
        </div>
      </div>
      <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
        <Link to="/shop" className="q-btn q-btn-primary">Shop Local Products</Link>
        <Link to="/contact" className="q-btn q-btn-secondary">Contact City Support</Link>
      </div>
    </InfoPageShell>
  );
}

export function QuickyContactPage() {
  const [area, setArea] = useState<ServiceArea | null>(null);
  useEffect(() => {
    let active = true;
    api.serviceArea().then((d) => { if (active) setArea(d); }).catch(() => {});
    return () => { active = false; };
  }, []);

  const phone = area?.phone?.trim();
  const whatsapp = area?.whatsapp?.trim();

  return (
    <InfoPageShell
      eyebrow="Contact Quicky"
      title="Reach Your City Support Team"
      subtitle="Contact our City Admin operations desk for order assistance, delivery queries, seller onboarding, or return support."
    >
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '1rem' }}>
        <section className="q-card" style={{ padding: '1.25rem', display: 'grid', gap: '0.5rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <Phone size={18} style={{ color: 'var(--q-purple)' }} />
            <QuickyStatusBadge variant={phone ? 'success' : 'not_configured'} label={phone ? 'Available' : 'Not configured'} />
          </div>
          <strong>City Support Phone</strong>
          {phone ? (
            <a href={`tel:${phone}`} style={{ color: 'var(--q-purple)', fontWeight: 800 }}>{phone}</a>
          ) : (
            <span style={{ fontSize: '0.84rem', color: 'var(--q-text-muted)' }}>Helpline number is not configured yet by City Admin.</span>
          )}
        </section>

        <section className="q-card" style={{ padding: '1.25rem', display: 'grid', gap: '0.5rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <MessageCircle size={18} style={{ color: 'var(--q-success)' }} />
            <QuickyStatusBadge variant={whatsapp ? 'success' : 'not_configured'} label={whatsapp ? 'Available' : 'Not configured'} />
          </div>
          <strong>WhatsApp Support</strong>
          {whatsapp ? (
            <a href={`https://wa.me/${whatsapp.replace(/\D/g, '')}`} target="_blank" rel="noreferrer" style={{ color: 'var(--q-success)', fontWeight: 800 }}>
              {whatsapp}
            </a>
          ) : (
            <span style={{ fontSize: '0.84rem', color: 'var(--q-text-muted)' }}>WhatsApp desk is not configured yet by City Admin.</span>
          )}
        </section>

        <section className="q-card" style={{ padding: '1.25rem', display: 'grid', gap: '0.5rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <Mail size={18} style={{ color: 'var(--q-purple)' }} />
            <QuickyStatusBadge variant="success" label="Active" />
          </div>
          <strong>Official Email Desks</strong>
          <div style={{ display: 'grid', gap: '0.3rem', fontSize: '0.86rem' }}>
            <div>
              <span style={{ color: 'var(--q-text-muted)' }}>Customer Support: </span>
              <a href="mailto:support@quickyhub.in" style={{ color: 'var(--q-purple)', fontWeight: 700, textDecoration: 'none' }}>support@quickyhub.in</a>
            </div>
            <div>
              <span style={{ color: 'var(--q-text-muted)' }}>Sellers &amp; Riders: </span>
              <a href="mailto:partners@quickyhub.in" style={{ color: 'var(--q-purple)', fontWeight: 700, textDecoration: 'none' }}>partners@quickyhub.in</a>
            </div>
            <div>
              <span style={{ color: 'var(--q-text-muted)' }}>General Inquiries: </span>
              <a href="mailto:hello@quickyhub.in" style={{ color: 'var(--q-purple)', fontWeight: 700, textDecoration: 'none' }}>hello@quickyhub.in</a>
            </div>
          </div>
        </section>

        <section className="q-card" style={{ padding: '1.25rem', display: 'grid', gap: '0.5rem' }}>
          <MapPin size={18} style={{ color: 'var(--q-purple)' }} />
          <strong>Local City Office</strong>
          <span style={{ fontSize: '0.86rem', color: 'var(--q-text-body)' }}>
            {area?.address || `${area?.city || 'Damoh'}, ${area?.state || 'Madhya Pradesh'}`}
          </span>
        </section>
      </div>
      <div>
        <Link to="/help" className="q-btn q-btn-secondary">Browse Help &amp; FAQs</Link>
      </div>
    </InfoPageShell>
  );
}

export function QuickyTermsPage() {
  return (
    <InfoPageShell
      eyebrow="Legal & Marketplace Rules"
      title="Terms & Conditions"
      subtitle="Core operating terms governing customer browsing, multi-shop orders, payments, and deliveries on Quicky."
    >
      <section className="q-card" style={{ padding: '1.35rem', display: 'grid', gap: '0.85rem', fontSize: '0.9rem', color: 'var(--q-text-body)', lineHeight: 1.65 }}>
        <div><strong>1. Marketplace Role:</strong> Quicky connects local sellers with customers in supported cities. Products are fulfilled by the named local shop shown on each product and order line.</div>
        <div><strong>2. Minimum Product Subtotal:</strong> Each product/variant line requires a minimum ₹30 selling subtotal so local stores can pack and dispatch orders reliably.</div>
        <div><strong>3. Live Availability &amp; Shop Hours:</strong> Closed-shop and zero-stock items remain browsable but cannot be purchased until the shop reopens and stock is available.</div>
        <div><strong>4. Payments &amp; Verification:</strong> Online payments are verified by the backend before confirmation. Prepaid deliveries require sharing the Delivery OTP sent to your registered mobile number via SMS or message at the doorstep.</div>
        <div><strong>5. Cancellations:</strong> Direct customer cancellation is available prior to seller confirmation/dispatch according to live order status rules.</div>
      </section>
    </InfoPageShell>
  );
}

export function QuickyPrivacyPage() {
  return (
    <InfoPageShell
      eyebrow="Data & Security"
      title="Privacy Policy"
      subtitle="How Quicky handles your phone number, delivery addresses, order history, and optional refund bank/UPI details."
    >
      <section className="q-card" style={{ padding: '1.35rem', display: 'grid', gap: '0.85rem', fontSize: '0.9rem', color: 'var(--q-text-body)', lineHeight: 1.65 }}>
        <div><strong>1. Account Identity:</strong> Your verified Indian mobile number and verified email address saved in your profile link to the same unified Quicky account for OTP sign-in (no passwords), orders, saved addresses, notifications, and support history.</div>
        <div><strong>2. Delivery Information:</strong> Your delivery address and phone number are shared strictly with the fulfilling shop(s) and assigned Quicky delivery partner for completing delivery or approved return pickup.</div>
        <div><strong>3. Refund Banking Details:</strong> Bank account or UPI details saved in your profile are used solely to process approved refunds and are masked across customer-facing summaries.</div>
        <div><strong>4. Notification Preferences:</strong> You can manage order and promotional notification preferences at any time from your Profile page.</div>
      </section>
    </InfoPageShell>
  );
}

export function QuickyReturnsPolicyPage() {
  return (
    <InfoPageShell
      eyebrow="Returns & Refunds · PRD v1.5"
      title="Return and Refund Policy"
      subtitle="Confirmed Quicky rules for the 48-hour return & complaint window, product-level Return ON/OFF, pickup charges, Hub custody, and T+2 refunds."
    >
      <section className="q-card" style={{ padding: '1.35rem', display: 'grid', gap: '0.9rem', fontSize: '0.9rem', color: 'var(--q-text-body)', lineHeight: 1.65 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--q-purple)', fontWeight: 800 }}>
          <RotateCcw size={17} /> 1. Fixed 48-Hour Window &amp; Product-Level Return ON/OFF
        </div>
        <div>
          <strong>Return &amp; Refund Only (No Replacement):</strong> Quicky supports Return and Refund only. Product replacement is not available.
        </div>
        <div>
          <strong>Fixed 48-Hour Window:</strong> Every eligible Return Request or Product Complaint must be submitted within <strong>48 hours (2 days)</strong> of actual delivery. Ordinary return requests close automatically after 48 hours.
        </div>
        <ul style={{ margin: 0, paddingLeft: '1.2rem', display: 'grid', gap: '0.4rem' }}>
          <li><strong>Return ON (Available):</strong> City Admin approves product-level Return ON/OFF before publication. When Return is ON, you may request an ordinary return or report a product problem within 48 hours.</li>
          <li><strong>Return OFF (Non-Returnable):</strong> Ordinary change-of-mind returns are disabled, but <strong>Report a Problem</strong> remains available for 48 hours for damaged, defective, wrong, expired, missing quantity, or materially different products.</li>
          <li><strong>Immutable Order Snapshot:</strong> Each product&apos;s Return ON/OFF status is saved at checkout; later changes apply only to future orders.</li>
        </ul>
      </section>

      <section className="q-card" style={{ padding: '1.35rem', display: 'grid', gap: '0.85rem', fontSize: '0.9rem', color: 'var(--q-text-body)', lineHeight: 1.65 }}>
        <strong style={{ color: 'var(--q-text-heading)', fontSize: '0.96rem' }}>2. Separate Return per Product &amp; Full-Quantity Rule</strong>
        <div><strong>One Request per Distinct Product:</strong> Every distinct product in an order has its own Return Request and pickup assignment, even when bought from the same seller. Returning one product never affects other products or sellers.</div>
        <div><strong>Full-Quantity Return Only:</strong> Partial quantity return is not allowed. If you ordered 5 units of a product, all 5 units must be returned together.</div>
        <div><strong>Customer Cancellation of Return Request:</strong> You may cancel a Return Request before a Delivery Partner is assigned.</div>
        <div><strong>Mandatory Refund Details:</strong> Before continuing a Quicky return/refund request, save your Full Name, Registered Mobile Number, and Bank Account details (holder name, account number, IFSC) or UPI ID in your <Link to="/account" style={{ color: 'var(--q-purple)', fontWeight: 700 }}>Profile</Link>.</div>
      </section>

      <section className="q-card" style={{ padding: '1.35rem', display: 'grid', gap: '0.85rem', fontSize: '0.9rem', color: 'var(--q-text-body)', lineHeight: 1.65 }}>
        <strong style={{ color: 'var(--q-text-heading)', fontSize: '0.96rem' }}>3. Return Pickup Timing &amp; Hub Operations (9:00 AM – 9:00 PM)</strong>
        <div><strong>Before 8:00 PM:</strong> Normal same-day pickup attempt is made, subject to Delivery Partner availability.</div>
        <div><strong>8:00 PM to before 9:00 PM:</strong> Same-day pickup may be attempted by 9:00 PM if an eligible Partner is available; otherwise pickup is scheduled for the next day.</div>
        <div><strong>At or after 9:00 PM:</strong> Return Request is accepted if eligible, and pickup is scheduled for the next day during Hub hours (9:00 AM – 9:00 PM).</div>
        <div><strong>Hub Custody &amp; 4-Day Retry Limit:</strong> Uncompleted parcels are handed to Quicky Hub at 9:00 PM with a separate Handshake PIN per parcel and retried for up to 4 days before manual escalation to City Admin &amp; Quicky Support.</div>
      </section>

      <section className="q-card" style={{ padding: '1.35rem', display: 'grid', gap: '0.85rem', fontSize: '0.9rem', color: 'var(--q-text-body)', lineHeight: 1.65 }}>
        <strong style={{ color: 'var(--q-text-heading)', fontSize: '0.96rem' }}>4. Return Charges &amp; Refund Calculation</strong>
        <div><strong>Return Pickup Fee:</strong> ₹10 up to 3 km, plus ₹5 per started kilometre beyond 3 km. Delivery fees from the original completed delivery are non-refundable.</div>
        <div><strong>Seller-Fault Returns:</strong> Customer receives <strong>100% of the eligible product amount paid</strong>. Seller bears the return pickup fee.</div>
        <div><strong>Customer-Fault Returns:</strong> Customer refund is <em>Eligible Product Amount Paid − Return Pickup Fee − ₹5 Quicky commission</em>.</div>
        <div><strong>Direct Physical Store Returns (Outside Quicky App):</strong> If you physically visit the Seller&apos;s store to return a product with the Quicky bill and the Seller accepts it, you will <strong>only receive the amount after deducting Quicky commission</strong>. <strong>Quicky commission is reversed only when you return the product via the Quicky app</strong> (see Section 6 below).</div>
        <div><strong>Lost or Damaged Parcel at Hub:</strong> Quicky bears responsibility—paying the Customer for prepaid orders or compensating the Seller for unpaid/COD orders via Quicky Support.</div>
      </section>

      <section className="q-card" style={{ padding: '1.35rem', display: 'grid', gap: '0.85rem', fontSize: '0.9rem', color: 'var(--q-text-body)', lineHeight: 1.65 }}>
        <strong style={{ color: 'var(--q-text-heading)', fontSize: '0.96rem' }}>5. Verification Sequence &amp; T+2 Refund Target</strong>
        <ol style={{ margin: 0, paddingLeft: '1.2rem', display: 'grid', gap: '0.35rem' }}>
          <li>Submit your Return Request or Report a Problem within 48 hours from <Link to="/orders" style={{ color: 'var(--q-purple)', fontWeight: 700 }}>My Orders</Link>.</li>
          <li>City Admin reviews evidence and original Seller dispatch photos, determines Seller or Customer fault, and approves or rejects with a recorded reason.</li>
          <li>Delivery Partner verifies product identity, variant, full quantity, and condition at pickup and returns it to the original Seller.</li>
          <li>Seller confirms physical receipt (<strong>Received</strong>) in Seller Dashboard.</li>
          <li>City Admin completes final verification and approves the refund; Super Admin executes the refund to your verified Bank Account or UPI ID (PayU gateway refund fees, when applicable, are borne by Quicky).</li>
        </ol>
        <div><strong>Target Refund Time:</strong> <strong>T+2 days</strong> after final verification and approval, subject to bank or payment gateway processing.</div>
      </section>

      <section id="direct-shop-return" className="q-card" style={{ padding: '1.35rem', display: 'grid', gap: '0.9rem', fontSize: '0.9rem', color: 'var(--q-text-body)', lineHeight: 1.65 }}>
        <strong style={{ color: 'var(--q-text-heading)', fontSize: '0.98rem' }}>
          6. Direct Physical Shop Return &amp; Product-wise Commission Disclosure
        </strong>
        <div>
          When a Customer visits the Seller&apos;s physical shop to return a product purchased through Quicky:
        </div>
        <ol style={{ margin: 0, paddingLeft: '1.25rem', display: 'grid', gap: '0.35rem' }}>
          <li>The Customer presents the product and Quicky order bill/details to the Seller.</li>
          <li>The Seller physically verifies the product, selected variant, full purchased quantity, and condition.</li>
          <li>The Seller handles the return directly with the Customer.</li>
          <li>
            If the Seller accepts the return directly at the store, the Customer will receive <strong>only the amount after deducting Quicky commission</strong> (i.e., the Product Amount Before Quicky Commission / Seller&apos;s net product share shown on the bill).
          </li>
          <li>
            <strong>App-Only Commission Reversal Rule:</strong> Quicky commission is <strong>not</strong> reversed or refunded on physical store returns. <strong>Quicky commission is reversed ONLY when the product is returned through the Quicky app.</strong>
          </li>
        </ol>

        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', maxWidth: '480px', borderCollapse: 'collapse', fontSize: '0.86rem', border: '1px solid var(--q-border)' }}>
            <thead>
              <tr style={{ background: 'var(--q-surface-muted)' }}>
                <th style={{ padding: '0.5rem 0.75rem', textAlign: 'left', color: 'var(--q-text-heading)', borderBottom: '1px solid var(--q-border)' }}>Particular</th>
                <th style={{ padding: '0.5rem 0.75rem', textAlign: 'right', color: 'var(--q-text-heading)', borderBottom: '1px solid var(--q-border)' }}>Amount</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td style={{ padding: '0.45rem 0.75rem', borderBottom: '1px solid var(--q-border)' }}>Actual amount paid by Customer</td>
                <td style={{ padding: '0.45rem 0.75rem', textAlign: 'right', borderBottom: '1px solid var(--q-border)' }}>₹112</td>
              </tr>
              <tr>
                <td style={{ padding: '0.45rem 0.75rem', borderBottom: '1px solid var(--q-border)' }}>Quicky commission deducted (not reversed on store visit)</td>
                <td style={{ padding: '0.45rem 0.75rem', textAlign: 'right', borderBottom: '1px solid var(--q-border)' }}>−₹12</td>
              </tr>
              <tr style={{ background: 'var(--q-surface-muted)', fontWeight: 800, color: 'var(--q-text-heading)' }}>
                <td style={{ padding: '0.5rem 0.75rem' }}>Refund on Physical Store Visit (After Quicky Commission)</td>
                <td style={{ padding: '0.5rem 0.75rem', textAlign: 'right' }}>₹100</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div>
          <strong>Product-wise Commission Disclosure on Bills:</strong>
          <ul style={{ margin: '0.35rem 0 0', paddingLeft: '1.2rem', display: 'grid', gap: '0.3rem' }}>
            <li>
              <strong>Customer Bill:</strong> Displays product name, selected variant, quantity, product amount before Quicky commission (physical store return value), Quicky commission charged on that product, and final amount paid by the Customer. Commission is shown separately for transparency — it is <strong>already included</strong> in the final amount payable and is <strong>not</strong> collected a second time.
            </li>
            <li>
              <strong>Seller Bill:</strong> Displays product name, selected variant, quantity, product amount before commission, applicable Quicky commission rate, exact Quicky commission amount charged, and net amount payable to the Seller (which equals the physical store return refund amount).
            </li>
          </ul>
        </div>

        <div>
          <strong>Important Separation of Responsibilities:</strong> Quicky displays commission transparently on Customer and Seller bills and reverses commission <strong>only when a return is completed through the Quicky app</strong>. For a Direct Physical Store Return, the Customer and Seller handle the physical return directly outside Quicky — the Customer receives only the amount after deducting Quicky commission, and there is <strong>no Quicky app entry, return request, status update, City Admin intervention, Delivery Partner pickup, Quicky refund execution, or commission reversal</strong>.
        </div>
      </section>

      <div>
        <Link to="/orders" className="q-btn q-btn-primary">Go to My Orders</Link>
      </div>
    </InfoPageShell>
  );
}

const SELLER_POLICY_SECTIONS: Array<{ title: string; bullets: string[] }> = [
  {
    title: '1. Seller Registration and Account Policy',
    bullets: [
      'New Sellers are verified and onboarded exclusively by the assigned City Admin.',
      'Public self-registration for Sellers is not available; local shopkeepers must contact their City Admin to join Quicky.',
      'One registered mobile number can have one Seller account/shop.',
      'A unified Quicky account can have both Customer and Seller roles.',
      'Sellers must provide accurate personal, shop and business information.',
      'Sellers cannot directly delete their accounts; they must request City Admin.',
      'Registered mobile and email changes must follow the approved verification process.',
    ],
  },
  {
    title: '2. Product Listing Policy',
    bullets: [
      'Sellers can add products after completing onboarding.',
      'Products remain unpublished until City Admin approval.',
      'Each product requires at least three actual product photos.',
      'Product descriptions, prices, images and specifications must be accurate.',
      'Sellers must select the correct category and subcategory.',
      'Sellers can list products in multiple categories.',
      'Product variants can have separate designs, colours, sizes, prices and stock.',
      'Minimum selling subtotal is ₹30 per purchasable item/variant.',
      'Sellers cannot publish products without a configured category commission rate.',
      'Important product-detail changes require City Admin approval.',
    ],
  },
  {
    title: '3. Stock and Availability Policy',
    bullets: [
      'Sellers must maintain accurate stock.',
      'Zero-stock products automatically become Out of Stock.',
      'Out-of-stock products cannot be purchased.',
      'Low-stock notifications are provided.',
      'If an ordered product is unavailable, Seller must reject that individual product with a mandatory reason and explanation.',
      'Rejecting one product does not cancel the other products.',
      'If all products in the Parent Order become unavailable, the Parent Order is cancelled.',
    ],
  },
  {
    title: '4. Order Confirmation and Preparation Policy',
    bullets: [
      'Seller must confirm or reject products within 10 minutes.',
      'Rejection requires a reason and written explanation.',
      'Unconfirmed products are automatically treated as unavailable after 10 minutes.',
      'Confirmed products follow the 30-minute preparation workflow: First 10 minutes Confirmation · Next 10 minutes Preparing · Final 10 minutes Ready for Pickup.',
      'Delivery Partner assignment starts only after Seller confirmation is complete and remaining eligible products are ready.',
      'Sellers must provide confirmed products to the Delivery Partner.',
    ],
  },
  {
    title: '5. Seller Rejection and Failure Policy',
    bullets: [
      'Sellers must not confirm products they cannot supply.',
      'Rejection must be recorded at individual product level.',
      'If a Seller confirms availability and the Delivery Partner reaches the shop but the product is unavailable, the Seller is responsible under Quicky’s failure policy.',
      'Confirmed penalty: 50% deduction as a penalty in the specified Seller-failure situation.',
      'Shop rating decreases.',
      'Delivery Partner still receives the applicable per-order payment.',
      'Repeated mistakes: warning first, followed by increased penalties.',
    ],
  },
  {
    title: '6. Shop Operating Policy',
    bullets: [
      'Sellers can temporarily close and reopen their shops.',
      'Closed shops cannot accept new orders.',
      'Products remain visible with Shop Closed status.',
      'Already accepted orders continue through the existing workflow.',
    ],
  },
  {
    title: '7. Pricing and Commission Policy',
    bullets: [
      'Super Admin manages category commission rates.',
      'Seller cannot change commission rates.',
      'City Admin can view rates but cannot modify them.',
      'Commission is calculated product-wise using the applicable category commission rate and the product’s discounted selling price.',
      'Commission rate is snapshotted at order time.',
      'Both Customer and Seller bills display product-wise commission disclosure: Seller bills clearly show product name & variant, quantity, product amount before commission, applicable Quicky commission rate, exact Quicky commission charged, and net amount payable to the Seller.',
      'On Customer bills, Quicky commission is displayed separately for transparency and is already included in the final amount paid (never charged a second time).',
      'Applicable commission GST is calculated according to the existing finance rules.',
    ],
  },
  {
    title: '8. Returns and Refunds Policy',
    bullets: [
      'Ordinary return eligibility is controlled by City Admin through product-level Return ON/OFF.',
      'Sellers cannot independently change the Return ON/OFF setting.',
      'Customer has 48 hours from actual delivery to submit an eligible return or product complaint.',
      'Return OFF does not prevent complaints about wrong, damaged, defective, expired, missing or materially different products.',
      'City Admin investigates and decides fault.',
      'Seller must receive and verify an approved return parcel.',
      'Refund is processed after Seller receipt and City Admin final verification.',
      'Seller-fault returns are charged to the Seller under the confirmed return policy.',
      'Customer-fault returns have the confirmed pickup-fee and ₹5 Quicky commission deductions.',
      'Direct Physical Store Return (Outside Quicky App): When a Customer physically visits the Seller’s store to return a product and the Seller accepts it, the Seller refunds only the amount after deducting Quicky commission (e.g., Customer paid ₹112 with ₹12 Quicky commission → ₹100 refund at store). Quicky commission is reversed ONLY when the product is returned via the Quicky app — never for physical/offline store returns.',
    ],
  },
  {
    title: '9. Food Safety and Compliance Policy',
    bullets: [
      'Applicable food products require valid 14-digit FSSAI registration/licence.',
      'Sellers must submit the required compliance documents.',
      'City Admin verifies documents and validity.',
      'Packaged foods such as oats and chocolates are within the initial permitted product direction.',
      'Prepared ready-to-eat foods such as roti/chapati are excluded from the initial scope.',
      'Expired food batches cannot be sold.',
      'Expired FSSAI compliance suspends affected food-product selling.',
    ],
  },
  {
    title: '10. Seller Settlement Policy',
    bullets: [
      'Seller commission and applicable adjustments are calculated at item level.',
      'Items returned via the Quicky app (or cancelled) reverse applicable Quicky commission and commission GST; physical store returns handled outside the Quicky app do NOT reverse Quicky commission.',
      'Retained products keep their commission.',
      'If a Seller has already received payment for a returned item, the net payout becomes a negative adjustment against future settlements.',
      'Seller settlement timing is T+3; the exact settlement trigger is pending final specification.',
    ],
  },
  {
    title: '11. Seller Access and Permissions Policy',
    bullets: [
      'City Admin may add or edit products only with Seller authorization.',
      'Temporary Seller-authorized access requires OTP/PIN authorization.',
      'Access has a defined duration, maximum 24 hours.',
      'Access expires immediately if City Admin exits the authorized page/session or logs out.',
      'Fresh authorization is required for another session.',
    ],
  },
];

export function SellerPoliciesContent() {
  return (
    <div style={{ display: 'grid', gap: '1rem' }}>
      {SELLER_POLICY_SECTIONS.map((sec) => (
        <section
          key={sec.title}
          className="q-card"
          style={{ padding: '1.25rem 1.35rem', display: 'grid', gap: '0.65rem', fontSize: '0.9rem', color: 'var(--q-text-body)', lineHeight: 1.6 }}
        >
          <strong style={{ color: 'var(--q-text-heading)', fontSize: '0.98rem' }}>{sec.title}</strong>
          <ul style={{ margin: 0, paddingLeft: '1.2rem', display: 'grid', gap: '0.35rem' }}>
            {sec.bullets.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      ))}

      <section className="q-card" style={{ padding: '1.25rem 1.35rem', display: 'grid', gap: '0.6rem', fontSize: '0.88rem', color: 'var(--q-text-body)', lineHeight: 1.6, borderStyle: 'dashed' }}>
        <strong style={{ color: 'var(--q-text-heading)', fontSize: '0.95rem' }}>
          Policies Not Yet Finalized in PRD (Pending Finalization)
        </strong>
        <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--q-text-muted)' }}>
          These items are tracked for future specification and should not be treated as confirmed Seller rules yet:
        </p>
        <ul style={{ margin: 0, paddingLeft: '1.2rem', display: 'grid', gap: '0.3rem' }}>
          <li>Seller minimum age.</li>
          <li>Exact mandatory Seller document checklist.</li>
          <li>Seller account suspension and appeal procedure.</li>
          <li>Seller settlement exceptions and exact T+3 trigger.</li>
          <li>Exact penalty base, maximum penalty and appeal process.</li>
          <li>Seller grievance escalation timeline.</li>
          <li>Seller performance thresholds.</li>
          <li>Seller responsibility for packaging costs and packaging standards.</li>
        </ul>
      </section>

      <section className="q-card" style={{ padding: '1.25rem 1.35rem', display: 'grid', gap: '0.5rem', fontSize: '0.88rem', color: 'var(--q-text-body)', lineHeight: 1.6 }}>
        <strong style={{ color: 'var(--q-text-heading)', fontSize: '0.95rem' }}>Legal Compliance Reference</strong>
        <p style={{ margin: 0 }}>
          Quicky&apos;s Seller Agreement and customer-facing policies align with applicable Indian marketplace requirements, including the <strong>Consumer Protection (E-Commerce) Rules</strong> covering accurate product information, seller details, grievance handling, returns, refunds, and defective or misrepresented products (<code>consumeraffairs.gov.in</code>).
        </p>
      </section>
    </div>
  );
}

export function QuickySellerPoliciesPage() {
  return (
    <InfoPageShell
      eyebrow="Quicky Seller Policies"
      title="Quicky — Seller Policies"
      subtitle="Official marketplace policies governing Seller onboarding, product listings, order fulfilment, food safety (FSSAI), returns, settlements, and authorized City Admin access."
    >
      <SellerPoliciesContent />

      <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
        <Link to="/help" className="q-btn q-btn-primary">Contact City Admin Hub</Link>
        <Link to="/" className="q-btn q-btn-secondary">Back to Quicky Home</Link>
      </div>
    </InfoPageShell>
  );
}
