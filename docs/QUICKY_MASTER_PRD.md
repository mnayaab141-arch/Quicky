# Quicky — Master Product Requirements Document (Master PRD)

**Status:** Authoritative Consolidated PRD  
**Latest Confirmed Updates Integrated:**
- **Customer Authentication — Mobile Number & Verified Email OTP Login** *(Confirmed PRD Requirement)*
- **Return Authentication — Two-Stage Product Verification & 5-Attempt Online Limit** *(Confirmed PRD Requirement)*
- **Return & Refund Policy (v1.0 & v1.1)** *(Confirmed PRD Requirement)*
- **Seller Failure at Pickup (`Unable to Deliver` & 50% Seller Penalty)** *(Confirmed PRD Requirement)*
- **Multi-Shop Delivery Pricing, Partner Payout & Rider Pickup Route** *(Confirmed PRD Requirement)*
- **Combined Order Product-Wise Return Selection & Eligibility** *(Confirmed PRD Requirement)*

> **Governance Rule:** This Master PRD is the single source of truth. All previously confirmed Quicky rules are preserved intact unless explicitly superseded. No unconfirmed fees, penalties, timelines, or authentication methods are permitted.

---

## 1. Platform Overview & Confirmed Commerce Rules

- **Marketplace Model:** Hyperlocal multi-shop e-commerce platform connecting verified local neighbourhood shops with customers across supported cities.
- **Discovery:** Customers can browse products by **My Locality** or **Entire City**, filter by category/search, and view live shop open/closed status and stock.
- **Minimum Product Subtotal:** ₹30 minimum selling subtotal per product/variant line.
- **Multi-Shop Cart:** Customers may combine products from multiple open local shops into a single checkout. Closed-shop or out-of-stock items remain browsable but cannot be purchased.
- **Payment Methods:** Online Prepaid (Razorpay with server-side signature/webhook verification), Cash on Delivery (COD), and Doorstep UPI (Pay upon Arrival).
- **Delivery Verification:** Prepaid orders require sharing the Delivery OTP sent to the customer's registered mobile number via SMS/message at the doorstep.

---

## 2. Customer Authentication & Account Management *(Confirmed PRD Requirement)*

### 2.1 Sign In and Login Methods (OTP-Only)
- Customer registration and initial sign-in support **mobile-number-based OTP authentication**.
- After signing in, the customer completes their profile details, including a **verified mobile number** and **verified email address**.
- Once the email address has been added to the customer's profile and verified, the customer can also log in using that registered email address.
- Customers can therefore log in using either:
  1. Their **registered mobile number** (via OTP), or
  2. Their **verified email address** saved in their customer profile (via OTP).
- **Single Unified Account:** Both login methods must authenticate the **exact same existing customer account**, preserving identical profile data, order history, saved addresses, cart, notifications, and refund details.
- **No Duplicate Accounts:** Logging in via email must never create a second account for a customer who already has an account linked to that email or mobile number.
- **Verified Email Gate:** If a customer has not added or verified an email address in their profile, email login must not be available for that account.
- **No Password Login:** Password-based login must not be introduced for customer accounts.

### 2.2 Customer Shopping & Onboarding Flow
- Customers can **browse products without signing in**.
- **Add to Cart** requires sign-in. If not signed in, redirect to the Sign In page.
- **Buy Now** requires sign-in. If not signed in, redirect to the Sign In page.
- **Cart & Intent Preservation:** Preserve the customer's cart items and intended shopping action (e.g., pending Add to Cart or Buy Now target) across the login and profile-completion flow.
- **Mandatory Profile Gate:** If mandatory profile details are incomplete after authentication, redirect the customer to **Profile Details** before allowing checkout/purchase.
  - **Mandatory fields:** Full Name, Verified Mobile Number, and Verified Email Address.
  - **Optional fields:** Gender, Date of Birth, and Profile Photo (direct image upload).

### 2.3 Sign In UI, Security & Backend Validation Rules
- **Sign In UI:** Clearly supports switching between Mobile Number OTP and Registered Email OTP without password fields.
- **Account Lookup & Verification:** Backend verifies that the submitted mobile number or verified email belongs to an existing customer account before issuing/accepting login access (and prevents account-linking conflicts or duplicate records).
- **OTP Security Controls:** Apply existing OTP protections to both mobile and email OTP channels:
  - Resend cooldown / rate-limit restrictions.
  - Temporary account/identifier lock after repeated incorrect OTP attempts.
  - Suspicious-login alerts sent to the customer.

---

## 3. Multi-Shop Delivery Pricing, Partner Payout & Rider Pickup Route *(Confirmed PRD Requirement)*

- **Distance Basis (Customer & Partner Pricing):** Distance from the **farthest selected shop** in the checkout to the customer's delivery address.
- **Single Combined Forward Charge:** One forward delivery charge applies per multi-shop checkout.
- **Confirmed Rates:**
  - **Customer Forward Delivery Charge:** **₹20** up to **3 km**, plus **₹5 per started additional kilometre** (`Math.ceil`) beyond 3 km.
  - **Delivery Partner Forward Payout:** **₹15** up to **3 km**, plus **₹5 per started additional kilometre** (`Math.ceil`) beyond 3 km.
- **Rider Pickup Route Independence:** The rider's physical pickup stop order is calculated independently using a **nearest-first** sequence; it never alters the farthest-shop delivery fee or partner payout.
- **Admin Configuration & Audit:** Pricing parameters are admin-configurable with audit logging. Internal partner payouts are never exposed on customer-facing APIs or UI.

---

## 4. Order Lifecycle, Fulfilment, Cancellation & Seller Failure at Pickup

### 4.1 Forward Order Statuses & Pre-Dispatch Cancellation
- Forward states: `placed` → `accepted` → `preparing` → `ready_for_pickup` → `delivery_partner_assigned` → `out_for_pickup` → `picked_up` → `out_for_delivery` → `delivered` (with `delivery_failed` retry and auto-RTO on second failure/refusal).
- **Pre-Dispatch Direct Cancellation:** Allowed before a delivery partner is assigned (`placed`, `order_confirmed`, `accepted`, `preparing`), immediately restoring stock and recording an audit entry.

### 4.2 Seller Failure at Pickup (`Unable to Deliver`) *(Confirmed PRD Requirement)*
- **Trigger Conditions (All 4 Required):**
  1. Seller confirmed the order and product availability.
  2. Seller confirmed the required product quantity.
  3. Delivery Partner travelled to the seller's shop for pickup.
  4. Seller refuses to hand over the confirmed product, or the confirmed product/quantity is unavailable.
  *(Does not apply to pre-confirmation seller rejection or customer cancellation.)*
- **Delivery Partner Action:** Select **Unable to Deliver** with required reason `"Seller unable to hand over confirmed product."` Blocks marking the item as Picked Up; records affected product, seller, order/sub-order, partner, timestamp, and reason.
- **Customer View & Messaging:**
  - Product-level status: **Unable to Deliver**.
  - Explanation: `"The seller was unable to hand over the confirmed product to our delivery partner. This product cannot be delivered."`
  - Prepaid: `"Your refund process has been initiated."`
  - COD / Doorstep UPI: `"No payment will be collected for this cancelled order."`
  - Internal seller penalties, deductions, investigations, and partner payouts are strictly hidden from customers.
- **Seller Consequences & Finance (Server-Side & Idempotent):**
  - 50% seller penalty recorded as an internal seller-side financial adjustment (never reduces customer refund).
  - Applicable delivery charges billed to the seller; delivery partner still receives applicable per-order payout.
  - Shop rating reduced; failure history preserved; repeated failures trigger warning first followed by configured escalation rules.
  - Full audit trail visible in City Admin and Super Admin dashboards.

---

## 5. Returns & Refunds — Two-Stage Product Authentication *(Confirmed PRD Requirement)*

This mandatory two-stage authentication process applies separately to every product being returned. **City Admin approval alone does not guarantee that the product will be collected.**

### 5.1 Return Window, Eligibility & Submission Rules
- **Maximum Return Window:** **2 days after delivery**, subject to category and reason.
- **Category Eligibility:**
  - **Fashion & Clothing:** Change of mind, size, or fit accepted if unused, unwashed, with original tags and packaging.
  - **Innerwear:** Non-returnable.
  - **Packaged Grocery:** No change-of-mind; opened/used items generally non-returnable.
  - **Electronics & Accessories:** Defective, damaged, or wrong products eligible; change-of-mind per product eligibility.
  - **Beauty & Personal Care:** Opened, used, or seal-broken items generally non-returnable.
  - **Legitimate-Issue Protection:** Non-returnable status never blocks genuine claims for **damaged, wrong, defective, expired, or missing product/quantity**.
- **Seller-Wise Separation:** Returns cannot be combined across sellers. Each seller's product return generates a unique **Return ID** and separate pickup assignment.
- **Full-Quantity Rule:** All units of a product line from a seller must be returned together or none (no partial-quantity returns).
- **Mandatory Refund Details Gate:** Customer must have saved Full Name, Verified Registered Mobile Number, and Bank Account details (holder name, account number, IFSC) or UPI ID before submitting a return.

### 5.2 Seller's Original Product Evidence Before Packing
- Before packing or dispatching an ordered product, the Seller must capture and upload actual photographs of that product clearly showing (wherever applicable):
  - The actual product.
  - Brand/logo and identifying marks.
  - Model and variant.
  - Size and colour.
  - Product condition before packing.
  - Other details needed to identify the exact product.
- Photographs must be saved permanently against the specific original order item and **must never be overwritten** by later uploads. They remain available throughout the return lifecycle for comparison.

### 5.3 Customer Return Request Evidence
When submitting a return request, the Customer must provide:
- Product name and detailed description of the product being returned.
- Return reason.
- Product model, variant, size, and colour (wherever applicable).
- Quantity being returned (enforcing the full-quantity rule).
- Clear actual photographs of the product.
- Photographs of brand/logo and identifying marks (wherever applicable).
- Photographs showing current product condition and relevant supporting evidence.
- **Completeness Gate:** The backend and UI must reject incomplete return requests and never forward them for City Admin approval.

### 5.4 Authentication Stage 1 — City Admin Photo-Based Manual Verification
- **Side-by-Side Comparison Screen:** City Admin views the **Seller's original pre-packing photographs** alongside the **Customer's submitted return photographs** and product metadata.
- **Mandatory Comparison Checklist:**
  - Product identity and description.
  - Brand/logo and identifying marks.
  - Model and variant.
  - Size and colour.
  - Quantity.
  - Product condition.
  - Relevant packaging, tags, and accessories (where applicable).
- **Decision A — Approve (`Return Approved`):**
  - Return proceeds to delivery partner assignment (`Pickup Assigned`).
  - Customer receives return pickup notification.
  - Advances to Stage 2 doorstep physical verification.
- **Decision B — Disapprove (`Return Disapproved`):**
  - City Admin must provide:
    1. A **specific reason** for disapproval (e.g., *Different product*, *Incorrect variant*, *Different model*, *Incorrect quantity*, *Product condition mismatch*, *Insufficient photographs*).
    2. A **detailed explanation** of the mismatch or missing evidence.
    3. **Clear correction instructions** specifying which photographs or details the Customer must fix or upload.
  - Customer is notified with the exact reason and instructions.
  - Customer may upload corrected photographs/details and resubmit (`Resubmitted`), returning the case to City Admin (`Under City Admin Review`).
  - Complete decision and correction history is permanently preserved.

### 5.5 Authentication Stage 2 — Delivery Partner Physical Doorstep Verification
- **Distinct Physical Gate:** City Admin approval does **not** guarantee collection. At the Customer's doorstep (`Doorstep Verification`), the Delivery Partner physically inspects the actual item against:
  - Seller's original pre-packing photographs.
  - Customer's approved return photographs.
  - Approved product description, brand/logo/identifying marks, model/variant, size/colour, quantity, product condition, and packaging/tags/accessories (wherever applicable).
- **If the Product Matches:**
  - Delivery Partner accepts the product and marks pickup successful (`Return Picked Up`).
  - Transports the item back to the original Seller (`Returned to Seller`).
  - Seller confirms receipt on the Seller dashboard (`Seller Received`).
  - City Admin performs final verification and approves the refund.
  - Super Admin executes the refund (`Refund Processing` → `Refund Completed`).
- **If the Product Does Not Match:**
  - Delivery Partner **must not collect** the product.
  - Selects status **`Unable to Collect Return`**.
  - Records the specific mismatch reason:
    - *Different product*
    - *Incorrect quantity*
    - *Different variant, model, size or colour*
    - *Condition mismatch*
    - *Brand/logo/identifying-detail mismatch*
    - *Packaging, tags or accessories mismatch (where applicable)*
  - Records verification result and timestamp.
  - Customer is notified with the specific mismatch reason; the product remains with the Customer.
- **Customer Unavailable:** Up to 1 additional pickup retry is permitted; if still unavailable, the return is marked `Return Cancelled`.

### 5.6 Maximum Five Online Return Attempts Per Product
- **Per-Item Counter:** Every original order item maintains its own persistent online return-attempt counter.
- **Limit:** Maximum of **5 unsuccessful online return attempts** per product.
- **What Counts:** Both **Stage 1 City Admin disapprovals** and **Stage 2 Delivery Partner doorstep refusals (`Unable to Collect Return`)** increment the attempt counter.
- **Non-Resettable:** The counter must **never** reset on resubmission, partner reassignment, logout, app reinstall, or new session.
- **Backend Enforcement:** Enforced strictly on the backend (not solely in the frontend).
- **After 5 Unsuccessful Attempts:**
  - Status becomes **`Online Attempts Exhausted`**.
  - Further online return pickup requests for that product are blocked.
  - Customer must visit the original Seller's shop to complete the return manually.
  - **Exact Required Customer Message:**
    > *"You have used all five online return attempts for this product. You can no longer request an online return pickup. Please visit the original seller's shop to return the product manually."*

### 5.7 Seller Receipt Confirmation, Refusal Exception & Refund Control
- **Seller Confirmation:** Seller marks `Seller Received` upon receiving the returned product from the Delivery Partner.
- **Seller Refusal Exception:** If the seller refuses receipt, the system immediately alerts City Admin, places the refund on hold, and locks the Delivery Partner's return duty until City Admin resolves the dispute.
- **Strict Refund Control:** A refund must **never** be executed merely because City Admin approved Stage 1. Refund execution requires:
  1. Successful Stage 2 physical pickup (`Return Picked Up`),
  2. Delivery back to the original seller (`Returned to Seller`) and Seller confirmation (`Seller Received`),
  3. City Admin's final verification and refund approval, and
  4. Super Admin payout execution (`Refund Processing` → `Refund Completed`).
- **Confirmed Return Charges & Payout:**
  - **Return Pickup Fee:** **₹10** up to **3 km**, plus **₹5 per started additional kilometre** beyond 3 km.
  - **Quicky Return Commission:** **₹5** per return request (applied only on customer-fault returns).
  - **Seller-Fault Return:** 100% full eligible product refund to customer; seller bears return pickup fee.
  - **Customer-Fault Return:** `Eligible Product Refund − Return Pickup Fee − ₹5 Quicky commission`.
  - **Direct Shop Return:** ₹0 pickup fee.
  - **Refund Timeline Target:** **T+2 days** after final verification and approval, plus seller commission and GST reversal adjustments.

### 5.8 Authoritative Return Status Definitions
| Status | Stage / Meaning |
|---|---|
| `Return Submitted` | Customer submitted complete return request with required photos and details |
| `Under City Admin Review` | Assigned to City Admin for Stage 1 photo-based manual verification |
| `Return Disapproved` | Stage 1 failed; reason, explanation, and correction instructions sent to customer (counts toward 5-attempt limit) |
| `Resubmitted` | Customer uploaded corrected photos/details and resubmitted for City Admin review |
| `Return Approved` | Stage 1 passed; ready for Delivery Partner pickup assignment |
| `Pickup Assigned` | Eligible Delivery Partner assigned to collect the approved return |
| `Doorstep Verification` | Delivery Partner at customer's doorstep performing Stage 2 physical verification |
| `Unable to Collect Return` | Stage 2 failed due to physical mismatch; item left with customer (counts toward 5-attempt limit) |
| `Return Picked Up` | Stage 2 passed; Delivery Partner collected the verified product |
| `Returned to Seller` | Delivery Partner handed over / arrived at original seller's shop with the product |
| `Seller Received` | Original seller confirmed receipt on Seller dashboard |
| `Refund Processing` | City Admin gave final approval; Super Admin initiated bank/UPI payout |
| `Refund Completed` | Payout settled to customer's verified Bank Account or UPI ID |
| `Return Rejected` | Return permanently rejected under policy / dispute resolution |
| `Return Cancelled` | Return cancelled (e.g., customer cancelled or unavailable after retry) |
| `Online Attempts Exhausted` | All 5 online return attempts used for this order item; manual shop return required |

---

## 6. Role Workflows & Dashboard Screens

- **Customer App:**
  - Sign In page with Mobile OTP and Registered Verified Email OTP tabs/modes (no password).
  - Profile page with mandatory Full Name, Verified Mobile, Verified Email, optional Gender/DOB/Photo, Address Book, and Bank/UPI refund details.
  - My Orders with product thumbnails, `Unable to Deliver` customer-safe messaging, 2-day Return Request form (completeness-validated), Disapproval correction/resubmission view, Attempt counter (`Attempt N of 5`), and `Online Attempts Exhausted` manual-shop-return notice.
- **Seller Dashboard:**
  - Mandatory pre-packing product evidence photo upload per order item before marking Ready for Pickup.
  - Return receipt confirmation (`Seller Received`) and refusal exception reporting.
- **Delivery Partner App:**
  - Forward pickup: **Unable to Deliver** action (`Seller unable to hand over confirmed product.`).
  - Return pickup: Stage 2 **Doorstep Verification** screen displaying Seller's original pre-packing photos, Customer's approved return photos, and product specs, with **Confirm Match & Collect** or **Unable to Collect Return** (with structured mismatch reason).
- **City Admin Dashboard:**
  - **Stage 1 Return Authentication Screen:** Side-by-side comparison of Seller's original pre-packing photos vs Customer's return photos + full product metadata + attempt history + Approve / Disapprove (with mandatory reason, explanation, and correction instructions).
  - **Final Return Verification & Refund Approval** queue after `Seller Received`.
  - **Seller Failure at Pickup** operational case view (50% penalty, delivery charge, rating impact, history, audit log).
- **Super Admin Dashboard:**
  - Refund payout execution (`T+2`), seller commission/GST reversals, seller pickup-failure penalties, delivery charge adjustments, partner payouts, and complete financial audit trail.

---

## 7. Backend Validations, Database Requirements & Audit Trail

### 7.1 Customer Authentication
- **User Model:** Store `phoneE164`, `phoneVerified`, `email` (normalized lowercase), `emailVerified`, OTP attempt lockouts, and suspicious-login metadata. Enforce unique sparse indexes on both `phoneE164` and verified `email` to prevent duplicate accounts or linking conflicts.
- **Auth Endpoints:**
  - Reject email OTP login if no existing account has that `email` with `emailVerified === true`.
  - Never auto-create a second user document during email OTP login.
  - Enforce identical OTP rate limits, resend cooldowns, and lockout windows across mobile and email channels.

### 7.2 Two-Stage Return Authentication & Audit
- **Order Item Schema:**
  - `sellerDispatchPhotos[]`: Immutable array captured pre-packing (`url`, `uploadedAt`, `uploadedBy`).
  - `onlineReturnAttemptsUsed`: Persistent integer (`0..5`) per original order item, incremented atomically on every Stage 1 disapproval or Stage 2 doorstep refusal (`Unable to Collect Return`). Never reset.
- **Return Request Schema:**
  - Unique `returnId`, `orderId`, `orderItemId`, `sellerId`, `customerId`, `attemptNumber`, `status` (strict enum of Section 5.8 statuses).
  - `customerEvidence`: description, reason, model/variant/size/colour, full quantity, actual/logo/condition photos.
  - `stage1History[]`: City Admin reviewer ID, decision (`approved`/`disapproved`), reason, detailed explanation, correction instructions, timestamp.
  - `stage2History[]`: Delivery Partner ID, verification result (`matched`/`unable_to_collect`), mismatch reason, timestamp.
  - `sellerReceipt`: confirmed/refused status, timestamp, dispute reference.
  - `refundApproval`: City Admin final approver ID, fault determination, fee/commission calculation, Super Admin payout reference.
- **Backend Guards:**
  - Reject return submission/resubmission with `409 ONLINE_RETURN_ATTEMPTS_EXHAUSTED` once `onlineReturnAttemptsUsed >= 5`.
  - Reject incomplete evidence submissions with `400 INCOMPLETE_RETURN_EVIDENCE`.
  - Reject refund execution unless `status === 'seller_received'` and City Admin final verification is recorded.

---

## 8. Notifications Matrix (App / SMS / WhatsApp)

| Event | Recipient | Key Content |
|---|---|---|
| Mobile / Email OTP Request | Customer | One-time verification code + expiry |
| Suspicious Login / OTP Lock | Customer | Security alert with timestamp |
| Seller Failure at Pickup | Customer | `Unable to Deliver` + prepaid refund initiated or ₹0 COD/UPI |
| Seller Failure at Pickup | City Admin | Operational case alert with order, seller, partner, reason |
| Stage 1 Disapproved | Customer | Exact disapproval reason, mismatch explanation, correction instructions, remaining attempts |
| Stage 1 Approved & Pickup Assigned | Customer | Pickup scheduled + reminder of Stage 2 doorstep physical verification |
| Stage 2 Mismatch (`Unable to Collect Return`) | Customer | Specific mismatch reason + product remains with customer + remaining attempts |
| 5th Attempt Exhausted | Customer | Exact `Online Attempts Exhausted` message directing manual return at original shop |
| Seller Refuses Returned Item | City Admin | Immediate escalation alert; refund held; rider duty locked |
| Refund Completed | Customer | Refund settled to saved Bank Account / UPI ID |

---

## 9. Acceptance & Regression Test Cases

### 9.1 Customer Mobile & Email OTP Login
1. **Mobile OTP Sign-In:** New or existing customer signs in via Mobile OTP, completes mandatory profile (Name, Verified Mobile, Verified Email), and accesses checkout.
2. **Verified Email OTP Login:** Customer with a verified profile email logs in via Email OTP and lands in the **exact same account** (same user ID, orders, cart, addresses).
3. **Unverified / Missing Email Blocked:** Customer without an added/verified email attempts Email OTP login → rejected; no second account created.
4. **No Password Login:** Confirm no password login path is presented or required for customers.
5. **Shopping Flow Preservation:** Unauthenticated user browses freely; clicking Add to Cart or Buy Now redirects to Sign In, and after OTP login (and profile completion if needed), preserves cart and intended action.
6. **OTP Security:** Repeated wrong OTPs trigger temporary lock; rapid resends are throttled; suspicious logins trigger alert.

### 9.2 Two-Stage Return Authentication & 5-Attempt Cap
7. **Seller Evidence Immutability:** Seller uploads pre-packing photos before dispatch; subsequent uploads cannot overwrite original dispatch evidence.
8. **Incomplete Return Blocked:** Missing description, reason, variant/qty, or required photos is rejected by backend and never sent to City Admin.
9. **Stage 1 Side-by-Side Disapproval & Resubmission:** City Admin disapproves with reason + explanation + correction instructions → counter increments to 1 → customer receives notification, uploads fixes, and resubmits (`Resubmitted` → `Under City Admin Review`).
10. **Stage 1 Approval ≠ Guaranteed Collection (Stage 2 Refusal):** City Admin approves (`Return Approved`), Delivery Partner inspects at doorstep and finds mismatch → selects `Unable to Collect Return` with mismatch reason → item stays with customer, counter increments, refund is NOT triggered.
11. **5-Attempt Backend Enforcement:** After 5 combined unsuccessful attempts (e.g., 3 City Admin disapprovals + 2 doorstep refusals), the 6th online return request is rejected by the backend, status is `Online Attempts Exhausted`, and the exact manual-shop-return message is displayed. Counter persists across logout, new session, resubmission, and reassignment.
12. **Full Happy Path & Refund Control:** Stage 1 Approved → Stage 2 Matched (`Return Picked Up`) → `Returned to Seller` → `Seller Received` → City Admin final verification → Super Admin executes `Refund Processing` → `Refund Completed` (T+2) with correct fault-based fee/commission calculation.
13. **Seller Failure at Pickup:** Prepaid, COD, and Doorstep UPI cases; idempotent duplicate-submission prevention; zero internal penalty exposure on customer APIs.

---

## 10. Delivery Partner Dashboard *(Confirmed PRD Requirement)*

The Delivery Partner Dashboard is the operational interface within Quicky's hyperlocal marketplace (not a separate food-delivery app) for receiving assignments, collecting from shops, delivering to customers, managing payments/cash, and tracking earnings.

### 10.1 Dashboard Overview & 12 Confirmed Sections
- **Overview KPIs:** Availability status, current active assignment, new assignment notifications, today's completed deliveries, pending deliveries, cash collected & cash-in-hand balance, delivery earnings, and essential alerts.
- **Confirmed Sections:** Home · New Assignments · Active Delivery · Pickup · Delivery · Payments · Cash Management · Earnings · Delivery History · Notifications · Emergency · Profile.

### 10.2 Availability Statuses & Offline Cash Guardrail
- **Available:** Can receive new delivery assignments.
- **Unavailable:** Cannot receive new assignments, but can complete an active delivery.
- **Suspended:** Cannot receive new assignments; active assignments are recalled/reassigned; Hub verification is required before City Admin restores the account.
- **Deactivated:** Access removed; account reverts to a normal Customer account; fresh onboarding required to become a Delivery Partner again.
- **Offline Blocker:** Partner cannot go offline while holding **cash-in-hand > ₹0**; settlement via Quicky Hub or approved UPI remittance is required first.

### 10.3 New Assignments, Acceptance Timers & Unassign Me
- **One active assignment at a time.**
- Assignment timer: **5 minutes** to accept → reminder at 5 min → **City Admin alert at 10 min** (no automatic reassignment at this stage; City Admin obtains verbal commitment and manually reassigns; partner must still accept in-app).
- Partner can reject an assignment (history visible; does not initially affect rating/eligibility).
- **Unassign Me:** Releases current assignment for automatic reassignment to another eligible partner (or City Admin intervention). After accepting, partner cannot simply cancel — emergencies must use the **Emergency** feature.

### 10.4 Active Delivery Workflow & Multi-Shop Pickup
- Contact details (customer & seller phone) become visible **after assignment acceptance**.
- **8-Step Delivery Workflow:** `Accept` → `Out for Pickup` → `Arrived at Shop` → `Verify Products` → `Picked Up` → `Out for Delivery` → `Delivery and Payment Verification` → `Delivered`. *(No separate customer-facing statuses called `Arrived at Customer` or `Payment Completed`.)*
- **Multi-Shop Route:** Nearest-first shop pickup sequence starting from partner's location, then travel to customer; multi-shop pickup manifest shown.
- **Shop Handover PIN:** Time-limited, changing handshake PIN synchronized across Seller, Customer, Delivery Partner, and Admin dashboards with retained handover history.
- **Pickup Verification Failure:** If any product/quantity is unavailable or incorrect during pickup verification, the entire parent order is automatically cancelled (prepaid enters full refund; COD/UPI collects ₹0; simple cancellation message to customer).

### 10.5 Doorstep Payments, Unavailable Customer & Emergency
- **Prepaid:** Customer receives OTP via SMS & app (hidden from partner app); partner verifies OTP from customer.
- **COD:** Partner collects full cash, taps **Cash Collected**, then marks **Delivered**.
- **UPI at Doorstep:** Dynamic QR for exact amount; gateway confirmation prevents duplicate collection. If UPI fails, partner sees **Pay via UPI** and **Pay via Cash** (cash fallback records payment method as cash).
- **Customer Unavailable:** Call & wait → **Retry Later** (same partner retains parcel; 2nd attempt expected same day) → if 2nd attempt fails, enters **RTO** automatically without requiring City Admin approval.
- **Emergency Button:** Directly calls City Admin, triggers an emergency alert on City Admin Dashboard; only City Admin can perform emergency reassignment.

### 10.6 Earnings, Cash Settlement & Notifications
- **Confirmed Payout:** `₹15` up to `3 km`, `+₹5` per started additional km (`3.1–4 km = ₹20`, `4.1–5 km = ₹25`), calculated from farthest selected shop to customer (shop distances are never summed).
- **Cash Settlement:** Cash-in-hand `> ₹2,000` requires remittance at Quicky Hub or via UPI (recording UTR/reference) using a **60-second rolling PIN/handshake verification**.
- **Essential Notifications:** Non-disableable alerts via App, SMS, and WhatsApp for assignments, reminders, changes, pickup/delivery/payment updates, cash settlement, emergency, and City Admin instructions.
- **City Admin Controls:** Onboarding, activate/suspend/deactivate/restore, live availability monitoring, unaccepted/manual/emergency assignment, Hub cash remittance, failed delivery & RTO oversight. Super Admin monitors but does not run routine partner operations.
- **Explicitly Not Yet Decided in PRD:** Exact dashboard screen designs, detailed profile fields, payout frequency/schedule, minimum withdrawal/payout amount, and final visual layout.

---

## 11. Product-Level Seller Rejection, Availability & Multi-Seller Order Processing *(Confirmed PRD Requirement)*

Quicky manages availability confirmation, rejection, cancellation, inventory restoration, and item-level refunds at the **individual order-item level** while preserving one unchanged **Parent Order ID** and per-Seller sub-orders.

### 11.1 Core Order Hierarchy & Partial Continuity
- **Parent Order ID (`orderReference`):** Remains completely unchanged across single-Seller and multi-Seller partial rejections.
- **Seller Sub-Orders (`subOrders[]`):** Track each participating Seller's shop readiness (`placed`, `partially_confirmed`, `confirmed`, `preparing`, `ready_for_pickup`, `picked_up`, `cancelled`).
- **Order Items (`items[]`):** Each item holds a unique `_id`, product photo, SKU, variant attributes, unit price × quantity = line total, `itemStatus` (`pending_confirmation`, `confirmed`, `rejected`, `confirmation_timeout`, `preparing`, `ready_for_pickup`, `picked_up`, `out_for_delivery`, `delivered`, `cancelled`), `itemStatusHistory[]`, `stockRestored`, `rejection`, and `refund`.
- **Non-Cascading Rejection Rule:** Rejecting one product cancels **only** that item. Confirmed products from the same Seller and all other Sellers continue through normal preparation and delivery. A Parent Order becomes `cancelled` **only when zero eligible items remain across the entire Parent Order**.

### 11.2 Seller Order Display & Mandatory Rejection Form
- **Complete Ordered Product Details:** Seller Orders always display each ordered product's photo (zoomable), exact name, variant attributes, SKU, quantity, unit price × quantity = line total, customer area, payment mode, and 10-minute confirmation countdown so Sellers never confuse items or quantities.
- **Per-Item & Complete-Order Controls:** Sellers can confirm or reject each product individually (`POST /api/v1/seller/orders/:orderId/items/:itemId/confirm` and `/reject`), or reject all remaining items from their shop (`POST /api/v1/seller/orders/:orderId/reject-all`).
- **Mandatory 9 Rejection Reasons + Explanation:** Every rejection requires selecting 1 of the 9 standard reasons (`out_of_stock`, `variant_unavailable`, `quantity_unavailable`, `damaged_unsellable`, `expired`, `listing_or_price_incorrect`, `discontinued`, `shop_unable_to_fulfil`, `other`) AND entering a non-empty explanation ("Please explain why you cannot fulfil this product."), followed by an explicit confirmation step. Once submitted, the item cannot return to the active order through the same action.

### 11.3 10-Minute Confirmation Timeout & Delivery Partner Assignment Rules
- **10-Minute Confirmation Window (`confirmationDeadlineAt`):** Background worker expires **only** items still in `pending_confirmation` (`confirmation_timeout`), never cancelling already-confirmed items. Customer receives a friendly unavailability message in English or Hindi without internal timeout jargon or seller blame.
- **Delivery Partner Assignment Gate:** A Delivery Partner is assigned only when (1) ALL Seller confirmation windows have resolved (zero `pending_confirmation` items), (2) at least one active confirmed item remains, and (3) all remaining active Sellers are `ready_for_pickup`.
- **Filtered Pickup Manifest (`pickupStops[]`):** Excludes rejected/timed-out items and fully cancelled Sellers so the Delivery Partner is never routed to a cancelled shop.

### 11.4 Payments, Idempotent Refunds, Stock Restoration & Settlement Integrity
- **Totals & Original Snapshots:** Original subtotal/total and per-item pricing/tax/commission snapshots remain preserved for audit. Active `subtotalPaise` and `totalPaise` recalculate from eligible items; if zero eligible items remain, payable becomes `₹0`.
- **Prepaid Orders:** Idempotent item-level refund records (`itemRefunds[]`, keyed per item) are created for rejected/timed-out items (and an additional delivery-fee refund record if ALL items are cancelled). Repeated rejection or timeout events never issue duplicate refunds.
- **COD / Doorstep UPI Orders:** Rejected item value is deducted from payable amount; if all items are cancelled, ₹0 is collected and no rider is assigned.
- **Inventory & Settlements:** Variant/product stock is restored and `reservedStock` released **exactly once** per rejected/timed-out item (`stockRestored: true` inside a MongoDB transaction + `InventoryAdjustment` audit). Rejected/timed-out items are excluded from Seller payouts and platform commissions.

### 11.5 Customer Order Confirmation, Transparency & Shop Owner Location Details
- **Visible Unavailable Items:** Rejected and timed-out products remain visible (never hidden) on the Customer order detail page with **"Product unavailable"**, the selected **Reason**, the **Seller's explanation**, revised totals, and refund / updated COD status (English & Hindi toggle).
- **Shop Owner Details & Exact Shop Location:** Every Customer order confirmation & detail page displays each participating shop's **Shop Name**, **Shop Owner / Representative Name**, **Contact Phone (`tel:`)**, **Full Shop Address / Locality / City / Pincode**, and a **Google Maps Shop Location / Directions** link so Customers can contact or manually visit the shop (e.g., for inquiries or manual returns).

---

## 12. Combined Order Product-Wise Return Selection & Eligibility *(Confirmed PRD Requirement)*

A single Parent Order can contain multiple products from one or multiple Sellers. Quicky treats return eligibility, Return Request creation, City Admin review, Return Pickup, Seller receipt verification, and Refund execution strictly at the **individual product level** — never as a single combined Return Request for the whole Parent Order.

### 12.1 Customer Order Details — Product-Wise Display
When a Customer opens a completed/delivered Parent Order, Quicky displays:
- **Parent Order ID**, **Order Date**, and **Delivered Timestamp**.
- **Seller-wise product grouping** (e.g., Seller A → Product A, Product B; Seller B → Product C), displaying every product separately even when multiple products belong to the same Seller.
- For each product: **product image**, **product name**, **selected colour/design/size/variant**, **purchased quantity**, **purchased price**, **delivery status & delivered timestamp**, **product return eligibility badge** (`Return Available` / `Return Not Available`), and any submitted **Return Request ID & live status**.

### 12.2 Product-Wise Return Selection & Return ON/OFF Rules
- A clear **Return Product** action on the completed order opens the product-selection interface listing **every** delivered product in that Parent Order (never hiding ineligible products).
- **Return ON (`policySnapshot.returnAllowed === true`):**
  - Displays badge **Return Available** and action **Select Product to Return**.
  - Customer can submit either an ordinary return (e.g., change of mind, size/fit — Customer-fault charges apply) or a product problem complaint.
- **Return OFF (`policySnapshot.returnAllowed === false`):**
  - Displays badge **Return Not Available** and disables ordinary return selection, explaining that ordinary returns are not available for this product.
  - Keeps **Report a Problem** available for eligible complaints: **wrong product**, **damaged product**, **defective product**, **expired product**, **missing quantity**, or **product materially different from its description** (and outer box mutilated).
  - Complaints follow the City Admin investigation and decision workflow; a complaint does not automatically guarantee a refund.
- **Mixed Eligibility Within One Parent Order:** Products with Return ON and Return OFF coexist cleanly in the same Parent Order and are acted upon independently (e.g., returning Product A leaves Product C independently returnable and Product B eligible for Report a Problem).

### 12.3 Independent Return Request Schema, Full Quantity Rule & 48-Hour Window
- **Separate Return Request Per Product:** Each distinct product selected for return generates its own unique **Return Request ID** (e.g., `RR-<ORDER>-01`, `RR-<ORDER>-02`) while retaining the original **Parent Order ID** (`orderReference`) and **Seller sub-order ID** (`subOrderId`).
- **Required Snapshots Per Return Request:** Unique `returnRequestId`, Parent Order ID, `subOrderId`, `orderItemId`, `productId`, `variantId`, `sellerId`, `sellerName`, `productName`, `imageUrl`, `variantAttributes`, full purchased `quantity`, `unitPricePaise`, `eligibleAmountPaise`, immutable `returnAllowedSnapshot`, reason, customer description & evidence, `requestedAt`, City Admin decision & `auditHistory[]`, separate `reverseDeliveryPartner`, Seller receipt status, and independent `refund` record.
- **Full Quantity Rule (Per Product):** Customer must return the **full purchased quantity** of the selected product together (partial quantity return is blocked both on frontend and backend).
- **48-Hour Window & Duplicate Guard (Backend Enforced):** Validated strictly from the actual `delivered` timestamp. Duplicate active Return Requests for the same purchased order item are blocked on the backend (`409 RETURN_ALREADY_EXISTS`); completed or rejected requests remain visible in history.

### 12.4 Independent Multi-Role Processing & Role Isolation
- **Non-Interference:** Approving, rejecting, picking up, or refunding one Return Request (`RR-001`) must never automatically alter the status of another Return Request (`RR-002`) from the same Parent Order.
- **City Admin Dashboard:** Lists all Return Requests individually (searchable/filterable by Parent Order ID, Return Request ID, Seller, or Product) with Return ON/OFF snapshot, evidence, and independent Approve/Reject, Separate Return Pickup assignment, and Final Refund Verification actions.
- **Seller Dashboard:** Strictly isolated to the Seller's own products and their associated Return Requests (never exposing or permitting modification of another Seller's return requests). Seller confirms physical receipt by pressing **Received** per Return Request (no handover photo required).
- **Delivery Partner Cockpit:** Every distinct approved product Return Request creates its own **separate Return Pickup** task (even when two returned products belong to the same Seller), displaying Return Request ID, Parent Order ID, Seller destination, product identity, variant, full purchased quantity, verification checklist, and original Seller dispatch photos (no extra pickup photo required). Partner duty remains active until Seller presses **Received** (or City Admin resolves refusal).
- **Super Admin Refund Execution:** Calculates and executes refunds **independently per Return Request** strictly on that product's paid amount (`eligibleAmountPaise`) using confirmed Seller-fault vs. Customer-fault rules (never refunding an entire Parent Order when only one product is returned). Target: **T+2 days** after City Admin final verification and approval.

### 12.5 Customer Return History & Localization
- Customers open the original Parent Order to inspect every purchased product, its eligibility, all submitted Return Request IDs, independent **10-step Return Status Flows**, City Admin decisions, Return Pickup progress, Seller Received status, and per-product refund amounts/references.
- Clear English / Hindi labels supported (`Return Product`, `Return Available`, `Return Not Available`, `Select Product to Return`, `Report a Problem`, `Already Requested`, `Return Request Submitted`).

### 12.6 Direct Physical Shop Return & Product-wise Commission Disclosure *(Confirmed PRD Statement)*

#### 1. Direct Physical Shop Return Policy
When a Customer visits the Seller's physical shop to return a product purchased through Quicky:
1. The Customer presents the product and Quicky order bill/details to the Seller.
2. The Seller physically verifies the product, selected variant, full purchased quantity, and condition.
3. The Seller handles the return directly with the Customer.
4. If the Seller accepts the return, the Seller must refund the **full actual amount paid by the Customer for that product through Quicky**.
5. The refund **must include the Quicky commission charged on that product**. The Seller must not calculate the refund using only the net amount received after commission deduction.

| Particular | Amount |
|---|---:|
| Product amount before Quicky commission | ₹100 |
| Quicky commission charged | ₹12 |
| Actual amount paid by Customer | ₹112 |
| **Amount Seller must refund** | **₹112** |

**Zero Quicky Platform Involvement:** Direct Physical Shop Return is handled entirely between the Customer and Seller outside the Quicky platform. There is no Quicky app entry, return request, status update, recordkeeping, City Admin intervention, Delivery Partner pickup, or Quicky refund execution.

#### 2. Customer Bill — Product-wise Commission Disclosure
Every Customer bill (`ORDER_RECEIPT` HTML & PDF) clearly shows, for every product:
- Product name and selected variant
- Quantity
- Product amount before Quicky commission
- Quicky commission charged on that product (with rate %)
- Final amount paid by the Customer for that product

Commission is displayed separately for transparency; it is already included in the final amount payable by the Customer and is **never** collected a second time.

#### 3. Seller Bill — Product-wise Commission Disclosure
Every Seller bill (`SELLER_TAX_INVOICE` / `SELLER_BILL_OF_SUPPLY` HTML & PDF and printable Seller Retail Slip) clearly shows, for every product:
- Product name and selected variant
- Quantity
- Product amount before commission
- Applicable Quicky commission rate
- Exact Quicky commission amount charged
- Net amount payable to the Seller for that product (plus Customer Paid amount for Direct Physical Shop Return clarity)

#### 4. Commission Calculation & Separation of Responsibilities
- Commission is calculated product-wise using the applicable category commission rate and the product's discounted selling price according to Quicky's commission policy, and displayed against the corresponding product on both bills.
- Quicky displays commission transparently on Customer and Seller bills and calculates/deducts commission per policy.
- For a Direct Physical Shop Return, the Seller independently refunds the Customer the full actual amount originally paid for that product. Quicky does **not** reimburse the Seller's commission or execute any part of this direct refund.



