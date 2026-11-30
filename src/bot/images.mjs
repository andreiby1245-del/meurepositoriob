/**
 * Bmax 2.0 — imagens para o !ia ("me mostra uma foto da Torre Eiffel").
 *
 * Fontes gratuitas, sem chave: Wikipédia (imagem principal do artigo) e Wikimedia Commons
 * (busca de arquivos). São fotos com licença aberta; o bot envia a foto com a legenda e o
 * crédito, e a IA fica com o texto. Sem internet ou sem resultado, o bot avisa em vez de
 * inventar.
 */

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Bmax-2.0 (bot pessoal de WhatsApp)';
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

const IMAGE_REQUEST_RE = /\b(foto|fotos|imagem|imagens|figura|figuras|desenho|ilustra[çc][ãa]o|retrato|pic|picture|wallpaper)\b/i;
const IMAGE_VERB_RE = /\b(mostra|mostre|manda|mande|envia|envie|traz|traga|quero|queria|me d[áa]|tem|ver|busca|busque|procura|procure|acha|ache|gera|gere|cria|crie|faz|faça)\b/i;
const STOP_RE = /^(me|uma|um|a|o|as|os|de|do|da|dos|das|por|favor|pfv|pf|aí|ai|agora|bot|voc[eê]|pra|para|mim|essa|esse|isso|que|qual|como|[eé])$/i;

/**
 * Detecta pedido de imagem e extrai o assunto.
 * "me mostra uma foto da torre eiffel" → { wants: true, subject: 'torre eiffel' }
 */
export function detectImageRequest(text) {
  const raw = String(text ?? '').trim();
  if (!raw || raw.length > 200) return { wants: false, subject: '' };
  const hasNoun = IMAGE_REQUEST_RE.test(raw);
  const hasVerb = IMAGE_VERB_RE.test(raw);
  const starts = /^(foto|imagem|figura)\b/i.test(raw);
  if (!(hasNoun && (hasVerb || starts || /\?$/.test(raw)))) return { wants: false, subject: '' };
  // Pergunta sobre uma imagem recebida ("o que tem nessa foto?") não é pedido de imagem.
  if (/\b(nessa|nesta|desse|dessa|deste|desta|essa|esta)\s+(foto|imagem|figura)\b/i.test(raw) && !/\b(outra|nova|parecida|semelhante)\b/i.test(raw)) return { wants: false, subject: '' };

  let subject = raw
    .replace(/[?!.…]+$/g, '')
    .replace(IMAGE_VERB_RE, ' ')
    .replace(IMAGE_REQUEST_RE, ' ')
    .replace(/\b(bem\s+)?(bonit[ao]|legal|massa|top|real|verdadeir[ao]|linda?|fofo|fofa|em\s+alta\s+resolu[çc][ãa]o|hd|4k)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = subject.split(' ').filter(word => word && !STOP_RE.test(word));
  // Mantém preposições internas ("torre de pisa") mas tira as das pontas.
  while (words.length && /^(de|do|da|dos|das|com|sobre|em|no|na)$/i.test(words[0])) words.shift();
  while (words.length && /^(de|do|da|dos|das|com|sobre|em|no|na)$/i.test(words[words.length - 1])) words.pop();
  subject = words.join(' ').trim();
  return { wants: subject.length >= 2, subject: subject.slice(0, 80) };
}

async function getJson(url, fetchImpl) {
  const res = await fetchImpl(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function fromWikipedia(subject, lang, fetchImpl) {
  const url = `https://${lang}.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(subject)}&gsrlimit=3&prop=pageimages|extracts&piprop=thumbnail|name&pithumbsize=900&exintro=1&explaintext=1&exsentences=1&format=json&formatversion=2`;
  const data = await getJson(url, fetchImpl);
  const pages = (data?.query?.pages || []).sort((a, b) => (a.index || 0) - (b.index || 0));
  for (const page of pages) {
    const thumb = page?.thumbnail?.source;
    if (!thumb || /\.(svg|png)$/i.test(page.pageimage || '') && /logo|icon|map|mapa|flag|bandeira/i.test(page.pageimage || '')) continue;
    return {
      url: thumb,
      title: page.title,
      caption: String(page.extract || '').trim().slice(0, 160),
      credit: `Wikipédia (${lang}) · ${page.title}`,
      page: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}`,
    };
  }
  return null;
}

async function fromCommons(subject, fetchImpl) {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent('filetype:bitmap ' + subject)}&gsrnamespace=6&gsrlimit=5&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=900&format=json&formatversion=2`;
  const data = await getJson(url, fetchImpl);
  const pages = (data?.query?.pages || []).sort((a, b) => (a.index || 0) - (b.index || 0));
  for (const page of pages) {
    const info = page?.imageinfo?.[0];
    if (!info || !/^image\/(jpeg|png|webp)$/i.test(info.mime || '') || !info.thumburl) continue;
    if ((info.width || 0) < 200 || (info.height || 0) < 200) continue;
    const meta = info.extmetadata || {};
    const license = meta.LicenseShortName?.value || 'licença aberta';
    const artist = String(meta.Artist?.value || '').replace(/<[^>]+>/g, '').trim().slice(0, 60);
    return {
      url: info.thumburl,
      title: String(page.title || '').replace(/^File:/, '').replace(/\.[a-z0-9]+$/i, ''),
      caption: '',
      credit: `Wikimedia Commons${artist ? ' · ' + artist : ''} · ${license}`,
      page: info.descriptionurl || null,
    };
  }
  return null;
}

async function downloadImage(url, fetchImpl) {
  const res = await fetchImpl(url, { headers: { 'User-Agent': UA, Accept: 'image/*' }, signal: AbortSignal.timeout(20_000), redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (Number(res.headers.get('content-length') || 0) > MAX_IMAGE_BYTES) throw new Error('imagem grande demais');
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length < 1024 || buffer.length > MAX_IMAGE_BYTES) throw new Error('imagem inválida');
  const mime = /^image\/(jpeg|png|webp)/i.test(res.headers.get('content-type') || '') ? res.headers.get('content-type').split(';')[0] : 'image/jpeg';
  return { buffer, mime };
}

/**
 * Procura e baixa uma imagem para o assunto. Devolve { buffer, mime, title, caption, credit, page } ou null.
 * Ordem: Wikipédia em português → Wikipédia em inglês → Wikimedia Commons.
 */
export async function findImage(subject, { fetchImpl = globalThis.fetch, langs = ['pt', 'en'] } = {}) {
  const clean = String(subject || '').trim();
  if (clean.length < 2) return null;
  const attempts = [...langs.map(lang => () => fromWikipedia(clean, lang, fetchImpl)), () => fromCommons(clean, fetchImpl)];
  for (const attempt of attempts) {
    let found = null;
    try { found = await attempt(); } catch { continue; }
    if (!found) continue;
    try {
      const image = await downloadImage(found.url, fetchImpl);
      return { ...found, ...image };
    } catch { /* tenta a próxima fonte */ }
  }
  return null;
}
