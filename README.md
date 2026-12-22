# Cashflow Tracker

Track income, expenses, accounts, debts, savings and envelope budgets. It works offline, and you
choose where your data lives:

| Database | Setup | Several devices | Good to know |
|---|---|---|---|
| **This device (SQLite)** | None | No | Clearing browser data deletes it, so keep backups. One tab at a time. |
| **Google Sheets** | Paste a script into a sheet | Yes | You can read your data as a spreadsheet. |
| **Supabase** | Create a project, run one SQL file | Yes | Private to your sign-in. |

There is no server of ours. The app talks straight to the database you pick, and your account lives
inside that database too: choose it, then register or log in. Each account sees only its own data in
the app. An account in one database does not exist in another.

## Set up a database

### This device (SQLite)

Choose it, press **Connect**, then create an account. It needs a browser from March 2023 or later (Safari 16.4+), and does
not work in most private windows.

### Google Sheets

1. Create a Google Sheet, then open **Extensions > Apps Script**.
2. Replace everything there with `google-apps-script/Code.gs`.
3. **Deploy > New deployment > Web app**. Execute as **Me**, access **Anyone**.
4. Copy the URL ending in `/exec` into the app.

Anyone who has that URL can register an account, and anyone who can open the spreadsheet sees every
account's data. The first account to register gets the existing tabs, so register yours before sharing
the URL. Later accounts get tabs of their own. To require a token as well, add a script property
named `OWNER_TOKEN` under **Project Settings > Script Properties**, and enter the same value in the app.

**Coming from finance-app?** Your existing sheet works: paste in the new `Code.gs`, then use
**Deploy > New deployment** and connect this app to the new URL. finance-app cannot log in, so leave it
on its old deployment, and archive that one when you stop using it: it still needs no password.

**Forgotten password?** Clear that person's `passwordHash` cell in the **Users** tab. They then choose
**Create an account** with the same email, and get their data back.

### Supabase

1. Create a project, open the **SQL Editor**, paste in `supabase/schema.sql` and run it.
2. Under **Authentication > URL Configuration**, set the Site URL to this app's address, and add its
   `/login` and `/reset-password` pages to the redirect URLs. Emails need this.
3. Enter the project URL, the **publishable** (or `anon`) key in the app, then
   create an account. If only you will use the project, turn off new sign-ups afterwards.

Never use a secret or `service_role` key: it bypasses the rules that keep each user's data private.
The connect screen refuses them.

**Skip the connect screen:** set `VITE_SUPABASE_URL` and `VITE_SUPABASE_KEY` (publishable key only, it
ends up in the public files) in `.env`, or in your host's build variables, then rebuild. New browsers
go straight to login. A browser that already chose a database keeps it until **Change database**.

**Public report links** need those two variables and the current `schema.sql` (run it again if you set
up earlier). **Report > Create public link** publishes one period's totals, chart and category names to
anyone with the link. Transactions, notes and account names stay private.

## Move to another database

1. Open **⋯ > Backup & restore** and download a backup.
2. **⋯ > Change database**, and connect the new one.
3. Restore the backup there. Rows already present are skipped, so repeating it is safe.

Changing database never deletes the old one. Version 1 backups from finance-app restore too, but they
hold only transactions, accounts and transfers. To bring over everything, connect to the same sheet.

### Sheet format

The script creates a tab named **Transactions** with these columns (row 1 = header):

| Column    | Format                           |
|-----------|----------------------------------|
| `id`      | UUID (auto-generated)            |
| `type`    | "income" or "expense"            |
| `amount`  | Number (in IDR)                  |
| `category`| Text (preset or custom)          |
| `date`    | Date in `YYYY-MM-DD` format      |
| `note`    | Text (optional)                  |
| `createdAt`| ISO timestamp (auto-generated)  |
| `accountId`| Id from the Accounts tab (optional; blank = unassigned) |

Seven more tabs are created automatically the first time you need them:

**Accounts** — `id`, `name`, `ownerName`, `icon`, `createdAt`
**Transfers** — `id`, `fromAccountId`, `toAccountId`, `amount`, `date`, `note`, `createdAt`
**Debts** — `id`, `name`, `totalAmount`, `instalmentCount`, `firstDueDate`, `note`, `createdAt`
**DebtInstalments** — `id`, `debtId`, `number`, `amount`, `dueDate`, `paidDate`, `transactionId`, `createdAt`
**Savings** — `id`, `name`, `icon`, `targetAmount`, `note`, `createdAt`
**SavingContributions** — `id`, `savingId`, `amount`, `date`, `note`, `createdAt`
**Allocations** — `id`, `name`, `icon`, `amount`, `cadence`, `intervalDays`, `categories`, `startDate`, `openingBalance`, `note`, `createdAt`

`DebtInstalments` is sparse: a row appears only for an instalment you have edited or paid, so a
24-month debt starts with no rows at all. The rest of the schedule is computed from the header.

`Allocations` holds envelope budgets. `cadence` is one of `daily`, `weekly`, `monthly` or `days`;
`intervalDays` applies only to `days`. `categories` is a JSON array of the categories the envelope
claims, though a comma-separated list is read too if you edit the cell by hand. `startDate` and
`openingBalance` together carry the rollover: editing an envelope's amount, cadence or categories
rebases them to today rather than retroactively rewriting past periods, so those two cells change on
their own and are not worth editing directly.

The Apps Script handles all of this automatically—just create the sheet and deploy the code. It also
adds any column a newer version needs, so upgrading is a matter of pasting in the new `Code.gs` and
redeploying; your existing rows are left alone.

## Development

```bash
pnpm install
pnpm dev         # http://localhost:5173
pnpm typecheck
pnpm test
pnpm build
pnpm preview     # needed to try offline use; the dev server has no service worker
```

### How it fits together

- `src/db/` has one adapter per database behind the `Database` interface in `types.ts`. All three run
  the same rules in `tests/db/contract.ts`. Supabase is tested against its real schema on PGlite.
- `src/store/financeStore.ts` shows each change at once, queues it, then sends it.
- `src/hooks/useFinanceStore.ts` connects that to TanStack Query; `src/router.tsx` holds the routes.

## Deployment

`netlify.toml` is ready for Netlify. **Create a new site for this project**; it is separate from
finance-app.

`wrangler.jsonc` is ready for Cloudflare Workers Builds: build command `pnpm run build`, deploy command
`npx wrangler deploy`. Set the `VITE_*` values as **build** variables there.

On another host, keep three things:

- Every path rewrites to `/index.html` with status 200.
- `sw.js` is never cached.
- The site is served over HTTPS, which SQLite storage and offline use both require.

## License

No licence is granted. This repository is published for personal use, and carries no `LICENSE` file;
all rights are reserved by the author. If you want to reuse any of it, ask first.
