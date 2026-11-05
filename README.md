# Agriculture Subsidy Management System

Vite + TypeScript + HTMX + Bootstrap frontend, with an Express API bridge starter. The dashboard follows the supplied working prototype and the mini-capstone manuscript: farmer and Agriculture Officer roles, program eligibility and slots, application review and release, stock receipts/adjustments, movement history, low-stock alerts, and barangay/program distribution reports.

## Run locally

```bash
npm install
npm run dev
```

- Vite frontend: <http://localhost:5173>
- Express health endpoint: <http://localhost:3000/api/health>
- Demo farmer: `juan` / `farmer123`
- Demo officer: `officer1` / `officer123`

The dashboard interactions currently use in-memory sample data and reset on refresh. Demo credentials are for interface testing only. The HTMX health indicator checks the Express bridge; `server/schema.sql` describes the initial Neon data model, and `server/db.ts` provides a server-only Neon connection helper. Neon-backed CRUD endpoints and production authentication/session handling still need to be implemented before using real farmer data. Do not put database credentials or real passwords in browser code.

## Build and checks

```bash
npm run typecheck
npm run build
```

## Manuscript boundaries reflected in the UI

- Supports Farmer and Agriculture Officer workspaces and the profile, catalog, application, stock, and report workflows described in the manuscript.
- The system records a physical hand-off; identity confirmation remains in person and the officer makes the final eligibility decision.
- No GPS/map tracking, payment processing, SMS/email notifications, document uploads, national RSBSA integration, or offline behavior is represented.
