import './platform/electronAPICompat.js';
// POV redesign: local, offline-safe typography (no network fonts at runtime).
import '@fontsource-variable/geist/wght.css';
import '@fontsource-variable/geist-mono/wght.css';
import '@fontsource-variable/geist-mono/wght-italic.css';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import { SettingsProvider } from './hooks/useSettings.jsx';

// Suppress Monaco Editor web-worker fallback warnings – these are informational only;
// main-thread fallback still provides full editor functionality.
const _origWarn = console.warn.bind(console);
let _monacoWarnSuppressNext = false;
console.warn = (...args) => {
  const msg = typeof args[0] === 'string' ? args[0] : (args[0] === undefined ? '' : null);
  if (msg !== null) {
    if (
      msg.includes('Could not create web worker') ||
      msg.includes('MonacoEnvironment.getWorkerUrl') ||
      msg.includes('MonacoEnvironment.getWorker')
    ) {
      _monacoWarnSuppressNext = true;
      return;
    }
    // Suppress the blank separator line Monaco emits between its worker warnings
    if (_monacoWarnSuppressNext && msg.trim() === '') {
      _monacoWarnSuppressNext = false;
      return;
    }
  }
  _monacoWarnSuppressNext = false;
  _origWarn(...args);
};

ReactDOM.createRoot(document.getElementById('root')).render(
  <SettingsProvider>
    <App />
  </SettingsProvider>
);
