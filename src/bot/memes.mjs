/**
 * Bmax 2.0 — catálogo de áudios de meme do Myinstants (comando !fsa).
 *
 * Lê as páginas públicas da busca "meme" (https://www.myinstants.com/pt/search/?name=meme),
 * guarda a lista em dados/memes.json por alguns dias e sorteia um som por figurinha, sem
 * repetir os últimos. O MP3 é baixado na hora, com limite de tamanho e tempo. Se o site
 * estiver fora do ar ou mudar o formato, uma lista reserva embutida mantém o comando vivo.
 *
 * Os sons pertencem a quem os publicou no Myinstants; o bot só usa para brincadeira pessoal.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const MYINSTANTS_ORIGIN = 'https://www.myinstants.com';
export const DEFAULT_QUERY = 'meme';
const CATALOG_TTL_MS = 7 * 24 * 3600_000;
const RETRY_AFTER_FAILURE_MS = 30 * 60_000;
const MAX_PAGES = 12;
const MAX_AUDIO_BYTES = 3 * 1024 * 1024;
const MIN_AUDIO_BYTES = 1_000;
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Bmax-2.0 figurinhas';

/** Reserva embutida (todos da busca "meme" do Myinstants): usada só quando a leitura do site falha. */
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
];

export function decodeHtml(text) {
  return String(text ?? '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Extrai { title, file } de uma página de busca. Devolve [] se o formato não for reconhecido. */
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
    out.push({ title: decodeHtml(match[2]).slice(0, 80) || name.replace(/\.mp3$/, ''), file: name });
  }
  return out;
}

export function searchUrl(query, page) {
  return `${MYINSTANTS_ORIGIN}/pt/search/?name=${encodeURIComponent(query)}${page > 1 ? '&page=' + page : ''}`;
}

export function audioUrl(file) {
  return `${MYINSTANTS_ORIGIN}/media/sounds/${encodeURIComponent(String(file || ''))}`;
}

export function createMemeCatalog({
  dir = null,
  query = DEFAULT_QUERY,
  fetchImpl = globalThis.fetch,
  random = Math.random,
  now = () => Date.now(),
  log = () => {},
} = {}) {
  const file = dir ? join(dir, 'memes.json') : null;
  let catalog = null; // { query, fetchedAt, items }
  let loaded = !file;
  let refreshing = null;
  let lastFailureAt = 0;
  const recentByChat = new Map();

  async function load() {
    if (loaded) return;
    loaded = true;
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8'));
      if (parsed && Array.isArray(parsed.items) && parsed.items.length) catalog = parsed;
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

  async function fetchPage(page) {
    const res = await fetchImpl(searchUrl(query, page), {
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
      signal: AbortSignal.timeout(15_000),
      redirect: 'follow',
    });
    if (res.status === 404) return null; // acabaram as páginas
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return parseSearchPage(await res.text());
  }

  /** Lê todas as páginas da busca. Lança erro se nada for reconhecido. */
  async function refresh() {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      const items = [];
      const seen = new Set();
      let pagesRead = 0;
      for (let page = 1; page <= MAX_PAGES; page++) {
        const found = await fetchPage(page);
        if (found === null) break;
        pagesRead += 1;
        for (const item of found) if (!seen.has(item.file)) { seen.add(item.file); items.push(item); }
        if (!found.length) break;
      }
      if (items.length < 10) throw new Error('O Myinstants não devolveu a lista de sons (formato do site mudou ou acesso bloqueado).');
      catalog = { query, fetchedAt: now(), items };
      await save();
      log('OK', `Catálogo de memes atualizado: ${items.length} áudios em ${pagesRead} página(s) do Myinstants.`);
      return catalog;
    })().finally(() => { refreshing = null; });
    return refreshing;
  }

  function isFresh() {
    return Boolean(catalog && catalog.query === query && now() - catalog.fetchedAt < CATALOG_TTL_MS);
  }

  /** Garante um catálogo utilizável: cache válido → site → cache vencido → lista reserva. */
  async function ensure() {
    await load();
    if (isFresh()) return { items: catalog.items, source: 'cache' };
    if (now() - lastFailureAt > RETRY_AFTER_FAILURE_MS) {
      try {
        await refresh();
        return { items: catalog.items, source: 'site' };
      } catch (error) {
        lastFailureAt = now();
        log('WARN', `Não consegui ler o Myinstants agora (${String(error?.message || error).slice(0, 90)}); usando ${catalog ? 'a lista guardada' : 'a lista reserva'}.`);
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
    const res = await fetchImpl(audioUrl(item.file), {
      headers: { 'User-Agent': USER_AGENT, Accept: 'audio/mpeg,*/*' },
      signal: AbortSignal.timeout(20_000),
      redirect: 'follow',
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const declared = Number(res.headers.get('content-length') || 0);
    if (declared > MAX_AUDIO_BYTES) throw new Error('áudio grande demais');
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length < MIN_AUDIO_BYTES || buffer.length > MAX_AUDIO_BYTES) throw new Error('áudio inválido');
    const head = buffer.subarray(0, 3).toString('latin1');
    if (head !== 'ID3' && !(buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0)) throw new Error('resposta não é MP3');
    return buffer;
  }

  /**
   * Sorteia e baixa um áudio. Tenta até 4 sons diferentes (um arquivo pode ter sido removido).
   * Devolve { title, file, url, mp3, source, total }.
   */
  async function randomAudio(chatId) {
    const { items, source } = await ensure();
    let lastError = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      const item = pick(items, chatId);
      try {
        const mp3 = await download(item);
        return { ...item, url: audioUrl(item.file), mp3, source, total: items.length };
      } catch (error) {
        lastError = error;
      }
    }
    throw new Error(`Não consegui baixar um áudio de meme agora (${String(lastError?.message || 'sem resposta').slice(0, 60)}). Tente de novo em instantes.`);
  }

  async function info() {
    await load();
    return {
      query,
      count: catalog?.items?.length || 0,
      fetchedAt: catalog?.fetchedAt ? new Date(catalog.fetchedAt).toISOString() : null,
      fresh: isFresh(),
      fallbackCount: FALLBACK_MEMES.length,
    };
  }

  return { ensure, refresh, randomAudio, info, pick, download };
}
