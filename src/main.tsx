import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/tokens.css';
import './styles/app.css';
// Last, so what a narrow window changes has the final word.
import './styles/mobile.css';
import { dropHoverOnTouch } from './lib/noHover';

dropHoverOnTouch();

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
