-- Testes das funções puras do mpv-config/scripts/iptv-info.lua (sem mpv, sem janela).
-- Rodado pelo test/iptv-info.test.mjs: luajit test/iptv-info.test.lua <caminho do script>
_G.IPTV_INFO_TEST = true
local M = dofile(arg[1])

local failures, count = 0, 0
local function eq(actual, expected, label)
	count = count + 1
	if actual ~= expected then
		failures = failures + 1
		io.stderr:write(string.format('FALHOU %s\n  esperado: %s\n  veio:     %s\n', label, tostring(expected), tostring(actual)))
	end
end
local function ok(cond, label) eq(not not cond, true, label) end

-- Texto
eq(M.clean_text('  Duna\n\tParte  Dois ', 50), 'Duna Parte Dois', 'clean_text junta espaços/controle')
eq(M.clean_text('', 10), nil, 'clean_text vazio')
eq(M.clean_text(42, 10), nil, 'clean_text não-string')
eq(M.clean_text('ação ação ação', 6), 'ação…', 'clean_text corta por caractere UTF-8')
eq(M.ass_escape('a{\\b}c'), 'a\\{\\\239\187\191b\\}c', 'ass_escape')

local lines = M.wrap('um dois três quatro cinco seis sete oito', 10, 2)
eq(#lines, 2, 'wrap limita linhas')
eq(lines[1], 'um dois', 'wrap linha 1')
ok(lines[2]:sub(-3) == '…', 'wrap termina em reticências')
eq(#M.wrap('curto', 20, 4), 1, 'wrap texto curto')
ok(#M.utf8_chars(M.wrap(string.rep('x', 50), 10, 2)[1]) <= 11, 'wrap corta palavra gigante')

-- Infos do app
local info = M.sanitize_info({ year = 2024, rating = 7.86, plot = 'Paul\nAtreides', episode = 'S01E02 · Piloto', extra = 'x' })
eq(info.year, 2024, 'ano')
eq(info.rating, 7.9, 'nota arredondada')
eq(info.plot, 'Paul Atreides', 'sinopse limpa')
eq(info.episode, 'S01E02 · Piloto', 'episódio')
eq(info.extra, nil, 'campo estranho fora')
eq(info.live, false, 'live padrão')
local bad = M.sanitize_info({ year = 1500, rating = 11, plot = 'veja http://srv/u/p/1.mkv', episode = '${path}', live = true })
eq(bad.year, nil, 'ano inválido')
eq(bad.rating, nil, 'nota inválida')
eq(bad.plot, nil, 'sinopse com URL descartada')
eq(bad.episode, nil, 'episódio com ${ descartado')
eq(bad.live, true, 'live')
eq(next(M.sanitize_info('x')), nil, 'não-tabela vira vazio')
ok(#M.utf8_chars(M.sanitize_info({ plot = string.rep('a ', 1000) }).plot) <= M.MAX_PLOT, 'sinopse limitada')

-- Meta e tempo
eq(M.format_duration(6720), '1h 52min', 'duração h+min')
eq(M.format_duration(2880), '48min', 'duração min')
eq(M.format_duration(3600), '1h', 'duração hora cheia')
eq(M.format_duration(0), nil, 'duração zero')
eq(M.format_rating(7.8), '★ 7,8', 'nota com vírgula')
eq(M.meta_line({ year = 2024, rating = 7.8, episode = 'S01E02 · Piloto' }, 6720), '2024 · ★ 7,8 · 1h 52min · S01E02 · Piloto', 'meta completa')
eq(M.meta_line({ live = true, year = 2020 }, 100), '2020', 'meta ao vivo sem duração')
eq(M.meta_line({}, nil), '', 'meta vazia')

local fake_date = function(fmt, t) return fmt .. '@' .. t end
eq(M.ends_at_line(1000, 4200, fake_date), 'Termina às %H:%M@5200 · faltam 1h 10min', 'termina às usa agora + restante')
eq(M.ends_at_line(1000, nil, fake_date), nil, 'sem restante')
ok(M.ends_at_line(os.time(), 60):match('^Termina às %d%d:%d%d · faltam 1min$'), 'termina às com hora local')
eq(M.remaining(100, 40, 2, nil), 30, 'restante considera a velocidade')
eq(M.remaining(100, 40, 2, 12), 12, 'restante usa playtime-remaining')
eq(M.remaining(nil, 40, 1, nil), nil, 'restante sem duração')

-- Linha técnica
local tracks = {
	{ id = 1, type = 'video', selected = true, codec = 'hevc' },
	{ id = 1, type = 'audio', selected = true, lang = 'por', ['demux-channel-count'] = 6 },
	{ id = 2, type = 'audio', selected = false, lang = 'eng' },
	{ id = 1, type = 'sub', selected = false, lang = 'por' },
}
eq(M.tech_line({ w = 1920, h = 800, video_codec = 'hevc', channels = 6, tracks = tracks }), '1080p · HEVC · 5.1 · Áudio PT · Legenda: desligada', 'linha técnica')
tracks[4].selected = true
eq(M.tech_line({ w = 1280, h = 720, tracks = tracks }), '720p · HEVC · 5.1 · Áudio PT · Legenda: PT', 'linha técnica com legenda (dados da faixa)')
eq(M.tech_line({ h = 2160, video_codec = 'h264', channels = 2, tracks = { { type = 'audio', selected = true } } }), '4K · H.264 · Estéreo · Áudio · Sem legenda', 'sem idioma e sem legendas')
eq(M.lang_label('pt-BR'), 'PT', 'idioma pt-BR')
eq(M.lang_label('und'), nil, 'und')
eq(M.lang_label('hun'), 'HUN', 'idioma desconhecido')
eq(M.resolution_label(720, 576), '576p', 'SD')

-- Desenho
eq(M.title_without_episode('Breaking Bad · S01E02 · Piloto', 'S01E02 · Piloto'), 'Breaking Bad', 'título sem o episódio')
eq(M.title_without_episode('Filme', 'S01E02'), 'Filme', 'título sem sufixo igual')
eq(M.title_without_episode('Filme', nil), 'Filme', 'título sem episódio')
local s = { mode = 'pause', title = 'Duna: Parte Dois', info = { year = 2024, rating = 8.6, plot = 'Paul se junta aos Fremen.' }, duration = 9960, remaining = 3600, now = 0, tech = '1080p · HEVC', date = fake_date }
local ass = M.build(s, 1920, 1080)
ok(ass:find('Duna: Parte Dois', 1, true), 'título na pausa')
ok(ass:find('2024 · ★ 8,6 · 2h 46min', 1, true), 'meta na pausa')
ok(ass:find('Paul se junta aos Fremen.', 1, true), 'sinopse na pausa')
ok(ass:find('Termina às', 1, true), 'termina às na pausa')
ok(ass:find('1080p · HEVC', 1, true), 'linha técnica na pausa')
ok(ass:find('PAUSADO', 1, true), 'marca de pausa')
ok(ass:find('&H110D17&', 1, true), 'gradiente na cor do fundo')
ok(ass:find('&H5AB6F2&', 1, true), 'destaque âmbar')
ok(not ass:find('http', 1, true), 'nada de URL')
ok(not ass:find('\\pos%(%d+,%-'), 'nenhuma linha acima da tela')
local small = M.build(s, 640, 360)
ok(small:find('Duna', 1, true) and #small > 0, 'janela pequena desenha')
eq(M.build(s, 0, 0), '', 'sem dimensões')

local live = M.build({ mode = 'intro', title = 'Globo HD', info = { live = true }, remaining = 100, date = fake_date }, 1920, 1080)
ok(live:find('Globo HD', 1, true), 'ao vivo: canal')
ok(live:find('AO VIVO', 1, true), 'ao vivo: marca')
ok(not live:find('Termina', 1, true), 'ao vivo: sem termina às')
local intro = M.build({ mode = 'intro', title = 'Filme', info = { plot = 'não aparece' }, remaining = 100, now = 0, date = fake_date }, 1920, 1080)
ok(intro:find('Termina às', 1, true), 'abertura: termina às')
ok(not intro:find('não aparece', 1, true), 'abertura: sem sinopse')
ok(M.build({ mode = 'pause', info = {} }, 1920, 1080):find('M.E.U', 1, true), 'sem título: M.E.U')

-- Menu da engrenagem
local menu = M.settings_menu({ tracks = tracks, speed = 1.5, w = 1920, h = 1080, video_codec = 'hevc', hwdec = 'd3d11va', channels = 6, audio_codec = 'eac3', samplerate = 48000, fps = 23.976, cache = 12.4, drops = 0 })
eq(menu.type, 'iptv-settings', 'tipo do menu')
eq(menu.items[1].id, 'audio', 'menu: áudio')
eq(menu.items[2].id, 'sub', 'menu: legenda')
eq(menu.items[3].id, 'speed', 'menu: velocidade')
eq(menu.items[4].id, 'info', 'menu: informações')
eq(menu.items[1].items[1].title, 'Português', 'faixa de áudio com nome')
eq(menu.items[1].items[1].active, true, 'faixa atual ativa')
eq(menu.items[1].items[2].value[3], '2', 'comando da faixa')
eq(menu.items[2].items[1].title, 'Desligada', 'legenda desligada')
eq(menu.items[2].items[1].active, false, 'legenda ligada: desligada inativa')
eq(menu.items[3].hint, '1,5x', 'velocidade atual')
eq(#menu.items[3].items, 6, 'velocidades 0,75–2x')
eq(menu.items[3].items[1].title, '0,75x', 'velocidade mínima')
eq(menu.items[3].items[6].value[3], '2', 'velocidade máxima')
local info_hints = {}
for _, it in ipairs(menu.items[4].items) do info_hints[it.title] = it.hint end
eq(info_hints['Resolução'], '1080p (1920×1080)', 'info: resolução')
eq(info_hints['Decodificação'], 'hardware (d3d11va)', 'info: hwdec')
eq(info_hints['Áudio'], 'E-AC3 · 5.1 · 48 kHz', 'info: áudio')
eq(info_hints['Quadros'], '23,976 fps', 'info: fps')
eq(M.settings_menu({ tracks = {}, live = true }).items[3].id, 'info', 'ao vivo sem velocidade')
eq(M.settings_menu({ tracks = {} }).items[1].items[1].title, 'Nenhuma faixa', 'sem faixas de áudio')

if failures > 0 then
	io.stderr:write(failures .. ' de ' .. count .. ' falharam\n')
	os.exit(1)
end
print(count .. ' verificações ok')
