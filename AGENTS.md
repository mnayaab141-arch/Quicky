# Quicky — Repository Engineering Guide

Quicky is a hyperlocal multi-seller marketplace (`React 19 + TypeScript + Vite 7` in `frontend/`, `Node.js 24 + Express 5 + TypeScript + MongoDB/Mongoose` in `backend/`, Vercel serverless adapter in `api/index.js`).

## Core Commands
- `npm run dev` — Starts backend (`tsx watch src/server.ts`, port `5000`) and frontend (`vite`, port `5173`) via `scripts/dev.mjs` (or `start-quicky.bat` on Windows).
- `npm run build` — Compiles `backend` (`tsc`) and `frontend` (`tsc -b && vite build`).
- `npm run typecheck` — Strict TypeScript check (`exactOptionalPropertyTypes: true` and `noUncheckedIndexedAccess: true` are enabled in `backend/tsconfig.json`).
- `npm run test` — Runs backend Vitest tests.

## Critical Business & Security Invariants
- **Strict Role Separation:** Enforce role checks (`customer`, `seller`, `delivery_partner`, `city_admin`, `super_admin`) on the backend (`requireAuth`, `requireRole`); never rely on frontend hiding.
- **Product Approval & Drafts:** Draft products (`status: 'draft'`) must never appear in City Admin approval queues, seller product counts, or customer catalog. Publishing requires at least 3 unique product photos, a description, and City Admin approval with an explicit Return ON/OFF decision.
- **Permanent Immutable SKUs:** Once a product leaves `draft` status, its `masterSku`, `barcode`, and existing variant SKUs are locked so inventory, barcode, and order lookups remain stable.
- **Product-Wise Returns:** Combined parent orders track returns per distinct purchased product item (`Return ON` vs `Return OFF`, full purchased quantity rule, 48-hour delivery window, City Admin arbitration → reverse pickup → Seller Received → City Admin final verification → Super Admin refund execution). Direct physical shop returns are handled outside Quicky.
- **Truthful UI & Theme Support:** Never invent fake production metrics, ratings, or financial values. Support both Quicky Light and Dark themes (`var(--qs-*)` tokens) and responsive desktop/tablet/mobile layouts.

## Postman Workspace
- Workspace ID: `cfe4c050-b677-4c5b-a5f7-5d3e951fa564` (`Quicky`)
- Local binding: `.postman/resources.yaml` and `backend/postman/environment.json`
