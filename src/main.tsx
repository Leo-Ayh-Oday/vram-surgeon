import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import './styles/tokens.css';
import './styles/global.css';
import App from './App';

const container = document.getElementById('root');
if (!container) {
  throw new Error('Root container #root is missing');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);