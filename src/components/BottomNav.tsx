import { memo } from 'react';
import { Link } from '@tanstack/react-router';
import { useI18n } from '../i18n/context';
import type { TranslationKey } from '../i18n/translations';
import Icon, { type IconName } from './Icon';
import './BottomNav.css';

const TABS = [
  { to: '/', icon: 'list', label: 'navTransactions' },
  { to: '/accounts', icon: 'wallet', label: 'navAccounts' },
  { to: '/debts', icon: 'debt', label: 'navDebts' },
  { to: '/savings', icon: 'saving', label: 'navSavings' },
  { to: '/report', icon: 'chart', label: 'navReport' }
] as const satisfies readonly { to: string; icon: IconName; label: TranslationKey }[];

function BottomNav() {
  const { t } = useI18n();

  return (
    <nav className="bottom-nav" aria-label={t('navLabel')}>
      <div className="bottom-nav__inner">
        {/* The router adds the `active` class and aria-current itself. */}
        {TABS.map((tab) => (
          <Link
            key={tab.to}
            to={tab.to}
            className="bottom-nav__btn"
            activeOptions={{ exact: true }}
          >
            <Icon name={tab.icon} />
            {t(tab.label)}
          </Link>
        ))}
      </div>
    </nav>
  );
}

export default memo(BottomNav);
