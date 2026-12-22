// One shared shape for a transaction, used by the API layer, the offline
// store, and the UI so they never drift apart.

export type TransactionType = 'income' | 'expense';

/** A transaction as stored in the database and the local cache. */
export interface Transaction {
  id: string;
  type: TransactionType;
  /** IDR, integer (no decimal subunit). Always >= 0; direction is `type`. */
  amount: number;
  category: string;
  /** ISO calendar date (yyyy-mm-dd) the money moved — user chosen. */
  date: string;
  note?: string;
  /** ISO timestamp set when the row was first created. */
  createdAt: string;
  /** Which account the money moved through. '' or absent = Unassigned. */
  accountId?: string;
  /** True while this row has offline changes not yet saved to the database. */
  _pending?: boolean;
}

/** The fields a user actually edits in the form. */
export type TransactionFormData = Omit<Transaction, 'id' | 'createdAt' | '_pending'>;

/**
 * A place money sits — a wallet, bank account or e-wallet.
 */
export interface Account {
  id: string;
  name: string;
  /** Free text. Blank groups under "No owner". */
  ownerName?: string;
  /** Single emoji, optional. */
  icon?: string;
  createdAt: string;
  _pending?: boolean;
}

/** Money moved between two of the user's own accounts. */
export interface Transfer {
  id: string;
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  date: string;
  note?: string;
  createdAt: string;
  _pending?: boolean;
}

/** A sum the user owes, repaid over a fixed number of monthly instalments. */
export interface Debt {
  id: string;
  name: string;
  /** Total repayable, IDR. Interest, if any, is already inside it. */
  totalAmount: number;
  instalmentCount: number;
  /** ISO date of instalment 1; the rest are spaced monthly from it. */
  firstDueDate: string;
  note?: string;
  createdAt: string;
  _pending?: boolean;
}

/**
 * Stored only for an instalment that deviates from the computed schedule -
 * one that has been edited or paid. A 24-month debt starts with no rows.
 */
export interface DebtInstalment {
  id: string;
  debtId: string;
  /** 1-based position in the schedule. */
  number: number;
  /** Set only when overridden. */
  amount?: number;
  /** Set only when overridden. */
  dueDate?: string;
  paidDate?: string;
  /** The expense this payment created. */
  transactionId?: string;
  createdAt: string;
  _pending?: boolean;
}

/** Money set aside on purpose. Contributions are earmarks, not movements. */
export interface Saving {
  id: string;
  name: string;
  /** Single emoji, optional. */
  icon?: string;
  targetAmount: number;
  note?: string;
  createdAt: string;
  _pending?: boolean;
}

/** One act of setting money aside toward a goal. Never touches the ledger. */
export interface SavingContribution {
  id: string;
  savingId: string;
  amount: number;
  date: string;
  note?: string;
  createdAt: string;
  _pending?: boolean;
}

/** How often an allocation refills. 'days' carries its own interval. */
export type AllocationCadence = 'daily' | 'weekly' | 'monthly' | 'days';

/**
 * An envelope: a named pot that claims spending categories, refills on a
 * cadence, and rolls its leftover forward. Funding is an earmark, never a
 * movement - creating one writes no transaction, exactly like
 * SavingContribution.
 */
export interface Allocation {
  id: string;
  name: string;
  /** Single emoji, optional. */
  icon?: string;
  /** IDR granted per period. */
  amount: number;
  cadence: AllocationCadence;
  /** The N in "every N days". Only meaningful when cadence is 'days'. */
  intervalDays?: number;
  /** Categories this envelope claims. Expenses in them draw it down. */
  categories: string[];
  /** Anchors period boundaries and the rollover clock. Moves on rebase. */
  startDate: string;
  /** Balance carried in at startDate. 0 for a new envelope; set by a rebase. */
  openingBalance: number;
  note?: string;
  createdAt: string;
  _pending?: boolean;
}

export type SyncOperation = 'add' | 'update' | 'delete';

/** Which collection a queued change belongs to. */
export type SyncEntity =
  | 'transaction'
  | 'account'
  | 'transfer'
  | 'debt'
  | 'debtInstalment'
  | 'saving'
  | 'savingContribution'
  | 'allocation';

/** A queued change waiting to be saved to the database. */
export interface QueueEntry {
  /** Absent on entries written before accounts existed; read as 'transaction'. */
  entity: SyncEntity;
  type: SyncOperation;
  id: string;
  payload: Record<string, unknown> | null;
}
