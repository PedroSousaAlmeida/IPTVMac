import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app';
import { signalShellReady } from './shell-bridge';

/** Primeiro efeito depois de montar: o app abriu, a casca pode confirmar esta versão. */
function ShellReady() {
  useEffect(() => {
    signalShellReady();
  }, []);
  return null;
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <App />
      <ShellReady />
    </StrictMode>,
  );
}
