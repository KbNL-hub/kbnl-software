# KbNL Company Operation Management System — Project State
*Last updated: current session*

## Stack
- Next.js (no src/ folder), Supabase, Vercel
- Repo: Private GitHub → https://truck-system-ten.vercel.app
- Inline styles throughout (no CSS framework except Tailwind imported but unused)
- `app/hooks/useBreakpoint.ts` — mobile/tablet/desktop breakpoint hook
- `app/hooks/useOfflineTripAction.ts` - Offline sync for drivers
- `app/hooks/usePWAInstall.ts` - PWA app install prompt hook

## Environment Variables
- NEXT_PUBLIC_SUPABASE_URL
- NEXT_PUBLIC_SUPABASE_ANON_KEY
- SUPABASE_SERVICE_ROLE_KEY
- NEXT_PUBLIC_APP_URL
- APP_LOCKDOWN (server-only): `true`, `1`, `yes`, or `on` locks the app; `false`, unset, or any other value leaves it unlocked. On Vercel, set the variable and redeploy (environment changes do not affect an existing deployment). Locally, add it to `.env.local` and restart the dev server.
  - Lock screen: `/locked`; public status: `/api/auth/status`.
  - Notification exceptions while locked: `/api/cron/notifications`, `/api/push/subscribe`, `/api/push/unsubscribe`, `/api/push/cleanup`. `/api/push/send` and `/api/push/debug` stay blocked.
  - Locking makes no database changes and does not revoke sessions. To unlock, set `APP_LOCKDOWN=false` and redeploy; `/locked` then redirects to `/login`.

---

## Roles
Admin, Driver, Broker, StationManager, TruckOfficer, TruckAdmin, StoreOfficer, CashOfficer
- Login routing: each role → /[role-slug]
- Auth callback sets status → Active for non-Admin/Broker roles
- Invite flow: /api/invite-user handles all roles

## Folder Structure
app/
  (dashboards)
    admin/page.tsx
    broker/page.tsx
    driver/page.tsx
    login/page.tsx
    store-officer/page.tsx
    station-manager/page.tsx
    truck-officer/page.tsx
    truck-admin/page.tsx
    api/invite-user/route.ts
    auth/callback/page.tsx
    hooks/useBreakpoint.ts
    page.tsx (redirects to /login)
components/
  admin/
    AddTruck.tsx, AddDriver.tsx, ManageBrokers.tsx
    MonitorTrucks.tsx, ManageTrucks.tsx, ManageDrivers.tsx
    MonitorTrips.tsx, DieselManager.tsx, StationManagers.tsx
    TruckOfficers.tsx, TruckAdmins.tsx, StoreOfficers.tsx
    Reports.tsx, Complaints.tsx, CashTransactions.tsx, CustomerPayments.tsx
    DataTable.tsx, DateRangeSelector.tsx, EmptyState.tsx, ExportActions.tsx, LoadingState.tsx
    CashOfficers.tsx, QuickFilterPills.tsx, ReassignBroker.tsx, ReportCard.tsx
    ReportModal.tsx, Tricycles.tsx, 
  BrokerDropdown.tsx
  BuyDiesel.tsx  ← BEING REPLACED by ATF flow
  CustomerSelector.tsx
  CustomerPayments.tsx
  ModernInput.tsx
  PWAInstallPrompt.tsx
  CashOfficerPanel.tsx  ← Reusable cash expenses panel (used by /cash-officer and /broker dual-role)
  StopForm.tsx
  SplashScreen.tsx
  TripOfflineIndicator.tsx
lib/
  offline/
    tripActionSync.ts
    tripsDb.ts
  supabase.ts
  formatAmount.ts

---

## Database Tables

### Core
- `Profiles` — user_id, role, full_name, phone_number
- `Trucks` — plate_number (PK), kbnl_truck_no, truck_model, capacity, tonnage, status, fuel_balance
- `Drivers` — driver_id, full_name, phone_number, status
- `Brokers` — broker_id, broker_name, phone_number
- `Customers` — customer_id, full_name, phone_number
- `Trips` — trip_id, plate_number, driver_id, product, material_centre, loaded_quantity, ATC, trip_status, route_points (TEXT[]), created_at, updated_at
- `Stops` — stop_id, trip_id, broker_id (nullable), customer_id, quantity_offloaded, stop_location, store_name, latitude, longitude, stop_time, confirmed, disputed, dispute_reason, disputed_by, updated_by
- `Stop_Confirmations` — confirmation_id, stop_id, broker_id, customer_id, price_per_bag, confirmed_at
- `trip_discrepancies` — discrepancy_id, trip_id, driver_id, shortage, caked_bags, notes, drop_location, reported_at

### Fuel (ATF — IN PROGRESS)
- `fuel_requests` — request_id (UUID PK), plate_number, driver_id, company_id, litres, atf_code, atf_status (Pending/Authorised/Dispensed/Confirmed/Invalidated), initiated_by (TruckOfficer), authorised_by (TruckAdmin), rate_per_litre, total_amount (generated), dispensed_at, confirmed_at, confirmed_by, invalidated_at, invalidation_reason, requested_at
- `fuel_companies` — company_id, company_name, current_balance, low_balance_threshold
- `fuel_deposits` — deposit_id, company_id, amount, note, deposited_at
- `station_managers` — manager_id, full_name, phone_number, company_id, status
- `truck_fuel_expenses` — expense_id, manager_id, plate_number, trip_id, litres, location, notes, logged_at

### Maintenance
- `maintenance_assignments` — assignment_id, manager_id, plate_number (UNIQUE)
- `maintenance_reports` — report_id, manager_id, plate_number, maintenance_type, maintenance_location, amount, notes, status, rejection_reason, reported_at, validated_at, validated_by
- `maintenance_balance` — id (always 1), current_balance, low_balance_threshold, updated_at
- `maintenance_deposits` — deposit_id, amount, note, deposited_by, deposited_at
- `bulk_procurement` — procurement_id, item_name, total_amount, notes, logged_by, logged_at
- `procurement_distributions` — distribution_id, procurement_id, plate_number, amount_allocated

### Personnel
- `truck_officers` — manager_id (FK auth.users), full_name, phone_number, status
- `truck_admins` — admin_id (FK auth.users), full_name, phone_number, status
- `store_officers` — officer_id (FK auth.users), full_name, phone_number, store_name, status
- `cash_officers` — clerk_id (FK auth.users), full_name, phone_number, office_name, status ← NEW

### Store / Sales
- `store_stock` — stock_id, store_name, product, balance, updated_at · UNIQUE (store_name, product)
- `store_supply_confirmations` — confirmation_id, stop_id, officer_id, store_name, confirmed_at, discrepancy_quantity (nullable), discrepancy_note (nullable), confirmed_by (uuid), confirmed_by_name, confirmed_by_role
- `store_supply_lines` — line_id, confirmation_id, product, quantity
- `store_sales` — sale_id, officer_id, store_name, items (JSONB array of {product, quantity, price_per_bag, company_price, price_reason}), total_quantity, total_amount (both set by trigger `store_sales_items_totals`), customer_name, payment_mode, delivery_mode (self/tricycle/truck), tricycle_id, sold_at, status (Pending/Confirmed/Rejected/Posted), sale_type (direct/broker/truck_load_out), posted_by, posted_at
- `tricycles` — tricycle_id, tricycle_number, store_name, created_at ← NEW

**Stock is only ever written through the atomic RPCs in migrations 061/062 — never with a
client-side read-modify-write.** `store_stock` rows are locked `FOR UPDATE` inside the
function, so a concurrent sale cannot be clobbered by a stale balance.

- `log_store_sale(p_sale jsonb)` — inserts the sale row AND deducts every line's stock in
  one transaction. All-or-nothing: if any line is short of stock nothing is written.
  Quantities are aggregated per product, so a sale listing the same product on two lines
  is validated and deducted as one total.
- `adjust_store_stock(p_store text, p_product text, p_delta int)` — atomic signed balance
  adjustment (used for incoming supply). Refuses to take a balance negative.
- `confirm_store_supply(p_stop_id uuid, p_confirmed_by uuid, p_confirmed_by_name text, p_confirmed_by_role text, p_lines jsonb, p_discrepancy_note text)` — migration 065. Confirms a store supply for a store with no Active store officer in one transaction: locks the stop, re-checks eligibility, writes the confirmation and lines, marks the stop confirmed, and adds the bags to stock.
- `update_store_sale(p_sale_id uuid, p_sale jsonb)` — updates a logged sale. It does **not**
  touch balances: the trigger below owns every stock movement that follows a sale being
  updated.

### The stock rule

**A sale holds stock ⇔ its status is not `Rejected`.** A rejected sale is void — the goods
did not leave the store — so the bags it took go back on the shelf.

`trg_store_sales_stock_sync` (migration 063) enforces this on **every** update to
`store_sales`, so it covers the admin reject, the broker reject, the resubmit, the store
officer's edit, the price adjustment flows and any path added later. For a sale moving
from OLD to NEW:

| | old basket | new basket | stock movement |
|---|---|---|---|
| held → held | released | taken | `old_qty − new_qty` |
| held → not held | released | — | `+old_qty` (a rejection) |
| not held → held | — | taken | `−new_qty` (a resubmit) |
| not held → not held | — | — | nothing |

Consequences worth remembering:
- Rejecting an already-rejected sale only edits the reason, so it is a **no-op** for stock.
  The same bags can never be returned twice.
- A resubmit takes the **new** basket, not the old one, because the old one was already
  returned.
- A `discount_status = 'returned'` sale is **not** a rejection: that is a price or credit
  denial, the goods still left the store, so the sale keeps holding its stock. Only
  `status = 'Rejected'` releases it.
- A sale cannot be moved between stores.

Migration 064 corrected the residue of the old bug: four sales had been rejected without
their stock being returned, and those 83 bags were put back.

### Cash Transactions ← NEW
- `cash_offices` — office_id, office_name (Uyo/Ikom/Calabar/Ogoja), current_balance
- `cash_expenses` — expense_id, office_name, clerk_id, title, total_amount, status (Pending/Authorised/Rejected/**Posted**), authorised_by, rejection_reason, approval_notes, posted_by, posted_at, created_at, resolved_at
- `cash_expense_items` — item_id, expense_id, item_name, amount
- `cash_deposits` — deposit_id, office_name, amount, note, deposited_by, deposited_at
- `admin_office_assignments` — admin_id (PK), office_name ← NEW

**Cash expense status machine: `Pending → Authorised → Posted`, or `Pending → Rejected`.**
- `Authorised` is only reachable via the `authorise_cash_expense` RPC — it is the only path
  that also deducts the office balance.
- `Posted` is the Desk Officer's Cash Movement Register step; only an `Authorised` expense
  can be posted, and `posted_by`/`posted_at` are stamped server side.
- `Rejected` is only reachable from `Pending`, and never by the officer who raised it.

`resolved_at` is set at authorisation time and is **not** cleared by posting, so any UI
that treats "has resolved_at but is not Authorised" as "Rejected" will mislabel every
posted expense. Always switch on the full status, never on a binary Authorised/rejected test.

### Complaints
- `driver_complaints` — complaint_id, driver_id, trip_id, plate_number, complaint_type, notes, resolved, reported_at

### Complete database schema
- [
  {
    "table_name": "Brokers",
    "column_name": "broker_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "Brokers",
    "column_name": "broker_name",
    "data_type": "text",
    "is_nullable": "NO",
    "column_default": "''::text",
    "key_type": ""
  },
  {
    "table_name": "Brokers",
    "column_name": "phone_number",
    "data_type": "numeric",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "Brokers",
    "column_name": "created_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "NO",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "Brokers",
    "column_name": "profile_picture_url",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "Customers",
    "column_name": "customer_id",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": "''::character varying",
    "key_type": "PK"
  },
  {
    "table_name": "Customers",
    "column_name": "full_name",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": "''::character varying",
    "key_type": ""
  },
  {
    "table_name": "Customers",
    "column_name": "phone_number",
    "data_type": "numeric",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "Customers",
    "column_name": "created_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "NO",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "Drivers",
    "column_name": "driver_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "Drivers",
    "column_name": "full_name",
    "data_type": "text",
    "is_nullable": "NO",
    "column_default": "''::text",
    "key_type": ""
  },
  {
    "table_name": "Drivers",
    "column_name": "phone_number",
    "data_type": "numeric",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "Drivers",
    "column_name": "created_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "NO",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "Drivers",
    "column_name": "status",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": "'Invited'::text",
    "key_type": ""
  },
  {
    "table_name": "Drivers",
    "column_name": "profile_picture_url",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "Material Centre",
    "column_name": "centre_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "Material Centre",
    "column_name": "created_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "NO",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "Material Centre",
    "column_name": "centre_name",
    "data_type": "USER-DEFINED",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "Profiles",
    "column_name": "user_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "PK"
  },
  {
    "table_name": "Profiles",
    "column_name": "user_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "Profiles",
    "column_name": "role",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "Profiles",
    "column_name": "full_name",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "Profiles",
    "column_name": "phone_number",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "Profiles",
    "column_name": "profile_picture_url",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "Stop_Confirmations",
    "column_name": "confirmation_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "Stop_Confirmations",
    "column_name": "stop_id",
    "data_type": "uuid",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "Stop_Confirmations",
    "column_name": "broker_id",
    "data_type": "uuid",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "Stop_Confirmations",
    "column_name": "customer_id",
    "data_type": "character varying",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "Stop_Confirmations",
    "column_name": "price_per_bag",
    "data_type": "numeric",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "Stop_Confirmations",
    "column_name": "confirmed_at",
    "data_type": "timestamp without time zone",
    "is_nullable": "YES",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "Stops",
    "column_name": "stop_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "Stops",
    "column_name": "trip_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "Stops",
    "column_name": "broker_id",
    "data_type": "uuid",
    "is_nullable": "YES",
    "column_default": "gen_random_uuid()",
    "key_type": "FK"
  },
  {
    "table_name": "Stops",
    "column_name": "customer_id",
    "data_type": "character varying",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "Stops",
    "column_name": "quantity_offloaded",
    "data_type": "integer",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "Stops",
    "column_name": "stop_time",
    "data_type": "timestamp without time zone",
    "is_nullable": "NO",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "Stops",
    "column_name": "stop_location",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": "''::text",
    "key_type": ""
  },
  {
    "table_name": "Stops",
    "column_name": "latitude",
    "data_type": "double precision",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "Stops",
    "column_name": "longitude",
    "data_type": "double precision",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "Stops",
    "column_name": "order_of_stops",
    "data_type": "smallint",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "Stops",
    "column_name": "confirmed",
    "data_type": "boolean",
    "is_nullable": "YES",
    "column_default": "false",
    "key_type": ""
  },
  {
    "table_name": "Stops",
    "column_name": "updated_by",
    "data_type": "uuid",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "Stops",
    "column_name": "disputed",
    "data_type": "boolean",
    "is_nullable": "YES",
    "column_default": "false",
    "key_type": ""
  },
  {
    "table_name": "Stops",
    "column_name": "dispute_reason",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "Stops",
    "column_name": "disputed_by",
    "data_type": "uuid",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "Stops",
    "column_name": "store_name",
    "data_type": "character varying",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "Stops",
    "column_name": "stop_type",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": "''::text",
    "key_type": ""
  },
  {
    "table_name": "Trips",
    "column_name": "trip_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "Trips",
    "column_name": "plate_number",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": "''::character varying",
    "key_type": "FK"
  },
  {
    "table_name": "Trips",
    "column_name": "loaded_quantity",
    "data_type": "numeric",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "Trips",
    "column_name": "created_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "NO",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "Trips",
    "column_name": "driver_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "FK"
  },
  {
    "table_name": "Trips",
    "column_name": "trip_status",
    "data_type": "USER-DEFINED",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "Trips",
    "column_name": "material_centre",
    "data_type": "USER-DEFINED",
    "is_nullable": "NO",
    "column_default": "'HBMMfamosing'::\"Centres\"",
    "key_type": ""
  },
  {
    "table_name": "Trips",
    "column_name": "product",
    "data_type": "USER-DEFINED",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "Trips",
    "column_name": "ATC",
    "data_type": "numeric",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "Trips",
    "column_name": "updated_at",
    "data_type": "timestamp without time zone",
    "is_nullable": "YES",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "Trips",
    "column_name": "route_points",
    "data_type": "ARRAY",
    "is_nullable": "YES",
    "column_default": "'{}'::text[]",
    "key_type": ""
  },
  {
    "table_name": "Trucks",
    "column_name": "plate_number",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": "''::character varying",
    "key_type": "PK"
  },
  {
    "table_name": "Trucks",
    "column_name": "created_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "NO",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "Trucks",
    "column_name": "capacity",
    "data_type": "numeric",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "Trucks",
    "column_name": "status",
    "data_type": "USER-DEFINED",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "Trucks",
    "column_name": "truck_model",
    "data_type": "text",
    "is_nullable": "NO",
    "column_default": "''::text",
    "key_type": ""
  },
  {
    "table_name": "Trucks",
    "column_name": "tonnage",
    "data_type": "numeric",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "Trucks",
    "column_name": "kbnl_truck_no",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": "''::character varying",
    "key_type": ""
  },
  {
    "table_name": "Trucks",
    "column_name": "fuel_balance",
    "data_type": "numeric",
    "is_nullable": "NO",
    "column_default": "0",
    "key_type": ""
  },
  {
    "table_name": "admin_office_assignments",
    "column_name": "admin_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "admin_office_assignments",
    "column_name": "admin_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "PK"
  },
  {
    "table_name": "admin_office_assignments",
    "column_name": "office_name",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "bulk_procurement",
    "column_name": "procurement_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "bulk_procurement",
    "column_name": "item_name",
    "data_type": "text",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "bulk_procurement",
    "column_name": "total_amount",
    "data_type": "numeric",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "bulk_procurement",
    "column_name": "notes",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "bulk_procurement",
    "column_name": "logged_by",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "bulk_procurement",
    "column_name": "logged_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "NO",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "cash_deposits",
    "column_name": "deposit_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "cash_deposits",
    "column_name": "office_name",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "cash_deposits",
    "column_name": "amount",
    "data_type": "numeric",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "cash_deposits",
    "column_name": "note",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "cash_deposits",
    "column_name": "deposited_by",
    "data_type": "uuid",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "cash_deposits",
    "column_name": "deposited_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "YES",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "cash_expense_items",
    "column_name": "item_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "cash_expense_items",
    "column_name": "expense_id",
    "data_type": "uuid",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "cash_expense_items",
    "column_name": "item_name",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "cash_expense_items",
    "column_name": "amount",
    "data_type": "numeric",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "cash_expenses",
    "column_name": "expense_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "cash_expenses",
    "column_name": "office_name",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "cash_expenses",
    "column_name": "clerk_id",
    "data_type": "uuid",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "cash_expenses",
    "column_name": "title",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "cash_expenses",
    "column_name": "total_amount",
    "data_type": "numeric",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "cash_expenses",
    "column_name": "status",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": "'Pending'::character varying",
    "key_type": ""
  },
  {
    "table_name": "cash_expenses",
    "column_name": "authorised_by",
    "data_type": "uuid",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "cash_expenses",
    "column_name": "rejection_reason",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "cash_expenses",
    "column_name": "created_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "YES",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "cash_expenses",
    "column_name": "resolved_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "cash_offices",
    "column_name": "office_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "cash_offices",
    "column_name": "office_name",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "cash_offices",
    "column_name": "current_balance",
    "data_type": "numeric",
    "is_nullable": "NO",
    "column_default": "0",
    "key_type": ""
  },
  {
    "table_name": "cash_offices",
    "column_name": "created_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "YES",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "customer_payments",
    "column_name": "payment_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "uuid_generate_v4()",
    "key_type": "PK"
  },
  {
    "table_name": "customer_payments",
    "column_name": "broker_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "customer_payments",
    "column_name": "bank_name",
    "data_type": "text",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "customer_payments",
    "column_name": "payment_date",
    "data_type": "date",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "customer_payments",
    "column_name": "depositor_name",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "customer_payments",
    "column_name": "customer_id",
    "data_type": "character varying",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "customer_payments",
    "column_name": "amount",
    "data_type": "numeric",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "customer_payments",
    "column_name": "status",
    "data_type": "text",
    "is_nullable": "NO",
    "column_default": "'Pending'::text",
    "key_type": ""
  },
  {
    "table_name": "customer_payments",
    "column_name": "posted_by",
    "data_type": "uuid",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "customer_payments",
    "column_name": "posted_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "customer_payments",
    "column_name": "created_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "YES",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "customer_payments",
    "column_name": "updated_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "YES",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "customer_payments",
    "column_name": "customer_name",
    "data_type": "character varying",
    "is_nullable": "YES",
    "column_default": "''::character varying",
    "key_type": ""
  },
  {
    "table_name": "driver_complaints",
    "column_name": "complaint_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "driver_complaints",
    "column_name": "driver_id",
    "data_type": "uuid",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "driver_complaints",
    "column_name": "trip_id",
    "data_type": "uuid",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "driver_complaints",
    "column_name": "plate_number",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "driver_complaints",
    "column_name": "complaint_type",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "driver_complaints",
    "column_name": "notes",
    "data_type": "text",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "driver_complaints",
    "column_name": "reported_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "YES",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "driver_complaints",
    "column_name": "resolved",
    "data_type": "boolean",
    "is_nullable": "NO",
    "column_default": "false",
    "key_type": ""
  },
  {
    "table_name": "fuel_companies",
    "column_name": "company_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "fuel_companies",
    "column_name": "company_name",
    "data_type": "text",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "fuel_companies",
    "column_name": "current_balance",
    "data_type": "numeric",
    "is_nullable": "NO",
    "column_default": "0",
    "key_type": ""
  },
  {
    "table_name": "fuel_companies",
    "column_name": "low_balance_threshold",
    "data_type": "numeric",
    "is_nullable": "NO",
    "column_default": "1000000",
    "key_type": ""
  },
  {
    "table_name": "fuel_companies",
    "column_name": "created_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "NO",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "fuel_deposits",
    "column_name": "deposit_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "fuel_deposits",
    "column_name": "company_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "fuel_deposits",
    "column_name": "amount",
    "data_type": "numeric",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "fuel_deposits",
    "column_name": "note",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "fuel_deposits",
    "column_name": "deposited_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "NO",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "fuel_requests",
    "column_name": "request_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "fuel_requests",
    "column_name": "driver_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "fuel_requests",
    "column_name": "company_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "fuel_requests",
    "column_name": "litres",
    "data_type": "numeric",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "fuel_requests",
    "column_name": "rate_per_litre",
    "data_type": "numeric",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "fuel_requests",
    "column_name": "requested_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "NO",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "fuel_requests",
    "column_name": "plate_number",
    "data_type": "character varying",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "fuel_requests",
    "column_name": "atf_code",
    "data_type": "character varying",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "fuel_requests",
    "column_name": "initiated_by",
    "data_type": "uuid",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "fuel_requests",
    "column_name": "authorised_by",
    "data_type": "uuid",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "fuel_requests",
    "column_name": "dispensed_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "fuel_requests",
    "column_name": "confirmed_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "fuel_requests",
    "column_name": "confirmed_by",
    "data_type": "uuid",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "fuel_requests",
    "column_name": "invalidated_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "fuel_requests",
    "column_name": "invalidation_reason",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "fuel_requests",
    "column_name": "atf_status",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": "'Pending'::character varying",
    "key_type": ""
  },
  {
    "table_name": "fuel_requests",
    "column_name": "total_amount",
    "data_type": "numeric",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "maintenance_assignments",
    "column_name": "assignment_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "maintenance_assignments",
    "column_name": "manager_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "maintenance_assignments",
    "column_name": "plate_number",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "maintenance_assignments",
    "column_name": "plate_number",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "maintenance_assignments",
    "column_name": "assigned_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "NO",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "maintenance_balance",
    "column_name": "id",
    "data_type": "integer",
    "is_nullable": "NO",
    "column_default": "1",
    "key_type": "PK"
  },
  {
    "table_name": "maintenance_balance",
    "column_name": "current_balance",
    "data_type": "numeric",
    "is_nullable": "NO",
    "column_default": "0",
    "key_type": ""
  },
  {
    "table_name": "maintenance_balance",
    "column_name": "low_balance_threshold",
    "data_type": "numeric",
    "is_nullable": "NO",
    "column_default": "0",
    "key_type": ""
  },
  {
    "table_name": "maintenance_balance",
    "column_name": "updated_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "YES",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "maintenance_deposits",
    "column_name": "deposit_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "maintenance_deposits",
    "column_name": "amount",
    "data_type": "numeric",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "maintenance_deposits",
    "column_name": "note",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "maintenance_deposits",
    "column_name": "deposited_by",
    "data_type": "uuid",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "maintenance_deposits",
    "column_name": "deposited_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "YES",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "maintenance_reports",
    "column_name": "report_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "maintenance_reports",
    "column_name": "manager_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "maintenance_reports",
    "column_name": "plate_number",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "maintenance_reports",
    "column_name": "maintenance_type",
    "data_type": "text",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "maintenance_reports",
    "column_name": "amount",
    "data_type": "numeric",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "maintenance_reports",
    "column_name": "notes",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "maintenance_reports",
    "column_name": "status",
    "data_type": "text",
    "is_nullable": "NO",
    "column_default": "'Pending'::text",
    "key_type": ""
  },
  {
    "table_name": "maintenance_reports",
    "column_name": "rejection_reason",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "maintenance_reports",
    "column_name": "reported_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "NO",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "maintenance_reports",
    "column_name": "validated_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "maintenance_reports",
    "column_name": "validated_by",
    "data_type": "uuid",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "maintenance_reports",
    "column_name": "maintenance_location",
    "data_type": "character varying",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "cash_officers",
    "column_name": "clerk_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "PK"
  },
  {
    "table_name": "cash_officers",
    "column_name": "clerk_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "cash_officers",
    "column_name": "full_name",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "cash_officers",
    "column_name": "phone_number",
    "data_type": "character varying",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "cash_officers",
    "column_name": "office_name",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "cash_officers",
    "column_name": "status",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": "'Invited'::character varying",
    "key_type": ""
  },
  {
    "table_name": "cash_officers",
    "column_name": "created_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "YES",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "cash_officers",
    "column_name": "profile_picture_url",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "procurement_distributions",
    "column_name": "distribution_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "procurement_distributions",
    "column_name": "procurement_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "procurement_distributions",
    "column_name": "plate_number",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "procurement_distributions",
    "column_name": "amount_allocated",
    "data_type": "numeric",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "station_managers",
    "column_name": "manager_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "PK"
  },
  {
    "table_name": "station_managers",
    "column_name": "manager_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "station_managers",
    "column_name": "full_name",
    "data_type": "text",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "station_managers",
    "column_name": "phone_number",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "station_managers",
    "column_name": "company_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "station_managers",
    "column_name": "status",
    "data_type": "text",
    "is_nullable": "NO",
    "column_default": "'Invited'::text",
    "key_type": ""
  },
  {
    "table_name": "station_managers",
    "column_name": "created_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "NO",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "store_officers",
    "column_name": "officer_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "PK"
  },
  {
    "table_name": "store_officers",
    "column_name": "officer_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "store_officers",
    "column_name": "full_name",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "store_officers",
    "column_name": "phone_number",
    "data_type": "character varying",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "store_officers",
    "column_name": "store_name",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "store_officers",
    "column_name": "status",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": "'Invited'::character varying",
    "key_type": ""
  },
  {
    "table_name": "store_officers",
    "column_name": "created_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "YES",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "store_officers",
    "column_name": "profile_picture_url",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "store_sales",
    "column_name": "sale_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "store_sales",
    "column_name": "officer_id",
    "data_type": "uuid",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "store_sales",
    "column_name": "store_name",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "store_sales",
    "column_name": "product",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "store_sales",
    "column_name": "quantity",
    "data_type": "integer",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "store_sales",
    "column_name": "price_per_bag",
    "data_type": "numeric",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "store_sales",
    "column_name": "total_amount",
    "data_type": "numeric",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "store_sales",
    "column_name": "customer_name",
    "data_type": "character varying",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "store_sales",
    "column_name": "payment_mode",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "store_sales",
    "column_name": "sold_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "YES",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "store_sales",
    "column_name": "delivery_mode",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": "'direct'::character varying",
    "key_type": ""
  },
  {
    "table_name": "store_sales",
    "column_name": "tricycle_id",
    "data_type": "uuid",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "store_stock",
    "column_name": "stock_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "store_stock",
    "column_name": "store_name",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "store_stock",
    "column_name": "product",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "store_stock",
    "column_name": "balance",
    "data_type": "integer",
    "is_nullable": "NO",
    "column_default": "0",
    "key_type": ""
  },
  {
    "table_name": "store_stock",
    "column_name": "updated_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "YES",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "store_supply_confirmations",
    "column_name": "confirmation_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "store_supply_confirmations",
    "column_name": "stop_id",
    "data_type": "uuid",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "store_supply_confirmations",
    "column_name": "officer_id",
    "data_type": "uuid",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "store_supply_confirmations",
    "column_name": "store_name",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "store_supply_confirmations",
    "column_name": "confirmed_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "YES",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "store_supply_lines",
    "column_name": "line_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "store_supply_lines",
    "column_name": "confirmation_id",
    "data_type": "uuid",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "store_supply_lines",
    "column_name": "product",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "store_supply_lines",
    "column_name": "quantity",
    "data_type": "integer",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "tricycles",
    "column_name": "tricycle_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "tricycles",
    "column_name": "tricycle_number",
    "data_type": "character varying",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "tricycles",
    "column_name": "created_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "YES",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "tricycles",
    "column_name": "assigned_to",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": "''::text",
    "key_type": ""
  },
  {
    "table_name": "tricycles",
    "column_name": "phone_number",
    "data_type": "numeric",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "trip_discrepancies",
    "column_name": "discrepancy_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "trip_discrepancies",
    "column_name": "trip_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "trip_discrepancies",
    "column_name": "driver_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "trip_discrepancies",
    "column_name": "shortage",
    "data_type": "integer",
    "is_nullable": "NO",
    "column_default": "0",
    "key_type": ""
  },
  {
    "table_name": "trip_discrepancies",
    "column_name": "caked_bags",
    "data_type": "integer",
    "is_nullable": "NO",
    "column_default": "0",
    "key_type": ""
  },
  {
    "table_name": "trip_discrepancies",
    "column_name": "notes",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "trip_discrepancies",
    "column_name": "reported_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "NO",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "trip_discrepancies",
    "column_name": "drop_location",
    "data_type": "text",
    "is_nullable": "NO",
    "column_default": "''::text",
    "key_type": ""
  },
  {
    "table_name": "truck_admins",
    "column_name": "admin_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "PK"
  },
  {
    "table_name": "truck_admins",
    "column_name": "admin_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "truck_admins",
    "column_name": "full_name",
    "data_type": "text",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "truck_admins",
    "column_name": "phone_number",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "truck_admins",
    "column_name": "status",
    "data_type": "text",
    "is_nullable": "NO",
    "column_default": "'Invited'::text",
    "key_type": ""
  },
  {
    "table_name": "truck_admins",
    "column_name": "created_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "NO",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "truck_fuel_expenses",
    "column_name": "expense_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": "gen_random_uuid()",
    "key_type": "PK"
  },
  {
    "table_name": "truck_fuel_expenses",
    "column_name": "manager_id",
    "data_type": "uuid",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "truck_fuel_expenses",
    "column_name": "plate_number",
    "data_type": "character varying",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "truck_fuel_expenses",
    "column_name": "trip_id",
    "data_type": "uuid",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "truck_fuel_expenses",
    "column_name": "litres",
    "data_type": "numeric",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "truck_fuel_expenses",
    "column_name": "notes",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "truck_fuel_expenses",
    "column_name": "logged_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "YES",
    "column_default": "now()",
    "key_type": ""
  },
  {
    "table_name": "truck_officers",
    "column_name": "manager_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "FK"
  },
  {
    "table_name": "truck_officers",
    "column_name": "manager_id",
    "data_type": "uuid",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": "PK"
  },
  {
    "table_name": "truck_officers",
    "column_name": "full_name",
    "data_type": "text",
    "is_nullable": "NO",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "truck_officers",
    "column_name": "phone_number",
    "data_type": "text",
    "is_nullable": "YES",
    "column_default": null,
    "key_type": ""
  },
  {
    "table_name": "truck_officers",
    "column_name": "status",
    "data_type": "text",
    "is_nullable": "NO",
    "column_default": "'Invited'::text",
    "key_type": ""
  },
  {
    "table_name": "truck_officers",
    "column_name": "created_at",
    "data_type": "timestamp with time zone",
    "is_nullable": "NO",
    "column_default": "now()",
    "key_type": ""
  }
]

---

## Supabase Enums
- `product` → get_products() RPC
- `Centres` → get_material_centres() RPC (pure enum, no table)
- Truck status: Empty, Loaded, Need Repairs, Decommissioned
- Trip status: In transit, On hold, Completed
- Driver status: Invited, Active, Suspended

---

## Loading Points
Factory: HBMMfamosing → [Classic, Supaset]
HBMUyo Warehouse → [Falcon, 3X]
Depot:   Calabar Mini Depot, Ikom Mini Depot, Ogoja Depot, Uyo Depot, Calabar Warehouse
Outlet:  Brooks Outlet, Urua Ekpa Outlet, Urua Nyemeiko Outlet, Reserve Store, E1 Outlet, Ogoja Outlet
Factory → ATC required. Factory products restricted by source.
Depot/Outlet → all products available.

---

## Key Patterns
- `formatAmount` / `parseAmount` from lib/formatAmount.ts — comma-formatted currency inputs
- useRef for Enter key navigation between fields
- Modals for all actions (slide-up sheet on mobile, centered on desktop)
- Filter pills on all list views
- Auto-refresh every 30s + manual refresh button
- Session expiry → redirect via onAuthStateChange
- GPS via navigator.geolocation (optional on stops)
- Service role key in /api/invite-user bypasses RLS

---

## RLS Status
✅ All tables secured as of last session
⚠️ New tables from this session need RLS (see pending section)

---

## ATF Flow (NEW — Now Completed)
1. TruckOfficer initiates → selects truck, driver, litres needed
2. TruckAdmin authorises → generates short ATF code (e.g. ATF-4K9X)
3. Driver sees modal teller with code (read-only, waiting)
4. StationManager sees card with truck/driver/litres → enters rate → "I've Dispensed"
5. Driver confirms receipt
6. StationManager can Invalidate if can't fulfill → flow restarts from step 1

ATF code format: ATF- + 4 random uppercase alphanumeric chars
One ATF per truck at a time (blocked if open ATF exists for that truck)

---

## Cash Transactions (NEW — COMPLETED)
- 4 offices: Uyo, Ikom, Calabar, Ogoja
- Each has own balance (seeded to DB)
- CashOfficer role logs pending expenses with breakdown of items/amounts and running total
- CashOfficer dashboard supports logging, details view, and cancellation of pending expenses
- Admin dashboard features Cash Transactions management, office selector, and read-only vs admin assignment controls
- Admin can deposit cash (add balance) and authorise/reject pending expenses for their assigned office
- Authorisation decreases office cash balance; rejection requires reason logging
- Clerk invite flow and status activation completed

---

## Dual Broker/CashOfficer Role (NEW — COMPLETED)
- A single user can be both a Broker and a Cash Officer without needing two accounts
- Primary role stays `Broker` in Profiles table; a matching record in `cash_officers` enables the dual role
- Admin invite flow: inviting an CashOfficer with an existing Broker's email inserts an `cash_officers` record with `status: Active` (no duplicate auth invite)
- Cash Expenses UI extracted into reusable `components/CashOfficerPanel.tsx` (accepts clerkId, officeName, fullName props)
- `/cash-officer` page imports CashOfficerPanel (standalone clerks)
- `/broker` page checks `cash_officers` on init; if record found, shows a toggle button in the header: "💼 Cash Expenses" / "📦 My Stops"
- Toggling switches between the Broker stops view and the full CashOfficerPanel (log expenses, view history, cancel pending)
- Container width adapts: 520px for stops, 1000px for expenses table

---

## Tricycles (NEW — COMPLETED)
- Registered per store (tricycle_number, store_name)
- Store sales now have delivery_mode: direct | tricycle
- Tricycle sales: same visibility as regular sales
- Managed from admin panel (new section needed)

---

## Pending Work
1. **UI pass (partially done)**
   - Driver header buttons (replace emoji with Iconify, move to bottom) - DONE
   - Broker confirmation modal price input border - DONE
   - Store Officer: tab labels, stock card grid, header style, payment color coding - DONE
   - Station Manager: pill colors, input borders - DONE
   - Truck Admin: tab vs filter pill differentiation, bleeding text - DONE
   - Truck Officer: same tab/filter issue, button overflow - DONE
   - Global: select caret breathing room - DONE
   - Admin dashboard full responsive pass (after above) - DONE
3. **Super Admin (MD) role** — read-only, mobile/tablet-first dashboard
4. **Reports** — Broker reports

---

## Notes
- `color-scheme: light only` in globals.css forces light mode regardless of OS
- All explicit text uses #171717, backgrounds use white — dark mode proof
- Primary color is #0070f3
- Modals: sheet (bottom) on mobile, centered on desktop
- Min touch target: 48px height on all interactive elements
- Iconify (@iconify/react) installed for admin sidebar icons
- xlsx installed for report exports

# Just for the sake of it.