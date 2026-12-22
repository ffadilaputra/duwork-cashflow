import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useToast } from '../../components/Toast';
import { useI18n } from '../../i18n/context';
import { periodSlug } from './granularity';
import { toSharedReport, type ReportData } from './reportData';

const api = () => import('../../db/supabase/sharedReports');

/** Creates, updates and removes the period's public link. */
export default function ShareReport({ report, todayISO }: { report: ReportData; todayISO: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const period = periodSlug(report.period);
  const queryKey = ['sharedReport', period];
  const { data: id } = useQuery({
    queryKey,
    queryFn: async () => (await api()).findSharedReport(period)
  });

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } catch (err) {
      toast.show({ message: t('shareFailed', { reason: (err as Error).message }), tone: 'error' });
    } finally {
      setBusy(false);
    }
  }

  const share = () => {
    if (!id && !confirm(t('shareConfirm'))) return;
    void run(async () => {
      const next = await (await api()).shareReport(period, toSharedReport(report, todayISO));
      queryClient.setQueryData(queryKey, next);
      toast.show({ message: t('shareSaved') });
    });
  };

  const stop = () =>
    run(async () => {
      await (await api()).stopSharingReport(period);
      queryClient.setQueryData(queryKey, null);
      toast.show({ message: t('shareStopped') });
    });

  if (!id) {
    if (report.rows.length === 0) return null;
    return (
      <button type="button" className="btn btn--secondary report__export" onClick={share} disabled={busy}>
        {t('shareCreate')}
      </button>
    );
  }

  const url = `${window.location.origin}/shared/${id}`;
  return (
    <section className="report-share">
      <label>
        {t('shareLinkLabel')}
        <input readOnly value={url} onFocus={(event) => event.target.select()} />
      </label>
      <p className="backup__help">{t('shareHelp')}</p>
      <div className="form-actions">
        <button
          type="button"
          className="btn btn--primary"
          onClick={() =>
            void run(async () => {
              await navigator.clipboard.writeText(url);
              toast.show({ message: t('shareCopied') });
            })
          }
        >
          {t('shareCopy')}
        </button>
        <button type="button" className="btn btn--secondary" onClick={share} disabled={busy}>
          {t('shareUpdate')}
        </button>
        <button type="button" className="btn btn--danger" onClick={() => void stop()} disabled={busy}>
          {t('shareStop')}
        </button>
      </div>
    </section>
  );
}
