/**
 * Bmax 2.0 — mensagens de grupo: boas-vindas a quem entra e aviso de atualização.
 *
 * Motor puro (sem WhatsApp): recebe eventos, devolve texto (ou null para não mandar nada).
 * As mensagens têm limites para não virar spam: só uma saudação por pessoa, com pausa mínima
 * entre mensagens seguidas (entradas em massa), e só em grupos onde o dono ligou.
 */

export const WELCOME_COOLDOWN_MS = 8_000;
const WELCOME_MAX_PER_HOUR = 20;

const RULES = {
  bemVindo: { module: 'core', command: 'bemvindo' },
  avisoAtualizacao: { module: 'core', command: 'avisodeatualizacao' },
};

function cleanName(value, fallback = 'alguém') {
  const text = String(value || '').replace(/[*_~`\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 32);
  return text || fallback;
}

/** "Ana" → "Ana", "joão silva" → "João Silva" (só a primeira letra de cada palavra). Sem nome, devolve ''. */
export function prettifyName(value, fallback = '') {
  if (value === null || value === undefined) return fallback;
  const name = cleanName(value, fallback);
  return name.split(' ').map(word => (word.length <= 3 && word === word.toLowerCase() ? word : word.charAt(0).toUpperCase() + word.slice(1))).join(' ');
}

/** Variações para não repetir sempre a mesma frase; a escolha depende do nome (estável). */
export function buildWelcome({ name, botName, groupName, prefix }) {
  const inGroup = groupName ? ` no *${groupName}*` : ' no grupo';
  const hello = [
    `Bem-vindo(a)${inGroup}, *${name}*! 🎉`,
    `Chegou gente nova! Bem-vindo(a)${inGroup}, *${name}* 👋`,
    `Opa, *${name}* entrou${inGroup}! 🥳`,
    `Salve, *${name}*! Bem-vindo(a)${inGroup} 🙌`,
  ];
  const tips = [
    `Digite *${prefix}menu* para ver o que eu faço por aqui ✨`,
    `Manda *${prefix}menu* que eu mostro meus comandos 😉`,
    `Quer me usar? *${prefix}menu* mostra tudo — figurinhas, jogos, ranking e mais 🎮`,
  ];
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const helloText = hello[hash % hello.length];
  const tip = tips[(hash % 7) % tips.length]; // deslocamento com outro índice, sempre positivo
  return `${helloText}\n${tip}`;
}

export function buildUpdateNotice({ fromVersion, toVersion, notes, files, botName, prefix }) {
  const changed = Array.isArray(files) ? files.length : Number(files) || 0;
  const lines = [
    `🆙 *${botName} foi atualizado!* ${fromVersion && fromVersion !== toVersion ? `(v${fromVersion} → ` : `(versão `}v${toVersion})`,
    changed ? `_${changed} arquivo${changed === 1 ? '' : 's'} trocado${changed === 1 ? '' : 's'} pelo painel, sem fechar o bot._` : '',
  ].filter(Boolean);
  if (notes) lines.push(`\n📌 *O que mudou:* ${String(notes).slice(0, 300)}`);
  lines.push(`\nPara ver os comandos novos: *${prefix}menu*`);
  return lines.join('\n');
}

export function createGroupGreeter({ now = () => Date.now(), random = Math.random } = {}) {
  const greeted = new Map(); // `${chatId}|${userId}` → at
  const recent = new Map(); // chatId → [timestamps]
  let lastAt = 0;

  /**
   *Evento de participação do grupo. Devolve { text, key } ou null (quando não é entrada,
   * quando o próprio bot entrou, quando a pessoa já foi cumprimentada ou quando há spam).
   */
  function onParticipant({ action, chatId, userId, pushName, botIds = [], config, groupName = null }) {
    if (action !== 'add') return null;
    if (!userId) return null;
    if (botIds.some(id => id && String(id).split('@')[0].split(':')[0] === String(userId).split('@')[0].split(':')[0])) return null;
    const enabled = Array.isArray(config.modules) && config.modules.some(mod => mod.id === RULES.bemVindo.module && mod.enabled) &&
      Array.isArray(config.commands) && config.commands.some(cmd => cmd.name === RULES.bemVindo.command && cmd.enabled);
    if (!enabled) return null;
    const at = now();
    const key = `${chatId}|${userId}`;
    if (greeted.has(key)) return null;
    const list = (recent.get(chatId) || []).filter(t => at - t < 3_600_000);
    if (list.length >= WELCOME_MAX_PER_HOUR) return null;
    if (at - lastAt < WELCOME_COOLDOWN_MS) return null;
    list.push(at); recent.set(chatId, list); lastAt = at;
    greeted.set(key, at);
    if (greeted.size > 5000) greeted.delete(greeted.keys().next().value);
    const name = prettifyName(pushName, null);
    const text = buildWelcome({ name: name || 'pessoa nova', botName: config.settings.name, groupName: groupName ? cleanName(groupName, '') : null, prefix: config.settings.prefix });
    return { text, key, withName: Boolean(name) };
  }

  function botJoined({ chatId, config, groupName = null }) {
    const prefix = config.settings.prefix;
    return `👋 Opa! O *${config.settings.name}* chegou${groupName ? ` no *${cleanName(groupName, '')}*` : ''}.\n_Figurinhas com som, jogos, ranking e uma IA que aprende com o grupo._\nDigite *${prefix}menu* para ver tudo ✨`;
  }

  return { onParticipant, botJoined };
}
