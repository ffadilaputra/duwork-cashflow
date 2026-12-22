/**
 * Cashflow Tracker — Google Apps Script API
 * -----------------------------------------
 * Paste into Extensions > Apps Script on your Google Sheet, then
 * Deploy > New deployment > Web app (Execute as: Me, Access: Anyone).
 *
 * Sheet tab name: "Transactions". Columns (row 1 = header):
 *   id | type | amount | category | date | note | createdAt
 *
 * SECURITY: reading or changing data needs an account, but anyone who has the
 * Web App URL can register one. To limit that, set a token: Project Settings >
 * Script Properties > OWNER_TOKEN = <random>. Every action then requires it too.
 * Anyone who can open the spreadsheet itself sees every account's data.
 */

// The app refuses to connect to a script older than the version it needs.
var API_VERSION = 3;

var SHEET_NAME = 'Transactions';
var HEADERS = ['id', 'type', 'amount', 'category', 'date', 'note', 'createdAt', 'accountId'];

// Tabs are created only once there are rows to put in them.
var ACCOUNTS_SHEET = 'Accounts';
var ACCOUNT_HEADERS = ['id', 'name', 'ownerName', 'icon', 'createdAt'];
var TRANSFERS_SHEET = 'Transfers';
var TRANSFER_HEADERS = ['id', 'fromAccountId', 'toAccountId', 'amount', 'date', 'note', 'createdAt'];
var DEBTS_SHEET = 'Debts';
var DEBT_HEADERS = ['id', 'name', 'totalAmount', 'instalmentCount', 'firstDueDate', 'note', 'createdAt'];
// Sparse: a row exists only for an instalment that has been edited or paid.
var INSTALMENTS_SHEET = 'DebtInstalments';
var INSTALMENT_HEADERS = [
  'id', 'debtId', 'number', 'amount', 'dueDate', 'paidDate', 'transactionId', 'createdAt'
];
var SAVINGS_SHEET = 'Savings';
var SAVING_HEADERS = ['id', 'name', 'icon', 'targetAmount', 'note', 'createdAt'];
// Not sparse, unlike DebtInstalments: every contribution is a distinct event.
var CONTRIBUTIONS_SHEET = 'SavingContributions';
var CONTRIBUTION_HEADERS = ['id', 'savingId', 'amount', 'date', 'note', 'createdAt'];
// Envelope budgets. One row per envelope forever: the refill is a rule, so no
// per-period funding rows are ever written.
var ALLOCATIONS_SHEET = 'Allocations';
var ALLOCATION_HEADERS = [
  'id', 'name', 'icon', 'amount', 'cadence', 'intervalDays',
  'categories', 'startDate', 'openingBalance', 'note', 'createdAt'
];

// Everyone who registers. The first account owns the plain tabs, so a sheet from
// before accounts existed keeps its data; each later one gets tabs of its own.
var USERS_SHEET = 'Users';
var USER_HEADERS = ['id', 'email', 'passwordHash', 'tabs', 'createdAt'];

// Set from the login on every request; added to the name of each tab used.
var tabSuffix = '';

function findTab(name) {
  return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name + tabSuffix);
}

function getSheetFor(name, headers) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = findTab(name);
  if (!sheet) sheet = ss.insertSheet(name + tabSuffix);
  ensureHeaders(sheet, headers);
  return sheet;
}

function getSheet() {
  return getSheetFor(SHEET_NAME, HEADERS);
}

/**
 * Guarantees row 1 is the header row, on every request rather than only when
 * this script creates the tab. A tab the user made by hand (which the setup
 * instructions ask for) reaches here with no header at all, and everything
 * below assumes there is one: getAll slices row 1 off, and findRowIndexById
 * starts scanning at row 2. Without a header the first transaction is written
 * into row 1, where it can never be listed, updated or deleted - the row is
 * visible in the sheet but invisible to the API.
 *
 * When row 1 already holds a transaction (a sheet damaged by an earlier
 * version of this script), inserting the header above it moves that row to 2
 * and brings it back into reach instead of discarding it.
 */
function ensureHeaders(sheet, headers) {
  if (sheet.getMaxColumns() < headers.length) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    return;
  }

  var first = sheet.getRange(1, 1, 1, headers.length).getValues()[0];

  // No header at all: the first transaction was written into row 1, where
  // getAll sliced it away and findRowIndexById never scanned it. Insert the
  // header above so that row moves to 2 and comes back into reach.
  if (String(first[0]).trim().toLowerCase() !== 'id') {
    sheet.insertRowBefore(1);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    return;
  }

  // Header present but short - a sheet written by an older version of this
  // script, before a column was added. Fill in only the cells that differ, so
  // a live sheet gains the new column without any data row being touched.
  var missing = false;
  for (var i = 0; i < headers.length; i++) {
    if (String(first[i]).trim() !== headers[i]) {
      missing = true;
      break;
    }
  }
  if (missing) sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
}

function ownerToken() {
  return PropertiesService.getScriptProperties().getProperty('OWNER_TOKEN') || '';
}
function isOwner(provided) {
  var expected = ownerToken();
  return expected === '' || provided === expected;
}

/** The app sends a key made from the password; the sheet holds only its hash. */
function hashKey(key) {
  // The prefix keeps Sheets from reading a leading + as a formula.
  return 'sha256:' + Utilities.base64Encode(
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(key))
  );
}

function findUser(sheet, email) {
  var values = sheet.getDataRange().getValues();
  for (var i = 1; i < values.length; i++) {
    if (String(values[i][1]) === email) return { rowIndex: i + 1, row: values[i] };
  }
  return null;
}

/** The user's row, or null when the email or password is wrong. */
function userFor(login) {
  if (!login || !login.email || !login.key) return null;
  var user = findUser(getSheetFor(USERS_SHEET, USER_HEADERS), String(login.email));
  return user && String(user.row[2]) === hashKey(login.key) ? user.row : null;
}

function register(login) {
  if (!login || !login.email || !login.key) return { success: false, error: 'WRONG_LOGIN' };
  // Two people registering at once must not both become the first account.
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sheet = getSheetFor(USERS_SHEET, USER_HEADERS);
    var email = String(login.email);
    var user = findUser(sheet, email);
    // Also stops an "email" that Sheets would run as a formula.
    if (!/^[a-z0-9][^\s@]*@[^\s@]+$/.test(email)) return { success: false, error: 'Invalid email' };
    if (user && String(user.row[2]) !== '') return { success: false, error: 'EMAIL_TAKEN' };
    if (user) {
      // The sheet's owner cleared the hash so this person can pick a new password.
      user.row[2] = hashKey(login.key);
      sheet.getRange(user.rowIndex, 1, 1, USER_HEADERS.length).setValues([user.row.slice(0, USER_HEADERS.length)]);
      return { success: true, data: { id: String(user.row[0]) } };
    }
    var id = Utilities.getUuid();
    var tabs = sheet.getLastRow() === 1 ? '' : id;
    sheet.appendRow([id, email, hashKey(login.key), tabs, new Date().toISOString()]);
    SpreadsheetApp.flush();
    return { success: true, data: { id: id } };
  } finally {
    lock.releaseLock();
  }
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function normType(v) { return String(v) === 'income' ? 'income' : 'expense'; }
function normAmount(v) { var n = Number(v); return isNaN(n) ? 0 : Math.round(n); }
function normDate(v) {
  if (v instanceof Date) {
    // Sheets may auto-parse a yyyy-mm-dd cell into a Date; render back to ISO date.
    var y = v.getFullYear(), m = ('0' + (v.getMonth() + 1)).slice(-2), d = ('0' + v.getDate()).slice(-2);
    return y + '-' + m + '-' + d;
  }
  return String(v).slice(0, 10);
}

function rowToObject(row) {
  return {
    id: String(row[0]),
    type: normType(row[1]),
    amount: normAmount(row[2]),
    category: String(row[3]),
    date: normDate(row[4]),
    note: String(row[5]),
    createdAt: String(row[6]),
    // Appended after createdAt, so rows written before accounts existed are
    // simply short here and read as unassigned.
    accountId: String(row[7] == null ? '' : row[7])
  };
}

function accountRowToObject(row) {
  return {
    id: String(row[0]),
    name: String(row[1]),
    ownerName: String(row[2] == null ? '' : row[2]),
    icon: String(row[3] == null ? '' : row[3]),
    createdAt: String(row[4] == null ? '' : row[4])
  };
}

function transferRowToObject(row) {
  return {
    id: String(row[0]),
    fromAccountId: String(row[1]),
    toAccountId: String(row[2]),
    amount: normAmount(row[3]),
    date: normDate(row[4]),
    note: String(row[5] == null ? '' : row[5]),
    createdAt: String(row[6] == null ? '' : row[6])
  };
}

function getAll(sheet) {
  var values = sheet.getDataRange().getValues();
  return values.slice(1).filter(function (r) { return r[0] !== ''; }).map(rowToObject);
}

/**
 * Reads a tab without creating it. A user who never opens the accounts screen
 * should not grow empty Accounts and Transfers tabs just by loading the app.
 */
function readTab(name, headers, mapper) {
  var sheet = findTab(name);
  if (!sheet) return [];
  ensureHeaders(sheet, headers);
  var values = sheet.getDataRange().getValues();
  return values.slice(1).filter(function (r) { return r[0] !== ''; }).map(mapper);
}

function listAll() {
  return {
    transactions: getAll(getSheet()),
    accounts: readTab(ACCOUNTS_SHEET, ACCOUNT_HEADERS, accountRowToObject),
    transfers: readTab(TRANSFERS_SHEET, TRANSFER_HEADERS, transferRowToObject),
    debts: readTab(DEBTS_SHEET, DEBT_HEADERS, debtRowToObject),
    debtInstalments: readTab(INSTALMENTS_SHEET, INSTALMENT_HEADERS, instalmentRowToObject),
    savings: readTab(SAVINGS_SHEET, SAVING_HEADERS, savingRowToObject),
    savingContributions: readTab(CONTRIBUTIONS_SHEET, CONTRIBUTION_HEADERS, contributionRowToObject),
    allocations: readTab(ALLOCATIONS_SHEET, ALLOCATION_HEADERS, allocationRowToObject)
  };
}

/**
 * Adds a row, or writes over the one with the same id. The app chooses ids and
 * repeats a request whose response was lost, so a repeat must not add a second
 * row, and must keep any edit made in between.
 */
function putRow(sheet, headers, row) {
  var rowIndex = findRowIndexById(sheet, row[0]);
  if (rowIndex === -1) sheet.appendRow(row);
  else sheet.getRange(rowIndex, 1, 1, headers.length).setValues([row]);
}

function newId(data) {
  return data.id ? String(data.id) : Utilities.getUuid();
}

function addAccount(data) {
  var sheet = getSheetFor(ACCOUNTS_SHEET, ACCOUNT_HEADERS);
  var row = [
    newId(data),
    data.name || '',
    data.ownerName || '',
    data.icon || '',
    data.createdAt || new Date().toISOString()
  ];
  putRow(sheet, ACCOUNT_HEADERS, row);
  return { success: true, data: accountRowToObject(row) };
}

function updateAccount(data) {
  var sheet = getSheetFor(ACCOUNTS_SHEET, ACCOUNT_HEADERS);
  var rowIndex = findRowIndexById(sheet, data.id);
  if (rowIndex === -1) return { success: false, error: 'Account not found' };
  var existing = sheet.getRange(rowIndex, 1, 1, ACCOUNT_HEADERS.length).getValues()[0];
  var updated = [
    existing[0],
    data.name != null ? data.name : existing[1],
    data.ownerName != null ? data.ownerName : existing[2],
    data.icon != null ? data.icon : existing[3],
    existing[4]
  ];
  sheet.getRange(rowIndex, 1, 1, ACCOUNT_HEADERS.length).setValues([updated]);
  return { success: true, data: accountRowToObject(updated) };
}

/** How many rows still point at this account, across both referencing tabs. */
function countAccountUses(id) {
  var uses = 0;
  var txns = getAll(getSheet());
  for (var i = 0; i < txns.length; i++) {
    if (txns[i].accountId === String(id)) uses++;
  }
  var transfers = readTab(TRANSFERS_SHEET, TRANSFER_HEADERS, transferRowToObject);
  for (var j = 0; j < transfers.length; j++) {
    if (transfers[j].fromAccountId === String(id) || transfers[j].toAccountId === String(id)) uses++;
  }
  return uses;
}

function addTransfer(data) {
  var from = String(data.fromAccountId || '');
  var to = String(data.toAccountId || '');
  if (from === '' || to === '') return { success: false, error: 'Both accounts are required' };
  // A transfer to itself nets to zero on both ends - it would record activity
  // that changes nothing, so it is refused rather than stored.
  if (from === to) return { success: false, error: 'Cannot transfer to the same account' };
  if (normAmount(data.amount) <= 0) return { success: false, error: 'Amount must be greater than zero' };

  var sheet = getSheetFor(TRANSFERS_SHEET, TRANSFER_HEADERS);
  var row = [
    newId(data),
    from,
    to,
    normAmount(data.amount),
    normDate(data.date || new Date()),
    data.note || '',
    data.createdAt || new Date().toISOString()
  ];
  putRow(sheet, TRANSFER_HEADERS, row);
  return { success: true, data: transferRowToObject(row) };
}

function deleteTransfer(id) {
  var sheet = getSheetFor(TRANSFERS_SHEET, TRANSFER_HEADERS);
  var rowIndex = findRowIndexById(sheet, id);
  if (rowIndex === -1) return { success: true }; // already gone
  sheet.deleteRow(rowIndex);
  return { success: true };
}

function deleteAccount(id) {
  var sheet = getSheetFor(ACCOUNTS_SHEET, ACCOUNT_HEADERS);
  var rowIndex = findRowIndexById(sheet, id);
  if (rowIndex === -1) return { success: true }; // already gone

  // Refuse rather than silently unassigning: quietly rewriting financial
  // records is worse than making the user reassign them first.
  var uses = countAccountUses(id);
  if (uses > 0) {
    return { success: false, error: 'Account still in use', data: { uses: uses } };
  }

  sheet.deleteRow(rowIndex);
  return { success: true };
}

function findRowIndexById(sheet, id) {
  var values = sheet.getDataRange().getValues();
  for (var i = 1; i < values.length; i++) {
    if (String(values[i][0]) === String(id)) return i + 1;
  }
  return -1;
}

function addTransaction(sheet, data) {
  var id = newId(data);
  var row = [
    id,
    normType(data.type),
    normAmount(data.amount),
    data.category || '',
    normDate(data.date || new Date()),
    data.note || '',
    data.createdAt || new Date().toISOString(),
    data.accountId || ''
  ];
  putRow(sheet, HEADERS, row);
  return { success: true, data: rowToObject(row) };
}

function updateTransaction(sheet, data) {
  var rowIndex = findRowIndexById(sheet, data.id);
  if (rowIndex === -1) return { success: false, error: 'Transaction not found' };
  var existing = sheet.getRange(rowIndex, 1, 1, HEADERS.length).getValues()[0];
  var updated = [
    existing[0],
    data.type != null ? normType(data.type) : existing[1],
    data.amount != null ? normAmount(data.amount) : existing[2],
    data.category != null ? data.category : existing[3],
    data.date != null ? normDate(data.date) : existing[4],
    data.note != null ? data.note : existing[5],
    existing[6],
    data.accountId != null ? data.accountId : existing[7]
  ];
  sheet.getRange(rowIndex, 1, 1, HEADERS.length).setValues([updated]);
  return { success: true, data: rowToObject(updated) };
}

function deleteTransaction(sheet, id) {
  var rowIndex = findRowIndexById(sheet, id);
  if (rowIndex === -1) return { success: true }; // already gone
  sheet.deleteRow(rowIndex);
  return { success: true };
}

/**
 * Merge by id: rows whose id is already in the tab are skipped, the rest are
 * appended keeping the id they arrive with. Preserving ids is the whole point -
 * the add action mints a fresh UUID, so importing through it would renumber
 * every row and re-importing the same file would duplicate instead of skip.
 *
 * All new rows go in one setValues rather than a call per row; a restore can
 * carry thousands and Apps Script charges per call, not per cell.
 */
function importRows(sheet, headers, rows, toRow, keyOf) {
  var seen = {};
  var values = sheet.getDataRange().getValues();
  for (var i = 1; i < values.length; i++) {
    seen[String(values[i][0])] = true;
    if (keyOf) seen[keyOf(values[i])] = true;
  }

  var pending = [];
  var skipped = 0;
  for (var j = 0; j < rows.length; j++) {
    var id = String((rows[j] && rows[j].id) || '');
    if (id === '' || seen[id]) {
      skipped++;
      continue;
    }
    var row = toRow(rows[j], id);
    if (keyOf && seen[keyOf(row)]) {
      skipped++;
      continue;
    }
    seen[id] = true;
    if (keyOf) seen[keyOf(row)] = true;
    pending.push(row);
  }

  if (pending.length > 0) {
    sheet.getRange(sheet.getLastRow() + 1, 1, pending.length, headers.length).setValues(pending);
  }
  return { added: pending.length, skipped: skipped };
}

function transactionToRow(d, id) {
  return [
    id,
    normType(d.type),
    normAmount(d.amount),
    d.category || '',
    normDate(d.date || new Date()),
    d.note || '',
    d.createdAt || new Date().toISOString(),
    d.accountId || ''
  ];
}

function accountToRow(d, id) {
  return [id, d.name || '', d.ownerName || '', d.icon || '', d.createdAt || new Date().toISOString()];
}

function transferToRow(d, id) {
  return [
    id,
    d.fromAccountId || '',
    d.toAccountId || '',
    normAmount(d.amount),
    normDate(d.date || new Date()),
    d.note || '',
    d.createdAt || new Date().toISOString()
  ];
}

function debtToRow(d, id) {
  return [
    id,
    d.name || '',
    normAmount(d.totalAmount),
    normAmount(d.instalmentCount),
    normDate(d.firstDueDate || new Date()),
    d.note || '',
    d.createdAt || new Date().toISOString()
  ];
}

function importedInstalmentToRow(d, id) {
  return instalmentToRow(d, id, d.createdAt || new Date().toISOString());
}

/** A debt has one row per instalment number, whatever id each copy carries. */
function instalmentKey(row) {
  return 'instalment:' + row[1] + ':' + normAmount(row[2]);
}

function savingToRow(d, id) {
  return [
    id,
    d.name || '',
    d.icon || '',
    normAmount(d.targetAmount),
    d.note || '',
    d.createdAt || new Date().toISOString()
  ];
}

function contributionToRow(d, id) {
  return [
    id,
    d.savingId || '',
    normAmount(d.amount),
    normDate(d.date || new Date()),
    d.note || '',
    d.createdAt || new Date().toISOString()
  ];
}

function allocationToRow(d, id) {
  return [
    id,
    d.name || '',
    d.icon || '',
    normAmount(d.amount),
    d.cadence || 'daily',
    normAmount(d.intervalDays) >= 1 ? normAmount(d.intervalDays) : 1,
    categoriesToCell(d.categories),
    normDate(d.startDate || new Date()),
    normAmount(d.openingBalance),
    d.note || '',
    d.createdAt || new Date().toISOString()
  ];
}

/** Empty collections never touch their tab, so unused ones are never created. */
function importInto(name, headers, rows, toRow, keyOf) {
  if (!rows || rows.length === 0) return { added: 0, skipped: 0 };
  return importRows(getSheetFor(name, headers), headers, rows, toRow, keyOf);
}

function importData(data) {
  return {
    success: true,
    data: {
      transactions: importInto(SHEET_NAME, HEADERS, data.transactions, transactionToRow),
      accounts: importInto(ACCOUNTS_SHEET, ACCOUNT_HEADERS, data.accounts, accountToRow),
      transfers: importInto(TRANSFERS_SHEET, TRANSFER_HEADERS, data.transfers, transferToRow),
      debts: importInto(DEBTS_SHEET, DEBT_HEADERS, data.debts, debtToRow),
      debtInstalments: importInto(
        INSTALMENTS_SHEET, INSTALMENT_HEADERS, data.debtInstalments, importedInstalmentToRow, instalmentKey
      ),
      savings: importInto(SAVINGS_SHEET, SAVING_HEADERS, data.savings, savingToRow),
      savingContributions: importInto(
        CONTRIBUTIONS_SHEET, CONTRIBUTION_HEADERS, data.savingContributions, contributionToRow
      ),
      allocations: importInto(ALLOCATIONS_SHEET, ALLOCATION_HEADERS, data.allocations, allocationToRow)
    }
  };
}

function debtRowToObject(row) {
  return {
    id: String(row[0]),
    name: String(row[1]),
    totalAmount: normAmount(row[2]),
    instalmentCount: normAmount(row[3]),
    firstDueDate: normDate(row[4]),
    note: String(row[5] == null ? '' : row[5]),
    createdAt: String(row[6] == null ? '' : row[6])
  };
}

function instalmentRowToObject(row) {
  return {
    id: String(row[0]),
    debtId: String(row[1]),
    number: normAmount(row[2]),
    // Blank means "not overridden", which is not the same as zero.
    amount: row[3] === '' || row[3] == null ? null : normAmount(row[3]),
    dueDate: row[4] === '' || row[4] == null ? '' : normDate(row[4]),
    paidDate: row[5] === '' || row[5] == null ? '' : normDate(row[5]),
    transactionId: String(row[6] == null ? '' : row[6]),
    createdAt: String(row[7] == null ? '' : row[7])
  };
}

function addDebt(data) {
  var sheet = getSheetFor(DEBTS_SHEET, DEBT_HEADERS);
  var row = [
    newId(data),
    data.name || '',
    normAmount(data.totalAmount),
    normAmount(data.instalmentCount),
    normDate(data.firstDueDate || new Date()),
    data.note || '',
    data.createdAt || new Date().toISOString()
  ];
  putRow(sheet, DEBT_HEADERS, row);
  return { success: true, data: debtRowToObject(row) };
}

function updateDebt(data) {
  var sheet = getSheetFor(DEBTS_SHEET, DEBT_HEADERS);
  var rowIndex = findRowIndexById(sheet, data.id);
  if (rowIndex === -1) return { success: false, error: 'Debt not found' };
  var existing = sheet.getRange(rowIndex, 1, 1, DEBT_HEADERS.length).getValues()[0];
  var updated = [
    existing[0],
    data.name != null ? data.name : existing[1],
    data.totalAmount != null ? normAmount(data.totalAmount) : existing[2],
    data.instalmentCount != null ? normAmount(data.instalmentCount) : existing[3],
    data.firstDueDate != null ? normDate(data.firstDueDate) : existing[4],
    data.note != null ? data.note : existing[5],
    existing[6]
  ];
  sheet.getRange(rowIndex, 1, 1, DEBT_HEADERS.length).setValues([updated]);
  return { success: true, data: debtRowToObject(updated) };
}

function deleteDebt(id) {
  var sheet = getSheetFor(DEBTS_SHEET, DEBT_HEADERS);
  var rowIndex = findRowIndexById(sheet, id);
  if (rowIndex === -1) return { success: true }; // already gone

  // The expenses those payments created are removed by the client, which
  // queues a delete per linked transaction before this one so the cascade
  // still works with no connection. This function owns the debt and its
  // instalment rows only; doing the transactions here as well would delete
  // them twice and leave the second attempt refused.
  var sheetI = findTab(INSTALMENTS_SHEET);
  if (sheetI) {
    var values = sheetI.getDataRange().getValues();
    for (var r = values.length - 1; r >= 1; r--) {
      if (String(values[r][1]) === String(id)) sheetI.deleteRow(r + 1);
    }
  }

  sheet.deleteRow(rowIndex);
  return { success: true };
}

function instalmentToRow(data, id, createdAt) {
  return [
    id,
    data.debtId || '',
    normAmount(data.number),
    data.amount == null || data.amount === '' ? '' : normAmount(data.amount),
    data.dueDate ? normDate(data.dueDate) : '',
    data.paidDate ? normDate(data.paidDate) : '',
    data.transactionId || '',
    createdAt
  ];
}

/** One row per instalment that deviates, so this upserts on (debtId, number). */
function saveInstalment(data) {
  var sheet = getSheetFor(INSTALMENTS_SHEET, INSTALMENT_HEADERS);
  var values = sheet.getDataRange().getValues();
  for (var i = 1; i < values.length; i++) {
    if (String(values[i][1]) === String(data.debtId) && normAmount(values[i][2]) === normAmount(data.number)) {
      var row = instalmentToRow(data, String(values[i][0]), String(values[i][7]));
      sheet.getRange(i + 1, 1, 1, INSTALMENT_HEADERS.length).setValues([row]);
      return { success: true, data: instalmentRowToObject(row) };
    }
  }
  var fresh = instalmentToRow(data, newId(data), data.createdAt || new Date().toISOString());
  sheet.appendRow(fresh);
  return { success: true, data: instalmentRowToObject(fresh) };
}

function deleteInstalment(id) {
  var sheet = getSheetFor(INSTALMENTS_SHEET, INSTALMENT_HEADERS);
  var rowIndex = findRowIndexById(sheet, id);
  if (rowIndex === -1) return { success: true }; // already gone
  sheet.deleteRow(rowIndex);
  return { success: true };
}

function savingRowToObject(row) {
  return {
    id: String(row[0]),
    name: String(row[1]),
    icon: String(row[2] == null ? '' : row[2]),
    targetAmount: normAmount(row[3]),
    note: String(row[4] == null ? '' : row[4]),
    createdAt: String(row[5] == null ? '' : row[5])
  };
}

function contributionRowToObject(row) {
  return {
    id: String(row[0]),
    savingId: String(row[1]),
    amount: normAmount(row[2]),
    date: normDate(row[3]),
    note: String(row[4] == null ? '' : row[4]),
    createdAt: String(row[5] == null ? '' : row[5])
  };
}

function addSaving(data) {
  var sheet = getSheetFor(SAVINGS_SHEET, SAVING_HEADERS);
  var row = [
    newId(data),
    data.name || '',
    data.icon || '',
    normAmount(data.targetAmount),
    data.note || '',
    data.createdAt || new Date().toISOString()
  ];
  putRow(sheet, SAVING_HEADERS, row);
  return { success: true, data: savingRowToObject(row) };
}

function updateSaving(data) {
  var sheet = getSheetFor(SAVINGS_SHEET, SAVING_HEADERS);
  var rowIndex = findRowIndexById(sheet, data.id);
  if (rowIndex === -1) return { success: false, error: 'Saving not found' };
  var existing = sheet.getRange(rowIndex, 1, 1, SAVING_HEADERS.length).getValues()[0];
  var updated = [
    existing[0],
    data.name != null ? data.name : existing[1],
    data.icon != null ? data.icon : existing[2],
    data.targetAmount != null ? normAmount(data.targetAmount) : existing[3],
    data.note != null ? data.note : existing[4],
    existing[5]
  ];
  sheet.getRange(rowIndex, 1, 1, SAVING_HEADERS.length).setValues([updated]);
  return { success: true, data: savingRowToObject(updated) };
}

/**
 * Deletes the goal and its contributions together. Unlike a debt, whose
 * payments are real expenses in the ledger, a contribution is only an earmark
 * that nothing else references - so there is no record left behind to orphan.
 */
function deleteSaving(id) {
  var sheet = getSheetFor(SAVINGS_SHEET, SAVING_HEADERS);
  var rowIndex = findRowIndexById(sheet, id);
  if (rowIndex === -1) return { success: true }; // already gone

  var contributions = findTab(CONTRIBUTIONS_SHEET);
  if (contributions) {
    var values = contributions.getDataRange().getValues();
    for (var r = values.length - 1; r >= 1; r--) {
      if (String(values[r][1]) === String(id)) contributions.deleteRow(r + 1);
    }
  }

  sheet.deleteRow(rowIndex);
  return { success: true };
}

function addContribution(data) {
  var sheet = getSheetFor(CONTRIBUTIONS_SHEET, CONTRIBUTION_HEADERS);
  var row = [
    newId(data),
    data.savingId || '',
    normAmount(data.amount),
    normDate(data.date || new Date()),
    data.note || '',
    data.createdAt || new Date().toISOString()
  ];
  putRow(sheet, CONTRIBUTION_HEADERS, row);
  return { success: true, data: contributionRowToObject(row) };
}

function deleteContribution(id) {
  var sheet = getSheetFor(CONTRIBUTIONS_SHEET, CONTRIBUTION_HEADERS);
  var rowIndex = findRowIndexById(sheet, id);
  if (rowIndex === -1) return { success: true }; // already gone
  sheet.deleteRow(rowIndex);
  return { success: true };
}

/**
 * `categories` is one cell holding a list. We write a JSON array; a user
 * editing the sheet by hand would type "Food, Groceries". Both are read, so a
 * hand-edited cell cannot silently unclaim every category.
 */
function parseCategoriesCell(cell) {
  var text = String(cell == null ? '' : cell).replace(/^\s+|\s+$/g, '');
  if (text === '') return [];

  if (text.charAt(0) === '[') {
    try {
      var parsed = JSON.parse(text);
      if (Object.prototype.toString.call(parsed) === '[object Array]') {
        return trimmedList(parsed);
      }
    } catch (err) {
      // Not valid JSON after all - fall through to the comma split.
    }
  }

  return trimmedList(text.split(','));
}

function trimmedList(items) {
  var out = [];
  for (var i = 0; i < items.length; i++) {
    var value = String(items[i]).replace(/^\s+|\s+$/g, '');
    if (value !== '') out.push(value);
  }
  return out;
}

function categoriesToCell(value) {
  if (Object.prototype.toString.call(value) === '[object Array]') {
    return JSON.stringify(trimmedList(value));
  }
  return JSON.stringify(parseCategoriesCell(value));
}

function allocationRowToObject(row) {
  var interval = normAmount(row[5]);
  return {
    id: String(row[0]),
    name: String(row[1]),
    icon: String(row[2] == null ? '' : row[2]),
    amount: normAmount(row[3]),
    cadence: String(row[4] || 'daily'),
    intervalDays: interval >= 1 ? interval : 1,
    categories: parseCategoriesCell(row[6]),
    startDate: normDate(row[7]),
    // normAmount keeps negatives: a rebase on an overspent envelope writes one.
    openingBalance: normAmount(row[8]),
    note: String(row[9] == null ? '' : row[9]),
    createdAt: String(row[10] == null ? '' : row[10])
  };
}

function addAllocation(data) {
  var sheet = getSheetFor(ALLOCATIONS_SHEET, ALLOCATION_HEADERS);
  var row = [
    newId(data),
    data.name || '',
    data.icon || '',
    normAmount(data.amount),
    data.cadence || 'daily',
    normAmount(data.intervalDays) >= 1 ? normAmount(data.intervalDays) : 1,
    categoriesToCell(data.categories),
    normDate(data.startDate || new Date()),
    normAmount(data.openingBalance),
    data.note || '',
    data.createdAt || new Date().toISOString()
  ];
  putRow(sheet, ALLOCATION_HEADERS, row);
  return { success: true, data: allocationRowToObject(row) };
}

function updateAllocation(data) {
  var sheet = getSheetFor(ALLOCATIONS_SHEET, ALLOCATION_HEADERS);
  var rowIndex = findRowIndexById(sheet, data.id);
  if (rowIndex === -1) return { success: false, error: 'Allocation not found' };
  var existing = sheet.getRange(rowIndex, 1, 1, ALLOCATION_HEADERS.length).getValues()[0];
  var updated = [
    existing[0],
    data.name != null ? data.name : existing[1],
    data.icon != null ? data.icon : existing[2],
    data.amount != null ? normAmount(data.amount) : existing[3],
    data.cadence != null ? data.cadence : existing[4],
    data.intervalDays != null ? normAmount(data.intervalDays) : existing[5],
    data.categories != null ? categoriesToCell(data.categories) : existing[6],
    data.startDate != null ? normDate(data.startDate) : existing[7],
    data.openingBalance != null ? normAmount(data.openingBalance) : existing[8],
    data.note != null ? data.note : existing[9],
    existing[10]
  ];
  sheet.getRange(rowIndex, 1, 1, ALLOCATION_HEADERS.length).setValues([updated]);
  return { success: true, data: allocationRowToObject(updated) };
}

/** Nothing references an envelope, so deleting one orphans no rows. */
function deleteAllocation(id) {
  var sheet = getSheetFor(ALLOCATIONS_SHEET, ALLOCATION_HEADERS);
  var rowIndex = findRowIndexById(sheet, id);
  if (rowIndex === -1) return { success: true }; // already gone
  sheet.deleteRow(rowIndex);
  return { success: true };
}

/** The app only posts, so that logins stay out of URLs. */
function doGet() {
  return jsonResponse({ success: false, error: 'This address only works from Cashflow Tracker' });
}

function doPost(e) {
  try {
    var body;
    try { body = JSON.parse(e && e.postData ? e.postData.contents : ''); }
    catch (parseErr) { return jsonResponse({ success: false, error: 'Request body is not valid JSON' }); }
    if (!isOwner(body.token)) return jsonResponse({ success: false, error: 'Unauthorized' });
    var action = body.action;
    var data = body.data || {};
    tabSuffix = '';
    if (action === 'ping') return jsonResponse({ success: true, data: { version: API_VERSION } });
    if (action === 'register') return jsonResponse(register(body.login));
    var user = userFor(body.login);
    if (!user) return jsonResponse({ success: false, error: 'WRONG_LOGIN' });
    if (action === 'logIn') return jsonResponse({ success: true, data: { id: String(user[0]) } });
    tabSuffix = user[3] ? ' ' + user[3] : '';
    if (action === 'list') return jsonResponse({ success: true, data: listAll() });
    var sheet = getSheet();
    if (action === 'add') return jsonResponse(addTransaction(sheet, data));
    if (action === 'update') return jsonResponse(updateTransaction(sheet, data));
    if (action === 'delete') return jsonResponse(deleteTransaction(sheet, data.id));
    if (action === 'import') return jsonResponse(importData(data));
    if (action === 'addAccount') return jsonResponse(addAccount(data));
    if (action === 'updateAccount') return jsonResponse(updateAccount(data));
    if (action === 'deleteAccount') return jsonResponse(deleteAccount(data.id));
    if (action === 'addTransfer') return jsonResponse(addTransfer(data));
    if (action === 'deleteTransfer') return jsonResponse(deleteTransfer(data.id));
    if (action === 'addDebt') return jsonResponse(addDebt(data));
    if (action === 'updateDebt') return jsonResponse(updateDebt(data));
    if (action === 'deleteDebt') return jsonResponse(deleteDebt(data.id));
    if (action === 'saveInstalment') return jsonResponse(saveInstalment(data));
    if (action === 'deleteInstalment') return jsonResponse(deleteInstalment(data.id));
    if (action === 'addSaving') return jsonResponse(addSaving(data));
    if (action === 'updateSaving') return jsonResponse(updateSaving(data));
    if (action === 'deleteSaving') return jsonResponse(deleteSaving(data.id));
    if (action === 'addContribution') return jsonResponse(addContribution(data));
    if (action === 'deleteContribution') return jsonResponse(deleteContribution(data.id));
    if (action === 'addAllocation') return jsonResponse(addAllocation(data));
    if (action === 'updateAllocation') return jsonResponse(updateAllocation(data));
    if (action === 'deleteAllocation') return jsonResponse(deleteAllocation(data.id));
    return jsonResponse({ success: false, error: 'Unknown POST action: ' + action });
  } catch (err) {
    return jsonResponse({ success: false, error: 'Script error: ' + (err && err.message ? err.message : err) });
  }
}
