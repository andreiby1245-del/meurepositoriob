/**
 * Bmax 2.0 — montagem do !menu.
 *
 * Agrupa os comandos ativos por módulo, com emoji e descrição curta, e coloca os comandos
 * internos (figurinhas, jogos, IA) primeiro. Comandos personalizados do dono aparecem na seção
 * do módulo dele. O texto continua cabendo numa mensagem do WhatsApp (até ~4096 caracteres):
 * se passar, as descrições são encurtadas e, em último caso, só os nomes são listados.
 */

export const MODULE_ART = {
  multimedia: { emoji: '🖼️', title: 'Figurinhas e som' },
  games: { emoji: '🎮', title: 'Jogos e ranking' },
  ai: { emoji: '🤖', title: 'Inteligência artificial' },
  download: { emoji: '📥', title: 'Downloads' },
  search: { emoji: '🔎', title: 'Pesquisa' },
  utilities: { emoji: '🛠️', title: 'Utilitários' },
  replies: { emoji: '💬', title: 'Respostas rápidas' },
  core: { emoji: 'ℹ️', title: 'Geral' },
};
const ORDER = ['multimedia', 'games', 'ai', 'download', 'search', 'utilities', 'replies', 'core'];
const MAX_CHARS = 3800;

const COMMAND_EMOJI = {
  f: '🖼️', fs: '🔊', fsa: '🎵', fsw: '🔎', fst: '🎙️', a: '🎞️', b: '📥',
  rank: '🏆', pontos: '⭐', jogos: '🎮', quiz: '🧠', forca: '🪢', conta: '🧮', numero: '🎯', anagrama: '🔀', r: '✍️', parar: '🛑',
  ia: '🤖', p: '🔎', menu: '📋', ajuda: '❓', sobre: 'ℹ️', ping: '📡', hora: '⏰', data: '📅', ola: '👋', contato: '👤',
  bemvindo: '👋', avisodeatualizacao: '🆙',
};

function shortDescription(text) {
  let value = String(text || '').replace(/\s+/g, ' ').trim();
  // Tira o prefixo da descrição ("Use !p sua dúvida" → "sua dúvida") para não repetir o comando.
  value = value.replace(/^(use|envie|escreva|diga|responda|acrescente|mostra|lista|conversa|cria|transforma|gera|pesquisa|baixa|figurinha|vídeo|ia)\s+[^.]{0,12}?\s(!|{{prefixo}})[\w-]*\s*/i, '');
  value = value.replace(/^[.!?;:]+/, '');
  if (!value) return '';
  const first = value.split(/(?<=[.!?])\s/)[0].trim();
  return first.length > 58 ? first.slice(0, 55).replace(/[,;:\s]+$/, '') + '…' : first;
}

function emojiFor(command) {
  return COMMAND_EMOJI[command.name] || '•';
}

/** Texto do menu. `commands` e `modules` já vêm do config (só os ativos). */
export function buildMenu({ settings, commands, modules, version = null }) {
  const prefix = settings.prefix || '!';
  const activeModules = new Map(modules.filter(m => m.enabled).map(m => [m.id, m]));
  const active = commands.filter(c => c.enabled && activeModules.has(c.module));
  const groups = new Map();
  for (const id of ORDER) if (activeModules.has(id)) groups.set(id, []);
  for (const id of activeModules.keys()) if (!groups.has(id)) groups.set(id, []); // módulos personalizados
  for (const command of active) (groups.get(command.module) || groups.set(command.module, []).get(command.module)).push(command);

  const header = `╭───「 *${settings.name}* 」───╮\n` +
    `┃ 🤖 *Seu bot de figurinhas, jogos e IA*\n` +
    (version ? `┃ 🏷️ versão ${version}\n` : '') +
    `┃ 👤 por *${settings.author}*\n` +
    `╰━━━━━━━━━━━━━━━━━━━━╯\n`;
  const footer = `\n_💡 Prefixo: *${prefix}* · escreva o comando com ele na frente._` +
    `\n_🏆 Ganhe pontos criando figurinhas, baixando vídeos e vencendo jogos — veja *${prefix}rank*!_`;

  const render = mode => {
    const sections = [];
    for (const [moduleId, list] of groups) {
      if (!list.length) continue;
      const art = MODULE_ART[moduleId] || { emoji: '📦', title: activeModules.get(moduleId)?.name || 'Outros' };
      const lines = list.map(command => {
        let emoji = emojiFor(command);
        if (emoji === art.emoji) emoji = '▫️';
        const name = `${prefix}${command.name}`;
        if (mode === 'names') return `${emoji} *${name}*`;
        const description = shortDescription(command.description);
        return `${emoji} *${name}* — ${description}`.trim();
      });
      sections.push(`${art.emoji} *${art.title}*\n${lines.join('\n')}`);
      // (o emoji da seção fica só no título; cada comando tem o seu)
    }
    return header + '\n' + sections.join('\n\n') + footer;
  };

  let text = render('full');
  if (text.length > MAX_CHARS) text = render('names');
  return text;
}
