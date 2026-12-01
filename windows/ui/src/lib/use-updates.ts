import { useEffect, useState } from 'react';

/** Ponte de atualização do Electron (ausente no navegador e em preload antigo). */
export function desktopUpdates(): IptvDesktopUpdates | undefined {
  return typeof window === 'undefined' ? undefined : window.iptvDesktop?.updates;
}

/** Estado da atualização vindo do processo principal (null fora do Electron). */
export function useDesktopUpdate(): DesktopUpdateState | null {
  const [state, setState] = useState<DesktopUpdateState | null>(null);
  useEffect(() => desktopUpdates()?.onState(setState), []);
  return state;
}
