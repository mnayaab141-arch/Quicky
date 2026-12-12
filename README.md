# Quicky

**Your Local Shops, Just a Click Away.**

Quicky is a hyperlocal multi-seller marketplace connecting local shops (clothing, footwear, groceries, electronics, home essentials, cosmetics, and more) with nearby customers, backed by role-based operational dashboards and transparent order, return, and settlement workflows.

---

## Platform Portals

- **Customer Storefront** — Location-aware nearby shop & category discovery, colour/size variant selection, multi-seller cart & checkout (Razorpay + COD), live order tracking, GST bills, and product-wise returns.
- **Seller Portal** — 5-step onboarding (OTP, Tax/GST/Non-GST Enrolment/FSSAI, Pickup Address, Bank IFSC, Store Profile), product & colour-group variant management, Bulk Excel/CSV + Photos ZIP upload, stock adjustment history, order dispatch, and Bank Passbook settlements.
- **Delivery Partner Portal** — Online/offline availability, single & multi-shop pickups, OTP delivery verification, reverse return pickups, live GPS sharing, COD/UPI hub remittance, and emergency reporting.
- **City Admin Dashboard** — City-scoped seller onboarding review, product approval with mandatory Return ON/OFF policy, order assignment, return arbitration & final verification, delivery partner management, hub cash settlements, and daily closing reports.
- **Super Admin Dashboard** — Multi-city & service zone management, City Admin governance, unified finance & settlements ledger (Sellers, Delivery Partners, City Admins), refund execution, commission rates, delivery pricing slabs, and platform audit logs.

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 7, Tailwind CSS v4, React Router v7, Leaflet
- **Backend:** Node.js 24, Express 5, TypeScript, MongoDB / Mongoose, Zod, ExcelJS, JSZip, Razorpay, Firebase Admin (FCM)
- **Deployment:** Vercel (`frontend/dist` static + `api/index.js` serverless entrypoint)

---

## Repository Structure

```text
Quicky/
├── api/                 # Vercel serverless entrypoint for Express backend
├── backend/             # Express + TypeScript REST API (/api/v1)
│   └── postman/         # Local Quicky Postman environment (Quicky Local)
├── frontend/            # React + Vite + TypeScript web app
├── scripts/             # Local dev runner (scripts/dev.mjs)
├── .postman/            # Postman workspace binding (Quicky workspace)
├── vercel.json          # Vercel routing configuration
└── package.json         # Monorepo scripts
```

---

## Run Locally

### Requirements
- Node.js 24+
- npm
- Configured MongoDB replica set

### 1. Install Dependencies
```powershell
npm --prefix backend ci
npm --prefix frontend ci
```

### 2. Configure Environment
Copy `backend/.env.example` to `backend/.env` and fill in your MongoDB URI, JWT secrets, and optional Razorpay/Firebase/MSG91 credentials.

### 3. Start Both Servers
```powershell
npm run dev
```
*(On Windows you can also double-click `start-quicky.bat`.)*

- Backend API runs on `http://localhost:5000` (`/api/v1`, `/health`, `/ready`).
- Frontend runs on Vite (`http://localhost:5173`) and proxies `/api` requests automatically (keep `VITE_API_BASE_URL` empty locally).

### Other Scripts
```powershell
npm run build      # Build backend and frontend
npm run typecheck  # Run TypeScript checks for backend and frontend
npm run test       # Run backend Vitest suite
```

---

## Postman API Workspace

Quicky's full category-wise REST API collection (**`Quicky API`**) and **`Quicky Local`** environment are synced to the Quicky Postman Workspace:

- Workspace: https://mnayaab141-8520659.postman.co/workspace/cfe4c050-b677-4c5b-a5f7-5d3e951fa564
- Local binding: `.postman/resources.yaml` → `backend/postman/environment.json`
