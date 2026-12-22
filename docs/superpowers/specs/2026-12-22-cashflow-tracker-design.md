# Cashflow Tracker: design

Date: 2026-12-22. Status: waiting for approval.

Items marked **(my call)** were not requested; they are proposals to accept or reject.

## Change, 2026-12-22: accounts inside the chosen database

Asked for by the user. It overrides anything below that conflicts:

- Order: `/connect`, then `/login` (register or log in), then the app.
- Accounts live in the chosen database: a users file in SQLite, a `Users` tab in Google Sheets, and
  Supabase's own sign-up. There is no central login.
- Data is separate per account: one SQLite file each, one set of tabs each (the first account keeps the
  plain tabs), and row-level security in Supabase. So are the offline cache and queue.
- Only Supabase can reset a password by email. A sheet's owner can reset one; SQLite cannot.
- The sheet script is version 3. finance-app needs its own, older deployment.

## Intent

A cashflow tracker based on `finance-app`, rewritten on TanStack, where each user chooses where their
data lives: SQLite, Google Sheets or Supabase. The reason for wanting the choice was not stated; this
design assumes it is about users keeping control of their own data.

## Goals

- One deployed static site. Each user picks a database on their own device.
- All `finance-app` features work the same on all three databases.
- Works offline after the first successful connection.
- Data can be moved between databases with a backup file.

## Non-goals

- Syncing SQLite between devices, or keeping two databases in sync with each other.
- Any server of ours. Shared or multi-user ledgers.
- New cashflow features. A visual redesign.

## Anti-goals

- Losing or silently changing a financial record.
- One user's Supabase data being readable by anyone else.
- Any change to `finance-app`, its data or its Netlify site.

## Approaches

| | Trade-off |
|---|---|
| **A. Browser app: TanStack Router + Query (chosen)** | Offline, no server, static hosting. SQLite stays on one device. |
| B. Full-stack: TanStack Start | SQLite shared across devices, but needs an always-on host with a disk, its own login, and weaker offline use. |

A was chosen by the user on 2026-12-22.

## Starting point

Copy `finance-app`'s working files to `cashflow-tracker/`. Do not copy `.git`, `.netlify`, `.claude`,
`.superpowers`, `docs`, `node_modules`, `dist` or generated files. `.netlify/state.json` matters most:
it holds the live site's id, so a deploy from the copy would overwrite `finance-app`.

Kept as they are: feature screens, styles, translations, calculations, PDF report, and their tests.
React 18 and Vite 5 stay.

New dependencies: `@tanstack/react-router`, `@tanstack/react-query`, `@sqlite.org/sqlite-wasm`,
`@supabase/supabase-js`. Dev only: `@electric-sql/pglite`, to test the Supabase SQL without Docker.

Routes are defined in code. The TanStack Router file-based plugin needs Vite 6 or later, and six routes
do not justify that upgrade.

## Screens

```
/connect        pick a database
/               transactions
/accounts  /debts  /savings  /report
```

With no saved connection, every route redirects to `/connect`. The bottom navigation becomes links.
Forms and detail panels stay as modals.

```
+--------------------------------------+
|  Where should your data live?        |
|                                      |
|  (o) This device (SQLite)            |
|      No setup. Stays on this device. |
|  ( ) Google Sheets                   |
|      Script URL, optional token      |
|  ( ) Supabase                        |
|      Project URL, key, email, pass   |
|                                      |
|  [ Connect ]        How to set up >  |
+--------------------------------------+
```

"Change sheet" becomes "Change database". It clears this device's cache and queue, as today, and warns
with the number of unsynced or failed changes that would be lost. It never deletes the database itself.

## Data layer

One interface replaces the 22 write functions in `sheetApi.ts`:

```ts
interface Database {
  needsNetwork: boolean;                       // false for SQLite
  fetchAll(): Promise<Snapshot>;               // all eight collections
  apply(entry: QueueEntry): Promise<void>;     // one add, update or delete
  importBackup(data: Snapshot): Promise<ImportResult>;
}
```

- `useFinanceStore` is rebuilt around one TanStack Query holding the snapshot. The eight copies of
  state, ref and save code collapse into shared generic helpers. The hook keeps its public shape so
  screens barely change.
- `localCache` supplies the initial data, so the app opens instantly.
- The existing tested `syncQueue` stays. Every write goes through it, for every database. With SQLite
  it drains at once, online or not.
- Errors have three kinds. **Refused**: moved to the failed list, as today. **Not delivered** (network,
  disk): stays queued. **Signed out** (Supabase): stays queued and asks the user to sign in again.
- Local storage keys get a new `cashflow:` prefix, so running both apps on `localhost:5173` cannot mix
  their data.

### Ids

The app creates a UUID for each new row, and every database keeps it. Adding an id that already exists
succeeds without a second row, and deleting a missing row succeeds. This makes retries safe, and fixes
these `finance-app` problems in the new app:

- An account created offline gets a different id when synced, so transactions queued against it point
  at an account that does not exist.
- Paid-instalment expenses and savings contributions keep a `local-` id in the sheet. Later deletes skip
  `local-` ids, so the deleted row returns on the next refresh.

### Rules, identical on all three

- An account used by a transaction or transfer cannot be deleted.
- A transfer needs two different accounts and an amount above zero.
- Deleting a debt removes its instalments; the app also queues deletes for their expenses. Deleting a
  saving removes its contributions.
- One row per debt and instalment number; saving again updates it.
- Import skips ids that already exist and reports the added and skipped counts.

SQLite and Supabase enforce these with constraints and triggers. Account references are not foreign
keys, so a backup containing an old dangling account id still restores unchanged.

## SQLite

- Official SQLite WASM in a Web Worker, using the `opfs-sahpool` storage mode. It needs no special
  hosting headers and works from Safari 16.4.
- That mode allows one tab at a time. A Web Lock detects a second tab, which shows "Already open in
  another tab" with a retry button.
- `user_version` tracks the schema version. Tables use the same column names as the TypeScript types.
- On connect the app calls `navigator.storage.persist()`. If the browser declines, the connect screen
  and backup panel say the data may be cleared and recommend a backup.
- The WASM file must be cached on first connect, so the next launch works offline.

## Supabase

- Users bring their own project. They paste `supabase/schema.sql` into its SQL editor and create their
  user in the dashboard. The app has no sign-up form **(my call)**.
- Sign-in is email and password. The Supabase library stores the session; the password is never saved.
- Every table has `user_id` defaulting to the signed-in user, with row-level security for read, insert,
  update and delete. Signed-out requests get nothing.
- The connect screen refuses secret and `service_role` keys, which bypass those rules.
- Loading and importing use two SQL functions running with the caller's permissions. Loading this way
  avoids the API's row limit cutting off long histories; importing is all or nothing.

## Google Sheets

- The new project's `Code.gs` keeps the sheet layout, so an existing sheet works. It changes to keep
  app-created ids, treat repeats as success, and import all eight collections.
- It reports a version. Connecting to an older script is refused with a message to paste in the new one.
- The connect screen gains an optional token field **(my call)**. `finance-app`'s README describes a
  token, but its app has no field for one and never sends it.

## Backup

Backup format version 2 covers all eight collections; version 1 files from `finance-app` still restore.
Moving to another database is: export, change database, restore. SQLite restores work offline.

A version 1 file has no debts, savings or envelopes. To bring those from `finance-app`, connect to the
same Google Sheet with the new script, then export from here.

## Other changes (my call)

- Name: "Cashflow Tracker" instead of "Oeank".
- "Today" uses the device's local date. `finance-app` uses UTC, so before 07:00 in Jakarta it gives
  yesterday.

## Testing

- One shared rule suite runs against all three adapters: SQLite in memory, Sheets through the existing
  `fakeSheets.ts`, and Supabase's real schema on PGlite behind a small fake client.
- Separate PGlite tests check that one user cannot read or change another user's rows.
- Tests for the store: offline add then sync, retry after a lost response, signed-out handling.
- Tests for restoring version 1 and version 2 backups.
- By hand: SQLite on a real iPhone including offline relaunch, a second tab, and a real Supabase project.

Build and test commands are handed to the user to run, not run by Claude.

## Left to the builder

File layout, exact SQL, wording and translations, query keys, and worker message format.
