# Quicky City Admin & Operations BRD/PRD
## Hyperlocal Multi-Seller Marketplace — City Operations Specification
**Document Version:** 3.0  
**Target Market:** Damoh, Madhya Pradesh (Pincode: 470661)  
**Entity:** Quicky Hyperlocal Technologies / Quicky Marketplace Technologies Pvt. Ltd.  
**Audience:** Product Managers, System Architects, Backend/Frontend Engineers, QA, Local Operations Leads  

---

## Executive Summary & Scope

Quicky is a hyperlocal, multi-seller on-demand e-commerce marketplace launching initially in Damoh, Madhya Pradesh. The platform enables local brick-and-mortar merchants and women-led Self-Help Groups (SHGs) to sell everyday essentials, packaged goods, local specialties, and handmade merchandise to nearby consumers with intra-city delivery.

The **City Admin** acts as the frontline local operational backbone for a specific city. The City Admin is responsible for localized onboarding verification, partner compliance, live order monitoring, exception resolution, seller quality control, return/dispute mediation, customer support escalation, and daily local cash remittance verification.

### Core Architecture & Governance Principles
1. **Automated by Default, Managed by Exception:** All routine dispatching, timer-based escalations, order routings, and SLA handovers execute automatically. The City Admin intervenes solely when an exception or anomaly occurs.
2. **Strict Separation of Duties:** City Admin possesses operational authority within their municipal jurisdiction (Damoh). Super Admin retains exclusive ownership of global platform configurations, direct bank payouts, merchant financial settlements, fee/commission changes, and role provisioning.
3. **Auditability & Traceability:** Every mutation, status transition, rejection, override, and cash verification requires an actor ID, timestamp, and mandatory structured reasoning.

---

## 1. Delivery Partner Applications Module

### 1.1 Module Purpose
To provide a secure, gatekept onboarding pipeline for prospective Delivery Partners in Damoh. To prevent rogue registrations, ensure road safety, and comply with KYC norms, public unverified self-registration is strictly disallowed. The City Admin reviews applicant credentials, inspects identity and vehicle records, requests corrections, and approves or rejects onboarding before an operational profile is provisioned.

### 1.2 Users and Permissions
- **City Admin (Damoh):** Full view of local applications; can verify documents, request corrections, approve, or reject.
- **Super Admin:** Read-only global visibility of partner applications across cities; audit and override rights.
- **Applicant:** Access to restricted application portal to submit details and view verification progress.

### 1.3 Information and Data Fields Displayed
- **Application Identification:** Application ID (`APP-DP-XXXXX`), submission timestamp, last updated timestamp, source/referral tag.
- **Personal & Contact Details:** Full legal name, date of birth, gender, primary mobile number (OTP-verified), WhatsApp number, emergency contact name & relation, residential address (Damoh locality, landmark, PIN).
- **Identity & KYC Documents:**
  - Aadhaar Card: 12-digit masked number, front & back document scans.
  - PAN Card: 10-character alphanumeric PAN, document image.
- **Vehicle & Driving Credentials:**
  - Transport Mode: Bicycle, Electric Scooter, Geared Motorcycle, Non-geared Scooter.
  - Driving Licence (DL): Licence number, expiry date, category (MCWG/LMV), scanned copy (mandatory for motorized transport).
  - Vehicle Registration Certificate (RC): Vehicle registration number, owner name (or NOC if leased/family owned), document scan.
  - Vehicle Insurance: Policy number, valid insurance provider, validity end date, document scan.
- **Payout/Bank Details (Optional at application stage / Mandatory prior to first payout):** Bank account number, IFSC code, account holder name, UPI ID.
- **Verification History & Audit Log:** Timestamped log of reviewer notes, correction requests, status transitions.

### 1.4 Available Actions and Controls
- **Filter & Search:** Filter by Status (`Submitted`, `Under Review`, `Correction Required`, `Approved`, `Rejected`), Transport Mode, Locality; free text search by Name/Mobile/App ID.
- **Verify Document:** Toggle checkboxes for Aadhaar, PAN, DL, RC, Insurance.
- **Request Correction:** Trigger structured correction request specifying affected document(s) and explicit reviewer instructions.
- **Approve Application:** Finalize onboarding; triggers system creation of Delivery Partner profile and generates temporary login credentials.
- **Reject Application:** Reject candidate with mandatory standardized category selection + detailed remarks.
- **Download Dossier:** Export applicant data and uploaded media in a single encrypted PDF archive for local hub records.

### 1.5 Complete Step-by-Step Workflow
```mermaid
flowchart TD
    A["Applicant submits form via Onboarding Portal"] --> B["Status: SUBMITTED"]
    B --> C["City Admin opens Application Queue"]
    C --> D["Status: UNDER_REVIEW"]
    D --> E{"Are KYC & Vehicle Docs Valid?"}
    E -- "Missing / Blurry" --> F["Select 'Request Correction' + Notes"]
    F --> G["Status: CORRECTION_REQUIRED (SMS/App alert to Applicant)"]
    G --> H["Applicant re-uploads documents"]
    H --> D
    E -- "Fraud / Underage / Ineligible" --> I["Select 'Reject' + Mandatory Reason"]
    I --> J["Status: REJECTED (Applicant notified; record archived)"]
    E -- "All Documents Verified & Authentic" --> K["Select 'Approve Application'"]
    K --> L["City Admin schedules physical Hub Induction"]
    L --> M["Status: APPROVED"]
    M --> N["System provisions Delivery Partner account in Inactive state"]
```

### 1.6 Statuses and Their Meanings
- `DRAFT`: Form initiated by candidate but not submitted.
- `SUBMITTED`: Completed application awaiting initial City Admin triage.
- `UNDER_REVIEW`: City Admin has locked the application for document validation.
- `CORRECTION_REQUIRED`: Returned to applicant due to illegible/invalid documents.
- `APPROVED`: Passed validation; candidate cleared for physical induction and activation.
- `REJECTED`: Disqualified permanently or on compliance grounds.

### 1.7 Validation Rules and Business Logic
- **Age Restriction:** Applicant DOB must establish an age $\ge 18$ years at the time of review.
- **Motorized Transport Prerequisite:** If transport mode is Motorcycle/Scooter, Valid Driving Licence and Active Insurance are strictly blocking fields.
- **Local Address Check:** Address must fall within Damoh municipal boundaries or explicitly approved peri-urban catchments.
- **Duplicate Prevention:** Phone number, Aadhaar number, and PAN must be unique across the platform database. Re-registration with identical PAN/Aadhaar is automatically blocked.

### 1.8 Notifications and Alerts
- **Applicant:** Real-time SMS and WhatsApp alerts on:
  - Application receipt (`SUBMITTED`).
  - Correction required with direct re-upload link (`CORRECTION_REQUIRED`).
  - Approval and hub reporting schedule (`APPROVED`).
  - Rejection notification with high-level ground (`REJECTED`).
- **City Admin:** Daily digest banner showing count of pending applications $> 24$ hours old.

### 1.9 Exception and Escalation Handling
- **Aadhaar/PAN OCR Mismatch:** If applicant entered name does not match OCR extraction, City Admin must verify manually and record an explanatory note.
- **Escalation to Super Admin:** Suspected document forgery or blacklisted candidates are flagged and routed to Super Admin Security Queue.

### 1.10 Audit Logs and Activity History
- System persists: Reviewer ID, Action performed, Previous status, New status, Rejection/Correction reasons, IP address, and timestamp.
- Application records cannot be hard deleted; rejected applications are retained for regulatory/compliance audits.

### 1.11 Automation vs. Manual Admin Responsibilities
- **Automated:** Duplicate check, OCR text extraction, SMS dispatch, account generation upon approval.
- **Manual (City Admin):** Visual document integrity verification, vehicle roadworthiness assessment at hub, final approval signoff.

### 1.12 Required Reports and Dashboard Metrics
- Applications Received vs. Processed (Daily/Weekly).
- Conversion Rate (Submitted to Approved %).
- Median Verification Turnaround Time (Target: $< 12$ hours).
- Primary Rejection Reasons Distribution (e.g., Expired DL, Outside City Boundary).

---

## 2. Delivery Partner Management Module

### 2.1 Module Purpose
To maintain operational supervision over active, authorized Delivery Partners in Damoh. This includes tracking real-time availability, performance records, duty states, delivery rejection rates, cash-in-hand liabilities, and executing disciplinary interventions (Unavailable, Suspension, Deactivation).

### 2.2 Users and Permissions
- **City Admin:** Monitor live fleet, view profiles/metrics, set partner status to `Unavailable`, `Suspended`, or `Deactivated`, conduct in-person hub reactivation.
- **Super Admin:** Global fleet oversight, cross-city transfer approvals, permanent deactivation appeals.
- **Delivery Partner:** Self-management of Duty On/Off switch via rider mobile app.

### 2.3 Information and Data Fields Displayed
- **Partner Profile:** Partner ID (`DP-DAM-XXX`), Full Name, Profile Photo, Mobile Number, Assigned Zone/Locality, Vehicle Type, Induction Date.
- **Real-Time Operational State:**
  - Status: `Online (Idle)`, `Online (Assigned/On-trip)`, `Offline`, `Unavailable (Admin locked)`, `Suspended`, `Deactivated`.
  - Last GPS heartbeat, device battery level, app version.
- **Active Assignment Metrics:** Current Order ID, Seller Pickup Location, Customer Destination, Estimated Completion Time.
- **Performance & History:** Total completed deliveries, on-time delivery rate (%), customer rating (1-5 stars), cancelled/rejected trip count, breakdown of rejection reasons.
- **Cash Liability:** Current Cash-on-Delivery (COD) in-hand balance, pending remittance threshold, time elapsed since oldest un-remitted order.
- **Audit & Disciplinary Record:** History of admin-enforced status changes, logged reasons, reactivation timestamps.

### 2.4 Available Actions and Controls
- **Mark as Unavailable:** Temporarily locks partner from receiving automated orders. Partner must report to Damoh hub to unlock.
- **Suspend Partner:** Immediately revokes dispatch eligibility for a defined cooling-off period (e.g., 24-72 hours). Recalls active assignments.
- **Deactivate Partner:** Indefinite cessation of operational partnership due to severe misconduct. Recalls active assignments.
- **Reactivate Partner:** Unlocks partner profile following in-person verification at the hub.
- **Send Broadcast / Direct Message:** Push notification to partner app regarding operational notices or compliance alerts.

### 2.5 Complete Step-by-Step Workflow
```mermaid
stateDiagram-v2
    [*] --> Inactive: Onboarding Approved
    Inactive --> Offline: Hub Induction & App Login
    Offline --> OnlineIdle: Partner Swipes 'Go Online'
    OnlineIdle --> OnTrip: System Auto-Assigns Order
    OnTrip --> OnlineIdle: Order Completed
    OnlineIdle --> Offline: Partner Swipes 'Go Offline'

    OnlineIdle --> Unavailable: City Admin flags (Discrepancy/No-show)
    OnTrip --> Unavailable: City Admin flags (Order recalled)
    Unavailable --> Offline: In-Person Hub Visit + Admin Verification

    OnlineIdle --> Suspended: Severe infraction / Threshold breach
    OnTrip --> Suspended: Order recalled + Transferred
    Suspended --> Offline: Admin Suspension Expiry + Review

    OnlineIdle --> Deactivated: Fraud / Permanent Dismissal
    Unavailable --> Deactivated: Failure to resolve / Abandonment
    Suspended --> Deactivated: Continued violations
```

### 2.6 Statuses and Their Meanings
- `ONLINE_IDLE`: Partner is available for automated dispatch within Damoh.
- `ON_TRIP`: Partner has an active order (at pickup, picking up, or out for delivery).
- `OFFLINE`: Partner manually toggled duty off.
- `UNAVAILABLE`: Locked by City Admin. Cannot receive orders. **Requires physical appearance at Damoh City Admin office/hub for reactivation.**
- `SUSPENDED`: Temporarily barred. Existing orders immediately recalled and reassigned.
- `DEACTIVATED`: Permanently terminated. Work credentials revoked.

### 2.7 Validation Rules and Business Logic
- **No Manual Routine Assignment:** City Admin cannot manually assign regular orders from this screen. Dispatch is strictly automated.
- **Mandatory Reason Requirement:** Any status mutation to `Unavailable`, `Suspended`, or `Deactivated` requires selecting a standard reason code and inputting mandatory remarks ($\ge 15$ characters).
- **Active Trip Recall:** If a partner is marked `Unavailable`, `Suspended`, or `Deactivated` while `ON_TRIP`, the backend initiates an immediate order unassignment event and routes the order into the automated reassignment engine.
- **Cash Threshold Enforcement:** If cash-in-hand exceeds the configured ceiling (**₹3,000 - Pending Confirmation**), the system automatically locks the partner into `Remittance Required` status upon trip completion.

### 2.8 Notifications and Alerts
- **To Delivery Partner:** Immediate push notification and SMS containing the exact reason code for status change and instructions (e.g., *"Your Quicky account is marked Unavailable due to cash delay. Please visit the Damoh Hub on Station Road for verification."*).
- **To City Admin:** Alert when partner rejections exceed 3 consecutive trips.

### 2.9 Exception and Escalation Handling
- **Partner Contests Disciplinary Action:** Partner appears at hub; City Admin conducts physical review. If resolved, Admin logs resolution notes and executes `Reactivate`.
- **Criminal Conduct / Severe Fraud:** Admin deactivates partner and escalates file to Super Admin Legal/Compliance.

### 2.10 Audit Logs and Activity History
- Permanent log recording: Admin User ID, Partner ID, Previous Status, New Status, Structured Reason, Timestamp, and Geo-coordinates of Admin action.

### 2.11 Automation vs. Manual Admin Responsibilities
- **Automated:** State transitions between Online/On-Trip/Offline based on partner app activity; trip reassignment upon suspension.
- **Manual (City Admin):** Evaluating performance exceptions, initiating suspensions, conducting physical hub verification for reactivation.

### 2.12 Required Reports and Dashboard Metrics
- Active Fleet Availability by Time of Day (Damoh peak hours).
- Fleet Status Distribution (Online vs. Offline vs. Suspended).
- Partner Attrition and Deactivation Rates.
- Hub Verification Log (Weekly reactivations performed).

---

## 3. Order Monitoring and Exception Handling Module

### 3.1 Module Purpose
To give City Admin comprehensive 360-degree oversight of the live hyperlocal order lifecycle in Damoh. The module is architected around **Management by Exception**: normal orders progress seamlessly via automated state machines, while delayed confirmations, prolonged preparations, delivery anomalies, and intervention triggers are highlighted in a prominent **Urgent Attention Queue**.

### 3.2 Users and Permissions
- **City Admin:** Full visibility of all orders in Damoh; authority to trigger manual reassignment, seller follow-up pings, order cancellation under verified exceptions.
- **Super Admin:** Global order view; handles high-value financial interventions and cross-city auditing.

### 3.3 Information and Data Fields Displayed
- **Order Core Data:** Quicky Order ID (`QKY-DAM-XXXXXX`), Master Order vs. Sub-Order (multi-seller breakdowns), Order Creation Timestamp, Order Total, Payment Mode (`COD` vs. `Prepaid via Razorpay`).
- **Seller Details:** Shop Name, Merchant Contact Number, Pickup Address, Landmark.
- **Customer Details:** Customer Name, Delivery Address (Locality/PIN), Delivery Instructions, Masked Contact Number.
- **Delivery Partner Tracking:** Assigned Partner Name, Mobile, Current Coordinates/Distance to Store, Status.
- **Status & Timers:**
  - Placed: Seller Confirmation Timer (10-minute countdown).
  - Confirmed: Seller Packing/Preparation Timer (10-minute countdown).
  - Ready for Pickup: Rider arrival countdown.
  - Out for Delivery: Doorstep SLA countdown.
- **Lifecycle Timeline:** Interactive timeline displaying state change timestamps, actor IDs, and SLA breaches.
- **Exception Flags:** `SELLER_UNCONFIRMED`, `PREPARATION_DELAYED`, `RIDER_NO_SHOW`, `DELIVERY_BREACHED`, `PARTIAL_FULFILMENT_REPORTED`.

### 3.4 Available Actions and Controls
- **Exception Filter Tabs:** All Orders, Urgent Action Required, Seller Delay, Rider Delay, Failed/RTO.
- **Ping Seller:** Trigger IVR/automated WhatsApp call reminding merchant to confirm or pack order.
- **Force Reassign Delivery Partner:** Unassigns stalling partner and injects order into automated dispatch engine with elevated priority.
- **Manual Partner Assignment (Exception Only):** Restricted fallback to manually select an eligible, online partner when automated dispatch exhausts retries.
- **Cancel Order (Admin Exception):** Authorized cancellation with mandatory reason (e.g., Merchant Shop Closed, Customer Emergency).
- **View Proof of Delivery (POD):** Inspect customer confirmation OTP status, geo-tagged handover photo.

### 3.5 Complete Step-by-Step Workflow & Timers
```mermaid
sequenceDiagram
    autonumber
    actor C as Customer
    participant S as Quicky System
    actor M as Seller (Shop)
    actor DP as Delivery Partner
    actor CA as City Admin

    C->>S: Places Order (T=0)
    S->>M: Order Notification + 10-Min Confirmation Timer
    alt Seller confirms within 10 min
        M->>S: Confirms Order (Status: CONFIRMED)
        S->>M: 10-Min Preparation Timer Starts
        S->>DP: Auto-dispatches nearest Partner
    else Seller silent at T = 8 min
        S->>CA: URGENT ALERT: Seller Unconfirmed (8 min elapsed)
        CA->>M: Telephonic follow-up
        alt Seller unavailable / shop shut
            CA->>S: Admin Cancel (Reason: Shop Closed)
            S->>C: Auto-refund initiated (100%)
        end
    end

    alt Seller packs within 10 min
        M->>S: Marks READY_FOR_PICKUP
        DP->>M: Arrives at shop & picks up parcel
        DP->>S: Marks PICKED_UP / OUT_FOR_DELIVERY
        DP->>C: Arrives at customer doorstep
        C->>DP: Verifies items & provides OTP
        DP->>S: Marks DELIVERED (Order Closed)
    else Prep delayed past 10 min
        S->>CA: URGENT ALERT: Prep SLA Breached
        CA->>M: Urges immediate pack completion
    end
```

### 3.6 Statuses and Their Meanings
- `PLACED`: Customer completed checkout. 10-minute seller confirmation countdown running.
- `CONFIRMED`: Seller accepted order. 10-minute packaging SLA initiated.
- `READY_FOR_PICKUP`: Parcel packed and labeled. Partner dispatched.
- `ASSIGNED`: Delivery Partner assigned and en route to merchant shop.
- `OUT_FOR_DELIVERY`: Partner completed pickup and is navigating to customer.
- `DELIVERED`: Handover verified via OTP/DQC. Order fulfilled.
- `CANCELLED`: Order aborted prior to delivery.
- `EXCEPTION_INTERVENTION_REQUIRED`: Breached critical operational threshold; locked in City Admin urgent queue.

### 3.7 Validation Rules and Business Logic
- **10-Minute Seller Confirmation Rule:** Sellers are given exactly 10 minutes to accept. At minute 8, an amber alert surfaces on the City Admin dashboard. At minute 10, if unanswered, the system triggers automatic merchant escalation.
- **10-Minute Preparation Rule:** Once confirmed, standard preparation time is capped at 10 minutes (unless custom prep time configured for specialty food items).
- **Partial Fulfilment Restriction:** If a merchant lacks stock for 1 item in a multi-item order, the merchant cannot unilaterally alter the order. The issue is flagged to City Admin to confirm with the customer before processing or cancelling the line item.

### 3.8 Notifications and Alerts
- **Audio-Visual Urgent Alert:** Persistent chime and high-priority red badge in City Admin dashboard whenever an order enters `EXCEPTION_INTERVENTION_REQUIRED`.
- **Customer SMS Updates:** Automatic updates at Confirmed, Dispatched, Arriving, and Delivered.

### 3.9 Exception and Escalation Handling
- **Delivery Partner Disconnects During Delivery:** If GPS updates freeze for $> 15$ minutes while `OUT_FOR_DELIVERY`, alert triggers City Admin to call the rider. If unresponsive, Admin contacts customer and alerts field supervisor.

### 3.10 Audit Logs and Activity History
- Complete chronological order event log recording every state transition, actor ID, latency, and system action.

### 3.11 Automation vs. Manual Admin Responsibilities
- **Automated:** Dispatch, timer triggers, customer SMS, standard cancellations for unconfirmed orders.
- **Manual (City Admin):** Calling non-responsive sellers, resolving address ambiguities, manually intervening in stock-out exceptions.

### 3.12 Required Reports and Dashboard Metrics
- Hourly Order Velocity & Status Funnel in Damoh.
- Average Seller Confirmation Time (Target: $< 3$ minutes).
- Average Seller Preparation Time (Target: $< 7$ minutes).
- SLA Breach Percentage (Orders exceeding 30-45 min end-to-end).

---

## 4. Seller Registration and Product Review Monitoring Module

### 4.1 Module Purpose
To oversee merchant compliance, storefront operational readiness, and product catalogue integrity across Damoh. While ordinary retail sellers and SHGs self-register on the platform (avoiding manual account creation by City Admin), the City Admin validates local presence, tax/FSSAI compliance, and monitors product listings to prevent misrepresentation, counterfeit merchandise, or unsafe goods.

### 4.2 Users and Permissions
- **City Admin:** Review self-registered sellers, verify trade licenses/FSSAI, review products in configured review categories, freeze rogue listings, monitor shop open/closed schedules.
- **Super Admin:** Global seller terms, tax classification policies, commission adjustments, permanent merchant ban.
- **Seller (Merchant / SHG Lead):** Self-registration, catalogue management, inventory updates, shop hours configuration.

### 4.3 Information and Data Fields Displayed
- **Seller Profile:** Merchant Legal Name, Trade Name (Shop Name), Registration ID (`SLR-DAM-XXXX`), Contact Details, Physical Store Address, Lat/Long Coordinates, Operating Hours (Open/Close times, Weekly Offs).
- **Compliance & Regulatory Records:**
  - Tax Status: GST Registered (15-digit GSTIN) OR Non-GST Enrolled (Valid Enrolment ID under Section 24 of CGST Act for e-commerce micro-sellers).
  - Food Safety: FSSAI License or Registration Number (mandatory for fresh food, dairy, packaged eatables, sweets, namkeen), Expiry Date, Document Scan.
  - Bank Account Verification: Penny-drop verified account name, IFSC code.
- **Shop Operational State:** Live Open/Closed Status, Vacation Mode toggle, Daily order acceptance rate.
- **Product Catalogue Details:** SKU/Product ID, Title, Hindi/Local Name, Category & Sub-category, Photographs (Multi-angle), Description, Variant Details (Size, Weight, Color), Maximum Retail Price (MRP), Selling Price, Stock/Inventory Count.
- **Review Queue Metadata:** Submission Date, Review Status (`Approved`, `Pending Review`, `Changes Requested`, `Rejected`), Reviewer Notes.

### 4.4 Available Actions and Controls
- **Review Seller Registration:** Verify business documents; mark seller as `Verified` or `Needs Clarification`.
- **Catalogue Moderation (Configured Review Workflow):**
  - **Approve Product:** Clears product for customer storefront display.
  - **Reject Product:** Blocks product with specific non-compliance reason (e.g., Prohibited Item, Misleading Claim).
  - **Request Modification:** Prompts seller to re-upload clear photos, rectify MRP/selling price discrepancies, or add mandatory nutritional/FSSAI tags.
- **Shop Status Override:** Temporarily force a shop to `Closed` if the merchant fails to respond to incoming orders or reports physical closure.
- **Merchant Performance Monitoring:** View metrics on frequent out-of-stock cancellations, delayed confirmations, and customer return rates.

### 4.5 Complete Step-by-Step Workflow
```mermaid
flowchart TD
    A["Merchant Self-Registers via Seller App"] --> B["System creates SLR Record (Status: PENDING_VERIFICATION)"]
    B --> C["City Admin inspects Store Address & FSSAI/GST"]
    C --> D{"Compliance Documents Valid?"}
    D -- "Invalid / Incomplete" --> E["Action: Request Clarification / Document Re-upload"]
    D -- "Verified Authentic" --> F["Action: Approve Seller (Status: VERIFIED & ACTIVE)"]

    F --> G["Seller uploads Products to Catalogue"]
    G --> H{"Does Category require Pre-Publication Review?"}
    H -- "Standard Established Retail Categories" --> I["Instant Auto-Publish to Damoh Storefront"]
    H -- "Packaged Food / Dairy / High-Value Handlooms" --> J["Status: PENDING_PRODUCT_REVIEW"]
    J --> K["City Admin checks Image, Description, FSSAI Mark, Price"]
    K --> L{"Meets Quality Guidelines?"}
    L -- "Yes" --> M["Action: Approve Product -> Published"]
    L -- "No" --> N["Action: Reject / Request Correction + Reason"]
```

### 4.6 Statuses and Their Meanings
- **Seller Account Status:**
  - `PENDING_VERIFICATION`: Self-registered; pending City Admin document check.
  - `VERIFIED`: Approved to conduct business.
  - `SUSPENDED`: Operationally halted due to repeated order rejections or complaints.
  - `INACTIVE`: Voluntarily closed or offboarded.
- **Product Listing Status:**
  - `PUBLISHED`: Live on the customer app.
  - `PENDING_REVIEW`: In moderation queue (for review-gated categories).
  - `CHANGES_REQUESTED`: Returned to seller for price/photo/tag fix.
  - `DELISTED`: Removed by Admin or Seller.

### 4.7 Validation Rules and Business Logic
- **No Manual Ordinary Account Creation:** City Admin does **not** create standard seller accounts manually; sellers must initiate onboarding through the official self-service portal to ensure digital acceptance of Merchant Terms.
- **No Blanket Pre-Publication Bottleneck:** In accordance with Quicky rules, blanket pre-publication review for every single product is strictly prohibited to prevent operational gridlock. Pre-publication review is limited strictly to sensitive/food categories as configured by Super Admin.
- **FSSAI Enforcement:** Any listing categorized under Food, Sweets, Dairy, or Beverages requires an active FSSAI registration number attached to the merchant profile; otherwise, publication is system-blocked.
- **Price Gouging Protection:** Selling price cannot exceed stated MRP.

### 4.8 Notifications and Alerts
- **To Seller:** Automated notification upon profile verification, product approval, or specific listing correction requests.
- **To City Admin:** Alert when a verified seller's cancellation rate exceeds 5% in a rolling 7-day period.

### 4.9 Exception and Escalation Handling
- **Repeated Out-of-Stock Cancellations:** If a merchant causes $\ge 3$ automatic cancellations in 48 hours due to phantom inventory, City Admin conducts an in-person store inventory audit and can suspend the seller.

### 4.10 Audit Logs and Activity History
- Logs capturing: Admin ID, Seller ID, Product ID, Previous State, New State, Decision Reason, and Timestamp.

### 4.11 Automation vs. Manual Admin Responsibilities
- **Automated:** Merchant profile creation, auto-publication of low-risk categories, inventory decrementing on purchase.
- **Manual (City Admin):** Physical store verification in Damoh, FSSAI compliance check, inspecting flagged/moderated product images.

### 4.12 Required Reports and Dashboard Metrics
- Active vs. Dormant Sellers in Damoh.
- Catalogue Volume by Category (Handicrafts, Staples, Dairy, Garments).
- Seller Cancellation & Stock-out Frequency League Table.
- Moderation Queue Turnaround Time (Target: $< 4$ hours).

---

## 5. Returns and Refund Review Module

### 5.1 Module Purpose
To adjudicate customer return requests for products purchased within Damoh, ensure equitable fault determination (Seller Fault vs. Customer Fault), coordinate reverse-logistics pickups, track return parcel handovers back to the original merchant, and execute refund approval.

### 5.2 Users and Permissions
- **City Admin:** Review return evidence, assign fault liability, approve/reject return requests, monitor reverse pickup, approve refund authorization upon merchant receipt.
- **Super Admin:** Final payment gateway refund disbursement, financial dispute resolution.
- **Customer:** Submit return request with mandatory photo/video evidence.
- **Delivery Partner:** Conduct physical Doorstep Quality Check (DQC) during reverse pickup.
- **Seller:** Review customer return claim, submit counter-evidence, acknowledge physical return receipt.

### 5.3 Information and Data Fields Displayed
- **Return Request Header:** Return ID (`RET-DAM-XXXX`), Related Order ID, Return Creation Date/Time, Claim Window Compliance.
- **Product & Order Information:** Product Name, SKU, Purchase Price, Quantity, Delivery Date.
- **Customer Claim Dossier:** Return Reason (e.g., Damaged, Defective, Wrong Size, Expired), Customer Written Remarks, Uploaded Photographic/Video Evidence.
- **Seller Response:** Merchant acceptance or dispute remarks, shop dispatch records.
- **Adjudication Panel:**
  - Fault Attribution: `Seller Fault`, `Customer Fault`, `Transit/Platform Fault`.
  - Admin Decision: `Approved for Reverse Pickup`, `Rejected`, `Direct Shop Return Authorized`.
  - Admin Rationale: Mandatory documented reasoning.
- **Reverse Logistics Status:** Assigned Return Partner, Reverse Pickup Distance (Customer Doorstep to Merchant Store), Calculated Return Delivery Fee, ₹5 Quicky Commission.
- **Merchant Acknowledgment:** Merchant receipt confirmation timestamp, condition of returned goods.
- **Refund Status:** Refundable Item Amount, Delivery Fee Deductions (if customer fault), Net Refund Payable, Super Admin Approval Status.

### 5.4 Available Actions and Controls
- **Adjudicate Return:** Approve or Reject claim based on digital evidence review.
- **Assign Fault Liability:** Attribute financial liability to either Seller or Customer.
- **Initiate Reverse Pickup:** Enters the return parcel into the automated partner dispatch queue.
- **Authorize Direct Shop Return:** Permits customer to return the item directly to the merchant shop in Damoh with the digital Quicky bill.
- **Approve Refund Authorization:** Following confirmed merchant receipt, sign off on the refund calculation and route to Super Admin.
- **Decline Refund:** In cases of severe transit tampering or fraudulent returns.

### 5.5 Complete Step-by-Step Workflow
```mermaid
flowchart TD
    A["Customer lodges Return Request with Photos/Videos"] --> B["City Admin Review Queue"]
    B --> C{"Is claim valid & within category window?"}
    C -- "No / Tampered / Exceeded Window" --> D["Reject Return Request + Detailed Reason to Customer"]
    C -- "Yes" --> E{"Who is at Fault?"}
    
    E -- "Defective / Spoiled / Wrong Item" --> F["Assign SELLER FAULT"]
    F --> G["Seller bears Return Delivery Fee. Full item refund to customer."]
    
    E -- "Customer preference / Change of mind" --> H["Assign CUSTOMER FAULT"]
    H --> I["Customer bears Return Delivery Fee (Deducted from refund)."]

    G --> J["Dispatch Delivery Partner for Reverse Pickup"]
    I --> J
    
    J --> K["Partner conducts Doorstep Quality Check (DQC)"]
    K --> L{"DQC Passed?"}
    L -- "Failed" --> M["Partner rejects pickup at doorstep; item stays with customer"]
    L -- "Passed" --> N["Partner picks up item & delivers to Seller Shop"]
    
    N --> O["Seller inspects parcel & clicks 'Confirm Return Receipt'"]
    O --> P["City Admin approves Refund Request"]
    P --> Q["Refund pushed to Super Admin Dashboard for Razorpay/Bank execution"]
```

### 5.6 Statuses and Their Meanings
- `RETURN_REQUESTED`: Claim submitted by customer; awaiting City Admin evaluation.
- `RETURN_APPROVED`: Return approved; reverse-pickup or shop return authorized.
- `RETURN_REJECTED`: Claim formally dismissed.
- `REVERSE_PICKUP_ASSIGNED`: Delivery Partner dispatched for reverse pickup.
- `RETURN_PICKED_UP`: Partner completed doorstep DQC and has parcel in custody.
- `RETURN_DELIVERED_TO_SELLER`: Item returned to merchant store.
- `SELLER_RECEIPT_CONFIRMED`: Merchant verified physical stock receipt.
- `REFUND_APPROVED_BY_ADMIN`: City Admin cleared refund; pending Super Admin financial processing.
- `REFUND_PROCESSED`: Gateway executed credit to customer source account.

### 5.7 Validation Rules and Business Logic
- **Distance Calculation:** Return pickup distance is calculated strictly along the shortest road route from the **Customer Doorstep to the Seller Shop**.
- **Fee Structure:**
  - Return Delivery Fee = Base distance-based rate (**e.g., ₹20 for first 2 km + ₹5/km thereafter - Pending Confirmation**) + **₹5 Quicky platform return commission**.
  - **Seller Fault:** Merchant account is debited for Return Delivery Fee + ₹5 commission. Customer receives a 100% refund of product price.
  - **Customer Fault:** Return Delivery Fee + ₹5 commission is deducted from the customer's refundable product amount.
- **Alternative Direct Store Return:** Customers can opt to return eligible goods directly to the merchant's physical shop in Damoh. The merchant validates the digital order on the Quicky Seller App and confirms receipt; zero delivery fee is deducted.
- **Super Admin Financial Separation:** City Admin reviews, validates, and approves the refund claim, but **does not possess permissions to initiate banking rails or trigger Razorpay gateway APIs directly**. The approved record is queued for Super Admin execution.

### 5.8 Notifications and Alerts
- **To Customer:** SMS/App alerts on return decision, reverse pickup timing, DQC checklist, and refund approval.
- **To Seller:** Immediate alert of incoming return parcel and debit liability details.

### 5.9 Exception and Escalation Handling
- **Seller Refuses Return Handover:** If a merchant refuses to accept the return parcel from the rider, the rider brings the parcel to the Damoh City Admin hub. City Admin summons the merchant for physical mediation.
- **Disputed Fault Attribution:** If a merchant contests "Seller Fault", City Admin reviews packing CCTV or dispatch images. If unresolved, escalates to Super Admin.

### 5.10 Audit Logs and Activity History
- Permanent log capturing: Return ID, Reviewing Admin, Evidence files examined, Fault attribution, Fee calculations, and status progression.

### 5.11 Automation vs. Manual Admin Responsibilities
- **Automated:** Reverse-pickup partner dispatch, distance and fee calculation, SMS status notifications.
- **Manual (City Admin):** Evidence assessment, fault attribution, mediating merchant-customer disputes, final refund approval signoff.

### 5.12 Required Reports and Dashboard Metrics
- Return Rate by Merchant and Product Category in Damoh.
- Fault Distribution Ratio (Seller Fault % vs. Customer Fault %).
- Average Return-to-Refund Cycle Time (Target: $< 24$ hours).
- Total Return Reverse Logistics Fees Generated vs. Debited.

---

## 6. Customer Support and Complaints Module

### 6.1 Module Purpose
To serve as the localized dispute resolution and customer assistance desk for Damoh. City Admin manages incoming customer complaints regarding product discrepancies, delivery delays, missing items, or payment concerns, logs structured support tickets, conducts local investigations, communicates resolutions, and escalates unresolved matters to Super Admin.

### 6.2 Users and Permissions
- **City Admin:** Manage local support tickets, view customer order history, add internal investigation notes, message customers, escalate tickets to Super Admin.
- **Super Admin:** Global support oversight, execute policy-level compensation/vouchers, review escalated tickets.
- **Customer:** Raise complaint via app order screen or helpline.

### 6.3 Information and Data Fields Displayed
- **Ticket Identification:** Ticket ID (`TCK-DAM-XXXX`), Linked Order ID, Creation Timestamp, Channel (In-App, Phone Call, Hub Walk-in).
- **Customer Profile:** Name, Verified Phone Number, Preferred Language (Hindi/English), Total Lifetime Orders, Previous Complaint Count.
- **Complaint Categorization:**
  - Primary Category: `Missing Item`, `Damaged Goods`, `Delivery Delay`, `Rude Delivery Partner`, `Payment / Refund Query`, `App Bug`.
  - Severity / Priority: `P1 - Critical` (Food safety, severe fraud), `P2 - High` (Active order delayed $> 30$ min), `P3 - Medium` (Missing item), `P4 - Low` (General inquiry).
- **Associated Entity Data:** Involved Seller Name, Assigned Delivery Partner Name & Phone.
- **Investigation & Activity Stream:** Internal admin notes, customer conversation transcripts, uploaded customer photos/audio recordings, resolution summary.

### 6.4 Available Actions and Controls
- **Create Support Ticket:** Open a ticket manually when a customer calls the local Damoh operations helpline.
- **Update Status:** Change ticket state (`Open`, `In Progress`, `Pending Customer Info`, `Resolved`, `Closed`, `Escalated`).
- **Internal Note Creation:** Record private investigation details visible only to operations staff.
- **Send Customer SMS/Notification:** Dispatch standard or custom resolution messages.
- **Initiate Operational Replacement / Reorder:** Re-order missing items under exception workflow.
- **Escalate to Super Admin:** Route ticket with complete case history to Super Admin with specific justification.

### 6.5 Complete Step-by-Step Workflow
```mermaid
flowchart TD
    A["Customer raises Complaint (App / Phone)"] --> B["System or Admin opens Ticket (Status: OPEN)"]
    B --> C["City Admin assigns Priority (P1 to P4)"]
    C --> D["Status: IN_PROGRESS"]
    D --> E["Admin reviews Order Timeline, calls Rider / Seller"]
    E --> F{"Can City Admin resolve locally?"}
    
    F -- "Yes (e.g., Rider en route / Seller dispatching missing item)" --> G["Execute Operational Resolution"]
    G --> H["Input Resolution Remarks & notify Customer"]
    H --> I["Status: RESOLVED -> Customer confirms -> CLOSED"]

    F -- "No (Needs financial waiver / Platform bug / Severe legal claim)" --> J["Action: Escalate to Super Admin"]
    J --> K["Status: ESCALATED_TO_SUPER_ADMIN"]
    K --> L["Super Admin reviews, executes financial payout / policy action"]
    L --> I
```

### 6.6 Statuses and Their Meanings
- `OPEN`: New ticket awaiting review by City Admin.
- `IN_PROGRESS`: Actively under investigation with local seller, partner, or customer.
- `PENDING_CUSTOMER`: Awaiting additional evidence or confirmation from customer.
- `RESOLVED`: Corrective action taken and communicated to customer.
- `CLOSED`: Customer satisfied or 48 hours elapsed post-resolution without dispute.
- `ESCALATED`: Forwarded to Super Admin for central executive resolution.

### 6.7 Validation Rules and Business Logic
- **SLA Deadlines:**
  - P1 Tickets: Initial response $< 15$ minutes; resolution target $< 2$ hours.
  - P2 Tickets: Initial response $< 30$ minutes; resolution target $< 4$ hours.
  - P3/P4 Tickets: Initial response $< 2$ hours; resolution target $< 24$ hours.
- **Mandatory Linked Order:** A ticket must be linked to a valid Order ID unless categorized as a `General Inquiry` or `Pre-Purchase Issue`.
- **Closure Requirement:** A ticket cannot be moved to `Resolved` without recording a non-empty `Resolution Category` and `Customer Communication Log`.

### 6.8 Notifications and Alerts
- **Urgent Ticket Alarm:** P1 and P2 complaints trigger immediate dashboard audio-visual alerts.
- **Customer Updates:** Automated SMS alerts upon ticket creation, assignment, and resolution.

### 6.9 Exception and Escalation Handling
- **Repeated Delivery Partner Misconduct:** If 2 or more complaints cite physical misconduct or extortion by a partner, City Admin immediately marks the partner as `Suspended` pending formal investigation.

### 6.10 Audit Logs and Activity History
- Immutable history of all ticket modifications, actor timestamps, internal comments, and status transitions.

### 6.11 Automation vs. Manual Admin Responsibilities
- **Automated:** Ticket creation from app triggers, SLA countdown timers, automated closure after 48 hours of resolution.
- **Manual (City Admin):** Investigating facts with local merchants and delivery partners, customer communication, root-cause tagging.

### 6.12 Required Reports and Dashboard Metrics
- Daily Ticket Volume by Category in Damoh.
- First Response Time (FRT) and Mean Time to Resolution (MTTR).
- Customer CSAT Score on Resolved Tickets.
- Escalation Rate to Super Admin (% of total complaints).

---

## 7. Delivery Operations, Failed Deliveries and RTO Module

### 7.1 Module Purpose
To track live field delivery operations across Damoh, monitor real-time fulfillment anomalies, manage failed delivery attempts, oversee the **Retry Later** protocol, handle emergency driver unassignments, and control the **Return to Origin (RTO)** workflow for undeliverable goods returning to local merchants.

### 7.2 Users and Permissions
- **City Admin:** Live map/list fleet tracking, review failed delivery logs, authorize RTO processing, handle unassigned order emergencies.
- **Super Admin:** Review citywide RTO financial write-offs and platform delivery cost absorption.
- **Delivery Partner:** Trigger `Customer Unavailable`, `Retry Later`, or request emergency `Unassign Me` via rider app.

### 7.3 Information and Data Fields Displayed
- **Active Operations Grid:** Active Deliveries in Transit, Orders at Pickup, Orders Out for Delivery, Unassigned Orders Queue.
- **Telemetry & Geo-Tracking:** Delivery Partner current location, distance to customer destination, battery status, speed/connectivity flag.
- **Delivery Attempt Records:** Attempt count (Attempt 1 vs. Attempt 2), Timestamp of arrival at customer location, Geo-fence verification status.
- **Failure Report Dossier:** Partner-selected failure reason (`Customer Phone Unreachable`, `Customer Refused Delivery`, `Wrong Address / Inaccessible Area`, `Customer Rescheduled`), Doorstep Geo-tagged Photo Proof, Call Logs (system-verified IVR call attempts).
- **RTO Tracking:** Return Order ID (`RTO-DAM-XXXX`), Origin Seller Shop, Current Transit State, Seller Return Receipt Confirmation.
- **Operational Interventions:** Emergency Alerts (`NO_ELIGIBLE_PARTNER_FOUND`, `RIDER_BREAKDOWN`, `EXTREME_WEATHER_DELAY`).

### 7.4 Available Actions and Controls
- **Authorise Retry Later:** Permits an order that failed Attempt 1 to be held for a secondary attempt later in the shift.
- **Trigger Automatic RTO:** Moves an order that failed Attempt 2 (or a non-retryable refusal) into RTO status, directing partner back to merchant store.
- **Emergency Order Reassignment:** Overrides failed assignment to force auto-dispatch to the next closest active partner in Damoh.
- **Call Customer / Partner via Bridge:** Establishes a masked bridge call to resolve navigation or doorstep handover deadlocks.
- **Acknowledge RTO Restocking:** Confirms that the merchant received the undelivered items back into shop inventory.

### 7.5 Complete Step-by-Step Workflow & RTO Lifecycle
```mermaid
flowchart TD
    A["Delivery Partner arrives at Customer Doorstep"] --> B{"Customer available to receive?"}
    B -- "Yes" --> C["OTP Verified -> Status: DELIVERED"]
    
    B -- "No / Phone Unreachable" --> D["Partner clicks 'Customer Unavailable'"]
    D --> E["System enforces 3 Call Attempts + 5-min Doorstep Wait Timer"]
    E --> F{"Does Customer respond?"}
    F -- "Yes" --> C
    F -- "No" --> G["First Delivery Attempt Failed (Attempt = 1)"]
    
    G --> H{"Is Order eligible for Retry Later?"}
    H -- "Perishable / Hot Food" --> I["Direct Immediate RTO Triggered"]
    H -- "Packaged / Non-perishable" --> J["Status: RETRY_LATER (Held for 2-4 hours)"]
    
    J --> K["Partner makes Attempt 2 later in shift"]
    K --> L{"Attempt 2 Successful?"}
    L -- "Yes" --> C
    L -- "No" --> M["Attempt 2 Failed -> AUTOMATIC RTO TRIGGERED"]
    
    I --> N["Status: RTO_IN_TRANSIT"]
    M --> N
    N --> O["Partner returns parcel to Seller Shop"]
    O --> P["Seller inspects goods & signs receipt in Seller App"]
    P --> Q["Status: RTO_COMPLETED (Stock replenished)"]
```

### 7.6 Statuses and Their Meanings
- `OUT_FOR_DELIVERY`: Partner in transit to doorstep.
- `DELIVERY_ATTEMPT_FAILED`: Partner reached location, waited mandatory period, but could not complete handover.
- `RETRY_LATER`: Order temporarily paused for a scheduled second attempt during the same delivery cycle.
- `RTO_IN_TRANSIT`: Order permanently aborted for customer; partner is navigating back to merchant to return items.
- `RTO_COMPLETED`: Merchant has received the returned package and verified inventory intact.
- `UNASSIGNED_EMERGENCY`: Order stripped from an incapacitated partner; awaiting emergency assignment.

### 7.7 Validation Rules and Business Logic
- **Automated Assignment Default:** City Admin does **not** manually dispatch routine orders. Routine assignment and reassignment are executed exclusively by the backend dispatch algorithm.
- **Mandatory Wait & Contact Protocol:** A delivery partner cannot log a delivery failure without satisfying three conditions:
  1. GPS location matches customer delivery address within a 50-meter radius.
  2. At least 2 automated IVR call attempts made to the customer.
  3. A minimum 5-minute dwell time recorded at the doorstep.
- **Automated RTO Rule:** A second consecutive failed delivery attempt after `Retry Later` **automatically converts the order into RTO status without requiring manual Admin approval**.
- **RTO Logistics Cost Allocation Rules:**
  - **Customer Fault (Unreachable / Unjustified Refusal):** Customer forfeits the forward delivery fee. If prepaid, delivery cost is deducted before any net balance refund.
  - **Merchant Defect (Wrong product sent / Damaged pre-dispatch):** Merchant bears all forward and return logistics fees.
  - **Platform / Transit Exception:** Platform absorbs logistics costs; partner receives standard trip compensation.

### 7.8 Notifications and Alerts
- **To Customer:** Urgent SMS upon failed attempt: *"Our rider was unable to reach you at your doorstep. Please contact us within 15 minutes to coordinate a retry."*
- **To City Admin:** Red Dashboard Banner if any order remains in `UNASSIGNED_EMERGENCY` for $> 5$ minutes.

### 7.9 Exception and Escalation Handling
- **Partner Emergency / Vehicle Breakdown ("Unassign Me"):**
  1. Partner triggers `Unassign Me` with proof (e.g., photo of flat tyre).
  2. The system immediately strips the order, freezes partner status to `Unavailable`, and re-queues the order for nearest partner pickup.
  3. If no partner is within 3 km, an alert prompts City Admin to coordinate an emergency recovery vehicle.

### 7.10 Audit Logs and Activity History
- Complete log recording: Geo-fenced doorstep coordinates, dwell times, automated call timestamps, failure reasons, and merchant return acknowledgments.

### 7.11 Automation vs. Manual Admin Responsibilities
- **Automated:** Dispatch, retry queuing, 2nd attempt RTO trigger, doorstep geo-validation.
- **Manual (City Admin):** Handling partner roadside emergencies, resolving chronic destination address errors, intervening when merchants dispute RTO condition.

### 7.12 Required Reports and Dashboard Metrics
- Delivery Success Rate vs. Failed Delivery Rate in Damoh.
- RTO Ratio (% of total placed orders that end in RTO).
- Top Reasons for Delivery Failure.
- Average Turnaround Time for RTO Restocking back to Merchants.

---

## 8. Delivery Partner Cash Remittance Monitoring Module

### 8.1 Module Purpose
To oversee, verify, and reconcile physical cash collected from Cash-on-Delivery (COD) orders by Delivery Partners in Damoh. The module ensures that all cash collected is safely deposited at the designated Damoh Operations Hub or remitted electronically via UPI, preventing liquidity leakage while maintaining strict separation of duties (City Admin does not manage merchant settlements or central marketplace finances).

### 8.2 Users and Permissions
- **City Admin:** Receive and count cash at Damoh hub, verify rolling remittance PIN, record UPI UTR records, sign off on remittance receipts, flag cash shortages.
- **Super Admin:** Central bank deposit audits, reconciliations with Razorpay / corporate bank accounts, merchant settlement execution.
- **Delivery Partner:** Hand over physical cash at hub, display Rolling Remittance PIN, or initiate UPI remittance transfer.

### 8.3 Information and Data Fields Displayed
- **Partner Remittance Overview:** Delivery Partner Name, ID (`DP-DAM-XXX`), Mobile Number, Active Status.
- **Cash Liability Balances:**
  - Current Cash-in-Hand (Total un-remitted COD collections).
  - Oldest Un-remitted Collection Timestamp.
  - Cash Limit Threshold (Configured maximum allowable COD in-hand).
- **Remittance Transaction Stream:**
  - Transaction ID (`REM-DAM-XXXX`), Remittance Date & Time, Payment Channel (`Physical Cash at Hub` vs. `Direct UPI Transfer`).
  - Amount Submitted, Receiving City Admin Name & Staff ID.
  - Verification Credentials:
    - If Physical Cash: Dynamic Rolling Remittance PIN entered and verified.
    - If UPI Transfer: 12-digit Bank Unique Transaction Reference (UTR) number, Bank Screenshot.
- **Settlement & Discrepancy Status:**
  - Status: `Settled / Fully Remitted`, `Partial Remittance`, `Shortage Flagged`, `Over-Collection`.
  - Discrepancy Amount (if physical count does not match digital ledger).

### 8.4 Available Actions and Controls
- **Accept Physical Cash Handover:** Input physical currency breakdown, enter/verify partner's Rolling Remittance PIN, and issue digital confirmation.
- **Verify UPI Remittance:** Validate incoming bank credit matching UTR number and confirm remittance.
- **Flag Cash Shortage / Mismatch:** Record partial collection and log formal shortage liability against partner profile.
- **Generate Remittance Receipt:** Produce instant PDF and SMS receipt for the delivery partner.
- **Lock Partner for Non-Remittance:** Force-toggle partner status to `Unavailable` if un-remitted cash exceeds threshold or SLA.

### 8.5 Complete Step-by-Step Workflow
```mermaid
sequenceDiagram
    autonumber
    actor DP as Delivery Partner
    actor CA as City Admin (Damoh Hub)
    participant S as Quicky Core Ledger
    participant SA as Super Admin / Finance

    Note over DP: Collects cash for 5 COD orders (Total: ₹2,450)
    DP->>CA: Arrives at Damoh Hub for Daily Remittance
    DP->>CA: Displays Rider App Remittance Screen + Rolling 4-Digit PIN
    CA->>S: Inputs Partner ID & opens Remittance Ledger
    S-->>CA: Displays Expected Cash: ₹2,450
    CA->>DP: Counts physical notes handed over
    
    alt Exact Cash Matches Expected Amount (₹2,450)
        CA->>S: Enters Received: ₹2,450 + Partner Rolling PIN
        S->>S: Validates PIN & Updates Partner Cash-in-Hand to ₹0
        S->>DP: Dispatches Instant SMS Receipt
        S->>CA: Logs Remittance Success (Status: SETTLED)
    else Cash Shortage (Partner brings ₹2,000, short by ₹450)
        CA->>S: Enters Received: ₹2,000 + Flag Shortage: ₹450
        S->>S: Reduces Cash-in-Hand to ₹450 (Remains Due)
        S->>DP: SMS Alert: Partial Remittance Recorded (₹450 Due)
        alt Shortage not cleared within 24h
            S->>DP: Auto-locks status to UNAVAILABLE
        end
    end

    Note over CA,SA: End of Day: City Admin deposits aggregated hub cash to Company Bank Account
    CA->>SA: Submits Bank Deposit Slip for Super Admin Verification
```

### 8.6 Statuses and Their Meanings
- `PENDING_REMITTANCE`: Cash collected from customer; not yet deposited with Hub/UPI.
- `SETTLED`: Remittance verified and matched 100% against system ledger.
- `PARTIAL_SETTLEMENT`: Partial amount accepted; remaining balance carried forward as pending liability.
- `DISCREPANCY_UNDER_INVESTIGATION`: Cash count dispute between rider and Admin.
- `DEFAULTED`: Partner failed to remit cash within deadline; account blocked and escalated to legal recovery.

### 8.7 Validation Rules and Business Logic
- **Rolling Remittance PIN Protocol:** To prevent fraudulent collusion or phantom entries, physical cash acceptance requires the partner to generate a time-based, 4-digit **Rolling Remittance PIN** inside their app. The City Admin must enter this PIN into the dashboard to execute the settlement.
- **Threshold Limit Blocking:** If a partner's cash-in-hand exceeds **₹3,000 (Pending Confirmation)** or has held collected cash for $> 24$ hours without hub visit, the system blocks new trip assignments automatically.
- **Strict Separation of Financial Responsibilities:**
  - City Admin **only** verifies and records partner remittance into the Damoh operations safe.
  - City Admin **never** manages seller settlements, platform commission cuts, customer payment gateway reconciliations, or central payouts. These are strictly managed by Super Admin / Central Finance.

### 8.8 Notifications and Alerts
- **To Delivery Partner:** Immediate SMS receipt upon hub cash handover with Transaction ID and updated cash-in-hand balance.
- **To City Admin:** Red warning banner showing list of partners holding cash $> 24$ hours.

### 8.9 Exception and Escalation Handling
- **Cash Deficit / Absconding Partner:** If a partner fails to report to the hub and stops answering calls while holding cash, City Admin logs a `Default Event`, places partner in `Deactivated`, and visits the partner's verified local residential address in Damoh with the signed onboarding dossier.

### 8.10 Audit Logs and Activity History
- Permanent, immutable cash remittance ledger recording: Remittance ID, Admin ID, Partner ID, Amount, Channel, UTR/PIN verification, Notes, and Timestamp.

### 8.11 Automation vs. Manual Admin Responsibilities
- **Automated:** Accumulation of COD liability on order delivery, threshold tracking, auto-locking on breach, SMS receipt dispatch.
- **Manual (City Admin):** Physical currency verification, counting notes, checking fake currency notes, entering UTR confirmation.

### 8.12 Required Reports and Dashboard Metrics
- Total COD Cash Collected vs. Remitted Daily in Damoh.
- Hub Cash-in-Safe Balance awaiting Bank Deposit.
- Partner Remittance Compliance Rate (% remitting within 24h).
- Total Outstanding Shortages / Overdues.

---

## 9. Comprehensive Decision Matrix & Pending Confirmations

The following business parameters have been explicitly identified during operational modeling and require formal sign-off prior to production deployment:

| Module | Decision Item | Proposed Recommendation | Status | Impact Area |
|---|---|---|---|---|
| **Delivery Partner Applications** | Security Deposit & Asset Handover | ₹500 refundable deposit for delivery bag & branded T-shirt | **Pending Confirmation** | Financial liability & partner onboarding barrier |
| **Delivery Partner Management** | Maximum Cash-in-Hand Threshold | Hard ceiling of ₹3,000 before mandatory hub remittance | **Pending Confirmation** | Fleet liquidity risk vs. dispatch efficiency |
| **Order Monitoring** | Merchant Auto-Cancellation Buffer | Strict 10-minute cancellation vs. 3-minute grace extension | **Confirmed (10 Min)** | Customer satisfaction vs. merchant retention |
| **Seller Operations** | Category Review Exemption List | Auto-publish for Non-Food/Non-Pharma; manual review for fresh items | **Confirmed** | City Admin operational bandwidth |
| **Returns & Refunds** | Intra-City Return Pickup Delivery Fee | Flat ₹20 base (0-2 km) + ₹5/km + ₹5 Quicky Commission | **Pending Confirmation** | Reverse logistics cost recovery |
| **Returns & Refunds** | Direct Store Return Processing Time | Instant store signoff via QR code scan by merchant | **Confirmed** | Frictionless customer resolution |
| **Delivery Operations** | Unassign Me Penalty Policy | 1 free emergency unassign per week; ₹50 deduction thereafter | **Pending Confirmation** | Preventing driver trip poaching |
| **Cash Remittance** | Hub-to-Bank Deposit Frequency | Daily physical cash deposit at Damoh SBI branch by 16:00 IST | **Pending Confirmation** | Local hub cash security risk |

---

## 10. City Admin vs. Super Admin Responsibility Matrix

| Operational Capability | City Admin (Damoh Operations) | Super Admin (Central Platform) |
|---|---|---|
| **Delivery Partner Applications** | Verify docs, conduct induction, approve local candidate | View cross-city records, set platform KYC rules |
| **Fleet Disciplinary Actions** | Set Unavailable (hub unlock), temporary suspension | Permanent termination, legal actions |
| **Routine Order Dispatching** | View-only (Strictly automated dispatch engine) | Dispatch algorithm tuning & zone configuration |
| **Order Exceptions & Breaches** | Call merchant/rider, execute emergency reassignment | Cross-city systemic issue resolution |
| **Seller Account Provisioning** | Review self-registrations, verify store location | Establish seller fee agreements, global policies |
| **Product Catalogue Moderation** | Review flagged items, verify local FSSAI compliance | Global category schema, tax classification |
| **Return Adjudication** | Determine fault liability, coordinate reverse pickup | Formulate legal return policies |
| **Refund Processing** | Review & **Approve Refund Request** | **Execute Payment / Gateway Disbursement** |
| **Customer Support Tickets** | Resolve local operational & delivery complaints | Issue platform credit vouchers, handle legal suits |
| **Cash Remittance Handling** | Accept & count cash at hub, verify rolling PIN | Verify corporate bank deposits, seller settlements |
| **Finance & Settlements** | **Strictly Disallowed** (No seller payouts or fee edits) | **Full Authority** (Seller payouts, partner earnings) |
