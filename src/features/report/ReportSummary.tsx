import { useI18n } from '../../i18n/context';
import { formatIDR } from '../../utils/money';
import { OTHER } from '../transactions/categoryBreakdown';
import { UNCATEGORIZED } from '../transactions/categoryChips';
import TrendChart from './TrendChart';
import type { ReportData } from './reportData';
import './ReportScreen.css';

export function categoryName(category: string, t: ReturnType<typeof useI18n>['t']): string {
  if (category === OTHER) return t('breakdownOther');
  if (category === UNCATEGORIZED) return t('uncategorized');
  return category;
}

/** The figures, chart and category table, on the report screen and public links. */
export default function ReportSummary({
  data: { totals, buckets, breakdown }
}: {
  data: Pick<ReportData, 'totals' | 'buckets' | 'breakdown'>;
}) {
  const { t } = useI18n();
  return (
    <>
      <div className="report-totals">
        <article className="report-totals__cell">
          <span className="report-totals__label">{t('incomeLabel')}</span>
          <span className="report-totals__value report-totals__value--income">
            {formatIDR(totals.income)}
          </span>
        </article>
        <article className="report-totals__cell">
          <span className="report-totals__label">{t('expenseLabel')}</span>
          <span className="report-totals__value report-totals__value--expense">
            {formatIDR(totals.expense)}
          </span>
        </article>
        <article className="report-totals__cell">
          <span className="report-totals__label">{t('reportNetLabel')}</span>
          <span className={`report-totals__value ${totals.net < 0 ? 'is-negative' : ''}`}>
            {formatIDR(totals.net)}
          </span>
        </article>
      </div>

      {(totals.income > 0 || totals.expense > 0) && buckets.length > 0 && (
        <TrendChart buckets={buckets} />
      )}

      {breakdown.segments.length > 0 && (
        <section className="report-table" aria-label={t('reportCategoryTable')}>
          <h2 className="report-table__title">{t('reportCategoryTable')}</h2>
          <table className="report-table__grid">
            <thead>
              <tr>
                <th scope="col">{t('pdfColCategory')}</th>
                <th scope="col">{t('pdfColAmount')}</th>
                <th scope="col">{t('pdfColShare')}</th>
              </tr>
            </thead>
            <tbody>
              {breakdown.segments.map((segment) => (
                <tr key={segment.category}>
                  <td>
                    <span
                      className={`report-table__swatch report-table__swatch--${segment.slot < 0 ? 'other' : segment.slot}`}
                      aria-hidden="true"
                    />
                    {categoryName(segment.category, t)}
                  </td>
                  <td className="report-table__num">{formatIDR(segment.amount)}</td>
                  <td className="report-table__num">{Math.round(segment.fraction * 100)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
