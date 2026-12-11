import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { captureInstallPrompt } from './ui/a2hs/install';
import './ui/fonts.css';
import './ui/tokens.css';
import './ui/app.css';

// Offline support: precache the app shell. New versions apply on the next launch, never mid-session.
registerSW({ immediate: true });
captureInstallPrompt();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
