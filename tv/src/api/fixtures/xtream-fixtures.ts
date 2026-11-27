// Dados falsos no formato dos servidores Xtream reais (tipos inconsistentes de propósito).

export const vodStreamsFixture: unknown = [
  {
    num: 1,
    name: ' Ação Épica ',
    stream_type: 'movie',
    stream_id: '101',
    stream_icon: 'http://img.example.test/101.jpg',
    rating: '7.239',
    rating_5based: 3.6,
    added: '1700000000',
    category_id: 5,
    container_extension: 'MKV',
  },
  { stream_id: 102, name: '', stream_icon: '/tmdbpath.jpg', rating: 0, rating_5based: '4,5' },
  {
    stream_id: 103,
    name: 'Hack',
    stream_icon: 'file:///etc/passwd',
    container_extension: 'mp4/../x',
  },
  { stream_id: 'abc', name: 'sem id válido' },
  { name: 'sem id' },
  null,
  'lixo',
  { stream_id: 7.5, name: 'id fracionado' },
];

export const categoriesFixture: unknown = [
  { category_id: '5', category_name: 'Ação', parent_id: 0 },
  { category_id: 6, category_name: null },
  { category_name: 'sem id' },
];

export const seriesFixture: unknown = [
  {
    series_id: '9',
    name: 'Série X',
    cover: 'https://img.example.test/s9.jpg',
    rating: '8',
    last_modified: 1700000500,
    category_id: '3',
    plot: 'N/A',
    genre: 'Drama',
    releaseDate: '2019-05-24',
    backdrop_path: [null, 'https://img.example.test/b9.jpg'],
  },
];

export const liveStreamsFixture: unknown = [
  {
    num: '12',
    name: 'Canal Um HD',
    stream_id: 501,
    stream_icon: 'http://logo.example.test/1.png',
    epg_channel_id: 'canal1.br',
    category_id: '2',
    tv_archive: '1',
  },
  { num: 0, name: null, stream_id: '502', stream_icon: '', epg_channel_id: 'null', tv_archive: 0 },
];

export const vodInfoFixture: unknown = {
  info: {
    description: 'Um filme.',
    actors: 'Fulano, Beltrano',
    director: '',
    genre: 'Ação',
    releasedate: '24/05/2019',
    duration_secs: '',
    duration: '01:47:39',
    rating: '7.5',
    backdrop_path: '/fundo.jpg',
    movie_image: 'http://img.example.test/capa.jpg',
    youtube_trailer: 'dQw4w9WgXcQ',
  },
  movie_data: { stream_id: 101 },
};

export const seriesInfoDictFixture: unknown = {
  seasons: [
    { season_number: 1, name: 'Season 1', cover: 'http://img.example.test/t1.jpg' },
    { season_number: '2', name: 'O Recomeço' },
  ],
  info: { plot: 'Sinopse', episode_run_time: '45' },
  episodes: {
    '2': [
      { id: '23', episode_num: 1, title: 'Série X - S02E01 - Volta', container_extension: 'mkv' },
    ],
    '1': [
      { id: '12', episode_num: '2', title: 'Segundo', info: [] },
      { id: '11', episode_num: 1, title: 'S01E01', info: { duration_secs: 2700, plot: 'P1' } },
      { id: 'x', title: 'sem id' },
    ],
    '0': { '0': { id: '1', episode_num: 1, title: 'Bastidores' } },
    '3': null,
  },
};

export const seriesInfoNestedFixture: unknown = {
  info: [],
  episodes: [[{ id: 1, episode_num: 1 }], [{ id: 2, episode_num: 1 }]],
};

export const seriesInfoFlatFixture: unknown = {
  episodes: [
    { id: 5, season: 1, episode_num: 2 },
    { id: 4, season: 1, episode_num: 1 },
    { id: 4, season: 1, episode_num: 1 },
  ],
};

/** "Jornal Nacional" e "Novela das Nove" em base64. */
export const shortEpgFixture: unknown = {
  epg_listings: [
    {
      id: '1',
      title: 'Tm92ZWxhIGRhcyBOb3Zl',
      description: '',
      start: '2026-11-27 21:00:00',
      end: '2026-11-27 22:00:00',
    },
    {
      id: '2',
      title: 'Sm9ybmFsIE5hY2lvbmFs',
      description: 'VGV4dG8gw6kgYWNlbnR1YWRv',
      start_timestamp: '1795浪',
      start: '2026-11-27 20:00:00',
      end: '2026-11-27 21:00:00',
    },
    { id: '3', title: 'SFNE', start_timestamp: 100, stop_timestamp: 50 },
  ],
};

export const authOkFixture: unknown = {
  user_info: {
    auth: 1,
    status: 'Active',
    exp_date: '1900000000',
    is_trial: '0',
    active_cons: '1',
    max_connections: '2',
  },
  server_info: { url: 'example.test' },
};
