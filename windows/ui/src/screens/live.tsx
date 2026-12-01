import { memo, useState, type CSSProperties, type ReactNode } from 'react';
import type { LiveChannel } from '@tv/api';
import { toggleFavorite } from '@tv/data';
import { useClock, useNowNext } from '@tv/screens/use-epg';
import { formatClock, fraction } from '@tv/ui/format';
import { EmptyState } from '../components/common';
import { Icon } from '../components/icon';
import { VirtualList } from '../components/virtual';

export const CHANNEL_ROW_HEIGHT = 66;

function ChannelLogo({ channel }: { channel: LiveChannel }) {
  const [failed, setFailed] = useState<string | null>(null);
  const url = channel.logoUrl;
  const initials = channel.name
    .replace(/[^\p{L}\p{N} ]/gu, '')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
  return (
    <div className="channel-logo">
      {url && failed !== url ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => {
            setFailed(url);
          }}
        />
      ) : (
        initials
      )}
    </div>
  );
}

/** "Agora" com a barrinha do horário e "A seguir" (o `ProgramLine` do Mac). */
function ProgramLine({ channel, clock }: { channel: LiveChannel; clock: number }) {
  const guide = useNowNext(channel, clock);
  if (guide === undefined) {
    return <div className="program">Carregando guia…</div>;
  }
  const { now, next } = guide;
  if (!now && !next) return <div className="program">Sem guia</div>;
  return (
    <div className="program">
      {now && (
        <>
          <span className="now">{now.title}</span>
          <span className="time-bar" title={`${formatClock(now.start)}–${formatClock(now.end)}`}>
            <div
              style={{
                width: `${Math.round(fraction(clock - now.start, now.end - now.start) * 100)}%`,
              }}
            />
          </span>
        </>
      )}
      {next && (
        <span className="next">
          {formatClock(next.start)} {next.title}
        </span>
      )}
    </div>
  );
}

const ChannelRow = memo(function ChannelRow({
  channel,
  index,
  style,
  selected,
  favorite,
  clock,
  onPlay,
  onSelect,
}: {
  channel: LiveChannel;
  index: number;
  style: CSSProperties;
  selected: boolean;
  favorite: boolean;
  clock: number;
  onPlay: (index: number) => void;
  onSelect: (index: number) => void;
}) {
  return (
    <div
      className={selected ? 'channel-row selected' : 'channel-row'}
      style={style}
      role="option"
      aria-selected={selected}
      title={`Assistir ${channel.name}`}
      onMouseDown={() => {
        onSelect(index);
      }}
      onClick={() => {
        onPlay(index);
      }}
    >
      <span className="num">{channel.number ?? ''}</span>
      <ChannelLogo channel={channel} />
      <div className="channel-main">
        <span className="name">{channel.name}</span>
        <ProgramLine channel={channel} clock={clock} />
      </div>
      <button
        type="button"
        className={favorite ? 'fav-btn on' : 'fav-btn'}
        title={favorite ? 'Tirar dos favoritos' : 'Favoritar canal'}
        aria-pressed={favorite}
        onMouseDown={(e) => {
          e.stopPropagation();
        }}
        onClick={(e) => {
          e.stopPropagation();
          toggleFavorite('live', channel.id);
        }}
      >
        <Icon name="heart" size={15} filled={favorite} />
      </button>
    </div>
  );
});

export interface LiveListProps {
  channels: readonly LiveChannel[];
  title: string;
  count: string;
  status: 'loading' | 'ready' | 'error';
  error: string | undefined;
  favorites: ReadonlySet<number>;
  lastChannel: LiveChannel | undefined;
  resetKey: string;
  selectedIndex: number;
  onSelect: (index: number) => void;
  onPlay: (channels: readonly LiveChannel[], index: number) => void;
  onPlayLast: () => void;
  onRetry: () => void;
  emptyMessage: { title: string; message: string };
  /** Ordenar, à direita do título. */
  actions?: ReactNode;
}

export function LiveList(p: LiveListProps) {
  const clock = useClock();
  const loading = p.status === 'loading' && p.channels.length === 0;
  const header = (
    <>
      <div className="topbar-space" />
      {!loading && (
        <div className="live-header">
          <div className="row">
            <h1>{p.title}</h1>
            <span className="meta" style={{ color: 'var(--dim)', fontSize: 12.5 }}>
              {p.count}
            </span>
            <span style={{ flex: 1 }} />
            {p.lastChannel && (
              <button
                type="button"
                className="btn small"
                onClick={p.onPlayLast}
                title="Voltar ao último canal assistido"
              >
                <Icon name="history" size={14} />
                Último canal: {p.lastChannel.name}
              </button>
            )}
            {p.actions}
          </div>
        </div>
      )}
    </>
  );

  let overlay: ReactNode = null;
  if (loading) {
    overlay = (
      <div
        style={{
          position: 'absolute',
          inset: 0,
          padding: 'calc(var(--topbar-h) + 30px) var(--gutter) 0',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div className="skeleton" style={{ width: 260, height: 34, marginBottom: 12 }} />
        {Array.from({ length: 9 }, (_, i) => (
          <div key={i} className="skeleton" style={{ height: 52, opacity: 1 - i * 0.09 }} />
        ))}
      </div>
    );
  } else if (p.status === 'error' && p.channels.length === 0) {
    overlay = (
      <EmptyState icon="alert" title="Não foi possível carregar" message={p.error}>
        <button type="button" className="btn primary" onClick={p.onRetry}>
          Tentar de novo
        </button>
      </EmptyState>
    );
  } else if (p.channels.length === 0) {
    overlay = (
      <div style={{ position: 'relative', height: 320 }}>
        <EmptyState icon="live" title={p.emptyMessage.title} message={p.emptyMessage.message} />
      </div>
    );
  }

  const play = (index: number) => {
    p.onPlay(p.channels, index);
  };

  return (
    <div className="layer">
      <VirtualList
        items={p.channels}
        rowHeight={CHANNEL_ROW_HEIGHT}
        header={header}
        resetKey={p.resetKey}
        selectedIndex={p.selectedIndex}
        onSelect={p.onSelect}
        onActivate={(_, index) => {
          play(index);
        }}
        getKey={(c) => c.id}
        overlay={overlay}
        renderRow={(channel, index, style, selected) => (
          <ChannelRow
            channel={channel}
            index={index}
            style={style}
            selected={selected}
            favorite={p.favorites.has(channel.id)}
            clock={clock}
            onPlay={play}
            onSelect={p.onSelect}
          />
        )}
      />
    </div>
  );
}
