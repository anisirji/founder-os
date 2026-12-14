// Live demo build only: the in-browser backend as window.ani (no-op elsewhere).
import './demo/install';
// Web version: install the HTTPS bridge as window.ani when there is no Electron preload (no-op on desktop).
import './web/install';
// FullCalendar v7 (timeline components) needs Temporal; load the polyfill before anything imports it.
import 'temporal-polyfill/global';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { bindInvalidation, queryClient } from './lib/query';
import './styles.css';

bindInvalidation(queryClient);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
