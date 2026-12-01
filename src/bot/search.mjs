const WIKIPEDIA_URL = 'https://pt.wikipedia.org/w/api.php';
const DDG_HTML = 'https://html.duckduckgo.com/html/';
const GOOGLE_NEWS_RSS = 'https://news.google.com/rss/search';
const GOOGLE_SUGGEST = 'https://suggestqueries.google.com/complete/search';

function decodeEntities(value) {
  return String(value ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&#(\d+);/g, (_, n) => {
      try { return String.fromCodePoint(Number(n)); } catch { return ''; }
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => {
      try { return String.fromCodePoint(parseInt(n, 16)); } catch { return ''; }
    })
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function plainText(value, max = 280) {
  return decodeEntities(value).slice(0, max);
}

async function fetchText(url, options = {}) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      Accept: options.accept || 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
      ...(options.headers || {}),
    },
    redirect: 'follow',
    signal: options.signal || AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const text = await res.text();
  if (text.length > 1_500_000) return text.slice(0, 1_500_000);
  return text;
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Bmax-2.0-WhatsAppBot/2.0',
      Accept: 'application/json',
      ...(options.headers || {}),
    },
    signal: options.signal || AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

function cleanResultUrl(raw) {
  if (!raw) return null;
  try {
    if (raw.startsWith('//')) raw = 'https:' + raw;
    if (raw.includes('duckduckgo.com/y.js') || raw.includes('uddg=')) {
      const u = new URL(raw, 'https://duckduckgo.com');
      const real = u.searchParams.get('uddg');
      if (real) raw = real;
    }
    if (raw.includes('/url?q=')) {
      const u = new URL(raw, 'https://www.google.com');
      const real = u.searchParams.get('q') || u.searchParams.get('url');
      if (real) raw = real;
    }
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (/duckduckgo\.com|google\.com\/(search|url|imgres)|bing\.com\/(search|aclick)/i.test(parsed.href)) return null;
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return null;
  }
}

async function searchDuckDuckGo(query, fetchImpl) {
  const url = DDG_HTML + '?q=' + encodeURIComponent(query) + '&kl=br-pt';
  const html = await (fetchImpl ? fetchImpl(url, { accept: 'text/html' }) : fetchText(url));
  const items = [];
  const blockRe = /<div[^>]+class="[^"]*result results_links[^"]*"[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/gi;
  const linkRe = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const snipRe = /<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;
  const links = [...html.matchAll(linkRe)];
  const snips = [...html.matchAll(snipRe)].map(m => decodeEntities(m[1]));
  for (let i = 0; i < links.length && items.length < 6; i++) {
    const url = cleanResultUrl(decodeEntities(links[i][1]));
    const title = decodeEntities(links[i][2]);
    if (!url || !title || /ad_domain|ad_provider|bing\.com\/aclick|duckduckgo\.com\/y\.js/i.test(links[i][1])) continue;
    items.push({ title: plainText(title, 120), description: plainText(snips[i] || '', 240), url, source: 'Google/DDG' });
  }
  return items;
}

async function searchWikipedia(query) {
  const url = WIKIPEDIA_URL + '?' + new URLSearchParams({
    action: 'query',
    list: 'search',
    srsearch: query,
    format: 'json',
    utf8: '1',
    srlimit: '4',
  }).toString();
  const data = await fetchJson(url);
  const rows = Array.isArray(data?.query?.search) ? data.query.search : [];
  return rows.map(item => ({
    title: plainText(item.title, 120),
    description: plainText(item.snippet, 240),
    url: 'https://pt.wikipedia.org/wiki/' + encodeURIComponent(String(item.title).replaceAll(' ', '_')),
    source: 'Wikipédia',
  }));
}

async function searchGoogleNews(query) {
  const url = GOOGLE_NEWS_RSS + '?' + new URLSearchParams({
    q: query,
    hl: 'pt-BR',
    gl: 'BR',
    ceid: 'BR:pt-419',
  }).toString();
  const xml = await fetchText(url, { accept: 'application/rss+xml, application/xml, text/xml, */*' });
  const items = [];
  const re = /<item>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = re.exec(xml)) && items.length < 4) {
    const block = m[1];
    const title = decodeEntities((block.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i) || [])[1] || '');
    const link = decodeEntities((block.match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || '');
    const desc = decodeEntities((block.match(/<description>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/description>/i) || [])[1] || '');
    const source = decodeEntities((block.match(/<source[^>]*>([\s\S]*?)<\/source>/i) || [])[1] || 'Google Notícias');
    const cleanLink = cleanResultUrl(link) || (link.startsWith('http') ? link : null);
    if (!title || !cleanLink) continue;
    items.push({
      title: plainText(title.replace(/\s+-\s+[^-]+$/, ''), 120),
      description: plainText(desc || `Fonte: ${source}`, 220),
      url: cleanLink,
      source: 'Google Notícias',
    });
  }
  return items;
}

async function googleInstantAnswer(query) {
  try {
    const data = await fetchJson('https://api.duckduckgo.com/?' + new URLSearchParams({
      q: query,
      format: 'json',
      no_html: '1',
      skip_disambig: '1',
      kl: 'br-pt',
    }).toString());
    const abstract = plainText(data?.AbstractText || data?.Abstract || '', 420);
    const heading = plainText(data?.Heading || '', 100);
    const url = typeof data?.AbstractURL === 'string' ? data.AbstractURL : '';
    if (abstract && abstract.length > 40) {
      return { title: heading || query, description: abstract, url: url || '', source: 'Resumo' };
    }
  } catch {}
  try {
    const data = await fetchJson(WIKIPEDIA_URL + '?' + new URLSearchParams({
      action: 'query',
      prop: 'extracts|info',
      inprop: 'url',
      exintro: '1',
      explaintext: '1',
      titles: query,
      redirects: '1',
      format: 'json',
    }).toString());
    const pages = data?.query?.pages ? Object.values(data.query.pages) : [];
    const page = pages[0];
    if (page && !page.missing && page.extract) {
      return {
        title: plainText(page.title, 100),
        description: plainText(page.extract, 420),
        url: page.fullurl || ('https://pt.wikipedia.org/wiki/' + encodeURIComponent(String(page.title).replaceAll(' ', '_'))),
        source: 'Wikipédia',
      };
    }
  } catch {}
  return null;
}

function renderGoogleResults(query, results, instant, suggestions) {
  const lines = [`🔎 *Google — ${query.slice(0, 60)}*`, ''];
  if (instant) {
    lines.push(`*${instant.title}*`);
    lines.push(instant.description);
    if (instant.url) lines.push(instant.url);
    lines.push('');
  }
  const unique = [];
  const seen = new Set();
  for (const item of results) {
    const key = item.url.replace(/[#?].*$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
    if (unique.length >= 5) break;
  }
  unique.forEach((item, i) => {
    lines.push(`${i + 1}. *${item.title}*`);
    if (item.description) lines.push(item.description);
    lines.push(item.url);
    lines.push('');
  });
  if (suggestions?.length) {
    lines.push('_Relacionado:_ ' + suggestions.slice(0, 4).join(' · '));
  }
  if (!instant && unique.length === 0) {
    return `🔎 *Google — ${query.slice(0, 60)}*\n\nNão encontrei resultados. Tente reformular a pesquisa.`;
  }
  return lines.join('\n').slice(0, 3800);
}

/**
 * APIs de pesquisa com chave (opcionais), na ordem: Brave → Tavily → Serper. A primeira que
 * responder devolve os resultados; sem nenhuma chave, a busca "estilo Google" (sem chave) segue como antes.
 */
export async function searchApiResults(query, options = {}, fetchJsonImpl = null) {
  const get = (url, init) => (fetchJsonImpl ? fetchJsonImpl(url, init) : fetchJson(url, init));
  const keys = {
    brave: (options.braveKey || process.env.BRAVE_SEARCH_API_KEY || '').trim(),
    tavily: (options.tavilyKey || process.env.TAVILY_API_KEY || '').trim(),
    serper: (options.serperKey || process.env.SERPER_API_KEY || '').trim(),
  };
  if (keys.brave) {
    try {
      const url = 'https://api.search.brave.com/res/v1/web/search?' + new URLSearchParams({ q: query, count: '6', country: 'BR', search_lang: 'pt-BR', safesearch: 'moderate' }).toString();
      const data = await get(url, { headers: { 'X-Subscription-Token': keys.brave } });
      const results = (data?.web?.results || []).map(item => ({ title: plainText(item.title, 130), description: plainText(item.description, 260), url: cleanResultUrl(item.url) || item.url, source: 'Web' })).filter(x => x.url);
      if (results.length) return results;
    } catch {}
  }
  if (keys.tavily) {
    try {
      const data = await get('https://api.tavily.com/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ api_key: keys.tavily, query, max_results: 6, search_depth: 'basic', include_answer: false }) });
      const results = (data?.results || []).map(item => ({ title: plainText(item.title, 130), description: plainText(item.content, 260), url: cleanResultUrl(item.url) || item.url, source: 'Web' })).filter(x => x.url);
      if (results.length) return results;
    } catch {}
  }
  if (keys.serper) {
    try {
      const data = await get('https://google.serper.dev/search', { method: 'POST', headers: { 'X-API-KEY': keys.serper, 'Content-Type': 'application/json' }, body: JSON.stringify({ q: query, gl: 'br', hl: 'pt-br', num: 6 }) });
      const results = (data?.organic || []).map(item => ({ title: plainText(item.title, 130), description: plainText(item.snippet, 260), url: cleanResultUrl(item.link) || item.link, source: 'Web' })).filter(x => x.url);
      if (results.length) return results;
    } catch {}
  }
  return [];
}

export async function searchWeb(query, options = {}) {
  const text = String(query ?? '').trim().replace(/\s+/g, ' ').slice(0, 180);
  if (!text || text.length < 2) {
    throw new Error('Escreva ao menos duas letras depois do comando de pesquisa.');
  }

  const fetchTextImpl = options.fetchTextImpl;
  const fetchJsonImpl = options.fetchJsonImpl;

  // Com alguma chave de API configurada, usa a API (resultados mais limpos e estáveis que a raspagem).
  const api = await searchApiResults(text, options, fetchJsonImpl);
  if (api.length) return renderGoogleResults(text, api, null, []);

  const tasks = [
    googleInstantAnswer(text).catch(() => null),
    (async () => {
      try {
        if (fetchTextImpl) {
          const html = await fetchTextImpl(DDG_HTML + '?q=' + encodeURIComponent(text) + '&kl=br-pt', { accept: 'text/html' });
          const items = [];
          const linkRe = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
          const snipRe = /<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;
          const links = [...String(html).matchAll(linkRe)];
          const snips = [...String(html).matchAll(snipRe)].map(m => decodeEntities(m[1]));
          for (let i = 0; i < links.length && items.length < 6; i++) {
            const url = cleanResultUrl(decodeEntities(links[i][1]));
            const title = decodeEntities(links[i][2]);
            if (!url || !title || /ad_domain|ad_provider|bing\.com\/aclick/i.test(links[i][1])) continue;
            items.push({ title: plainText(title, 120), description: plainText(snips[i] || '', 240), url, source: 'Web' });
          }
          return items;
        }
        return await searchDuckDuckGo(text);
      } catch {
        return [];
      }
    })(),
    (async () => {
      try { return await searchWikipedia(text); } catch { return []; }
    })(),
    (async () => {
      try {
        if (/not[ií]cia|hoje|agora|[úu]ltim|recente|breaking|lan[çc]ou|morreu|ganhou|elei[çc]/i.test(text)) {
          return await searchGoogleNews(text);
        }
        return [];
      } catch {
        return [];
      }
    })(),
    (async () => {
      try {
        if (fetchJsonImpl) {
          const data = await fetchJsonImpl(GOOGLE_SUGGEST + '?client=firefox&hl=pt-BR&q=' + encodeURIComponent(text));
          return Array.isArray(data?.[1]) ? data[1].filter(x => typeof x === 'string' && x !== text).slice(0, 4) : [];
        }
        const data = await fetchJson(GOOGLE_SUGGEST + '?client=firefox&hl=pt-BR&q=' + encodeURIComponent(text));
        return Array.isArray(data?.[1]) ? data[1].filter(x => typeof x === 'string' && x !== text).slice(0, 4) : [];
      } catch {
        return [];
      }
    })(),
  ];

  const [instant, webResults, wikiResults, newsResults, suggestions] = await Promise.all(tasks);

  if (options.braveKey || process.env.BRAVE_SEARCH_API_KEY?.trim()) {
    try {
      const key = (options.braveKey || process.env.BRAVE_SEARCH_API_KEY).trim();
      const url = 'https://api.search.brave.com/res/v1/web/search?' + new URLSearchParams({
        q: text, count: '5', country: 'BR', search_lang: 'pt-BR', safesearch: 'moderate',
      }).toString();
      const data = fetchJsonImpl
        ? await fetchJsonImpl(url, { headers: { 'X-Subscription-Token': key } })
        : await fetchJson(url, { headers: { 'X-Subscription-Token': key } });
      const brave = (data?.web?.results || []).map(item => ({
        title: plainText(item.title, 120),
        description: plainText(item.description, 240),
        url: cleanResultUrl(item.url) || item.url,
        source: 'Web',
      })).filter(x => x.url);
      if (brave.length) {
        return renderGoogleResults(text, [...brave, ...wikiResults, ...newsResults], instant, suggestions);
      }
    } catch {}
  }

  const merged = [...webResults];
  for (const w of wikiResults) {
    if (!merged.some(m => m.url.includes('wikipedia.org') && m.title === w.title)) merged.push(w);
  }
  for (const n of newsResults) merged.push(n);

  return renderGoogleResults(text, merged, instant, suggestions);
}

/**
 * Versão estruturada da pesquisa — usada pela IA para resumir e ranquear.
 * @returns {Promise<Array<{title:string, description?:string, url:string, source?:string}>>}
 */
export async function searchWebResults(query, options = {}) {
  const text = String(query ?? '').trim().replace(/\s+/g, ' ').slice(0, 180);
  if (!text || text.length < 2) return [];

  const out = [...(await searchApiResults(text, options))];

  const [web, wiki, news] = await Promise.all([
    searchDuckDuckGo(text).catch(() => []),
    searchWikipedia(text).catch(() => []),
    (/not[ií]cia|hoje|agora|[úu]ltim|recente|lan[çc]ou|morreu|ganhou|elei[çc]|\d{4}/i.test(text)
      ? searchGoogleNews(text).catch(() => [])
      : Promise.resolve([])),
  ]);

  for (const item of [...web, ...wiki, ...news]) {
    if (!item?.url) continue;
    if (out.some(o => o.url.replace(/[#?].*$/, '') === item.url.replace(/[#?].*$/, ''))) continue;
    out.push(item);
    if (out.length >= 10) break;
  }

  return out;
}

export { decodeEntities, cleanResultUrl, renderGoogleResults };
