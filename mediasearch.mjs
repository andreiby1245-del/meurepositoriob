/**
 * Bmax 2.0 — fotos e vídeos para a pesquisa (!p foto de… / !p vídeo de…).
 *
 * Fotos, nesta ordem (todas gratuitas e sem chave):
 *   1. Wikipédia em português — imagem principal do verbete (ótima para lugares, pessoas, coisas conhecidas)
 *   2. Wikimedia Commons — busca por arquivos de imagem
 *   3. Openverse — fotos com licença livre (Flickr e outros)
 * Vídeos: busca no YouTube pelo yt-dlp (o mesmo do !b). Sem yt-dlp, manda o link da busca.
 */
import { execFile } from 'node:child_process';
import { ytDlpPath } from './download.mjs';

const UA = 'Mozilla/5.0 (compatible; Bmax-2.0 WhatsApp bot; +https://github.com/andreiby1245-del/meurepositoriob)';
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const PHOTO_RE = /\b(fotos?|imagens?|figuras?|retratos?|wallpapers?|papel de parede|pics?|pictures?)\b/i;
const VIDEO_RE = /\b(v[ií]deos?|clipes?|trailers?|filmagem|gameplay|tutorial em v[ií]deo)\b/i;

/** "foto do cristo redentor" → { kind: 'photo', subject: 'cristo redentor' }; null quando é pesquisa comum. */
export function detectMediaSearch(text) {
  const raw = String(text || '').replace(/\s+/g, ' ').trim();
  if (!raw || /https?:\/\//i.test(raw)) return null;
  const kind = PHOTO_RE.test(raw) ? 'photo' : VIDEO_RE.test(raw) ? 'video' : null;
  if (!kind) return null;
  const subject = raw
    .replace(kind === 'photo' ? PHOTO_RE : VIDEO_RE, ' ')
    .replace(/\b(me )?(manda|mande|mostra|mostre|envia|envie|quero|queria|procura|procure|busca|busque|pesquisa|pesquise|acha|ache|traz|traga|ver|uma?|umas?|uns?|alguma?s?|do|da|de|dos|das|sobre|com|o|a)\b/gi, ' ')
    .replace(/[?!.]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return subject.length >= 2 ? { kind, subject: subject.slice(0, 120) } : null;
}

async function getJson(url, fetchImpl, timeoutMs = 12_000) {
  const res = await fetchImpl(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function fromWikipedia(subject, fetchImpl) {
  const search = await getJson(`https://pt.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(subject)}&srlimit=1&format=json`, fetchImpl).catch(() => null);
  const title = search?.query?.search?.[0]?.title;
  if (!title) return [];
  const summary = await getJson(`https://pt.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`, fetchImpl).catch(() => null);
  const url = summary?.originalimage?.source || summary?.thumbnail?.source;
  if (!url) return [];
  return [{ url, title: summary.title || title, description: String(summary.extract || '').slice(0, 220), credit: 'Wikipédia' }];
}

async function fromCommons(subject, fetchImpl, limit) {
  const data = await getJson(
    `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent('filetype:bitmap ' + subject)}&gsrnamespace=6&gsrlimit=${limit}&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=1200&format=json`,
    fetchImpl,
  ).catch(() => null);
  return Object.values(data?.query?.pages || {})
    .map(page => {
      const info = page.imageinfo?.[0];
      const url = info?.thumburl || info?.url;
      if (!url || !/\.(jpe?g|png|webp)(\?|$)/i.test(url)) return null;
      const artist = String(info.extmetadata?.Artist?.value || '').replace(/<[^>]+>/g, '').trim();
      return { url, title: String(page.title || '').replace(/^File:/, '').replace(/\.[a-z]+$/i, ''), description: '', credit: 'Wikimedia Commons' + (artist ? ' · ' + artist.slice(0, 40) : '') };
    })
    .filter(Boolean);
}

async function fromOpenverse(subject, fetchImpl, limit) {
  const data = await getJson(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(subject)}&page_size=${limit}&mature=false`, fetchImpl).catch(() => null);
  return (data?.results || [])
    .filter(item => item.url && /\.(jpe?g|png|webp)(\?|$)/i.test(item.url))
    .map(item => ({ url: item.url, title: String(item.title || subject).slice(0, 80), description: '', credit: `${item.source || 'Openverse'}${item.creator ? ' · ' + String(item.creator).slice(0, 40) : ''} (${item.license ? 'CC ' + String(item.license).toUpperCase() : 'licença livre'})` }));
}

async function downloadImage(url, fetchImpl) {
  const res = await fetchImpl(url, { headers: { 'User-Agent': UA, Accept: 'image/*' }, signal: AbortSignal.timeout(20_000), redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length < 2048 || buffer.length > MAX_IMAGE_BYTES) throw new Error('tamanho');
  return buffer;
}

/** Devolve até `limit` fotos já baixadas: [{ buffer, title, description, credit, url }]. */
export async function searchImages(subject, { limit = 2, fetchImpl = globalThis.fetch } = {}) {
  const found = [];
  const seen = new Set();
  for (const source of [() => fromWikipedia(subject, fetchImpl), () => fromCommons(subject, fetchImpl, 4), () => fromOpenverse(subject, fetchImpl, 4)]) {
    if (found.length >= limit) break;
    for (const item of await source().catch(() => [])) {
      if (found.length >= limit || seen.has(item.url)) continue;
      seen.add(item.url);
      try { found.push({ ...item, buffer: await downloadImage(item.url, fetchImpl) }); } catch {}
    }
  }
  return found;
}

/** Busca vídeos no YouTube pelo yt-dlp. Devolve { items: [{ title, url, duration, channel }], hasYtDlp }. */
export function searchVideos(subject, { limit = 3, ytDlp = ytDlpPath() } = {}) {
  return new Promise(resolve => {
    const args = ['--dump-single-json', '--flat-playlist', '--no-warnings', '--skip-download', `ytsearch${Math.max(1, Math.min(5, limit))}:${subject}`];
    let child;
    try {
      child = execFile(/* turbopackIgnore: true */ ytDlp, args, { timeout: 25_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (error, stdout) => {
        if (error) return resolve({ items: [], hasYtDlp: error.code !== 'ENOENT' });
        try {
          const data = JSON.parse(stdout);
          const items = (data.entries || []).filter(entry => entry && (entry.url || entry.id)).map(entry => ({
            title: String(entry.title || 'Vídeo').slice(0, 90),
            url: entry.url && /^https?:/.test(entry.url) ? entry.url : `https://www.youtube.com/watch?v=${entry.id}`,
            duration: Number(entry.duration) || null,
            channel: String(entry.uploader || entry.channel || '').slice(0, 40),
          }));
          resolve({ items, hasYtDlp: true });
        } catch {
          resolve({ items: [], hasYtDlp: true });
        }
      });
    } catch {
      return resolve({ items: [], hasYtDlp: false });
    }
    child.on?.('error', () => resolve({ items: [], hasYtDlp: false }));
  });
}

export function youtubeSearchLink(subject) {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(subject)}`;
}

export function formatDuration(seconds) {
  if (!seconds) return '';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
