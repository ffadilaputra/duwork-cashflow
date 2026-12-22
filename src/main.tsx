import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { queryClient, router } from './router';
import { I18nProvider } from './i18n/context';
import { ACCOUNT_KEY } from './config/account';
import { applyTheme, getStoredAccent, getStoredAppearance } from './config/theme';
import { ToastProvider } from './components/Toast';
import './index.css';
import './styles/forms.css';
import './styles/layout.css';

// The inline script in index.html has already set data-theme and the accent
// so the first paint is right; this fills in --accent-strong, which needs the
// contrast loop and is too much to inline.
applyTheme(getStoredAccent(), getStoredAppearance());

// Logged in or out in another tab: start again as that account.
window.addEventListener('storage', (event) => {
  if (event.key === ACCOUNT_KEY || event.key === null) window.location.reload();
});

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('#root element not found');

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <I18nProvider>
      <ToastProvider>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </ToastProvider>
    </I18nProvider>
  </React.StrictMode>
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    // The build id makes each release a new worker with its own cache.
    navigator.serviceWorker.register(`/sw.js?v=${__BUILD_ID__}`).catch(() => {});
  });
}
