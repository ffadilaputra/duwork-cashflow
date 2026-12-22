import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import LanguageSwitch from '../../components/LanguageSwitch';
import { loadSharedReport } from '../../db/supabase/sharedReports';
import { RejectionError } from '../../db/types';
import { useI18n } from '../../i18n/context';
import { periodLabel } from '../../utils/period';
import ReportSummary from './ReportSummary';

/** What anyone with a public link sees. No login, and read-only. */
export default function SharedReportPage({ id }: { id: string }) {
  const { t, locale } = useI18n();
  const { data, error, isPending } = useQuery({
    queryKey: ['publicReport', id],
    queryFn: () => loadSharedReport(id),
    retry: false
  });

  // Keeps the page out of search results if a link is ever posted publicly.
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex';
    document.head.append(meta);
    return () => meta.remove();
  }, []);

  return (
    <main className="app__main report">
      <div className="lang-switch-row">
        <LanguageSwitch />
      </div>
      {data ? (
        <>
          <header>
            <h1 className="app__title">
              {t('navReport')}: {periodLabel(data.period, locale)}
            </h1>
            <p className="backup__help">{t('pdfGeneratedOn', { date: data.sharedOn })}</p>
          </header>
          <ReportSummary data={data} />
        </>
      ) : (
        <p className="txn-list__empty" role="status">
          {isPending
            ? t('loadingGeneric')
            : // A malformed id is refused by the database; it is just a wrong link.
              t(error && !(error instanceof RejectionError) ? 'errVerifyNetwork' : 'sharedGone')}
        </p>
      )}
    </main>
  );
}
