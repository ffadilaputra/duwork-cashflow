# Cashflow Tracker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inline. The user asked for the plan to be written and then built without a review stop.

**Goal:** `finance-app` rebuilt on TanStack Router and Query, storing data in SQLite, Google Sheets or Supabase, as each user chooses.

**Architecture:** Screens call `useFinanceStore`, which updates one cached snapshot and appends to the existing sync queue. The queue drains into a `Database` adapter. Three adapters implement that interface and pass one shared contract suite.

**Tech Stack:** React 18, Vite 5, TypeScript, TanStack Router 1.171 and Query 5, SQLite WASM 3.55, supabase-js 2, vitest 2, PGlite.

**Spec:** `docs/superpowers/specs/2026-12-22-cashflow-tracker-design.md`

## Global Constraints

- `finance-app` is never modified. `.netlify` is never copied from it.
- Claude does not run build, test or typecheck commands. The user runs them.
- No commits: the folder is not a git repo and none were asked for.
- React 18 and Vite 5 stay. Routes are defined in code.
- Storage keys start with `cashflow:`. Backup format stays `uang-backup`, now version 2.
- Every user-facing string exists in both `en` and `id`.

## Refinements to the spec

- Repeating an add writes the latest values over the row instead of ignoring them. The app owns the id,
  so this is still safe to retry and cannot lose an edit.
- The transfer rule is checked in the adapters when a transfer is added, not by a database constraint.
  A constraint would make one bad row in an old backup block or drop data on restore.
- The service worker pre-caches every built file, so the first relaunch works offline.

## Review Focus

1. Editing a row while its add is still being sent: the edit must reach the database. (Task 4)
2. The Supabase session ends mid-sync: changes stay queued, none are marked failed. (Tasks 3, 4)
3. More than 1,000 transactions on Supabase: all of them load. (Task 3)
4. A sheet still running the old script: refused with a clear message, no writes sent. (Task 2)
5. A refresh finishing just after a change was saved: the change must not vanish from the screen. (Task 4)

## Tasks

### Task 1: Shared model and SQLite

**Files:** create `src/db/types.ts`, `src/db/rows.ts`, `src/db/sqlite/{sqliteStore,worker,client}.ts`; test `tests/db/contract.ts`, `tests/db/sqlite.test.ts`.

**Produces:**
- `Snapshot`, `CollectionKey`, `ImportResult`, form types, `RejectionError`, `SignedOutError`
- `Database { needsNetwork; fetchAll(); apply(entry); importBackup(data); close() }`
- `COLLECTION_OF: Record<SyncEntity, CollectionKey>`, `toRow(key, payload)`, `toPatch(key, payload)`, `normalizeSnapshot(raw)`, `assertAllowed(entry)`
- `runContract(name, open: () => Promise<Database>)`

- [ ] Contract tests: round trip of all eight collections; repeated add keeps one row with the latest values; update of a missing row is a `RejectionError`; delete of a missing row resolves; account in use cannot be deleted; same-account and zero transfers refused; debt and saving deletes cascade to their own children only; instalment upsert on `(debtId, number)` can clear `paidDate`; import adds, skips and keeps ids.
- [ ] Implement `SqliteStore` over the synchronous oo1 `Database`, with `user_version` 1.
- [ ] Worker opens `opfs-sahpool`; client holds Web Lock `cashflow-sqlite` and throws `AlreadyOpenError` if taken.
- [ ] User runs: `pnpm vitest run tests/db/sqlite.test.ts`. Expected: pass.

### Task 2: Google Sheets

**Files:** modify `google-apps-script/Code.gs`, `Code.test.ts`; create `src/db/sheet/sheetDatabase.ts`, `tests/db/sheet.test.ts`; delete `src/api/`.

**Produces:** `createSheetDatabase({ url, token? }): Database`

- [ ] `Code.gs`: `list` returns `version: 2`; adds accept `id` and `createdAt` and overwrite on repeat; missing deletes succeed; import covers eight collections.
- [ ] Tests: contract through `fakeSheets`; token sent on GET and POST; old script (no version) rejects `fetchAll` with the update message; network failure is not a `RejectionError`.
- [ ] User runs: `pnpm vitest run google-apps-script tests/db/sheet.test.ts`. Expected: pass.

### Task 3: Supabase

**Files:** create `supabase/schema.sql`, `src/db/supabase/supabaseDatabase.ts`, `tests/db/fakeSupabase.ts`, `tests/db/supabase.test.ts`.

**Produces:** `createSupabaseDatabase(client): Database`, `signIn(connection, password)`, `isSecretKey(key)`; SQL functions `cashflow_snapshot()` and `cashflow_import(data jsonb)`.

- [ ] Tests: contract on PGlite; user B cannot read, update, delete or overwrite user A's rows; signed-out calls fail; 1,500 rows load; status 401 becomes `SignedOutError`, a 503 becomes a plain error, trigger refusal becomes `RejectionError`; secret and `service_role` keys detected.
- [ ] User runs: `pnpm vitest run tests/db/supabase.test.ts`. Expected: pass.

### Task 4: Store

**Files:** create `src/store/{sync,actions}.ts`, `src/store/store.test.ts`; rewrite `src/hooks/useFinanceStore.ts`, `src/offline/localCache.ts`.

**Produces:** `createActions({ read, write, push })`, `overlay(snapshot, queue)`, `fetchMerged(db, signal)`, `applyEntry(db, entry)`; `useFinanceStore(db)` with the old public shape plus `signedOut`.

- [ ] Tests: an account added offline and used by a transaction keeps one id; edit during an in-flight add reaches the database; unpaying an instalment queues a delete for its expense; deleting a debt queues deletes for linked expenses first; `SignedOutError` leaves the queue intact; a change saved during a fetch survives it.
- [ ] User runs: `pnpm vitest run src/store src/offline`. Expected: pass.

### Task 5: Connection, routes and screens

**Files:** create `src/config/connection.ts`, `src/db/open.ts`, `src/router.tsx`, `src/components/{ConnectScreen,SignInPanel}.tsx`, `src/utils/today.ts`; modify `AppShell`, `App`, `BottomNav`, `SyncStatus`, the forms, translations; delete `LoginScreen`, `config/apiUrl.ts`.

- [ ] Routes `/connect`, `/`, `/accounts`, `/debts`, `/savings`, `/report`; no connection redirects to `/connect`; unknown paths go to `/`.
- [ ] Changing database warns with the count of unsaved changes, then clears cache, queue and query data.
- [ ] Test `todayISO` just after local midnight, and `connection` parsing of damaged storage.

### Task 6: Backup, offline shell, name and docs

**Files:** modify `src/features/backup/*`, `public/sw.js`, `vite.config.ts`, `index.html`, manifest, `README.md`.

- [ ] Tests: version 2 round trip of eight collections; a version 1 file restores with the other five empty; version 3 refused.
- [ ] `vite.config.ts` emits `precache.json`; `sw.js` pre-caches it, with one cache per build.
- [ ] User runs: `pnpm typecheck && pnpm test && pnpm build`. Expected: all pass.
- [ ] By hand: iPhone offline relaunch on SQLite, a second tab, a real Supabase project, an existing sheet.
