// Chromium 69 (Tizen 5.5) não tem globalThis nem queueMicrotask; algumas libs usam.
// Arquivo à parte (não inline) para a CSP do config.xml não precisar de 'unsafe-inline' em script-src.
if (typeof globalThis === 'undefined') window.globalThis = window;
if (typeof queueMicrotask !== 'function') {
  window.queueMicrotask = function (cb) {
    // Erro na microtask sai como exceção normal (como no nativo), não como rejeição muda.
    Promise.resolve()
      .then(cb)
      .catch(function (e) {
        setTimeout(function () {
          throw e;
        }, 0);
      });
  };
}
