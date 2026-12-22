import type {
  Account,
  Allocation,
  Debt,
  DebtInstalment,
  QueueEntry,
  Saving,
  SavingContribution,
  Transaction,
  Transfer
} from '../types';

/** Everything a database holds. */
export interface Snapshot {
  transactions: Transaction[];
  accounts: Account[];
  transfers: Transfer[];
  debts: Debt[];
  /** Sparse: only instalments that have been edited or paid. */
  debtInstalments: DebtInstalment[];
  savings: Saving[];
  savingContributions: SavingContribution[];
  allocations: Allocation[];
}

export type CollectionKey = keyof Snapshot;

export type ImportResult = Record<CollectionKey, { added: number; skipped: number }>;

/**
 * What SQLite, Google Sheets and Supabase each implement. tests/db/contract.ts
 * holds the rules all three must follow.
 */
export interface Database {
  /** False when the data is on this device, so being offline changes nothing. */
  needsNetwork: boolean;
  fetchAll(): Promise<Snapshot>;
  /**
   * Saves one queued change. Must be safe to repeat: a retry follows any
   * response that was lost on the way back.
   */
  apply(entry: QueueEntry): Promise<void>;
  /** Adds rows whose id is not there yet. Never changes or deletes any. */
  importBackup(data: Snapshot): Promise<ImportResult>;
  close(): Promise<void>;
}

/** The database understood the change and refused it, so retrying cannot help. */
export class RejectionError extends Error {
  name = 'RejectionError';
}

/** The change is fine but the session has ended; it can be sent after sign-in. */
export class SignedOutError extends Error {
  name = 'SignedOutError';
}

export type AccountFormData = Pick<Account, 'name' | 'ownerName' | 'icon'>;
export type TransferFormData = Pick<
  Transfer,
  'fromAccountId' | 'toAccountId' | 'amount' | 'date' | 'note'
>;
export type DebtFormData = Pick<
  Debt,
  'name' | 'totalAmount' | 'instalmentCount' | 'firstDueDate' | 'note'
>;
export type InstalmentSaveData = Omit<DebtInstalment, 'createdAt' | '_pending'>;
export type SavingFormData = Pick<Saving, 'name' | 'icon' | 'targetAmount' | 'note'>;
export type ContributionFormData = Omit<SavingContribution, 'id' | 'createdAt' | '_pending'>;
export type AllocationFormData = Omit<Allocation, 'id' | 'createdAt' | '_pending'>;
