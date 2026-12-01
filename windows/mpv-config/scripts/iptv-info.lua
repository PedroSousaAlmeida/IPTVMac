-- iptv-info.lua: informações do item na mpv do app IPTV (Windows).
--
-- * Tela de pausa estilo streaming: gradiente escuro à esquerda/embaixo, título, linha de meta
--   (ano · nota · duração · episódio), sinopse e "Termina às HH:MM". Some ao despausar.
-- * Ao abrir o arquivo: título + "Termina às" por alguns segundos.
-- * Linha técnica (1080p · HEVC · 5.1 · Áudio PT · Legenda: desligada) em
--   `user-data/iptv/tech`, que a uosc mostra embaixo do título (`top_bar_alt_title`).
-- * Menu da engrenagem (botão na barra da uosc): Áudio, Legenda, Velocidade, Qualidade e
--   informações. Abre pela uosc (`script-message-to uosc open-menu`).
--
-- Dados do item: o app manda `script-message-to iptv_info info <json>` depois do loadfile
-- ({year?, rating?, plot?, episode?, live?}, só texto). O título vem de `force-media-title`.
-- Nada aqui lê ou mostra `path`/`filename`/`stream-open-filename` (a URL leva a senha).
--
-- As funções puras ficam em `M` (testadas com luajit em windows/test/iptv-info.test.lua).

local M = {}

-- Cores do app em ASS (BGR): fundo #170D11, texto #F4ECE2, secundário #A8969A, destaque #F2B65A.
M.COLOR_BG = '110D17'
M.COLOR_TEXT = 'E2ECF4'
M.COLOR_MUTED = '9A96A8'
M.COLOR_ACCENT = '5AB6F2'

M.MAX_PLOT = 600
M.MAX_EPISODE = 160
M.MAX_TITLE = 200

--[[ Texto ]]

--- Lista de caracteres (codepoints UTF-8 como strings). Bytes inválidos viram '?'.
function M.utf8_chars(s)
	local out = {}
	local i, n = 1, #s
	while i <= n do
		local c = s:byte(i)
		local len = c < 0x80 and 1 or c >= 0xF0 and 4 or c >= 0xE0 and 3 or c >= 0xC0 and 2 or 0
		if len == 0 or i + len - 1 > n then
			out[#out + 1] = '?'
			i = i + 1
		else
			out[#out + 1] = s:sub(i, i + len - 1)
			i = i + len
		end
	end
	return out
end

--- Tira caracteres de controle, junta espaços e limita a `max` caracteres (com "…").
function M.clean_text(s, max)
	if type(s) ~= 'string' then return nil end
	s = s:gsub('%c', ' '):gsub('%s+', ' '):gsub('^ ', ''):gsub(' $', '')
	if s == '' then return nil end
	local chars = M.utf8_chars(s)
	if max and #chars > max then
		return (table.concat(chars, '', 1, max - 1):gsub(' $', '')) .. '…'
	end
	return table.concat(chars)
end

--- Texto literal no ASS (sem tags): mesmo truque da uosc para `\`, e chaves escapadas.
function M.ass_escape(s)
	return (s:gsub('\\', '\\\239\187\191'):gsub('{', '\\{'):gsub('}', '\\}'):gsub('\n', ' '))
end

--- Quebra em linhas de até `width` caracteres (estimativa), no máximo `max_lines`.
--- A última linha cortada termina em "…".
function M.wrap(s, width, max_lines)
	local lines, line, line_len = {}, '', 0
	local words = {}
	for w in s:gmatch('%S+') do words[#words + 1] = w end
	local truncated = false
	for idx, w in ipairs(words) do
		local wl = #M.utf8_chars(w)
		if line_len == 0 then
			line, line_len = w, wl
		elseif line_len + 1 + wl <= width then
			line, line_len = line .. ' ' .. w, line_len + 1 + wl
		else
			lines[#lines + 1] = line
			if #lines >= max_lines then
				truncated = true
				break
			end
			line, line_len = w, wl
		end
		if idx == #words then lines[#lines + 1] = line end
	end
	if truncated then
		local last = M.utf8_chars(lines[#lines])
		if #last > width - 1 then last = { table.concat(last, '', 1, width - 1) } end
		lines[#lines] = (table.concat(last):gsub('[%s%p]+$', '')) .. '…'
	end
	-- Uma palavra só, maior que a linha: corta.
	for i, l in ipairs(lines) do
		local chars = M.utf8_chars(l)
		if #chars > width + 1 then lines[i] = table.concat(chars, '', 1, width - 1) .. '…' end
	end
	return lines
end

--[[ Infos do item ]]

--- Valida o JSON do app (já decodificado). Campos estranhos e URLs são descartados.
function M.sanitize_info(data)
	local info = {}
	if type(data) ~= 'table' then return info end
	if type(data.year) == 'number' and data.year >= 1880 and data.year <= 2100 then
		info.year = math.floor(data.year)
	end
	if type(data.rating) == 'number' and data.rating > 0 and data.rating <= 10 then
		info.rating = math.floor(data.rating * 10 + 0.5) / 10
	end
	local function text(v, max)
		local t = M.clean_text(v, max)
		if t and (t:find('://', 1, true) or t:find('${', 1, true)) then return nil end
		return t
	end
	info.plot = text(data.plot, M.MAX_PLOT)
	info.episode = text(data.episode, M.MAX_EPISODE)
	info.live = data.live == true
	return info
end

--- "1h 52min", "48min", "1h".
function M.format_duration(secs)
	if type(secs) ~= 'number' or secs <= 0 then return nil end
	local mins = math.floor(secs / 60 + 0.5)
	if mins < 1 then return '1min' end
	local h, m = math.floor(mins / 60), mins % 60
	if h == 0 then return m .. 'min' end
	if m == 0 then return h .. 'h' end
	return h .. 'h ' .. m .. 'min'
end

--- Nota com vírgula: 7.8 → "★ 7,8".
function M.format_rating(r)
	if type(r) ~= 'number' then return nil end
	return (string.format('★ %.1f', r):gsub('%.', ','))
end

--- Linha de meta: ano · nota · duração · episódio.
function M.meta_line(info, duration)
	local parts = {}
	if info.year then parts[#parts + 1] = tostring(info.year) end
	local r = M.format_rating(info.rating)
	if r then parts[#parts + 1] = r end
	if not info.live then
		local d = M.format_duration(duration)
		if d then parts[#parts + 1] = d end
	end
	if info.episode then parts[#parts + 1] = info.episode end
	return table.concat(parts, ' · ')
end

--- "Termina às 22:47 · faltam 1h 10min". `remaining` já em tempo real (considerando a velocidade).
--- `date` é injetável nos testes (padrão: os.date, hora local).
function M.ends_at_line(now, remaining, date)
	if type(remaining) ~= 'number' or remaining < 0 then return nil end
	date = date or os.date
	local text = 'Termina às ' .. date('%H:%M', math.floor(now + remaining + 0.5))
	local left = M.format_duration(remaining)
	if left then text = text .. ' · faltam ' .. left end
	return text
end

--- Tempo restante em tempo real: `playtime-remaining` da mpv (já divide pela velocidade) ou a conta.
function M.remaining(duration, pos, speed, playtime_remaining)
	if type(playtime_remaining) == 'number' and playtime_remaining >= 0 then return playtime_remaining end
	if type(duration) ~= 'number' or duration <= 0 or type(pos) ~= 'number' then return nil end
	speed = (type(speed) == 'number' and speed > 0) and speed or 1
	return math.max(0, duration - pos) / speed
end

--[[ Linha técnica ]]

local LANGS = {
	por = 'PT', pt = 'PT', pob = 'PT', ['pt-br'] = 'PT', ['pt_br'] = 'PT', ptbr = 'PT',
	eng = 'EN', en = 'EN', spa = 'ES', es = 'ES', fre = 'FR', fra = 'FR', fr = 'FR',
	ita = 'IT', it = 'IT', ger = 'DE', deu = 'DE', de = 'DE', jpn = 'JA', ja = 'JA',
	kor = 'KO', ko = 'KO', chi = 'ZH', zho = 'ZH', zh = 'ZH', rus = 'RU', ru = 'RU',
}

--- Código de idioma da faixa → "PT", "EN"... (nil sem idioma).
function M.lang_label(code)
	if type(code) ~= 'string' then return nil end
	local key = code:lower():gsub('^%s+', ''):gsub('%s+$', '')
	if key == '' or key == 'und' then return nil end
	if LANGS[key] then return LANGS[key] end
	key = key:gsub('[^%a]', '')
	if key == '' then return nil end
	return key:sub(1, 3):upper()
end

function M.resolution_label(w, h)
	if type(h) ~= 'number' or h <= 0 then return nil end
	if (type(w) == 'number' and w >= 3800) or h >= 2100 then return '4K' end
	if h >= 1400 then return '1440p' end
	if (type(w) == 'number' and w >= 1900) or h >= 1000 then return '1080p' end
	if (type(w) == 'number' and w >= 1260) or h >= 700 then return '720p' end
	return math.floor(h) .. 'p'
end

local CODECS = {
	hevc = 'HEVC', h265 = 'HEVC', h264 = 'H.264', avc = 'H.264', av1 = 'AV1', vp9 = 'VP9',
	vp8 = 'VP8', mpeg2video = 'MPEG-2', mpeg4 = 'MPEG-4', vc1 = 'VC-1',
	aac = 'AAC', ac3 = 'AC3', eac3 = 'E-AC3', dts = 'DTS', truehd = 'TrueHD', mp3 = 'MP3',
	opus = 'Opus', flac = 'FLAC', vorbis = 'Vorbis', mp2 = 'MP2',
}

function M.codec_label(name)
	if type(name) ~= 'string' or name == '' then return nil end
	local key = name:lower()
	return CODECS[key] or key:upper()
end

function M.channels_label(n)
	if type(n) ~= 'number' or n <= 0 then return nil end
	if n == 1 then return 'Mono' end
	if n == 2 then return 'Estéreo' end
	if n == 6 then return '5.1' end
	if n == 8 then return '7.1' end
	return math.floor(n) .. ' canais'
end

--- Faixa selecionada de um tipo no `track-list` (ou nil).
function M.selected_track(tracks, kind)
	if type(tracks) ~= 'table' then return nil end
	for _, t in ipairs(tracks) do
		if type(t) == 'table' and t.type == kind and t.selected then return t end
	end
	return nil
end

--- "1080p · HEVC · 5.1 · Áudio PT · Legenda: desligada".
--- p = {w, h, video_codec, channels, tracks}
function M.tech_line(p)
	local parts = {}
	local res = M.resolution_label(p.w, p.h)
	if res then parts[#parts + 1] = res end
	local vt = M.selected_track(p.tracks, 'video')
	local vc = M.codec_label(p.video_codec or (vt and vt.codec))
	if vc then parts[#parts + 1] = vc end
	local at = M.selected_track(p.tracks, 'audio')
	local ch = M.channels_label(p.channels or (at and at['demux-channel-count']))
	if ch then parts[#parts + 1] = ch end
	if at then
		local l = M.lang_label(at.lang)
		parts[#parts + 1] = l and ('Áudio ' .. l) or 'Áudio'
	end
	local has_subs = false
	if type(p.tracks) == 'table' then
		for _, t in ipairs(p.tracks) do
			if type(t) == 'table' and t.type == 'sub' then has_subs = true end
		end
	end
	local st = M.selected_track(p.tracks, 'sub')
	if st then
		parts[#parts + 1] = 'Legenda: ' .. (M.lang_label(st.lang) or 'ligada')
	elseif has_subs then
		parts[#parts + 1] = 'Legenda: desligada'
	else
		parts[#parts + 1] = 'Sem legenda'
	end
	return table.concat(parts, ' · ')
end

--- "Série · S01E02 · Piloto" com episode "S01E02 · Piloto" → "Série" (o episódio vai na meta).
function M.title_without_episode(title, episode)
	if not episode then return title end
	local suffix = ' · ' .. episode
	if #title > #suffix and title:sub(-#suffix) == suffix then return title:sub(1, #title - #suffix) end
	return title
end

--[[ Desenho (ASS) ]]

local function rect(x0, y0, x1, y1, color, alpha)
	return string.format(
		'{\\an7\\pos(0,0)\\bord0\\shad0\\blur0\\1c&H%s&\\1a&H%02X&\\p1}m %d %d l %d %d %d %d %d %d{\\p0}',
		color, alpha, x0, y0, x1, y0, x1, y1, x0, y1
	)
end

--- Gradiente em faixas: alpha de `from` (opaco) a 255 (transparente).
--- dir = 'left' (escuro à esquerda, faixas verticais) ou 'bottom' (escuro embaixo).
function M.gradient(w, h, dir, size, from, steps)
	local out = {}
	for i = 0, steps - 1 do
		local t = i / steps
		-- Curva suave: escuro mais tempo perto da borda.
		local alpha = math.floor(from + (255 - from) * (t * t) + 0.5)
		if alpha < 255 then
			if dir == 'left' then
				local x0, x1 = math.floor(size * i / steps), math.floor(size * (i + 1) / steps)
				out[#out + 1] = rect(x0, 0, x1, h, M.COLOR_BG, alpha)
			else
				local y1 = h - math.floor(size * i / steps)
				local y0 = h - math.floor(size * (i + 1) / steps)
				out[#out + 1] = rect(0, y0, w, y1, M.COLOR_BG, alpha)
			end
		end
	end
	return out
end

local function text_event(x, y, align, size, color, bold, text, font)
	return string.format(
		'{\\an%d\\pos(%d,%d)\\bord0\\shad1\\4c&H000000&\\4a&H80&\\blur0\\fs%d\\b%d\\1c&H%s&\\1a&H00&%s\\q2}%s',
		align, x, y, size, bold and 1 or 0, color, font and ('\\fn' .. font) or '', M.ass_escape(text)
	)
end

--- Monta os eventos ASS da tela (pausa ou "acabou de abrir") para uma janela w×h.
--- s = {mode='pause'|'intro', title, info, duration, remaining, now, tech, font, date}
function M.build(s, w, h)
	if w <= 0 or h <= 0 then return '' end
	local events = {}
	local k = math.min(w / 1920, h / 1080)
	k = math.max(k, 0.45)
	local margin_x = math.floor(math.max(w * 0.06, 28))
	-- Espaço da barra da uosc (linha do tempo + controles) embaixo.
	local bottom = h - math.floor(math.max(h * 0.2, 150 * k))
	local block_w = math.floor(math.min(w * 0.55, 1100 * k))
	if block_w < w * 0.4 then block_w = math.floor(w - margin_x * 2) end
	local pause = s.mode == 'pause'
	local info = s.info or {}

	if pause then
		for _, e in ipairs(M.gradient(w, h, 'left', math.floor(w * 0.7), 40, 64)) do events[#events + 1] = e end
		for _, e in ipairs(M.gradient(w, h, 'bottom', math.floor(h * 0.55), 50, 56)) do events[#events + 1] = e end
	else
		for _, e in ipairs(M.gradient(w, h, 'bottom', math.floor(h * 0.4), 70, 48)) do events[#events + 1] = e end
	end

	local title_fs = math.floor(math.max((pause and 76 or 56) * k, 22))
	local meta_fs = math.floor(math.max(30 * k, 14))
	local plot_fs = math.floor(math.max(28 * k, 13))
	local ends_fs = math.floor(math.max(30 * k, 14))
	local tag_fs = math.floor(math.max(22 * k, 12))
	local gap = math.floor(math.max(16 * k, 6))

	-- De baixo para cima, cada linha com \an1 (âncora embaixo à esquerda).
	local lines = {} -- {size, color, bold, text}
	local function push(size, color, bold, text) lines[#lines + 1] = { size, color, bold, text, 0 } end

	if pause then push(tag_fs, M.COLOR_ACCENT, true, info.live and 'AO VIVO · PAUSADO' or 'PAUSADO') end
	local title = M.title_without_episode(M.clean_text(s.title, M.MAX_TITLE) or 'M.E.U', info.episode)
	local title_chars = math.max(8, math.floor(block_w / (title_fs * 0.52)))
	for _, l in ipairs(M.wrap(title, title_chars, 2)) do push(title_fs, M.COLOR_TEXT, true, l) end
	lines[#lines][5] = math.floor(gap * 0.5)

	local meta = M.meta_line(info, s.duration)
	if pause and meta ~= '' then
		push(meta_fs, M.COLOR_MUTED, false, meta)
		lines[#lines][5] = gap
	elseif not pause and info.episode then
		push(meta_fs, M.COLOR_MUTED, false, info.episode)
		lines[#lines][5] = gap
	end

	if pause and info.plot then
		local plot_chars = math.max(12, math.floor(block_w / (plot_fs * 0.5)))
		for _, l in ipairs(M.wrap(info.plot, plot_chars, 4)) do push(plot_fs, M.COLOR_TEXT, false, l) end
		lines[#lines][5] = gap
	end

	if info.live then
		if not pause then push(ends_fs, M.COLOR_ACCENT, true, 'AO VIVO') end
	else
		local ends = M.ends_at_line(s.now or os.time(), s.remaining, s.date)
		if ends then push(ends_fs, M.COLOR_ACCENT, true, ends) end
	end

	if pause and s.tech and s.tech ~= '' then
		lines[#lines][5] = gap
		push(tag_fs, M.COLOR_MUTED, false, s.tech)
	end

	-- Posições: soma as alturas de baixo para cima.
	local y = bottom
	local placed = {}
	for i = #lines, 1, -1 do
		local l = lines[i]
		placed[i] = y
		y = y - math.floor(l[1] * 1.2) - (lines[i - 1] and lines[i - 1][5] or 0)
	end
	for i, l in ipairs(lines) do
		events[#events + 1] = text_event(margin_x, placed[i], 1, l[1], l[2], l[3], l[4], s.font)
	end
	return table.concat(events, '\n')
end

--[[ Menu da engrenagem (uosc) ]]

local SPEEDS = { 0.75, 1, 1.25, 1.5, 1.75, 2 }

function M.speed_title(v)
	if v == 1 then return 'Normal (1x)' end
	return (string.format('%gx', v):gsub('%.', ','))
end

local function track_title(t, i, fallback)
	local title = M.clean_text(t.title, 60)
	if title and (title:find('://', 1, true)) then title = nil end
	local lang = M.lang_label(t.lang)
	local name = lang and ({ PT = 'Português', EN = 'Inglês', ES = 'Espanhol', FR = 'Francês',
		IT = 'Italiano', DE = 'Alemão', JA = 'Japonês' })[lang] or lang
	if name and title then return name .. ' · ' .. title end
	return name or title or (fallback .. ' ' .. i)
end

local function track_hint(t)
	local parts = {}
	local c = M.codec_label(t.codec)
	if c then parts[#parts + 1] = c end
	if t.type == 'audio' then
		local ch = M.channels_label(t['demux-channel-count'])
		if ch then parts[#parts + 1] = ch end
	elseif t.type == 'video' then
		local r = M.resolution_label(t['demux-w'], t['demux-h'])
		if r then parts[#parts + 1] = r end
	end
	if t.default then parts[#parts + 1] = 'padrão' end
	return table.concat(parts, ' · ')
end

local function track_items(tracks, kind, fallback, prop, with_off)
	local items = {}
	local any_selected = false
	if with_off then items[1] = { title = 'Desligada', value = { 'set', prop, 'no' } } end
	local i = 0
	for _, t in ipairs(tracks or {}) do
		if type(t) == 'table' and t.type == kind and type(t.id) == 'number' then
			i = i + 1
			if t.selected then any_selected = true end
			items[#items + 1] = {
				title = track_title(t, i, fallback),
				hint = track_hint(t),
				active = t.selected == true,
				value = { 'set', prop, tostring(t.id) },
			}
		end
	end
	if with_off then items[1].active = not any_selected end
	if i == 0 and not with_off then
		items[1] = { title = 'Nenhuma faixa', value = 'ignore', selectable = false, muted = true, italic = true }
	end
	return items, i
end

local function info_item(title, hint)
	return { title = title, hint = hint or '', value = 'ignore', selectable = false }
end

--- Itens de "Qualidade e informações". p = propriedades técnicas lidas da mpv.
function M.info_items(p)
	local items = {}
	local res = (type(p.w) == 'number' and type(p.h) == 'number') and (math.floor(p.w) .. '×' .. math.floor(p.h)) or nil
	local label = M.resolution_label(p.w, p.h)
	if res then items[#items + 1] = info_item('Resolução', label and (label .. ' (' .. res .. ')') or res) end
	local vc = M.codec_label(p.video_codec)
	if vc then items[#items + 1] = info_item('Vídeo', vc) end
	if type(p.fps) == 'number' and p.fps > 0 then
		items[#items + 1] = info_item('Quadros', (string.format('%.3f', p.fps):gsub('0+$', ''):gsub('%.$', ''):gsub('%.', ',')) .. ' fps')
	end
	if type(p.video_bitrate) == 'number' and p.video_bitrate > 0 then
		items[#items + 1] = info_item('Taxa do vídeo', (string.format('%.1f', p.video_bitrate / 1e6):gsub('%.', ',')) .. ' Mb/s')
	end
	if type(p.hwdec) == 'string' then
		local hw = (p.hwdec ~= '' and p.hwdec ~= 'no') and ('hardware (' .. p.hwdec .. ')') or 'software'
		items[#items + 1] = info_item('Decodificação', hw)
	end
	local ac = M.codec_label(p.audio_codec)
	local ch = M.channels_label(p.channels)
	if ac or ch then
		local parts = {}
		if ac then parts[#parts + 1] = ac end
		if ch then parts[#parts + 1] = ch end
		if type(p.samplerate) == 'number' and p.samplerate > 0 then
			parts[#parts + 1] = (string.format('%.1f', p.samplerate / 1000):gsub('%.0$', ''):gsub('%.', ',')) .. ' kHz'
		end
		items[#items + 1] = info_item('Áudio', table.concat(parts, ' · '))
	end
	if type(p.cache) == 'number' and p.cache >= 0 then
		items[#items + 1] = info_item('Buffer', math.floor(p.cache + 0.5) .. ' s')
	end
	if type(p.drops) == 'number' then
		items[#items + 1] = info_item('Quadros perdidos', tostring(math.floor(p.drops)))
	end
	if #items == 0 then items[1] = info_item('Carregando…') end
	return items
end

--- Menu completo da engrenagem. p = {tracks, speed, live, info props...}
function M.settings_menu(p)
	local audio = track_items(p.tracks, 'audio', 'Áudio', 'aid', false)
	local subs = track_items(p.tracks, 'sub', 'Legenda', 'sid', true)
	local videos, video_count = track_items(p.tracks, 'video', 'Vídeo', 'vid', false)
	local speed_items = {}
	for _, v in ipairs(SPEEDS) do
		speed_items[#speed_items + 1] = {
			title = M.speed_title(v),
			active = type(p.speed) == 'number' and math.abs(p.speed - v) < 0.001,
			value = { 'set', 'speed', tostring(v) },
		}
	end
	local function current(items)
		for _, it in ipairs(items) do
			if it.active then return it.title end
		end
		return ''
	end
	local items = {
		{ id = 'audio', title = 'Áudio', hint = current(audio), items = audio },
		{ id = 'sub', title = 'Legenda', hint = current(subs), items = subs },
	}
	if not p.live then
		items[#items + 1] = { id = 'speed', title = 'Velocidade', hint = current(speed_items), items = speed_items }
	end
	local quality = M.info_items(p)
	if video_count > 1 then
		table.insert(quality, 1, { title = 'Faixa de vídeo', hint = current(videos), items = videos })
	end
	items[#items + 1] = { id = 'info', title = 'Qualidade e informações', items = quality }
	return { type = 'iptv-settings', title = 'Configurações', items = items }
end

if _G.IPTV_INFO_TEST then return M end

--[[ Ligação com a mpv ]]

local mp = require('mp')
local utils = require('mp.utils')

local INTRO_SECS = 4
local overlay = mp.create_osd_overlay('ass-events')
overlay.z = -10 -- a uosc (barra, menus) fica por cima
local state = { info = { live = false }, mode = nil, intro_timer = nil }
local platform = mp.get_property('platform') or ''
local font = platform == 'windows' and 'Segoe UI' or nil

local function tech_props()
	local vp = mp.get_property_native('video-params') or {}
	local ap = mp.get_property_native('audio-params') or {}
	return {
		w = vp.w, h = vp.h,
		video_codec = mp.get_property('video-codec-name') or mp.get_property('video-format'),
		channels = ap['channel-count'],
		samplerate = ap.samplerate,
		audio_codec = mp.get_property('audio-codec-name') or nil,
		fps = mp.get_property_number('container-fps'),
		video_bitrate = mp.get_property_number('video-bitrate'),
		hwdec = mp.get_property('hwdec-current'),
		cache = mp.get_property_number('demuxer-cache-duration'),
		drops = mp.get_property_number('frame-drop-count'),
		tracks = mp.get_property_native('track-list') or {},
		speed = mp.get_property_number('speed', 1),
		live = state.info.live,
	}
end

local function update_tech()
	local p = tech_props()
	local line = ''
	if p.h or #p.tracks > 0 then line = M.tech_line(p) end
	state.tech = line
	mp.set_property('user-data/iptv/tech', line)
	return line
end

local function render()
	if not state.mode then
		overlay:remove()
		return
	end
	local dim = mp.get_property_native('osd-dimensions') or {}
	local w, h = dim.w or 0, dim.h or 0
	if w <= 0 or h <= 0 then return end
	overlay.res_x, overlay.res_y = w, h
	overlay.data = M.build({
		mode = state.mode,
		title = mp.get_property('force-media-title') or '',
		info = state.info,
		duration = mp.get_property_number('duration'),
		remaining = M.remaining(
			mp.get_property_number('duration'),
			mp.get_property_number('time-pos'),
			mp.get_property_number('speed'),
			mp.get_property_number('playtime-remaining')
		),
		tech = state.tech or '',
		font = font,
	}, w, h)
	overlay:update()
end

local function set_mode(mode)
	state.mode = mode
	render()
end

-- Relógio: "Termina às" anda enquanto está pausado.
mp.add_periodic_timer(1, function()
	if state.mode then render() end
end)

local function stop_intro()
	if state.intro_timer then
		state.intro_timer:kill()
		state.intro_timer = nil
	end
end

mp.observe_property('pause', 'bool', function(_, paused)
	if paused and mp.get_property_native('idle-active') ~= true then
		stop_intro()
		set_mode('pause')
	elseif state.mode == 'pause' then
		set_mode(nil)
	end
end)

mp.observe_property('osd-dimensions', 'native', function()
	if state.mode then render() end
end)

for _, prop in ipairs({ 'track-list', 'video-params', 'audio-params', 'video-format', 'aid', 'sid', 'vid' }) do
	mp.observe_property(prop, 'native', function()
		update_tech()
		if state.mode then render() end
	end)
end

mp.register_event('file-loaded', function()
	update_tech()
	if mp.get_property_native('pause') then return end
	stop_intro()
	set_mode('intro')
	state.intro_timer = mp.add_timeout(INTRO_SECS, function()
		state.intro_timer = nil
		if state.mode == 'intro' then set_mode(nil) end
	end)
end)

mp.register_event('end-file', function()
	stop_intro()
	set_mode(nil)
	state.tech = ''
	mp.set_property('user-data/iptv/tech', '')
end)

mp.register_script_message('info', function(json)
	if type(json) ~= 'string' or #json > 4096 then return end
	local data = utils.parse_json(json)
	state.info = M.sanitize_info(data)
	if state.mode then render() end
end)

-- Engrenagem: `script-message-to iptv_info menu [audio|sub|speed|info]`.
mp.register_script_message('menu', function(submenu)
	local menu = M.settings_menu(tech_props())
	local valid = { audio = true, sub = true, speed = true, info = true }
	local args = { 'script-message-to', 'uosc', 'open-menu', utils.format_json(menu) }
	if submenu and valid[submenu] then args[#args + 1] = submenu end
	local unpack_args = table.unpack or unpack
	mp.commandv(unpack_args(args))
end)

mp.set_property('user-data/iptv/tech', '')
