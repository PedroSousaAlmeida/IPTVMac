// @ts-check
/**
 * Screenshots da interface SEM janela visível: Chromium headless (Playwright) contra o
 * `vite preview` do build, com um servidor Xtream FALSO (respostas montadas aqui e entregues pelo
 * `page.route`, nada sai para a rede) e uma ponte da mpv falsa (a tela "Tocando" como no Electron).
 * Saída: ../../.review/ui-shots-netflix/*.png
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, '..', '..', '.review', 'ui-shots-netflix');
const PORT = 4180;
const SERVER = 'http://demo.iptv.local';

// ---------- Dados falsos ----------
const A = [
  'O Último',
  'A Cidade',
  'Noite',
  'O Farol',
  'Sombras',
  'Rota',
  'O Segredo',
  'Além',
  'A Casa',
  'Ecos',
  'Horizonte',
  'O Jardim',
  'Vento',
  'Maré',
  'O Relógio',
  'Fronteira',
];
const B = [
  'de Areia',
  'Perdida',
  'do Norte',
  'Vermelha',
  'Sem Fim',
  'das Estrelas',
  'do Silêncio',
  'em Chamas',
  'de Vidro',
  'Secreta',
  'do Inverno',
  'Distante',
  'de Ferro',
  'Azul',
  'da Meia-Noite',
  'Proibida',
];
const CATS = [
  'NETFLIX',
  'AMAZON PRIME VIDEO',
  'DISNEY+',
  'Lançamentos',
  'Ação',
  'Comédia',
  'Drama',
  'Terror',
  'Suspense',
  'Romance',
  'Animação',
  'Documentários',
  'Ficção científica',
  'Aventura',
  'Nacionais',
  'Família',
  'Guerra',
  'Faroeste',
  'Musicais',
  '4K UHD',
  'Legendados',
];
const SERIES_CATS = [
  'NETFLIX',
  'AMAZON PRIME VIDEO',
  'DISNEY+',
  'APPLETV+',
  'GLOBOPLAY',
  'HBO MAX',
  'PARAMOUNT+',
  'STAR+',
  'DISCOVERY+',
  'BRASIL PARALELO',
  'SERIES TV',
  'DORAMA',
  'NOVELAS',
  'DESENHOS',
  'CRUNCHYROLL',
  'SHORTS',
  'SHOWS',
];
const SERIES_GENRES = [
  'Drama',
  'Crime, Drama',
  'Sci-Fi & Fantasy',
  'Action & Adventure',
  'Comedy',
  'Drama, Comédia',
  'Mystery',
  'War & Politics',
  'Animation, Family',
  'Reality',
  'Documentary',
  'Kids',
  'Soap',
  'Western',
  'Romance, Drama',
  'Horror',
  'History',
  'Talk',
];
const LIVE_CATS = [
  'Abertos',
  'Notícias',
  'Esportes',
  'Filmes e séries',
  'Infantil',
  'Documentários',
  'Música',
];
const PALETTE = [
  ['#6e1527', '#1e0a10'],
  ['#1f3b5a', '#0b1420'],
  ['#5a4a1f', '#1c160a'],
  ['#2f5a3c', '#0c1a10'],
  ['#4b2a5e', '#150b1c'],
  ['#7a3b1c', '#200f07'],
  ['#1c5a5a', '#071a1a'],
  ['#5e2a3a', '#1a0a10'],
];
const NOW = Math.floor(Date.now() / 1000);

function title(i) {
  const a = A[i % A.length];
  const b = B[Math.floor(i / A.length) % B.length];
  const n = Math.floor(i / (A.length * B.length));
  return n > 0 ? `${a} ${b} ${n + 1}` : `${a} ${b}`;
}

const movies = Array.from({ length: 3200 }, (_, i) => ({
  num: i + 1,
  name: title(i),
  stream_type: 'movie',
  stream_id: 1000 + i,
  stream_icon: `${SERVER}/img/poster/${1000 + i}.svg`,
  rating: ((i * 37) % 50) / 10 + 5,
  added: String(NOW - i * 3600),
  category_id: String((i % CATS.length) + 1),
  container_extension: i % 3 === 0 ? 'mkv' : 'mp4',
}));
const series = Array.from({ length: 260 }, (_, i) => ({
  series_id: 5000 + i,
  name: `${title(i + 7)}: a série`.replace(
    'a série',
    ['Origens', 'Crônicas', 'A Série', 'Legado'][i % 4],
  ),
  cover: `${SERVER}/img/poster/${5000 + i}.svg`,
  rating: String(((i * 13) % 40) / 10 + 6),
  last_modified: NOW - i * 7200,
  category_id: String((i % SERIES_CATS.length) + 1),
  plot: 'Uma família guarda um segredo que atravessa gerações, até que um desaparecimento muda tudo.',
  genre: SERIES_GENRES[(i * 7) % SERIES_GENRES.length],
  releaseDate: `${2015 + (i % 10)}-03-12`,
}));
const CHANNEL_NAMES = [
  'Canal Aberto',
  'Notícias 24h',
  'Esporte Total',
  'Cine Clássico',
  'Kids',
  'Mundo Doc',
  'Música Ao Vivo',
  'Rede Sul',
  'Série Mania',
  'Arena',
  'Cultura',
  'Viagem',
];
const channels = Array.from({ length: 340 }, (_, i) => ({
  num: i + 1,
  name: `${CHANNEL_NAMES[i % CHANNEL_NAMES.length]}${i >= CHANNEL_NAMES.length ? ` ${Math.floor(i / CHANNEL_NAMES.length) + 1}` : ''} HD`,
  stream_id: 9000 + i,
  stream_icon: `${SERVER}/img/logo/${9000 + i}.svg`,
  epg_channel_id: `c${i}.br`,
  category_id: String((i % LIVE_CATS.length) + 1),
  tv_archive: 0,
}));
const PROGRAMS = [
  'Jornal da Manhã',
  'Futebol: Final do Estadual',
  'Sessão da Tarde',
  'Documentário: Oceanos',
  'Desenhos',
  'Show ao Vivo',
  'Debate',
  'Filme: Noite Distante',
  'Viagem pelo Sul',
  'Previsão do Tempo',
];

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const cats = (names) =>
  names.map((n, i) => ({ category_id: String(i + 1), category_name: n, parent_id: 0 }));

function api(params) {
  const action = params.get('action');
  switch (action) {
    case null:
      return {
        user_info: {
          auth: 1,
          status: 'Active',
          exp_date: String(NOW + 200 * 86400),
          is_trial: '0',
          active_cons: '0',
          max_connections: '2',
        },
        server_info: { url: 'demo.iptv.local' },
      };
    case 'get_vod_categories':
      return cats(CATS);
    case 'get_vod_streams':
      return movies;
    case 'get_series_categories':
      return cats(SERIES_CATS);
    case 'get_series':
      return series;
    case 'get_live_categories':
      return cats(LIVE_CATS);
    case 'get_live_streams':
      return channels;
    case 'get_vod_info': {
      const id = Number(params.get('vod_id'));
      return {
        info: {
          description:
            'Depois de anos longe de casa, uma cartógrafa volta à cidade costeira onde cresceu para mapear o farol abandonado. Entre marés e lembranças, ela descobre que o mapa que procura talvez seja o da própria família.',
          actors: 'Helena Prado, Rafael Monte, Inês Duarte, Caio Ventura',
          director: 'Marta Albuquerque',
          genre: 'Drama, Mistério',
          releasedate: '2024-08-15',
          duration_secs: 6120,
          rating: '7.8',
          backdrop_path: [`${SERVER}/img/backdrop/${id}.svg`],
          movie_image: `${SERVER}/img/poster/${id}.svg`,
          youtube_trailer: '',
        },
        movie_data: { stream_id: id },
      };
    }
    case 'get_series_info': {
      const id = Number(params.get('series_id'));
      const ep = (s, e) => ({
        id: String(id * 100 + s * 20 + e),
        episode_num: e,
        title: `Série - S0${s}E0${e} - ${['O Começo', 'Correnteza', 'A Carta', 'Vigília', 'Raízes', 'O Retorno', 'Marcas', 'Final'][e - 1]}`,
        container_extension: 'mkv',
        info: {
          duration_secs: 2700 + e * 60,
          plot: 'Um telefonema antigo reabre o caso. Enquanto isso, a cidade se prepara para a tempestade.',
          movie_image: `${SERVER}/img/thumb/${id}-${s}-${e}.svg`,
          rating: '8.1',
        },
      });
      return {
        seasons: [1, 2, 3].map((n) => ({ season_number: n, name: `Temporada ${n}` })),
        info: {
          plot: 'Uma família guarda um segredo que atravessa gerações, até que um desaparecimento muda tudo.',
          cast: 'Ana Lis, Pedro Saraiva, Clara Moura',
          director: 'Júlio Ramos',
          genre: 'Drama, Suspense',
          releaseDate: '2021-03-12',
          rating: '8.4',
          backdrop_path: [`${SERVER}/img/backdrop/${id}.svg`],
        },
        episodes: {
          1: [1, 2, 3, 4, 5, 6, 7, 8].map((e) => ep(1, e)),
          2: [1, 2, 3, 4, 5, 6].map((e) => ep(2, e)),
          3: [1, 2, 3, 4].map((e) => ep(3, e)),
        },
      };
    }
    case 'get_short_epg': {
      const id = Number(params.get('stream_id'));
      const start = NOW - ((id * 977) % 3000);
      return {
        epg_listings: [0, 1, 2].map((k) => ({
          id: String(k),
          title: b64(PROGRAMS[(id + k) % PROGRAMS.length]),
          description: '',
          start_timestamp: String(start + k * 3600),
          stop_timestamp: String(start + (k + 1) * 3600),
        })),
      };
    }
    default:
      return [];
  }
}

function escapeXml(s) {
  return s.replace(
    /[<>&"]/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c] ?? c,
  );
}

/** Capa falsa: degradê + título em serifa, como uma cartela. */
function posterSvg(id, w, h, label) {
  const [c1, c2] = PALETTE[id % PALETTE.length];
  const words = label.split(' ');
  const lines = [];
  for (const w2 of words) {
    const last = lines[lines.length - 1];
    if (last && (last + ' ' + w2).length <= 12) lines[lines.length - 1] = `${last} ${w2}`;
    else lines.push(w2);
  }
  const text = lines
    .slice(0, 4)
    .map(
      (l, i) =>
        `<text x="50%" y="${h * 0.62 + i * (w * 0.13)}" text-anchor="middle" font-family="Georgia, serif" font-size="${w * 0.11}" fill="#f4ece2" font-weight="700">${escapeXml(l)}</text>`,
    )
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<defs><linearGradient id="g" x1="0" y1="0" x2="0.6" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>
<radialGradient id="r" cx="0.5" cy="0.25" r="0.6"><stop offset="0" stop-color="#f2b65a" stop-opacity="0.35"/><stop offset="1" stop-color="#f2b65a" stop-opacity="0"/></radialGradient></defs>
<rect width="100%" height="100%" fill="url(#g)"/><rect width="100%" height="100%" fill="url(#r)"/>
<circle cx="${w / 2}" cy="${h * 0.3}" r="${w * 0.16}" fill="none" stroke="#f2b65a" stroke-opacity="0.55" stroke-width="${w * 0.012}"/>
${text}</svg>`;
}

/** Fundo falso 16:9: céu em degradê, "sol" de tungstênio e horizonte (lembra um still de filme). */
function backdropSvg(id) {
  const [c1, c2] = PALETTE[id % PALETTE.length];
  const sx = 900 + (id % 5) * 120;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900">
<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c2}"/><stop offset="0.65" stop-color="${c1}"/><stop offset="1" stop-color="#f2b65a" stop-opacity="0.55"/></linearGradient>
<radialGradient id="sun" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#ffe2a8"/><stop offset="0.5" stop-color="#f2b65a" stop-opacity="0.6"/><stop offset="1" stop-color="#f2b65a" stop-opacity="0"/></radialGradient></defs>
<rect width="1600" height="900" fill="url(#sky)"/>
<circle cx="${sx}" cy="560" r="260" fill="url(#sun)"/>
<path d="M0 640 L220 560 L420 610 L640 520 L860 600 L1080 540 L1300 610 L1600 530 L1600 900 L0 900Z" fill="#12090c" opacity="0.92"/>
<path d="M0 720 L300 660 L620 700 L980 650 L1300 700 L1600 660 L1600 900 L0 900Z" fill="#0a0507"/>
</svg>`;
}

function image(path) {
  const m = /\/img\/(poster|backdrop|thumb|logo)\/([\w-]+)\.svg$/.exec(path);
  if (!m) return null;
  const [, kind, raw] = m;
  const id = Number(raw.split('-')[0]);
  if (kind === 'logo') {
    const ch = channels.find((c) => c.stream_id === id);
    const label = (ch?.name ?? 'TV').split(' ')[0];
    const [c1] = PALETTE[id % PALETTE.length];
    return `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100"><rect rx="14" width="160" height="100" fill="${c1}"/><text x="80" y="60" text-anchor="middle" font-family="Segoe UI, Arial" font-weight="800" font-size="22" fill="#f4ece2">${escapeXml(label.toUpperCase())}</text></svg>`;
  }
  const item = movies.find((x) => x.stream_id === id) ?? series.find((x) => x.series_id === id);
  const label = item?.name ?? 'Episódio';
  if (kind === 'poster') return posterSvg(id, 342, 513, label);
  if (kind === 'backdrop') return backdropSvg(id);
  return posterSvg(id + 3, 1280, 720, '');
}

/** Ponte da mpv falsa (como a do preload do Electron): responde como se tocasse. */
const FAKE_DESKTOP = `
(() => {
  const listeners = new Set();
  const emit = (m) => listeners.forEach((l) => l(m));
  let live = false;
  window.iptvDesktop = {
    platform: 'win32',
    mpv: {
      start: () => Promise.resolve(true),
      command: (args) => {
        if (args[0] === 'loadfile') {
          live = String(args[1]).includes('/live/');
          setTimeout(() => {
            emit({ event: 'file-loaded' });
            emit({ event: 'property-change', name: 'pause', data: false });
            if (!live) {
              emit({ event: 'property-change', name: 'duration', data: 6120 });
              emit({ event: 'property-change', name: 'time-pos', data: 2314 });
            }
          }, 250);
        }
      },
      quit: () => {},
      onMessage: (l) => { listeners.add(l); return () => listeners.delete(l); },
    },
  };
})();
`;

// ---------- Execução ----------
async function waitForServer(url, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      // ainda subindo
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('vite preview não subiu');
}

async function main() {
  mkdirSync(outDir, { recursive: true });
  const preview = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
    cwd: root,
    stdio: 'ignore',
  });
  try {
    await waitForServer(`http://localhost:${PORT}/`);
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
    });
    await context.addInitScript(FAKE_DESKTOP);
    await context.route(`${SERVER}/**`, async (route) => {
      const url = new URL(route.request().url());
      const cors = { 'access-control-allow-origin': '*' };
      if (url.pathname.endsWith('/player_api.php')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: cors,
          body: JSON.stringify(api(url.searchParams)),
        });
        return;
      }
      const svg = image(url.pathname);
      if (svg) {
        await route.fulfill({
          status: 200,
          contentType: 'image/svg+xml',
          headers: cors,
          body: svg,
        });
        return;
      }
      await route.fulfill({ status: 404, headers: cors, body: '' });
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    /** Chip pelo nome exato (o rótulo do botão é "<nome> <contagem>"). */
    const chip = (group, label) =>
      page
        .getByRole('group', { name: group })
        .getByRole('button', { name: new RegExp(`^${label}( |$)`) });
    const shot = async (name) => {
      await page.waitForTimeout(450);
      await page.screenshot({ path: join(outDir, `${name}.png`) });
      console.log(`  ${name}.png`);
    };

    await page.goto(`http://localhost:${PORT}/`);
    await page.getByPlaceholder('Cole seu link M3U').waitFor();
    await shot('00-login');
    await page
      .getByPlaceholder('Cole seu link M3U')
      .fill(`${SERVER}/get.php?username=demo&password=demo123&type=m3u_plus`);
    await page.getByPlaceholder('Nome da lista (opcional)').fill('Lista da casa');
    await page.locator('h1').click(); // tira o foco: a senha some do campo
    await shot('00b-login-link');
    await page.getByRole('button', { name: 'Entrar' }).click();

    // Início: destaque + fileiras (filmes e séries juntos).
    await page.locator('.home-hero .hero-title').waitFor();
    await page.locator('.row-card').first().waitFor();
    await page.waitForTimeout(1200); // destaque busca detalhes/fundo
    await shot('01-inicio');
    // Mouse em cima de uma capa: zoom, título/nota e as setas ‹ › da fileira.
    const firstRow = page.locator('.shelf-row').first();
    await firstRow.locator('.row-card').nth(2).hover();
    await shot('02-inicio-hover-setas');
    await firstRow.locator('.shelf-arrow.right').click();
    await page.waitForTimeout(700);
    await shot('03-inicio-fileira-rolada');
    // Rolar a página: barra de cima escura, fileiras de plataforma e gênero.
    await page.mouse.move(700, 500);
    await page.mouse.wheel(0, 900);
    await page.waitForTimeout(600);
    await shot('04-inicio-rolado');
    await page.mouse.wheel(0, -2000);
    await page.waitForTimeout(400);

    // Filmes: Início da seção.
    await page.getByRole('tab', { name: 'Filmes' }).click();
    await page.locator('.home-hero .hero-title').waitFor();
    await page.waitForTimeout(1000);
    await shot('05-filmes');

    // Detalhes de um filme → Assistir (tela "Tocando") → Parar → Voltar (mesma rolagem).
    await page.mouse.wheel(0, 500);
    await page.waitForTimeout(400);
    const before = await page
      .locator('.home-scroller')
      .first()
      .evaluate((el) => el.scrollTop);
    await page
      .locator('.shelf-row .row-card-btn')
      .nth(3)
      .click({ position: { x: 24, y: 40 } });
    await page.locator('.detail .display').waitFor();
    await page.waitForTimeout(700);
    await shot('06-filme-detalhes');
    await page.getByRole('button', { name: /^Assistir$/ }).click();
    await page.locator('.now-playing:not([hidden]) .np-progress').waitFor();
    await shot('07-tocando');
    await page.getByRole('button', { name: 'Parar' }).click();
    await page.getByRole('button', { name: 'Voltar' }).click();
    await page.locator('.detail').waitFor({ state: 'detached' });
    const after = await page
      .locator('.home-scroller')
      .first()
      .evaluate((el) => el.scrollTop);
    if (Math.abs(after - before) > 2)
      throw new Error(`Voltar perdeu a rolagem (${before} → ${after})`);
    await page.mouse.wheel(0, -2000);
    await page.waitForTimeout(500);
    await shot('08-filmes-continuar');

    // Séries + lista suspensa de Categoria aberta.
    await page.getByRole('tab', { name: 'Séries' }).click();
    await page.locator('.home-hero .hero-title').waitFor();
    await page.waitForTimeout(1000);
    await shot('09-series');
    await page.locator('.dropdown-btn').click();
    await page.locator('.dropdown-panel').waitFor();
    await shot('10-dropdown-aberto');
    await page.locator('.dropdown-search input').fill('net');
    await page.waitForTimeout(200);
    await shot('10b-dropdown-busca');
    await page.getByRole('option', { name: /^Netflix/ }).click();
    await page.locator('.poster-cell').first().waitFor();
    await page.waitForTimeout(600);
    await shot('11-categoria-netflix');
    await chip('Gênero', 'Drama').click();
    await page.waitForTimeout(500);
    await shot('11b-categoria-netflix-drama');
    await page.locator('.poster-cell').first().click();
    await page.locator('.episode-row').first().waitFor();
    await page.waitForTimeout(600);
    await shot('12-serie-detalhes');
    await page.keyboard.press('Escape');
    await page.locator('.detail').waitFor({ state: 'detached' });
    await page.keyboard.press('Escape'); // categoria → Início da seção
    await page.locator('.home-hero').first().waitFor();

    // Busca no Início (filmes e séries).
    await page.getByRole('tab', { name: 'Início' }).click();
    await page.locator('.home-hero .hero-title').waitFor();
    await page.locator('.search-toggle').click();
    await page.keyboard.type('sombras');
    await page.locator('.search-results .row-card').first().waitFor();
    await page.waitForTimeout(500);
    await shot('13-busca-inicio');
    await page.keyboard.press('Escape');

    // TV ao vivo.
    await page.getByRole('tab', { name: 'TV ao vivo' }).click();
    await page.locator('.channel-row').first().waitFor();
    await page.waitForTimeout(1500); // guia (EPG) das linhas visíveis
    await shot('14-tv-ao-vivo');
    await page.locator('.dropdown-btn').click();
    await page.locator('.dropdown-panel').waitFor();
    await shot('14b-tv-ao-vivo-categorias');
    await page.getByRole('option', { name: /^Esportes/ }).click();
    await page.waitForTimeout(500);
    await page.locator('.channel-row').nth(1).click();
    await page.locator('.now-playing:not([hidden])').waitFor();
    await shot('15-tocando-ao-vivo');
    await page.getByRole('button', { name: 'Parar' }).click();

    // Menu do canto → Configurações.
    await page.locator('.profile-btn').click();
    await page.locator('.profile-menu').waitFor();
    await shot('16-menu-lista');
    await page.getByRole('menuitem', { name: 'Configurações' }).click();
    await page.locator('.dialog').waitFor();
    await shot('17-configuracoes');
    await page.keyboard.press('Escape');

    // Janela menor (o layout se adapta).
    await page.setViewportSize({ width: 1024, height: 680 });
    await page.getByRole('tab', { name: 'Início' }).click();
    await page.locator('.home-hero .hero-title').waitFor();
    await page.waitForTimeout(900);
    await shot('18-janela-menor-inicio');
    await page.getByRole('tab', { name: 'Filmes' }).click();
    await page.locator('.dropdown-btn').click();
    await page.getByRole('option', { name: /^Terror/ }).click();
    await page.locator('.poster-cell').first().waitFor();
    await shot('19-janela-menor-categoria');

    await browser.close();
    if (errors.length) {
      console.error(`Erros na página:\n${errors.join('\n')}`);
      process.exitCode = 1;
    }
  } finally {
    preview.kill();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
