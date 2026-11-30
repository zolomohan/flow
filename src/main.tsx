import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/tokens.css';
import './styles/app.css';
// Last, so what a narrow window changes has the final word.
import './styles/mobile.css';
import './styles/settings.css';
import { dropHoverOnTouch } from './lib/noHover';
import { applyDisplay, loadDisplay } from './lib/display';

dropHoverOnTouch();
// TEMPORARY: see lib/scrollProbe.
import('./lib/scrollProbe').then((m) => m.startScrollProbe());
// Before the first paint, so the app opens in its own colours.
applyDisplay(loadDisplay());

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
