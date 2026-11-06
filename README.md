# Agriculture Subsidy Management System

The system follows the project manuscript: farmer and Agriculture Officer accounts, a searchable farmer directory, local subsidy programs, application review and status tracking, release recording, distribution reports, and subsidy stock inventory.

## Setup

```bash
pnpm install
```

Set the environment values in `.env` (see [.env.example](./.env.example)):

```env
DATABASE_URL=postgresql://...
SESSION_SECRET=a-long-random-secret-at-least-32-characters
INITIAL_OFFICER_EMAIL=officer@example.gov
INITIAL_OFFICER_PASSWORD=a-strong-initial-password
PORT=3000
```

The database schema is applied when the server starts. The configured initial officer account is created once; its password is not reset on later starts. Farmers create their own accounts through the registration page. Officers sign in through the same `/login` page; their accounts are either provisioned by `INITIAL_OFFICER_EMAIL`, promoted from an existing officer on the Users page, or created through `/officer/auth/register`, which is deliberately not linked from public navigation.

The `barangays` table is seeded at startup from `server/data/barangays.json` with the 2,282 barangays of mainland Cagayan Valley (Cagayan, Isabela, Nueva Vizcaya, Quirino); Batanes is excluded. Barangay fields are type-ahead inputs backed by `/api/barangays`, and the server only accepts values from that table.

## Demo data

For demonstrations, seed one officer and one farmer account:

```bash
pnpm run seed:demo
```

It creates `officer.demo@asms.gov.ph` / `OfficerDemo2026` and `farmer.demo@asms.gov.ph` /
`FarmerDemo2026`, with a complete farmer profile for Maria Santos. Re-running the script
resets both passwords and the profile, and never creates duplicates. These are demo
credentials — delete or change them before real use.

## Documentation

- [Presenter's Guide](./docs/presentation-guide.md) — plain-language explanation of the system, the concepts, the demo order, and the presentation script.
- [Testing Guide](./docs/testing-guide.md) — every flow for both roles, with step-by-step test cases, expected results, known limitations, and a defense-day smoke test.

## Development

Express renders the EJS templates in the root `views/` directory. Vite provides JavaScript HMR and reloads the browser after EJS template changes.

```bash
pnpm run dev
```

Open [http://localhost:3000](http://localhost:3000). Farmers register at `/farmer/auth/register` and use `/farmer/dashboard`; farmers and officers both sign in at `/login` and land on their own dashboard.

The officer dashboard links to the farmer directory, program catalog, inventory, application queue, user accounts, and reports. Inventory also has a printable report of stock balances and movements. Approved applications receive a reference code. An officer confirms the farmer’s identity and code before release; the stock deduction and release record are committed together. The **Users** page lets an officer change an account’s role between farmer and officer, with guards against removing the last officer and against accounts that have no farmer profile.

## Production

Build the client assets, configure production environment variables, and run the Express server:

```bash
pnpm run build
pnpm start
```

The production server serves the Vite build from `dist/` and renders the same EJS views. Use HTTPS at the deployment proxy so production session cookies remain secure.

### Deploying to Render

Live at **https://asms-pdfx.onrender.com** (free plan, spins down after inactivity, so the first request after a quiet period takes a few seconds).

[render.yaml](./render.yaml) describes the service, so Render can create it from the blueprint. The repo is private, so grant the Render GitHub App access to it first.

1. In Render, choose **New → Blueprint**, pick this repository, and apply. Build command is `pnpm install --frozen-lockfile && pnpm run build`; start command is `pnpm start`.
2. Fill in the four secrets Render prompts for:

   ```env
   DATABASE_URL=postgresql://...@ep-....neon.tech/asms?sslmode=require
   SESSION_SECRET=<at least 32 random characters>
   INITIAL_OFFICER_EMAIL=officer@example.gov
   INITIAL_OFFICER_PASSWORD=<a strong password>
   ```

   Use the **direct** Neon connection string, not the `-pooler` one: the app's `pg` pool handles connections itself.
3. Deploy, then check `https://<service>.onrender.com/api/health` returns `{"status":"ok","database":"connected"}`.

The free plan spins the service down after inactivity, so the first request after a quiet period takes a few seconds to wake. TLS terminates at Render, which is why `app.set('trust proxy', 1)` is applied in production; session cookies are marked Secure and are only sent over HTTPS.

GitHub Pages cannot host this application: it serves static files only, so Express, the EJS views, sessions, and the Neon connection would not run.


Reports are filterable by barangay and can be printed or saved as PDF from the browser. The system does not include SMS/email notifications, offline access, cash payments, GPS mapping, or external RSBSA integration, as specified by the manuscript.
