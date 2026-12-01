/**
 * Bmax 2.0 — catálogo de áudios de meme (comandos !fsa e !fsw).
 *
 * Fontes públicas, lidas sem chave:
 *   • Myinstants — busca "meme" (https://www.myinstants.com/pt/search/?name=meme), ~240 sons.
 *   • Melhores Memes — https://melhoresmemes.com/audios, memes brasileiros (~50 sons).
 * A lista fica em dados/memes.json por alguns dias; o MP3 é baixado na hora, com limite de
 * tamanho e tempo. Se um site falhar ou mudar o formato, os outros seguem; se todos falharem,
 * uma lista reserva embutida mantém o comando vivo.
 *
 * Os sons pertencem a quem os publicou; o bot só usa para brincadeira pessoal.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const MYINSTANTS_ORIGIN = 'https://www.myinstants.com';
export const MELHORESMEMES_ORIGIN = 'https://melhoresmemes.com';
export const DEFAULT_QUERY = 'meme';
const CATALOG_TTL_MS = 7 * 24 * 3600_000;
const RETRY_AFTER_FAILURE_MS = 30 * 60_000;
const MAX_PAGES = 12;
const MAX_AUDIO_BYTES = 3 * 1024 * 1024;
const MIN_AUDIO_BYTES = 1_000;
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Bmax-2.0 figurinhas';

export const SOURCES = {
  myinstants: { id: 'myinstants', label: 'Myinstants', home: MYINSTANTS_ORIGIN },
  melhoresmemes: { id: 'melhoresmemes', label: 'Melhores Memes', home: MELHORESMEMES_ORIGIN + '/audios' },
};

/** Reserva embutida (Myinstants, busca "meme"): usada só quando a leitura dos sites falha. */
export const FALLBACK_MEMES = [
  { title: 'FAAAH', file: 'faaah.mp3' },
  { title: 'Among Us role reveal sound', file: 'among-us-role-reveal-sound.mp3' },
  { title: 'Dexter meme', file: 'dexter-meme.mp3' },
  { title: 'Shocked sound', file: 'shocked-sound.mp3' },
  { title: 'Meme mp3', file: 'meme-mp3.mp3' },
  { title: 'HAha funny laugh', file: 'haha-funny-laugh.mp3' },
  { title: 'CapCut explosion sound', file: 'capcut-explosion-sound.mp3' },
  { title: 'Chicken tree scream', file: 'chicken-tree-scream.mp3' },
  { title: 'cat laugh meme 1', file: 'cat-laugh-meme-1.mp3' },
  { title: 'spiderman meme song', file: 'spiderman-meme-song.mp3' },
  { title: 'Punch Sound', file: 'punch-sound.mp3' },
  { title: 'HUH? Cat meme', file: 'huh-cat-meme.mp3' },
  { title: 'meme violin (sad violin)', file: 'meme-violin-sad-violin.mp3' },
  { title: 'dun dun dunnnnnnnn', file: 'dun-dun-dunnnnnnnn.mp3' },
  { title: 'metal gear alert sound effect', file: 'metal-gear-alert-sound-effect.mp3' },
  { title: 'baby laughing meme', file: 'baby-laughing-meme.mp3' },
  { title: 'asian meme huh?', file: 'asian-meme-huh.mp3' },
  { title: 'Gunshot meme', file: 'gunshot-meme.mp3' },
  { title: 'Ayyy ayyy ayyy scream', file: 'ayyy-ayyy-ayyy-scream.mp3' },
  { title: 'Duck toy sound', file: 'duck-toy-sound.mp3' },
  { title: 'Oh My God Meme', file: 'oh-my-god-meme.mp3' },
  { title: 'Vine Boom (meme)', file: 'vine-boom-meme.mp3' },
  { title: 'Death sound (Fortnite)', file: 'death-sound-fortnite.mp3' },
].map(item => ({ ...item, source: 'myinstants', url: `${MYINSTANTS_ORIGIN}/media/sounds/${item.file}` }));

export function decodeHtml(text) {
  return String(text ?? '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Myinstants: extrai { title, file, url } de uma página de busca. Devolve [] se o formato não for reconhecido. */
export function parseSearchPage(html) {
  const text = String(html || '');
  const out = [];
  const seen = new Set();
  const button = /onclick="play\('([^']+\.mp3)'[^"]*"[\s\S]{0,1200}?class="instant-link[^"]*"[^>]*>([^<]{1,120})</gi;
  let match;
  while ((match = button.exec(text))) {
    const path = match[1];
    // Só aceita o padrão exato do site: /media/sounds/<arquivo>.mp3, sem subpastas nem "..".
    const pathMatch = path.match(/^\/media\/sounds\/([A-Za-z0-9._()\-]+\.mp3)$/);
    if (!pathMatch) continue;
    const name = pathMatch[1];
    if (name.includes('..') || seen.has(name)) continue;
    seen.add(name);
    out.push({ title: decodeHtml(match[2]).slice(0, 80) || name.replace(/\.mp3$/, ''), file: name, source: 'myinstants', url: `${MYINSTANTS_ORIGIN}/media/sounds/${encodeURIComponent(name)}` });
  }
  return out;
}

/** Melhores Memes: extrai { title, slug, post } dos cards da listagem /audios?page=N. */
export function parseMelhoresMemesList(html) {
  const text = String(html || '');
  const out = [];
  const seen = new Set();
  const card = /<a href="https:\/\/melhoresmemes\.com\/post\/([a-z0-9-]{1,120})"[^>]*class="card[^"]*"[\s\S]{0,2500}?card-title[^>]*>([^<]{1,120})</gi;
  let match;
  while ((match = card.exec(text))) {
    const slug = match[1];
    if (seen.has(slug)) continue;
    seen.add(slug);
    out.push({ title: decodeHtml(match[2]).slice(0, 80) || slug.replace(/-/g, ' '), slug, post: `${MELHORESMEMES_ORIGIN}/post/${slug}` });
  }
  return out;
}

/** Melhores Memes: URL do áudio na página do post (mp3, ogg, oga, m4a ou wav — o FFmpeg converte todos). */
export const AUDIO_EXT_RE = /\.(mp3|ogg|oga|m4a|aac|wav|opus)$/i;
export function parseMelhoresMemesPost(html) {
  const match = String(html || '').match(/<source[^>]+src="(https:\/\/i\.melhoresmemes\.com\/audios\/[A-Za-z0-9._%()\-]+\.(?:mp3|ogg|oga|m4a|aac|wav|opus))"/i)
    || String(html || '').match(/"(https:\/\/i\.melhoresmemes\.com\/audios\/[A-Za-z0-9._%()\-]+\.(?:mp3|ogg|oga|m4a|aac|wav|opus))"/i);
  return match ? match[1] : null;
}

export function searchUrl(query, page) {
  return `${MYINSTANTS_ORIGIN}/pt/search/?name=${encodeURIComponent(query)}${page > 1 ? '&page=' + page : ''}`;
}

/**
 * Link de som colado depois do !fsw: aceita página de som do Myinstants, MP3 direto do Myinstants
 * ou post do Melhores Memes. Devolve um item do catálogo ou null quando o link não é de som.
 */
export async function resolveSoundLink(input, fetchImpl = globalThis.fetch) {
  let parsed;
  try { parsed = new URL(String(input || '').trim()); } catch { return null; }
  const host = parsed.hostname.replace(/^www\./, '');
  const headers = { 'User-Agent': USER_AGENT, Accept: 'text/html' };
  if (host === 'myinstants.com') {
    const direct = parsed.pathname.match(/^\/media\/sounds\/([A-Za-z0-9._()\-]+\.mp3)$/);
    if (direct) return { title: decodeURIComponent(direct[1].replace(/\.mp3$/i, '').replace(/[-_]+/g, ' ')), file: direct[1], source: 'myinstants', url: audioUrl(direct[1]), ext: 'mp3' };
    // Página de som: /pt/instant/<slug>-<id>/, /en/instant/…, /instant/… (com ou sem www, com query string).
    const instant = parsed.pathname.match(/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?instant\/[a-z0-9-]+\/?(?:download\/?)?$/i);
    if (instant) {
      const res = await fetchImpl(parsed.toString(), { headers, signal: AbortSignal.timeout(15_000), redirect: 'follow' });
      if (!res.ok) return null;
      const html = await res.text();
      // O som PRINCIPAL da página fica no botão grande (id="instant-page-button-element", data-url);
      // os demais play() da página são sons relacionados. Sem o botão, cai no primeiro play().
      const mainPath = html.match(/id="instant-page-button-element"[^>]*data-url="(\/media\/sounds\/[^"]+\.mp3)"/i)?.[1]
        || html.match(/id="instant-page-button-element"[^>]*onclick="play\('([^']+\.mp3)'/i)?.[1]
        || html.match(/onclick="play\('([^']+\.mp3)'/i)?.[1];
      const title = decodeHtml(html.match(/<h1[^>]*id="instant-page-title"[^>]*>([^<]*)</i)?.[1]
        || html.match(/property="og:title"[^>]*content="([^"|]+)/i)?.[1]
        || html.match(/<title>([^<|]+)/i)?.[1] || '');
      const items = parseSearchPage(html);
      if (mainPath) {
        const file = decodeURIComponent(mainPath.split('/').filter(Boolean).pop() || '');
        if (/^[A-Za-z0-9._()\-]+\.mp3$/.test(file)) {
          const listed = items.find(item => item.file === file);
          return { title: (title || listed?.title || file.replace(/\.mp3$/i, '').replace(/[-_]+/g, ' ')).slice(0, 80), file, source: 'myinstants', url: audioUrl(file), ext: 'mp3' };
        }
      }
      if (!items.length) return null;
      const match = items[0];

    }
    return null;
  }
  if (host === 'melhoresmemes.com') {
    const slug = parsed.pathname.match(/^\/post\/([a-z0-9-]{1,120})\/?$/i)?.[1];
    if (!slug) return null;
    const res = await fetchImpl(`${MELHORESMEMES_ORIGIN}/post/${slug}`, { headers, signal: AbortSignal.timeout(15_000), redirect: 'follow' });
    if (!res.ok) return null;
    const html = await res.text();
    const url = parseMelhoresMemesPost(html);
    if (!url) return null;
    const title = decodeHtml(html.match(/<h1[^>]*>([^<]*)/)?.[1] || slug.replace(/-/g, ' '));
    return { title: title.slice(0, 80), file: `mm-${slug}`, source: 'melhoresmemes', url, ext: url.match(AUDIO_EXT_RE)?.[1]?.toLowerCase() || 'mp3' };
  }
  return null;
}

export function audioUrl(file) {
  return `${MYINSTANTS_ORIGIN}/media/sounds/${encodeURIComponent(String(file || ''))}`;
}

function normalizeItem(item) {
  if (!item || typeof item !== 'object') return null;
  const file = String(item.file || '');
  const source = item.source || 'myinstants';
  const url = item.url || (source === 'myinstants' && file ? audioUrl(file) : null);
  if (!url || !file) return null;
  return { title: String(item.title || file).slice(0, 80), file, source, url, ext: item.ext || 'mp3' };
}

export function createMemeCatalog({
  dir = null,
  query = DEFAULT_QUERY,
  fetchImpl = globalThis.fetch,
  random = Math.random,
  now = () => Date.now(),
  log = () => {},
  sources = ['myinstants', 'melhoresmemes'],
} = {}) {
  const file = dir ? join(dir, 'memes.json') : null;
  // Cache dos MP3 já baixados (evita baixar de novo o mesmo som a cada figurinha).
  const cacheDir = dir ? join(dir, 'sons') : null;
  const CACHE_MAX_FILES = 120;
  let catalog = null; // { query, fetchedAt, items, sources: { id: count } }
  let loaded = !file;
  let refreshing = null;
  let lastFailureAt = 0;
  const recentByChat = new Map();

  async function load() {
    if (loaded) return;
    loaded = true;
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8'));
      if (parsed && Array.isArray(parsed.items) && parsed.items.length) {
        catalog = { ...parsed, items: parsed.items.map(normalizeItem).filter(Boolean) };
      }
    } catch {}
  }

  async function save() {
    if (!file || !catalog) return;
    try {
      await mkdir(dir, { recursive: true });
      await writeFile(`${file}.tmp`, JSON.stringify(catalog), 'utf8');
      await rename(`${file}.tmp`, file);
    } catch {}
  }

  async function getText(url) {
    const res = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' }, signal: AbortSignal.timeout(15_000), redirect: 'follow' });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  }

  async function fetchMyinstants() {
    const items = [];
    const seen = new Set();
    let pagesRead = 0;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const html = await getText(searchUrl(query, page));
      if (html === null) break;
      const found = parseSearchPage(html);
      pagesRead += 1;
      for (const item of found) if (!seen.has(item.file)) { seen.add(item.file); items.push(item); }
      if (!found.length) break;
    }
    if (items.length < 10) throw new Error('formato da busca não reconhecido');
    return { items, pages: pagesRead };
  }

  /** Reaproveita URLs de MP3 já descobertas (cada post só precisa ser aberto uma vez). */
  async function fetchMelhoresMemes(known) {
    const cards = [];
    const seen = new Set();
    for (let page = 1; page <= 8; page++) {
      const html = await getText(`${MELHORESMEMES_ORIGIN}/audios${page > 1 ? '?page=' + page : ''}`);
      if (html === null) break;
      const found = parseMelhoresMemesList(html);
      if (!found.length) break;
      for (const card of found) if (!seen.has(card.slug)) { seen.add(card.slug); cards.push(card); }
    }
    if (cards.length < 5) throw new Error('listagem não reconhecida');
    const items = [];
    let opened = 0;
    for (const card of cards) {
      const file = `mm-${card.slug}`;
      const previous = known.get(file);
      if (previous) { items.push({ ...previous, title: card.title }); continue; }
      if (opened >= 60) continue; // limite por atualização: o resto entra na próxima
      opened += 1;
      try {
        const url = parseMelhoresMemesPost(await getText(card.post));
        if (url) items.push({ title: card.title, file, source: 'melhoresmemes', url, ext: url.match(AUDIO_EXT_RE)[1].toLowerCase() });
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 120)); // educado com o site
    }
    if (!items.length) throw new Error('nenhum áudio encontrado nos posts');
    return { items, pages: cards.length };
  }

  /** Lê as fontes. Lança erro só se TODAS falharem. */
  async function refresh() {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      const known = new Map((catalog?.items || []).map(item => [item.file, item]));
      const items = [];
      const counts = {};
      const failures = [];
      let answered = 0;
      for (const id of sources) {
        try {
          const result = id === 'myinstants' ? await fetchMyinstants() : id === 'melhoresmemes' ? await fetchMelhoresMemes(known) : null;
          if (!result) continue;
          answered += 1;
          counts[id] = result.items.length;
          items.push(...result.items);
        } catch (error) {
          failures.push(`${SOURCES[id]?.label || id}: ${String(error?.message || error).slice(0, 60)}`);
          // Fonte fora do ar: mantém o que já tínhamos dela.
          const kept = (catalog?.items || []).filter(item => item.source === id);
          if (kept.length) { counts[id] = kept.length; items.push(...kept); }
        }
      }
      // Nenhuma fonte respondeu: não renova a data do cache (o ensure() usa a lista antiga como "stale").
      if (!answered || items.length < 10) throw new Error(failures.join(' · ') || 'nenhuma fonte respondeu');
      catalog = { query, fetchedAt: now(), items, sources: counts };
      await save();
      const summary = Object.entries(counts).map(([id, count]) => `${SOURCES[id]?.label || id} ${count}`).join(' + ');
      log(failures.length ? 'WARN' : 'OK', `Catálogo de memes atualizado: ${items.length} áudios (${summary}).${failures.length ? ' Falhou: ' + failures.join(' · ') : ''}`);
      return catalog;
    })().finally(() => { refreshing = null; });
    return refreshing;
  }

  function isFresh() {
    return Boolean(catalog && catalog.query === query && now() - catalog.fetchedAt < CATALOG_TTL_MS && catalog.sources);
  }

  /** Garante um catálogo utilizável: cache válido → sites → cache vencido → lista reserva. */
  async function ensure() {
    await load();
    if (isFresh()) return { items: catalog.items, source: 'cache' };
    if (now() - lastFailureAt > RETRY_AFTER_FAILURE_MS) {
      try {
        await refresh();
        return { items: catalog.items, source: 'site' };
      } catch (error) {
        lastFailureAt = now();
        log('WARN', `Não consegui ler os sites de memes agora (${String(error?.message || error).slice(0, 120)}); usando ${catalog ? 'a lista guardada' : 'a lista reserva'}.`);
      }
    }
    if (catalog?.items?.length) return { items: catalog.items, source: 'stale' };
    return { items: FALLBACK_MEMES, source: 'fallback' };
  }

  /** Sorteia evitando os últimos sons usados na mesma conversa. */
  function pick(items, chatId) {
    const key = String(chatId || 'global');
    const recent = recentByChat.get(key) || [];
    const pool = items.filter(item => !recent.includes(item.file));
    const list = pool.length ? pool : items;
    const chosen = list[Math.floor(random() * list.length)];
    recent.push(chosen.file);
    recentByChat.set(key, recent.slice(-Math.min(40, Math.max(1, Math.floor(items.length * 0.6)))));
    if (recentByChat.size > 500) recentByChat.delete(recentByChat.keys().next().value);
    return chosen;
  }

  async function download(item) {
    const url = item.url || audioUrl(item.file);
    const cacheFile = cacheDir ? join(/* turbopackIgnore: true */ cacheDir, createHash('sha1').update(url).digest('hex') + '.' + (item.ext || 'mp3')) : null;
    if (cacheFile) {
      try { const cached = await readFile(cacheFile); if (cached.length >= MIN_AUDIO_BYTES) return cached; } catch {}
    }
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'audio/mpeg,*/*' },
      signal: AbortSignal.timeout(20_000),
      redirect: 'follow',
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const declared = Number(res.headers.get('content-length') || 0);
    if (declared > MAX_AUDIO_BYTES) throw new Error('áudio grande demais');
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length < MIN_AUDIO_BYTES || buffer.length > MAX_AUDIO_BYTES) throw new Error('áudio inválido');
    const head4 = buffer.subarray(0, 4).toString('latin1');
    const isMp3 = head4.startsWith('ID3') || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0);
    const isOgg = head4 === 'OggS';
    const isM4a = buffer.subarray(4, 8).toString('latin1') === 'ftyp';
    const isWav = head4 === 'RIFF';
    if (!isMp3 && !isOgg && !isM4a && !isWav) throw new Error('resposta não é um áudio conhecido');
    if (cacheFile) {
      try {
        await mkdir(cacheDir, { recursive: true });
        await writeFile(cacheFile, buffer);
        const names = (await readdir(cacheDir)).map(name => ({ name, at: 0 }));
        if (names.length > CACHE_MAX_FILES) for (const old of names.slice(0, names.length - CACHE_MAX_FILES)) await rm(join(/* turbopackIgnore: true */ cacheDir, old.name), { force: true });
      } catch {}
    }
    return buffer;
  }

  /**
   * Sorteia e baixa um áudio. Tenta até 4 sons diferentes (um arquivo pode ter sido removido).
   * Devolve { title, file, source, url, mp3, catalogSource, total }.
   */
  async function randomAudio(chatId) {
    const { items, source } = await ensure();
    let lastError = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      const item = pick(items, chatId);
      try {
        const mp3 = await download(item);
        return { ...item, mp3, catalogSource: source, total: items.length };
      } catch (error) {
        lastError = error;
      }
    }
    throw new Error(`Não consegui baixar um áudio de meme agora (${String(lastError?.message || 'sem resposta').slice(0, 60)}). Tente de novo em instantes.`);
  }

  /** Baixa um som específico do catálogo (escolhido pela IA ou pelo texto). */
  async function audioFor(item) {
    const { items, source } = await ensure();
    const mp3 = await download(item);
    return { ...item, mp3, catalogSource: source, total: items.length };
  }

  async function info() {
    await load();
    return {
      query,
      count: catalog?.items?.length || 0,
      sources: catalog?.sources || {},
      fetchedAt: catalog?.fetchedAt ? new Date(catalog.fetchedAt).toISOString() : null,
      fresh: isFresh(),
      fallbackCount: FALLBACK_MEMES.length,
    };
  }

  return { ensure, refresh, randomAudio, audioFor, info, pick, download, resolveSoundLink: url => resolveSoundLink(url, fetchImpl) };
}
