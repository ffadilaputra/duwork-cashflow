import { useCallback, useEffect, useMemo, useState } from 'react';
import { useI18n } from '../../i18n/context';
import { useToast } from '../../components/Toast';
import ReportPeriodPicker from './ReportPeriodPicker';
import ReportSummary, { categoryName } from './ReportSummary';
import ShareReport from './ShareReport';
import { buildReport } from './reportData';
import { periodSlug } from './granularity';
import { builtInConnection, getConnection } from '../../config/connection';
import {
  availableMonths,
  availableYears,
  currentMonth,
  periodLabel,
  type Period
} from '../../utils/period';
import type { Transaction } from '../../types';
import './ReportScreen.css';

export interface ReportScreenProps {
  transactions: Transaction[];
  /** accountId -> display name, built once by AppShell. */
  accountLabels: Map<string, string>;
  todayISO: string;
}

export default function ReportScreen({
  transactions,
  accountLabels,
  todayISO
}: ReportScreenProps) {
  const { t, locale } = useI18n();
  // Opens on the current month rather than the current year: it is the scope
  // the rest of the app defaults to, so the two screens agree on first sight.
  const [period, setPeriod] = useState<Period>(() => currentMonth(todayISO));

  const years = useMemo(() => availableYears(transactions, todayISO), [transactions, todayISO]);
  const months = useMemo(() => availableMonths(transactions, todayISO), [transactions, todayISO]);
  const report = useMemo(
    () => buildReport(transactions, period, locale),
    [transactions, period, locale]
  );

  const toast = useToast();
  const [exporting, setExporting] = useState(false);

  // The service worker caches lazily-loaded chunks only after they have been
  // fetched (public/sw.js is network-first with runtime caching), so a
  // first-ever export attempted offline would fail. Warming it on mount means
  // the chunk is almost always present by the time anyone taps Export.
  useEffect(() => {
    import('./pdf').catch(() => {});
  }, []);

  const handleExport = useCallback(async () => {
    setExporting(true);
    try {
      const css = getComputedStyle(document.documentElement);
      const { exportReportPdf } = await import('./pdf');
      await exportReportPdf({
        data: report,
        accountLabels,
        categoryName: (category) => categoryName(category, t),
        filename: `oeank-report-${periodSlug(period)}.pdf`,
        palette: {
          categories: [0, 1, 2, 3, 4, 5].map((i) => css.getPropertyValue(`--cat-${i}`)),
          other: css.getPropertyValue('--cat-other'),
          income: css.getPropertyValue('--income'),
          expense: css.getPropertyValue('--expense')
        },
        strings: {
          appTitle: t('appTitle'),
          periodLabel: periodLabel(period, locale),
          generatedOn: t('pdfGeneratedOn', { date: todayISO }),
          income: t('incomeLabel'),
          expense: t('expenseLabel'),
          net: t('reportNetLabel'),
          trendTitle: t('reportTrendTitle'),
          byCategory: t('reportCategoryTable'),
          transactions: t('pdfTransactions'),
          colDate: t('pdfColDate'),
          colCategory: t('pdfColCategory'),
          colNote: t('pdfColNote'),
          colAccount: t('pdfColAccount'),
          colAmount: t('pdfColAmount'),
          colShare: t('pdfColShare'),
          pageOf: (page, total) => t('pdfPageOf', { page, total })
        }
      });
    } catch {
      toast.show({ message: t('reportExportFailed'), tone: 'error' });
    } finally {
      setExporting(false);
    }
  }, [report, accountLabels, period, locale, todayISO, t, toast]);

  const empty = report.rows.length === 0;
  // Visitors only know the built-in project, so a link must point into that one.
  const connection = getConnection();
  const canShare =
    connection?.kind === 'supabase' && connection.url === builtInConnection()?.url;

  return (
    <section className="report">
      <ReportPeriodPicker
        period={period}
        todayISO={todayISO}
        years={years}
        months={months}
        onChange={setPeriod}
      />

      <ReportSummary data={report} />

      {empty ? (
        <p className="txn-list__empty">{t('reportEmpty')}</p>
      ) : (
        <button
          type="button"
          className="btn btn--primary report__export"
          onClick={handleExport}
          disabled={exporting}
        >
          {exporting ? t('reportExporting') : t('reportExportPdf')}
        </button>
      )}

      {canShare && <ShareReport key={periodSlug(period)} report={report} todayISO={todayISO} />}
    </section>
  );
}
