/**
 * Bmax 2.0 — menu de sons do !fsa.
 *
 * Em vez de o bot escolher sozinho, a pessoa manda a foto/vídeo com !fsa e recebe um
 * cardápio numerado de sons (Myinstants + Melhores Memes). Ela escolhe com "!fsa 3",
 * pede mais com "!fsa mais", filtra com "!fsa buscar gato" ou deixa o bot sortear.
 * A mídia e a lista ficam guardadas por alguns minutos, por pessoa e por conversa.
 *
 * Motor puro: sem WhatsApp e sem disco; quem envia as mensagens é o wa-client.
 */
import { scoreTitle, analysisFromText } from './matcher.mjs';

export const PAGE_SIZE = 10;
const SESSION_TTL_MS = 10 * 60_000;
const MAX_SESSIONS = 400;

const SOURCE_LABEL = { melhoresmemes: 'BR', myinstants: 'MI' };

function norm(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/** Interpreta o que veio depois de "!fsa" (ou a resposta solta ao menu). */
export function parseMenuCommand(text) {
  const raw = String(text ?? '').trim();
  const value = norm(raw);
  if (!value) return { kind: 'open' };
  if (/^\d{1,3}$/.test(value)) return { kind: 'pick', number: Number(value) };
  if (/^(mais|proxima|proximo|next|\+|>|seguinte)$/.test(value)) return { kind: 'next' };
  if (/^(voltar|anterior|<|-|back)$/.test(value)) return { kind: 'prev' };
  if (/^(sorteio|sortear|aleatorio|random|surpresa|qualquer)$/.test(value)) return { kind: 'random' };
  if (/^(ia|sugest(ao|oes)|melhor|recomenda(r|cao))$/.test(value)) return { kind: 'ai' };
  if (/^(cancelar|cancela|sair|fechar|parar)$/.test(value)) return { kind: 'cancel' };
  if (/^(todos|tudo|lista|limpar|completo)$/.test(value)) return { kind: 'all' };
  const search = raw.match(/^(?:buscar|busca|procurar|procura|achar|filtrar|filtro|som|s)\s*[:\-]?\s+(.{2,60})$/i);
  if (search) return { kind: 'search', query: search[1].trim() };
  return { kind: 'unknown', text: raw };
}

/** Ordena o catálogo para o menu: sugestões primeiro, depois BR, depois o restante; sons rejeitados vão para o fim. */
export function arrangeCatalog(items, { suggested = [], avoid = [], favorites = [] } = {}) {
  const rank = new Map();
  suggested.forEach((file, index) => rank.set(file, index));
  const favoriteSet = new Set(favorites);
  const avoidSet = new Set(avoid);
  const score = item => {
    if (rank.has(item.file)) return rank.get(item.file);
    if (avoidSet.has(item.file)) return 100_000;
    let base = item.source === 'melhoresmemes' ? 1_000 : 5_000;
    if (favoriteSet.has(item.file)) base -= 500;
    return base;
  };
  return [...items].sort((a, b) => score(a) - score(b) || a.title.localeCompare(b.title, 'pt-BR'));
}

export function filterCatalog(items, query) {
  const words = norm(query).split(/[^a-z0-9]+/).filter(word => word.length >= 2);
  if (!words.length) return [];
  // Mesmo dicionário do !fsw: "gato" também acha "cat", "risada" acha "laugh".
  const analysis = analysisFromText(query) || { keywords: words, mood: 'neutro' };
  const terms = [...new Set([...words, ...analysis.keywords.map(norm)])];
  return items
    .map(item => {
      const title = norm(item.title);
      const direct = terms.filter(term => term.length >= 2 && title.includes(term)).length;
      return { item, score: direct * 10 + scoreTitle(item.title, analysis) };
    })
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .map(entry => entry.item);
}

export function renderMenu({ list, page, title, prefix, suggestedCount = 0, strict = true, query = null, total }) {
  const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  const current = Math.min(Math.max(1, page), pages);
  const start = (current - 1) * PAGE_SIZE;
  const slice = list.slice(start, start + PAGE_SIZE);
  const lines = slice.map((item, index) => {
    const number = start + index + 1;
    const tag = start + index < suggestedCount ? '✨' : SOURCE_LABEL[item.source] || '';
    return `*${number}.* ${item.title}${tag ? ' _(' + tag + ')_' : ''}`;
  });
  const pick = strict ? `${prefix}fsa 3` : '3 (ou ' + prefix + 'fsa 3)';
  const header = query
    ? `🔎 *Sons com "${query}"* — ${list.length} encontrado${list.length === 1 ? '' : 's'}`
    : `🎵 *${title}* — página ${current}/${pages} · ${total} sons`;
  const legend = suggestedCount && current === 1 ? '\n_✨ sugestões da IA para a sua mídia · BR = Melhores Memes · MI = Myinstants_' : (current === 1 ? '\n_BR = Melhores Memes · MI = Myinstants_' : '');
  const footer = [
    `Escolha com *${pick}*`,
    current < pages ? `*${prefix}fsa mais* vê a próxima página` : null,
    current > 1 ? `*${prefix}fsa voltar*` : null,
    `*${prefix}fsa buscar gato* filtra pelo nome`,
    `*${prefix}fsa sorteio* deixa comigo`,
  ].filter(Boolean).join(' · ');
  return `${header}\n\n${lines.join('\n')}${legend}\n\n${footer}`;
}

export function createSoundMenu({ now = () => Date.now() } = {}) {
  const sessions = new Map(); // `${chatId}|${userId}` → session

  function key(chatId, userId) {
    return `${chatId}|${userId}`;
  }

  function prune() {
    const cutoff = now() - SESSION_TTL_MS;
    for (const [k, session] of sessions) if (session.at < cutoff) sessions.delete(k);
    while (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value);
  }

  /** Abre (ou substitui) o menu de uma pessoa numa conversa. */
  function open(chatId, userId, { mediaTarget, items, suggested = [], avoid = [], favorites = [], title = 'Sons de meme' }) {
    prune();
    const list = arrangeCatalog(items, { suggested, avoid, favorites });
    const session = { chatId, userId, mediaTarget, items: list, list, page: 1, suggestedCount: suggested.length, title, query: null, at: now() };
    sessions.set(key(chatId, userId), session);
    return session;
  }

  function get(chatId, userId) {
    const session = sessions.get(key(chatId, userId));
    if (!session) return null;
    if (now() - session.at > SESSION_TTL_MS) { sessions.delete(key(chatId, userId)); return null; }
    return session;
  }

  function touch(session) {
    session.at = now();
  }

  function next(session) { touch(session); session.page = Math.min(session.page + 1, Math.max(1, Math.ceil(session.list.length / PAGE_SIZE))); return session; }
  function prev(session) { touch(session); session.page = Math.max(1, session.page - 1); return session; }

  /** Filtra a lista. Sem resultado, mantém a lista que estava (filtrada ou completa). */
  function search(session, query) {
    touch(session);
    const found = filterCatalog(session.items, query);
    if (!found.length) return 0;
    session.list = found;
    session.query = query;
    session.page = 1;
    return found.length;
  }

  /** Volta à lista completa (depois de uma busca). */
  function clearSearch(session) {
    touch(session);
    session.list = session.items;
    session.query = null;
    session.page = 1;
  }

  /** Devolve o item escolhido (numeração da lista ATUAL — filtrada ou completa) ou null. */
  function pick(session, number) {
    touch(session);
    const item = session.list[number - 1];
    return item || null;
  }

  function close(chatId, userId) {
    return sessions.delete(key(chatId, userId));
  }

  function render(session, { prefix, strict }) {
    return renderMenu({ list: session.list, page: session.page, title: session.title, prefix, suggestedCount: session.query ? 0 : session.suggestedCount, strict, query: session.query, total: session.items.length });
  }

  return { open, get, next, prev, search, clearSearch, pick, close, render, size: () => sessions.size };
}
