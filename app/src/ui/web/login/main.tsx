import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { LoginPage } from './LoginPage';
import '../../styles.css';

// Web version sign-in (DECISIONS §35): served at /login by the Mac; never loaded in the desktop app.
// Dark-first like the app (DECISIONS §8); the signed-in app then applies the ui.theme preference.

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LoginPage />
  </StrictMode>,
);
