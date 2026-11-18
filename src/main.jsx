import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { guitarInput } from './audio/guitarInput';
import './index.css';
import App from './App.jsx';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </StrictMode>
);

// Reconnect the guitar if it was connected last session.
guitarInput.init();

// Offline support. Only in production: a service worker would serve stale modules during development.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(new URL('sw.js', document.baseURI)).catch((error) => {
      console.error('Service worker registration failed:', error);
    });
  });
}

// Hide icon ligature text until the icon font is ready (or 1.5s pass).
const markFontsLoaded = () => document.documentElement.classList.add('fonts-loaded');
if ('fonts' in document) {
  Promise.race([
    document.fonts.load('24px "Material Symbols Outlined"'),
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ]).finally(markFontsLoaded);
} else {
  markFontsLoaded();
}
