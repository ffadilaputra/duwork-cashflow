import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { useI18n } from '../../i18n/context';
import { useToast } from '../../components/Toast';
import { COLLECTION_KEYS } from '../../db/rows';
import type { CollectionKey, Database, Snapshot } from '../../db/types';
import { todayISO } from '../../utils/today';
import { buildBackup, parseBackup, summarizeRestore } from './backup';
import type { TranslationKey } from '../../i18n/translations';
import './BackupPanel.css';

interface BackupPanelProps {
  db: Database;
  snapshot: Snapshot;
  isOnline: boolean;
  onClose: () => void;
  /** Reload from the database once the backup has been written to it. */
  onRestored: () => Promise<void>;
}

const PARSE_ERROR_KEYS: Record<string, TranslationKey> = {
  notJson: 'backupErrNotJson',
  notBackup: 'backupErrNotBackup',
  tooNew: 'backupErrTooNew',
  malformed: 'backupErrMalformed'
};

const LABELS: Record<CollectionKey, TranslationKey> = {
  transactions: 'navTransactions',
  accounts: 'navAccounts',
  transfers: 'transferHistory',
  debts: 'navDebts',
  debtInstalments: 'backupInstalments',
  savings: 'navSavings',
  savingContributions: 'backupContributions',
  allocations: 'allocationStripLabel'
};

interface Staged {
  fileName: string;
  data: Snapshot;
}

export default function BackupPanel({ db, snapshot, isOnline, onClose, onRestored }: BackupPanelProps) {
  const { t } = useI18n();
  const toast = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [staged, setStaged] = useState<Staged | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [mayBeCleared, setMayBeCleared] = useState(false);

  useEffect(() => {
    if (db.needsNetwork) return;
    void navigator.storage?.persisted?.().then((kept) => setMayBeCleared(!kept));
  }, [db]);

  const handleExport = () => {
    const blob = new Blob([JSON.stringify(buildBackup(snapshot), null, 2)], {
      type: 'application/json'
    });
    const url = URL.createObjectURL(blob);

    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `cashflow-backup-${todayISO()}.json`;
    anchor.click();
    // Revoking immediately can cancel the download in some browsers; one tick
    // is enough for the click to have been handled.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const handleFile = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      // Clear straight away so picking the same file twice still fires onChange.
      event.target.value = '';
      if (!file) return;

      const result = parseBackup(await file.text());
      if (!result.ok) {
        setStaged(null);
        toast.show({ message: t(PARSE_ERROR_KEYS[result.error] ?? 'backupErrMalformed'), tone: 'error' });
        return;
      }
      setStaged({ fileName: file.name, data: result.data });
    },
    [toast, t]
  );

  const handleRestore = async () => {
    if (!staged) return;
    setRestoring(true);
    try {
      const counts = Object.values(await db.importBackup(staged.data));
      await onRestored();

      const added = counts.reduce((sum, c) => sum + c.added, 0);
      const skipped = counts.reduce((sum, c) => sum + c.skipped, 0);
      toast.show({ message: t('backupDone', { added, skipped }) });
      setStaged(null);
      onClose();
    } catch (err) {
      toast.show({ message: t('backupErrFailed', { reason: (err as Error).message }), tone: 'error', sticky: true });
    } finally {
      setRestoring(false);
    }
  };

  const preview = staged
    ? COLLECTION_KEYS.filter((key) => staged.data[key].length > 0).map((key) => ({
        key,
        total: staged.data[key].length,
        ...summarizeRestore(snapshot[key], staged.data[key])
      }))
    : [];
  const nothingToAdd = preview.every((row) => row.added === 0);

  return (
    <div className="backup">
      <section className="backup__section">
        <h3 className="backup__heading">{t('backupExportHeading')}</h3>
        <p className="backup__help">{t('backupExportHelp')}</p>
        {mayBeCleared && <p className="backup__warn">{t('backupMayBeCleared')}</p>}
        <button type="button" className="btn btn--primary" onClick={handleExport}>
          {t('backupExportBtn')}
        </button>
      </section>

      <section className="backup__section">
        <h3 className="backup__heading">{t('backupRestoreHeading')}</h3>
        <p className="backup__help">{t('backupRestoreHelp')}</p>

        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          className="backup__file"
          onChange={handleFile}
        />
        <button
          type="button"
          className="btn btn--secondary"
          onClick={() => fileInputRef.current?.click()}
          disabled={restoring}
        >
          {t('backupChooseFile')}
        </button>

        {staged && (
          <div className="backup__preview">
            <p className="backup__filename">{staged.fileName}</p>
            <ul className="backup__counts">
              {preview.map(({ key, total, added, skipped }) => (
                <li key={key}>{t('backupCountRow', { label: t(LABELS[key]), total, added, skipped })}</li>
              ))}
            </ul>

            {nothingToAdd && <p className="backup__help">{t('backupNothingToAdd')}</p>}
            {!isOnline && <p className="backup__warn">{t('backupOfflineNote')}</p>}

            <button
              type="button"
              className="btn btn--primary"
              onClick={handleRestore}
              disabled={restoring || !isOnline || nothingToAdd}
            >
              {restoring ? t('backupRestoring') : t('backupRestoreBtn')}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
