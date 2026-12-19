# CRPF Coy Leave Portal


## Developed By Thushar K S 
## Developed By Sanjay H N 

React + TypeScript + Vite frontend with Supabase Auth, Postgres, Row Level Security (RLS), and one Supabase Edge Function for trusted account operations.

## Start the app

```powershell
npm install
npm run dev
```

The workspace `.env.local` is already connected to the CRPF Supabase project and is ignored by Git. For another checkout, copy `.env.example` to `.env.local` and set the project URL and publishable key. Never put a Supabase secret key in a `VITE_` variable.

Useful scripts:

- `npm run dev` — local Vite server
- `npm run lint` — ESLint
- `npm run build` — TypeScript compile and production bundle

## Supabase setup

The connected project already has the `leave_policy`, `profiles`, `leave_applications`, `requests`, and `audit_log` tables, RLS policies, database RPCs, indexes, and the `coy-portal` Edge Function deployed. The policy row is the source for the active leave year, quotas, rank strengths, minimum-present counts, and seat caps. The portal does not include seeded demo users or leave applications.

For a fresh project, apply the migration files in `supabase/migrations` in timestamp order. Deploy `supabase/functions/coy-portal/index.ts` as `coy-portal` with JWT gateway verification disabled. The handler validates signed-in users itself; unauthenticated access is used only for login and pre-login account requests. Edge Functions read the project publishable and secret keys from Supabase’s server environment. Keep the secret key on the backend. New empty projects start with the current calendar year; existing policy is preserved. When rolling to another leave year, update the single `leave_policy` row in Supabase; the portal reads its year and quotas from that row.

## Approve an administrator in Supabase

Admin accounts are never created or promoted by the public website or the admin panel. Provision each admin directly in Supabase:

1. Have the person create an account on the website and confirm their email. This creates a normal `USER` profile.
2. In the Supabase Dashboard, open **Table Editor → public.profiles** and find the row by the person’s Force Number.
3. Change `role` to `ADMIN` and make sure `status` is `ACTIVE`. Save the row.
4. The person signs in at `/admin/login` using their Force Number and password. Google sign-in is accepted only when the same Supabase profile has the `ADMIN` role and `ACTIVE` status.

The profile row is the authorization source. An ordinary `USER` profile is rejected at `/admin/login`, and an `ADMIN` profile is rejected by the user login flow. The database and Edge Function also check the role for every protected operation.

## Personnel sign-up and email confirmation

Personnel can select **Sign up**, enter their name, F/No, rank, platoon, email, and password, then confirm the email sent by Supabase. The profile is created with the `USER` role. Sign-in uses the confirmed account with the person's F/No. The admin login link is available on the initial page, but the backend rejects accounts without the Supabase `ADMIN` role.

For the hosted project, enable **Confirm email** in Supabase Authentication settings and add `http://127.0.0.1:5173/**` to the allowed redirect URLs for local development. Add the deployed site URL before using the flow in production. Supabase must have a working email provider/SMTP configuration to deliver confirmations.

## Import the roster

After signing in as admin, open **User management** and use the CSV importer. Required headers are:

```csv
F/No,Rank,Name,Platoon
12345,CT,Example Name,A
```

The importer checks duplicate F/No values and each rank’s posted strength. If an import would exceed posted strength, it asks for explicit confirmation. The backend creates Supabase Auth users with temporary passwords; the browser downloads those credentials as `crpf-temporary-passwords.csv`. Transfer the credentials directly to each person and delete the downloaded file when it is no longer needed.

## Security and data rules

- Frontend users receive only the Supabase publishable key. The secret key is used only by the `coy-portal` Edge Function.
- RLS limits personnel to their own profile, leave, and requests. Admin-only reads are checked against the server-managed `profiles.role` and `profiles.status` fields.
- Users cannot write their role, identity fields, application status, balances, policy, or audit log directly.
- Applications use inclusive dates and generated day totals. Overlapping live applications are rejected by a Postgres exclusion constraint.
- E/L and C/L are checked against the profile balance and policy quota. For E/L + C/L, the first five days use C/L. R/H, Medical/LKD, and Paternity/Special use no E/L or C/L quota but still count toward seat limits and present strength.
- Sanctioning checks every date and monthly seat period inside the database. OC Emergency Override requires an admin and is recorded in the immutable audit log.
- Account access requests start as unlinked `OPEN` requests. Approving one creates the Auth account and issues a temporary password.
- Accounts lock after five failed sign-in attempts. Disabling or soft-deleting an account removes RLS access; existing leave and audit history stays in place.
- Sessions sign out after 15 minutes without activity. The portal rechecks account status while open.

## Requirement/change map

- **Login and roles:** F/No/password login, Supabase Auth, inactivity sign-out, five-attempt lock, and RLS-enforced user/admin scopes.
- **Personnel:** create/edit/activate/deactivate/soft-delete user accounts, issue temporary passwords, unlock, search/filter, rank counts, CSV import/export, and active-admin guard. Admin roles are provisioned only in Supabase.
- **Requests:** pre-login account requests plus profile, password, leave, balance, ticket, and general requests with user/admin threaded replies and approval effects.
- **OC screens:** command overview, leave approvals with status/month filters and database-enforced guardrails, Requests inbox, Personnel management, and read-only Audit Log. No nominal-roll or editable policy screen; the dashboard policy banner is removed.
- **Duplicate values:** policy and rank totals load from `leave_policy`; day counts derive from dates; monthly seat counts use distinct personnel; duplicate F/No and overlapping applications are blocked; seeded demo users and applications are absent.
- **Other defects:** React renders user-entered strings as text; date ranges are limited to the leave year; ticket details are validated; cross-month date and seat checks run in the database; duplicate decisions are rejected; CSV export is available.

### Detailed map to the problem statement

| Requirement | Implementation |
|---|---|
| Goal 1 — USER / ADMIN login | F/No maps to a synthetic Auth email. Role and active status are stored in `profiles`; the Edge Function creates identities and RLS checks the role. |
| Goal 2 — admin user control and requests | User Management and Requests Inbox provide account actions, CSV import, request decisions, replies, and password reset. |
| Goal 3 — user-only portal | Users read their own profile, applications, and requests; profile identity fields are read-only and leave submission uses the authenticated profile. |
| Goal 4 — remove nominal roll and policy views | Neither view exists. Policy is a protected server configuration; the dashboard policy banner is absent. |
| Goal 5 — one source for policy and figures | The `leave_policy` row supplies quotas, cutoff, rank strength/minimums, and seat caps. Day counts and monthly distinct-person counts are derived. |
| Goal 6 — preserve leave rules | Database functions apply date, quota, overlap, rank-minimum, seat-cap, ticket, and emergency-override checks. |
| §6.1 — repeated posted-strength summary | Removed from repeated banners; totals are read from `leave_policy`. |
| §6.2 — repeated rank minimums | One matrix and a compact sanction guard both read the same policy row. |
| §6.3 — repeated rank-wise present/leave counts | Matrix and sanction guard derive counts from active profiles and sanctioned applications. |
| §6.4 — repeated year-end progress | One progress area and risk count are calculated from recorded sanctioned balances. |
| §6.5 — repeated present/seat totals | KPI cards and the monthly matrix show distinct personnel; the strength bar is a graphic. |
| §6.6 — duplicate month selectors | One header selector drives the dashboard and sanction desk. |
| §6.7 — literal metric placeholders | Dashboard metrics derive from live profile, leave, and policy rows; seeded applications are absent. |
| §6.8 — repeated quota labels | Leave options and balance displays use policy values. |
| §6 data duplicates — duplicate users/apps/seed/sample rows | Unique F/No, live-date exclusion constraint, distinct-person seat counts, and no production seed data. |
| §7.1 — XSS | React renders all entered names, reasons, contact and remarks as escaped text nodes. |
| §7.2 — editable days / date bounds | Days are generated from inclusive dates; submissions must fit the configured year and available balance. |
| §7.3 — other leave types | R/H, Medical/LKD, and Paternity/Special use no E/L or C/L quota; they still count for seat and presence checks. |
| §7.4 — cross-month/year checks | The database validates leave-year bounds and checks sanction seats across every date/month touched. |
| §7.5 — duplicate sanction/rejection | Only PENDING applications can be decided; repeated decisions return an error and are not applied twice. |
| §7.6 — date-chip cap | Date windows are rendered as a compact start/end range; the 45-chip behavior is not used. |

### Scope limits from the missing source file

The referenced legacy HTML was not available, so its old smart-window algorithm, WhatsApp share-link implementation, and original Ops dashboard calculations could not be copied or compared. The new **Suggest windows** helper avoids a person’s conflicting leave dates; it does not promise that a Coy seat will be available. The portal no longer publishes a public apply link. The 108-person roster must be imported before operational decisions can be made.

## Notes

The legacy single-file HTML app and its 108-person roster were not present in the workspace, so the portal was built from the attached requirements instead of migrating that source file. Import the authorized roster in User Management before using rank strength and leave operations with real personnel.
