/**
 * Bmax 2.0 — Inteligência Artificial local
 * Entende linguagem natural, roteia comandos, responde perguntas e melhora a pesquisa.
 * Funciona 100% offline (sem chave) e fica ainda melhor com OPENAI_API_KEY opcional.
 */

import { askLlm, hasLlmProvider, chatSystemPrompt, tidyChatReply, isContinuationRequest } from './llm.mjs';

// Perguntas que pedem informação de agora: a IA recebe resultados de pesquisa como contexto.
const NEEDS_FRESH_INFO = /\b(hoje|agora|ontem|amanha|atual|atualmente|noticia|noticias|ultimo|ultima|ultimos|ultimas|recente|recentes|cotacao|preco|quanto custa|quanto esta|placar|resultado|quem ganhou|previsao|lancamento|estreia|202\d)\b/;
const STOPWORDS = new Set([
  'a', 'o', 'as', 'os', 'um', 'uma', 'uns', 'umas', 'de', 'do', 'da', 'dos', 'das', 'em', 'no', 'na', 'nos', 'nas',
  'por', 'para', 'pra', 'pro', 'com', 'sem', 'sobre', 'entre', 'ate', 'até', 'e', 'ou', 'mas', 'que', 'qual', 'quais',
  'quem', 'como', 'quando', 'onde', 'porque', 'porquê', 'pq', 'é', 'eh', 'ser', 'sao', 'são', 'foi', 'era', 'tem',
  'ter', 'me', 'te', 'se', 'lhe', 'nos', 'vos', 'meu', 'minha', 'seu', 'sua', 'dele', 'dela', 'isso', 'isto', 'aquilo',
  'esse', 'essa', 'este', 'esta', 'aqui', 'ali', 'la', 'lá', 'ja', 'já', 'muito', 'mais', 'menos', 'bem', 'mal',
  'so', 'só', 'tambem', 'também', 'ainda', 'nao', 'não', 'sim', 'the', 'a', 'an', 'of', 'to', 'in', 'is', 'are', 'what',
  'how', 'why', 'when', 'where', 'who', 'please', 'pls', 'oi', 'ola', 'olá', 'bom', 'boa', 'dia', 'tarde', 'noite',
  'vc', 'voce', 'você', 'tu', 'ele', 'ela', 'eles', 'elas', 'ai', 'aí', 'ae', 'aew', 'blz', 'ok', 'okay', 'tipo',
]);

const INTENT_PATTERNS = [
  {
    intent: 'sticker_photo',
    command: 'f',
    weight: 0.92,
    patterns: [
      /\b(faz|fazer|cria|criar|gera|gerar|transforma|transformar|vira|virar|converte|converter|monta|montar)\b.{0,28}\b(figurinha|sticker|fig|figurinhas)\b/i,
      /\b(figurinha|sticker)\b.{0,24}\b(dessa|desta|desse|deste|da|do|com|essa|esta|foto|imagem)\b/i,
      /\b(quero|preciso|pode|consegue|da pra|dá pra)\b.{0,20}\b(figurinha|sticker|fig)\b/i,
      /\bfigurinha\b.{0,16}\b(dessa|desta|foto|imagem|aqui)\b/i,
    ],
    needsMedia: 'image',
  },
  {
    intent: 'sound_sticker',
    command: 'fs',
    weight: 0.93,
    patterns: [
      /\b(figurinha|sticker|fig)\b.{0,20}\b(com|c\/)\b.{0,10}\b(som|audio|áudio|voz|musica|música)\b/i,
      /\b(faz|cria|gera|transforma)\b.{0,24}\b(figurinha|sticker)\b.{0,20}\b(som|audio|áudio)\b/i,
      /\b(figsom|fig som|som sticker|sticker com som)\b/i,
      /\b(video|vídeo)\b.{0,16}\b(figurinha|sticker)\b.{0,12}\b(som|audio|áudio)?\b/i,
    ],
    needsMedia: 'any',
  },
  {
    intent: 'speak_sticker',
    command: 'fst',
    weight: 0.95,
    patterns: [
      /\b(figurinha|sticker|fig)\b.{0,16}\b(falando|falada|fala|voz|dizendo|dizer)\b/i,
      /\b(faz|cria|gera)\b.{0,20}\b(falar|fala|dizer|diz)\b.{0,20}\b(figurinha|sticker)\b/i,
      /\b(figurinha|sticker)\b.{0,16}\b(que fala|que diz|com a frase|com o texto)\b/i,
      /\b(manda|envia|faz)\b.{0,16}\b(figurinha|sticker)\b.{0,16}\b(falando|dizendo)\b\s*[:\-]?\s*(.+)/i,
    ],
    extractText: /(?:falando|dizendo|dizer|fala|frase|texto)\s*[:\-]?\s*["“']?(.+?)["”']?$/i,
  },
  {
    intent: 'animate',
    command: 'a',
    weight: 0.9,
    patterns: [
      /\b(anima|animar|animada|anime|gif)\b.{0,20}\b(figurinha|sticker|video|vídeo)?\b/i,
      /\b(figurinha|sticker)\b.{0,16}\b(animada|animado|gif|mexendo)\b/i,
      /\b(transforma|converte|vira)\b.{0,20}\b(video|vídeo)\b.{0,16}\b(figurinha|sticker|gif)\b/i,
    ],
    needsMedia: 'video',
  },
  {
    intent: 'download',
    command: 'b',
    weight: 0.94,
    patterns: [
      /\b(baixa|baixar|download|baixe|salva|salvar|pega|pegar)\b.{0,28}\b(video|vídeo|reel|reels|tiktok|tik tok|youtube|yt|shorts|insta|instagram)\b/i,
      /\b(baixa|baixar|download)\b.{0,16}\b(esse|este|desse|deste|pra mim|para mim)\b/i,
      /\b(video|vídeo)\b.{0,16}\b(des(se|te)|do)\b.{0,16}\b(link|url)\b/i,
    ],
    extractUrl: /(https?:\/\/[^\s"'<>]+)/i,
  },
  {
    intent: 'search',
    command: 'p',
    weight: 0.88,
    patterns: [
      /\b(pesquis|busca|buscar|busque|procura|procurar|google|googla|googlar)\b/i,
      /\b(o que (e|é|significa|quer dizer)|quem (e|é|foi)|como (funciona|fazer|faz)|onde (fica|encontrar)|quando (foi|e|é)|por que|porque)\b/i,
      /\b(me (explica|explique|fala|diz|conta)|explica|explique|define|defina|significado de)\b/i,
      /\b(qual|quais)\b.{0,24}\b(melhor|diferen|preço|preco|valor|horário|horario)\b/i,
    ],
    stripPrefixes: [
      /^(pesquis\w*|busca\w*|busque|procura\w*|google|googla\w*|me\s+(explica|explique|fala|diz|conta)|explica|explique|define|defina)\s*/i,
      /^(o que (e|é|significa)|quem (e|é|foi)|como (funciona|fazer|faz)|onde (fica|encontrar)|quando (foi|e|é)|por que|porque|qual|quais)\s*/i,
    ],
  },
  {
    intent: 'ask_ai',
    command: 'ia',
    weight: 0.8,
    patterns: [
      /\b(ia|ai|gpt|inteligencia artificial|inteligência artificial|chat)\b/i,
      /\b(me ajuda|ajuda|responde|responda|resume|resuma|traduz|traduza|escreve|escreva|cria um texto|corrige|corrija)\b/i,
      /\b(o que voce acha|o que você acha|me da uma ideia|me dá uma ideia|dica de|ideias? (de|para|pra))\b/i,
    ],
  },
  {
    intent: 'ranking',
    command: 'rank',
    weight: 0.9,
    patterns: [
      /\b(ranking|rank|placar geral|classificacao|classificação)\b/i,
      /\bquem (esta|está|ta|tá) (na frente|ganhando|em primeiro)\b/i,
    ],
  },
  {
    intent: 'points',
    command: 'pontos',
    weight: 0.9,
    patterns: [
      /\b(meus pontos|quantos pontos (eu )?tenho|minha pontuacao|minha pontuação|meu nivel|meu nível|meu perfil)\b/i,
    ],
  },
  {
    intent: 'games',
    command: 'jogos',
    weight: 0.88,
    patterns: [
      /\b(quero jogar|bora jogar|vamos jogar|quais jogos|tem jogos?|lista de jogos|jogar alguma coisa)\b/i,
    ],
  },
  {
    intent: 'help',
    command: 'ajuda',
    weight: 0.9,
    patterns: [
      /^(ajuda|help|socorro|comandos|menu|o que voce faz|o que você faz|como funciona o bot)\b/i,
      /\b(nao sei usar|não sei usar|como usa|como usar|quais comandos)\b/i,
    ],
  },
  {
    intent: 'greeting',
    command: null,
    weight: 0.85,
    patterns: [
      /^(oi|ola|olá|eai|e ai|eae|salve|bom dia|boa tarde|boa noite|hey|hi|hello|opa)\b/i,
    ],
  },
];

const URL_RE = /(https?:\/\/[^\s"'<>]+)/i;
const PLATFORM_RE = /(instagram\.com|tiktok\.com|youtube\.com|youtu\.be|twitter\.com|x\.com|facebook\.com|fb\.watch|kwai\.com|vm\.tiktok\.com|vt\.tiktok\.com)/i;

export function normalizeText(input) {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractKeywords(query, max = 8) {
  const words = normalizeText(query)
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(w => w.length > 2 && !STOPWORDS.has(w));
  const unique = [];
  for (const w of words) {
    if (!unique.includes(w)) unique.push(w);
    if (unique.length >= max) break;
  }
  return unique;
}

export function stickerCaptionFromRequest(text) {
  const raw = String(text || '').trim();
  const match = raw.match(/(?:com\s+(?:a\s+)?(?:legenda|texto|frase)|escrev[ae]\s+|coloc[ae]\s+|dizendo\s+)[\s:–-]+["“']?(.{1,90}?)["”']?$/i);
  return match?.[1]?.trim().slice(0, 80) || '';
}

export function matchCustomCommand(text, commands = [], modules = []) {
  const input = normalizeText(text);
  if (!input || input.length < 3) return null;
  const inputTokens = extractKeywords(input, 12);
  const excluded = new Set(['menu','ajuda','sobre','ping','hora','data','ola','contato','f','fs','fst','a','b','p','ia']);
  let best = null;
  let bestScore = 0;
  for (const c of commands) {
    if (!c?.enabled || excluded.has(c.name)) continue;
    if (modules.length && !modules.some(m => m.id === c.module && m.enabled)) continue;
    const name = normalizeText(c.name.replace(/[_-]/g, ' '));
    const description = normalizeText(c.description || '');
    const nameTokens = extractKeywords(name, 8);
    const descriptionTokens = extractKeywords(description, 12);
    let score = 0;
    if (input === name || input === `${name}?`) score = 0.98;
    else if (name.length >= 4 && input.includes(name)) score = 0.88;
    else if (inputTokens.length >= 2) {
      const combined = new Set([...nameTokens, ...descriptionTokens]);
      const overlaps = inputTokens.filter(t => combined.has(t)).length;
      score = overlaps >= 2 ? Math.min(0.87, overlaps / Math.max(2, inputTokens.length) + 0.24) : 0;
    }
    if (score > bestScore) { best = c; bestScore = score; }
  }
  return bestScore >= 0.7 ? { command: best.name, confidence: bestScore } : null;
}

export function expandQuery(query) {
  const base = String(query || '').trim();
  const lower = normalizeText(base);
  const variants = new Set([base]);

  if (/\b(preco|precos|valor|quanto custa)\b/.test(lower)) {
    variants.add(base.replace(/\bquanto custa\b/gi, 'preço').trim());
  }
  if (/\b(como fazer|como faz)\b/.test(lower)) {
    variants.add(base.replace(/\bcomo (fazer|faz)\b/gi, 'tutorial').trim());
  }
  if (/\b(o que e|o que é|significado)\b/.test(lower)) {
    variants.add(base.replace(/\b(o que (e|é)|significado de)\b/gi, '').trim() + ' definição');
  }
  if (/\b(melhor|melhores)\b/.test(lower) && !/\b202\d\b/.test(lower)) {
    variants.add(base + ' ' + new Date().getFullYear());
  }
  const kw = extractKeywords(base);
  if (kw.length >= 2) variants.add(kw.join(' '));

  return [...variants].filter(v => v && v.length > 1).slice(0, 4);
}

/**
 * Detecta intenção a partir de linguagem natural.
 * @returns {{intent:string, command:string|null, args:string, confidence:number, needsMedia?:string, hasUrl:boolean, url:string|null, raw:string}}
 */
export function detectIntent(text, context = {}) {
  const raw = String(text || '').trim();
  const norm = normalizeText(raw);
  const urlMatch = raw.match(URL_RE);
  const hasUrl = Boolean(urlMatch);
  const isPlatform = hasUrl && PLATFORM_RE.test(urlMatch[1]);
  const hasImage = context.hasImage === true;
  const hasVideo = context.hasVideo === true;

  if (!raw) {
    return { intent: 'empty', command: null, args: '', confidence: 0, hasUrl: false, url: null, raw };
  }

  let best = { intent: 'unknown', command: null, args: raw, confidence: 0, hasUrl, url: urlMatch?.[1] || null, raw };

  for (const rule of INTENT_PATTERNS) {
    for (const re of rule.patterns) {
      if (!re.test(raw) && !re.test(norm)) continue;
      let score = rule.weight;

      if (rule.needsMedia === 'image' && hasImage) score += 0.06;
      if (rule.needsMedia === 'image' && !hasImage) score -= 0.1;
      if (rule.needsMedia === 'video' && hasVideo) score += 0.06;
      if (rule.needsMedia === 'any' && (hasImage || hasVideo)) score += 0.05;
      if (rule.intent === 'download' && isPlatform) score += 0.12;
      if (rule.intent === 'download' && hasUrl && !isPlatform) score -= 0.15;

      let args = raw;
      if (rule.extractUrl && urlMatch) {
        args = urlMatch[1];
      } else if (rule.extractText) {
        const m = raw.match(rule.extractText);
        if (m?.[1]) args = m[1].trim();
      } else if (rule.stripPrefixes) {
        for (const sp of rule.stripPrefixes) {
          if (sp.test(raw)) {
            args = raw.replace(sp, '').trim();
            break;
          }
        }
        if (!args || args.length < 2) args = raw;
      }

      if (score > best.confidence) {
        best = {
          intent: rule.intent,
          command: rule.command,
          args: args || raw,
          confidence: Math.min(0.99, score),
          needsMedia: rule.needsMedia,
          hasUrl,
          url: urlMatch?.[1] || null,
          raw,
        };
      }
      break;
    }
  }

  // Fallbacks fortes
  if (best.confidence < 0.5 && isPlatform) {
    best = { intent: 'download', command: 'b', args: urlMatch[1], confidence: 0.86, hasUrl: true, url: urlMatch[1], raw };
  }
  if (best.confidence < 0.5 && hasImage && /\b(fig|figurinha|sticker)\b/i.test(norm)) {
    best = { intent: 'sticker_photo', command: 'f', args: raw.replace(/\b(fig|figurinha|sticker)\b/gi, '').trim(), confidence: 0.8, needsMedia: 'image', hasUrl, url: null, raw };
  }
  if (best.confidence < 0.5 && /\?$/.test(raw) && raw.length > 8) {
    best = { intent: 'search', command: 'p', args: raw.replace(/\?+$/, '').trim(), confidence: 0.62, hasUrl, url: null, raw };
  }

  return best;
}

export function buildResearchQuery(userText, history = []) {
  const clean = String(userText || '')
    .replace(URL_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const followUp = /^(e |mas |e o |e a |e sobre|entao|então|nesse caso|e isso)/i.test(clean);
  if (followUp && history.length) {
    const lastTopic = history[history.length - 1];
    if (lastTopic) {
      return `${lastTopic} ${clean.replace(/^(e |mas |e o |e a |e sobre|entao|então|nesse caso|e isso)\s*/i, '')}`.trim().slice(0, 180);
    }
  }
  return clean.slice(0, 180);
}

const KNOWLEDGE = [
  {
    match: /\b(criador|quem (fez|criou|programou)|dono do bot|autor)\b/i,
    answer: (ctx) => `Fui criado por *${ctx.author}* e rodo no WhatsApp Web via QR Code, direto no PC.`,
  },
  {
    match: /\b(seu nome|como (vc|você) se chama|quem (e|é) (vc|você))\b/i,
    answer: (ctx) => `Sou o *${ctx.name}*, assistente de WhatsApp do ${ctx.author}. Uso ${ctx.prefix}menu para ver tudo que faço.`,
  },
  {
    match: /\b(figurinha com som|sticker com som|figsom)\b/i,
    answer: (ctx) =>
      `Para figurinha *com som nativo* (ícone 🔊):\n` +
      `• ${ctx.prefix}fs — envie/responda um vídeo curto (até 10s) ou foto\n` +
      `• ${ctx.prefix}fst seu texto — eu falo o texto com voz humanizada`,
  },
  {
    match: /\b(baixar|download).{0,20}(instagram|tiktok|youtube|reel|shorts)\b/i,
    answer: (ctx) =>
      `Manda ${ctx.prefix}b + o link:\n` +
      `${ctx.prefix}b https://www.instagram.com/reel/...\n` +
      `${ctx.prefix}b https://www.tiktok.com/@user/video/...\n` +
      `${ctx.prefix}b https://youtube.com/shorts/...`,
  },
  {
    match: /\b(nao (funciona|entendi|sei)|não (funciona|entendi|sei)|deu erro|erro)\b/i,
    answer: (ctx) =>
      `Vamos resolver:\n` +
      `1) Confira se o bot está conectado (QR Code no painel)\n` +
      `2) Para som/figurinha animada precisa de *FFmpeg* no PC\n` +
      `3) Para download precisa de *yt-dlp*\n` +
      `4) Tente ${ctx.prefix}ajuda ou ${ctx.prefix}menu para ver todos os comandos`,
  },
];

export function localKnowledgeAnswer(text, ctx) {
  for (const item of KNOWLEDGE) {
    if (item.match.test(text)) return item.answer(ctx);
  }
  return null;
}

export function summarizeForWhatsApp(results, query, maxChars = 3400) {
  if (!Array.isArray(results) || !results.length) return null;

  const keywords = extractKeywords(query);
  const scored = results
    .map(r => {
      const hay = normalizeText(`${r.title} ${r.description}`);
      let score = 0;
      for (const k of keywords) {
        if (hay.includes(k)) score += 2;
        if (normalizeText(r.title).includes(k)) score += 3;
      }
      if (/wikipedia\.org|\.gov\.br|\.edu/i.test(r.url || '')) score += 2;
      if (/noticia|news|g1|globo|uol|cnn|bbc|reuters|folha/i.test(`${r.url} ${r.source}`)) score += 1;
      return { ...r, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);

  const lines = [`🧠 *IA Bmax — ${query.slice(0, 70)}*`, ''];

  const lead = scored[0];
  if (lead?.description) {
    const synth = lead.description.length > 320 ? lead.description.slice(0, 317) + '…' : lead.description;
    lines.push(`*Resumo:* ${synth}`);
    lines.push('');
  }

  lines.push('*Fontes principais:*');
  scored.slice(0, 4).forEach((r, i) => {
    lines.push(`${i + 1}. *${String(r.title).slice(0, 90)}*`);
    if (r.description) {
      const d = r.description.length > 180 ? r.description.slice(0, 177) + '…' : r.description;
      lines.push(`   ${d}`);
    }
    if (r.url) lines.push(`   ${r.url}`);
    lines.push('');
  });

  const related = keywords.slice(0, 4);
  if (related.length) {
    lines.push(`_Palavras-chave:_ ${related.join(' · ')}`);
  }

  return lines.join('\n').slice(0, maxChars);
}

export async function askOpenAI(prompt, options = {}) {
  const key = options.apiKey || process.env.OPENAI_API_KEY;
  if (!key || !String(key).trim()) return null;

  const model = options.model || process.env.OPENAI_MODEL || 'gpt-4o-mini';
  const body = {
    model,
    temperature: 0.55,
    max_tokens: 420,
    messages: [
      {
        role: 'system',
        content:
          'Você é o Bmax 2.0, assistente de WhatsApp em português do Brasil, criado por Andrey. ' +
          'Responda de forma curta, útil e natural (máx. 900 caracteres). Use *negrito* do WhatsApp com moderação. ' +
          'Se não souber, diga que não tem certeza e sugira usar !p para pesquisar.',
      },
      { role: 'user', content: String(prompt).slice(0, 3500) },
    ],
  };

  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${String(key).trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(25_000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content;
    return typeof text === 'string' && text.trim() ? text.trim().slice(0, 1800) : null;
  } catch {
    return null;
  }
}

/**
 * Pipeline principal da IA: entende → decide → responde.
 */
export async function runAiAssistant({
  text,
  context = {},
  settings = {},
  searchImpl,
  history = [],
  memory = [],
  groupContext = '',
  allowLlm = true,
  explicit = false,
}) {
  const ctx = {
    name: settings.name || 'Bmax 2.0',
    author: settings.author || 'Andrey',
    prefix: settings.prefix || '!',
  };

  const detected = detectIntent(text, context);

  // Roteia para comando existente quando a confiança é alta. Com !ia explícito e uma IA
  // disponível, perguntas ("o que é", "quando é", "...?") ficam com a IA — que conhece o grupo —
  // em vez de virar pesquisa; só pedidos de mídia/download continuam sendo desviados.
  const keepForLlm = explicit && allowLlm && hasLlmProvider(settings) && ['p', 'ajuda', 'menu'].includes(detected.command);
  if (detected.command && detected.command !== 'ia' && detected.confidence >= 0.62 && !keepForLlm) {
    return {
      mode: 'route',
      command: detected.command,
      args: detected.args,
      intent: detected.intent,
      confidence: detected.confidence,
      reply: null,
    };
  }

  // No modo "só comandos" as dicas mostram apenas comandos; exemplos em linguagem natural
  // só aparecem quando ela está ligada.
  const commandsOnly = settings.strictCommands !== false;
  const shortcuts =
    `${ctx.prefix}f · figurinha\n` +
    `${ctx.prefix}fs · figurinha com som\n` +
    `${ctx.prefix}fst texto · voz humanizada\n` +
    `${ctx.prefix}a · animar vídeo\n` +
    `${ctx.prefix}b link · baixar vídeo\n` +
    `${ctx.prefix}p termo · pesquisa IA\n` +
    `${ctx.prefix}ia pergunta · conversar com a IA\n` +
    `${ctx.prefix}jogos · jogos e ${ctx.prefix}rank · ranking`;

  if (detected.intent === 'greeting') {
    return {
      mode: 'reply',
      command: null,
      args: '',
      intent: 'greeting',
      confidence: detected.confidence,
      reply:
        `${settings.greeting || `Olá! Sou o ${ctx.name}.`}\n\n` +
        (commandsOnly
          ? `Envie *${ctx.prefix}menu* para ver os comandos.`
          : `Pode falar naturalmente, por exemplo:\n` +
            `• "faz figurinha dessa foto"\n` +
            `• "baixa esse reel: <link>"\n` +
            `• "o que é buraco negro?"\n` +
            `• "${ctx.prefix}fst Bom dia galera"`),
    };
  }

  if (detected.intent === 'help') {
    return {
      mode: 'reply',
      command: null,
      args: '',
      intent: 'help',
      confidence: detected.confidence,
      reply:
        `🤖 *${ctx.name} — ${commandsOnly ? 'comandos' : 'IA + comandos'}*\n\n` +
        (commandsOnly
          ? ''
          : `*Fale natural:*\n` +
            `• "faz figurinha dessa foto"\n` +
            `• "figurinha com som desse vídeo"\n` +
            `• "figurinha falando: bom dia"\n` +
            `• "baixa esse tiktok: <link>"\n` +
            `• "o que é fotossíntese?"\n\n`) +
        `*Atalhos:*\n` +
        shortcuts,
    };
  }
  const knowledge = localKnowledgeAnswer(text, ctx);
  if (knowledge) {
    return { mode: 'reply', command: null, args: '', intent: 'knowledge', confidence: 0.9, reply: knowledge };
  }

  // Pergunta livre: APIs gratuitas (Groq/Gemini) com a memória curta da conversa e,
  // quando o assunto pede informação recente, com resultados de pesquisa como contexto.
  if (allowLlm && hasLlmProvider(settings)) {
    const extraContext = typeof groupContext === 'string' && groupContext.trim() ? groupContext.trim() : '';
    let webContext = '';
    if (searchImpl && settings.aiAutoSearch !== false && NEEDS_FRESH_INFO.test(normalizeText(text))) {
      try {
        const results = await searchImpl(buildResearchQuery(text, history), { raw: true, settings });
        if (Array.isArray(results)) {
          webContext = results.slice(0, 4)
            .map((item, index) => `${index + 1}. ${item.title}${item.description ? ' — ' + String(item.description).slice(0, 220) : ''} (${item.url})`)
            .join('\n');
        }
      } catch {}
    }
    const llm = await askLlm({
      prompt: webContext
        ? `${text}\n\nInformações atuais encontradas na web (use só como base; não cite links nem nomes de sites na resposta):\n${webContext}`
        : text,
      system: chatSystemPrompt(ctx, extraContext),
      history: memory,
      settings,
      maxTokens: isContinuationRequest(text) || /\b(detalh|explica melhor|passo a passo|lista|completo|tudo sobre)\b/i.test(normalizeText(text)) ? 700 : 380,
    });
    if (llm?.text) {
      const reply = tidyChatReply(llm.text);
      return {
        mode: 'reply', command: null, args: '', intent: 'llm', confidence: 0.95,
        reply, usedLlm: true, provider: llm.provider,
      };
    }
  }

  // Fallback inteligente: pesquisa IA com resumo
  if (searchImpl) {
    const query = buildResearchQuery(text, history);
    try {
      const results = await searchImpl(query, { raw: true, settings });
      const summary = summarizeForWhatsApp(results, query);
      if (summary) {
        return { mode: 'reply', command: null, args: query, intent: 'ai_search', confidence: 0.78, reply: summary };
      }
    } catch {}
  }

  return {
    mode: 'reply',
    command: null,
    args: '',
    intent: 'fallback',
    confidence: 0.4,
    reply:
      `Entendi sua mensagem, mas preciso de um pouco mais de contexto.\n\n` +
      `Tente:\n` +
      `• ${ctx.prefix}ia sua pergunta\n` +
      `• ${ctx.prefix}p assunto para pesquisar\n` +
      (settings.strictCommands !== false ? `• ${ctx.prefix}f na legenda de uma foto\n` : `• "faz figurinha dessa foto" (enviando a imagem)\n`) +
      `• ${ctx.prefix}ajuda`,
  };
}

export { INTENT_PATTERNS, STOPWORDS };
