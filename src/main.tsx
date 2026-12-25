import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { applySavedTheme } from './hooks/useTheme.ts';
import './index.css';
import './styles/shell.css';
import './styles/workspace.css';
import './styles/themes.css';

applySavedTheme();

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
