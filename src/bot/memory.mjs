/**
 * Bmax 2.0 — memória de longo prazo da IA por conversa ("aprender com o grupo").
 *
 * Três camadas, todas locais (dados/memoria-ia.json):
 *   • Fatos ensinados: "!ia lembre que o aniversário do João é dia 12".
 *   • Perfil do grupo: a IA resume, de tempos em tempos, o que o grupo conversa
 *     (assuntos recorrentes, apelidos, piadas internas, tom) a partir das mensagens
 *     recentes guardadas só em memória RAM. O resumo vai para o disco; as mensagens não.
 *   • Preferências de estilo detectadas (ex.: grupo informal, gosta de emoji).
 *
 * Tudo entra como contexto nas respostas do !ia daquele chat. "!ia esqueça" apaga.
 * Nada disso treina o modelo da Groq/Gemini: é memória do SEU bot, no SEU PC.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const MAX_FACTS = 40;
const MAX_FACT_CHARS = 200;
const MAX_PROFILE_CHARS = 900;
const RAM_WINDOW = 60;              // mensagens recentes por chat (só RAM)
const MIN_NEW_MESSAGES = 25;        // mensagens novas antes de resumir de novo
const MIN_PROFILE_INTERVAL_MS = 6 * 3600_000;
const MIN_MESSAGE_CHARS = 8;

const TEACH_RE = /^(?:lembre(?:-se)?|lembra|anote|anota|grave|guarde|memorize|aprenda)(?:\s+(?:que|de\s+que)\s+|\s*:\s*|\s+)(.{3,})$/i;
const FORGET_RE = /^(?:esque[çc]a|esquece|apague?|limpe?|zere?|reset(?:e|a)?)\s*(?:tudo|a\s+mem[óo]ria|o\s+que\s+(?:voc[êe]\s+)?aprendeu|os?\s+fatos?)?\s*\.?$/i;
const LIST_RE = /^(?:o\s+que\s+(?:voc[êe]\s+)?(?:sabe|lembra|aprendeu)(?:\s+(?:do|sobre\s+o|deste|desse)\s+grupo)?|mem[óo]ria|lembran[çc]as)\s*\??$/i;

/** Interpreta sub-comandos de memória do !ia. Devolve { kind, text } ou null. */
export function parseMemoryCommand(input) {
  const text = String(input ?? '').trim();
  if (!text) return null;
  const teach = text.match(TEACH_RE);
  if (teach) return { kind: 'teach', text: teach[1].trim().replace(/\s+/g, ' ').slice(0, MAX_FACT_CHARS) };
  if (FORGET_RE.test(text)) return { kind: 'forget' };
  if (LIST_RE.test(text)) return { kind: 'list' };
  return null;
}

/** Não guarda telefones, e-mails, links, senhas ou dados de cartão nem em fatos nem em perfis. */
export function looksSensitive(text) {
  const value = String(text ?? '');
  return /\b\d{10,16}\b|\(\d{2}\)\s*\d{4,5}-?\d{4}|\b\d{3}\.\d{3}\.\d{3}-\d{2}\b|[\w.+-]+@[\w-]+\.[\w.]+|https?:\/\/|\b(?:senha|password|pix|cart[ãa]o|cvv|token)\b/i.test(value);
}

export function sanitizeForMemory(text) {
  return String(text ?? '')
    .replace(/https?:\/\/\S+/gi, '[link]')
    .replace(/\b\d{10,16}\b/g, '[número]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
    .replace(/\s+/g, ' ')
    .trim();
}

function emptyChat() {
  return { facts: [], profile: null, profileAt: 0, summarizedCount: 0, tone: null };
}

export function createAiMemory({
  dir = null,
  now = () => Date.now(),
  summarize = null, // async ({ messages, previousProfile, chatName }) => string | null
  log = () => {},
} = {}) {
  const file = dir ? join(dir, 'memoria-ia.json') : null;
  let data = { version: 1, chats: {} };
  let loaded = !file;
  let saveTimer = null;
  const recent = new Map();      // chatId → [{ name, text, at }]
  const seenCount = new Map();   // chatId → mensagens observadas desde o último resumo
  const busy = new Set();

  async function load() {
    if (loaded) return;
    loaded = true;
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8'));
      if (parsed && typeof parsed.chats === 'object') data = { version: 1, chats: parsed.chats };
    } catch {}
  }

  function scheduleSave() {
    if (!file || saveTimer) return;
    saveTimer = setTimeout(() => { saveTimer = null; void flush(); }, 800);
    if (saveTimer.unref) saveTimer.unref();
  }

  async function flush() {
    if (!file) return;
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    try {
      await mkdir(dir, { recursive: true });
      await writeFile(`${file}.tmp`, JSON.stringify(data), 'utf8');
      await rename(`${file}.tmp`, file);
    } catch {}
  }

  function chat(chatId) {
    const key = String(chatId);
    if (!data.chats[key]) data.chats[key] = emptyChat();
    return data.chats[key];
  }

  // ───────── fatos ensinados ─────────
  async function teach(chatId, text, { by = null } = {}) {
    await load();
    const clean = sanitizeForMemory(text).slice(0, MAX_FACT_CHARS);
    if (clean.length < 3) return { ok: false, reason: 'Escreva o que devo lembrar. Ex.: lembre que o churrasco é sábado.' };
    if (looksSensitive(text)) return { ok: false, reason: 'Não guardo telefones, e-mails, links, senhas ou dados de cartão.' };
    const entry = chat(chatId);
    if (entry.facts.some(fact => fact.text.toLowerCase() === clean.toLowerCase())) return { ok: true, duplicate: true, total: entry.facts.length };
    entry.facts.push({ text: clean, by: by ? String(by).slice(0, 40) : null, at: now() });
    if (entry.facts.length > MAX_FACTS) entry.facts.splice(0, entry.facts.length - MAX_FACTS);
    scheduleSave();
    return { ok: true, total: entry.facts.length };
  }

  async function forget(chatId) {
    await load();
    const key = String(chatId);
    const had = Boolean(data.chats[key] && (data.chats[key].facts.length || data.chats[key].profile));
    delete data.chats[key];
    recent.delete(key);
    seenCount.delete(key);
    scheduleSave();
    return had;
  }

  async function facts(chatId) {
    await load();
    return [...chat(chatId).facts];
  }

  // ───────── observação do grupo (só RAM) ─────────
  function observe(chatId, { name, text }) {
    const clean = sanitizeForMemory(text);
    if (clean.length < MIN_MESSAGE_CHARS || clean.length > 400) return;
    const key = String(chatId);
    const list = recent.get(key) || [];
    list.push({ name: String(name || '').slice(0, 32), text: clean.slice(0, 240), at: now() });
    if (list.length > RAM_WINDOW) list.splice(0, list.length - RAM_WINDOW);
    recent.set(key, list);
    seenCount.set(key, (seenCount.get(key) || 0) + 1);
    if (recent.size > 400) recent.delete(recent.keys().next().value);
  }

  function dueForProfile(chatId) {
    const key = String(chatId);
    const entry = data.chats[key] || emptyChat();
    return (seenCount.get(key) || 0) >= MIN_NEW_MESSAGES
      && (recent.get(key) || []).length >= MIN_NEW_MESSAGES
      && now() - (entry.profileAt || 0) >= MIN_PROFILE_INTERVAL_MS;
  }

  /** Pede à IA um resumo do grupo quando há material novo suficiente. Roda no máximo uma vez por chat por vez. */
  async function maybeSummarize(chatId, { chatName = null } = {}) {
    await load();
    const key = String(chatId);
    if (!summarize || busy.has(key) || !dueForProfile(key)) return null;
    busy.add(key);
    try {
      const entry = chat(key);
      const messages = (recent.get(key) || []).map(item => `${item.name || 'alguém'}: ${item.text}`);
      const profile = await summarize({ messages, previousProfile: entry.profile, chatName });
      const clean = sanitizeForMemory(profile).slice(0, MAX_PROFILE_CHARS);
      seenCount.set(key, 0);
      if (clean.length < 20) return null;
      entry.profile = clean;
      entry.profileAt = now();
      entry.summarizedCount += messages.length;
      scheduleSave();
      log('AI', `Perfil do grupo atualizado a partir de ${messages.length} mensagens (${String(chatName || key).slice(0, 30)}).`);
      return clean;
    } catch (error) {
      seenCount.set(key, Math.floor(MIN_NEW_MESSAGES / 2));
      log('WARN', `Não consegui resumir o grupo agora: ${String(error?.message || error).slice(0, 100)}`);
      return null;
    } finally {
      busy.delete(key);
    }
  }

  /** Texto que entra no prompt do !ia daquela conversa. */
  async function contextFor(chatId, { recentTurns = 6 } = {}) {
    await load();
    const key = String(chatId);
    const entry = data.chats[key] || emptyChat();
    const parts = [];
    if (entry.profile) parts.push(`O que você já aprendeu sobre este grupo:\n${entry.profile}`);
    if (entry.facts.length) parts.push('Fatos que o grupo pediu para você lembrar:\n' + entry.facts.map(fact => `- ${fact.text}`).join('\n'));
    const latest = (recent.get(key) || []).slice(-recentTurns);
    if (latest.length) parts.push('Últimas mensagens do grupo (para entender o assunto do momento):\n' + latest.map(item => `${item.name || 'alguém'}: ${item.text}`).join('\n'));
    return parts.join('\n\n');
  }

  async function snapshot(chatId) {
    await load();
    const entry = data.chats[String(chatId)] || emptyChat();
    return { facts: entry.facts.length, profile: entry.profile, profileAt: entry.profileAt || null, observed: (recent.get(String(chatId)) || []).length };
  }

  async function summary() {
    await load();
    const chats = Object.values(data.chats);
    return {
      chats: chats.length,
      facts: chats.reduce((sum, entry) => sum + entry.facts.length, 0),
      profiles: chats.filter(entry => entry.profile).length,
    };
  }

  async function reset() {
    await load();
    data = { version: 1, chats: {} };
    recent.clear();
    seenCount.clear();
    await flush();
  }

  return { teach, forget, facts, observe, maybeSummarize, contextFor, snapshot, summary, reset, flush, dueForProfile };
}

export const PROFILE_SYSTEM =
  'Você resume, para um bot de WhatsApp, como é um grupo a partir de mensagens recentes. ' +
  'Escreva em português do Brasil, em até 6 linhas curtas: assuntos recorrentes, apelidos e bordões, piadas internas, ' +
  'tom da conversa (formal, zoeiro, carinhoso), e preferências que o bot deve respeitar. ' +
  'Nunca inclua telefones, endereços, dados pessoais sensíveis, brigas ou julgamentos sobre pessoas. ' +
  'Se houver um resumo anterior, atualize-o mantendo o que continua válido. Responda só com o resumo.';

export function buildProfilePrompt({ messages, previousProfile, chatName }) {
  return (chatName ? `Grupo: ${chatName}\n` : '') +
    (previousProfile ? `Resumo anterior:\n${previousProfile}\n\n` : '') +
    `Mensagens recentes:\n${messages.join('\n')}`;
}
