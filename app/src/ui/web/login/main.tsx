import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { LoginPage } from './LoginPage';
import { enterApp, warmAppCache } from './enter';
import { registerServiceWorker } from '../sw-register';
import '../../styles.css';
import '../web.css';

// Web version sign-in (DECISIONS §35): served by the Mac at /login (and at / while signed out); never loaded in the
// desktop app. Dark-first like the app (DECISIONS §8); the signed-in app then applies the ui.theme preference.

if (window.location.pathname !== '/login')
  history.replaceState(null, '', `/login${window.location.search}${window.location.hash}`);

const root = createRoot(document.getElementById('root')!);
root.render(
  <StrictMode>
    <LoginPage onSignedIn={(boot) => enterApp(root, boot)} />
  </StrictMode>,
);
warmAppCache();
registerServiceWorker();
