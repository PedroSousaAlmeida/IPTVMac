import { useCallback, useEffect, useState } from 'react';
import { appData, useSession } from '@tv/data';
import { dialogOpen } from './components/common';
import { FailoverStrip } from './components/failover-strip';
import { OutageNotice } from './components/outage-notice';
import { UpdateBanner } from './components/update-banner';
import { TABS, type Tab } from './components/top-bar';
import { HomeSection } from './screens/home';
import { LiveSection, VodSection } from './screens/library';
import { LoginScreen } from './screens/login';
import { NowPlaying } from './screens/now-playing';
import { SettingsDialog, type SettingsTab } from './screens/settings';
import type { NavTarget } from './screens/shared';
import { usePlayback } from './player/use-playback';

const SECTION_KEY = 'iptv-desktop:section';

function loadTab(): Tab {
  try {
    const saved = localStorage.getItem(SECTION_KEY);
    return saved === 'movie' || saved === 'series' || saved === 'live' ? saved : 'home';
  } catch {
    return 'home';
  }
}

interface Nav extends NavTarget {
  /** Muda a cada navegação: reabre a seção com a categoria/busca pedida. */
  seq: number;
}

export function App() {
  const { creds, accountKey } = useSession();
  const [nav, setNav] = useState<Nav>(() => ({ tab: loadTab(), seq: 0 }));
  const [settings, setSettings] = useState<SettingsTab | null>(null);
  // Com vídeo tocando, o failover espera o player fechar (e o aviso não aparece).
  const playing = usePlayback().request !== null;
  useEffect(() => {
    appData().session.setPlaying(playing);
  }, [playing]);

  const navigate = useCallback((target: NavTarget) => {
    setNav((prev) => ({ ...target, seq: prev.seq + 1 }));
    try {
      localStorage.setItem(SECTION_KEY, target.tab);
    } catch {
      // Só não lembra a seção.
    }
  }, []);

  // Ctrl+1/2/3/4: Início, Filmes, Séries, TV ao vivo. Ctrl+, abre as configurações.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || dialogOpen()) return;
      const index = ['1', '2', '3', '4'].indexOf(e.key);
      const tab = TABS[index];
      if (tab) {
        e.preventDefault();
        navigate({ tab: tab.tab });
      } else if (e.key === ',') {
        e.preventDefault();
        setSettings('lists');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [navigate]);

  const openSettings = useCallback((tab?: 'lists') => {
    setSettings(tab ?? 'lists');
  }, []);

  if (!creds) return <LoginScreen />;

  const props = { onNavigate: navigate, onSettings: openSettings };
  let section;
  if (nav.tab === 'home') section = <HomeSection {...props} />;
  else if (nav.tab === 'live') section = <LiveSection {...props} />;
  else
    section = (
      <VodSection
        key={`${nav.tab}:${nav.seq}`}
        kind={nav.tab}
        initialPick={nav.pick ?? null}
        initialQuery={nav.query ?? ''}
        {...props}
      />
    );

  return (
    <>
      {/* Trocar de lista remonta tudo: estado de busca/seleção não vaza entre contas. */}
      <div className="app" key={accountKey}>
        {section}
      </div>
      <FailoverStrip hidden={playing} />
      <UpdateBanner hidden={playing} />
      <OutageNotice
        hidden={playing || settings !== null}
        onOpenLists={() => {
          setSettings('lists');
        }}
      />
      <NowPlaying />
      {settings && (
        <SettingsDialog
          tab={settings}
          onClose={() => {
            setSettings(null);
          }}
        />
      )}
    </>
  );
}
