/**
 * Bmax 2.0 — IA por APIs com camada gratuita (texto e visão).
 *
 * Provedores, na ordem de tentativa:
 *   1. Groq   — chave gratuita em https://console.groq.com/keys
 *   2. Gemini — chave gratuita em https://aistudio.google.com/apikey
 *   3. OpenAI — opcional/paga, mantida por compatibilidade
 *
 * Se um provedor falhar (limite, chave inválida, modelo aposentado), o próximo
 * assume. Sem nenhuma chave, quem chama cai no motor local + pesquisa.
 * As chaves ficam só no config.json/.env do PC; nada é embutido no código.
 */
import sharp from 'sharp';

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const OPENAI_URL = 'https://api.openai.com/v1/chat/completions';
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';

export const PROVIDER_LABELS = { groq: 'Groq', gemini: 'Google Gemini', openai: 'OpenAI' };

function keyOf(settings, id) {
  const fromSettings = { groq: settings?.groqKey, gemini: settings?.geminiKey, openai: settings?.openaiKey }[id];
  const fromEnv = {
    groq: process.env.GROQ_API_KEY,
    gemini: process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY,
    openai: process.env.OPENAI_API_KEY,
  }[id];
  const value = String(fromSettings || fromEnv || '').trim();
  return value || null;
}

export function listProviders(settings = {}) {
  return ['groq', 'gemini', 'openai']
    .map(id => ({ id, label: PROVIDER_LABELS[id], key: keyOf(settings, id) }))
    .filter(provider => provider.key);
}

export function hasLlmProvider(settings = {}) {
  return listProviders(settings).length > 0;
}

function modelsFor(id, settings, vision) {
  const uniq = list => [...new Set(list.filter(Boolean).map(String))];
  if (id === 'groq') {
    return vision
      ? uniq([settings?.groqVisionModel, process.env.GROQ_VISION_MODEL, 'meta-llama/llama-4-scout-17b-16e-instruct'])
      : uniq([settings?.groqModel, process.env.GROQ_MODEL, 'llama-3.3-70b-versatile', 'meta-llama/llama-4-scout-17b-16e-instruct', 'llama-3.1-8b-instant']);
  }
  if (id === 'gemini') {
    return uniq([settings?.geminiModel, process.env.GEMINI_MODEL, 'gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-flash-latest']);
  }
  return uniq([process.env.OPENAI_MODEL, 'gpt-4o-mini']);
}

function friendlyError(status) {
  if (status === 401 || status === 403) return 'Chave inválida ou sem permissão.';
  if (status === 429) return 'Limite gratuito do provedor atingido agora; tente mais tarde.';
  if (status === 400 || status === 404) return 'Modelo indisponível nesse provedor.';
  if (status >= 500) return 'Provedor fora do ar no momento.';
  return status ? `Erro HTTP ${status}.` : 'Sem conexão com o provedor.';
}

async function callOpenAiStyle(url, key, model, request, fetchImpl) {
  const messages = [];
  if (request.system) messages.push({ role: 'system', content: request.system });
  for (const item of request.history) messages.push({ role: item.role === 'assistant' ? 'assistant' : 'user', content: item.content });
  messages.push({
    role: 'user',
    content: request.image
      ? [
          { type: 'text', text: request.prompt },
          { type: 'image_url', image_url: { url: `data:${request.mime};base64,${request.image}` } },
        ]
      : request.prompt,
  });
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, temperature: request.temperature, max_tokens: request.maxTokens, messages }),
    signal: AbortSignal.timeout(request.timeoutMs),
  });
  if (!res.ok) return { ok: false, status: res.status };
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  return typeof text === 'string' && text.trim() ? { ok: true, text: text.trim() } : { ok: false, status: 0, empty: true };
}

async function callGemini(key, model, request, fetchImpl) {
  const contents = request.history.map(item => ({
    role: item.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: item.content }],
  }));
  const parts = [{ text: request.prompt }];
  if (request.image) parts.push({ inlineData: { mimeType: request.mime, data: request.image } });
  contents.push({ role: 'user', parts });

  const send = async withThinkingOff => {
    const generationConfig = {
      temperature: request.temperature,
      // Modelos "thinking" gastam tokens pensando; a folga evita resposta vazia.
      maxOutputTokens: Math.max(request.maxTokens * 2, 512),
    };
    if (withThinkingOff) generationConfig.thinkingConfig = { thinkingBudget: 0 };
    const body = { contents, generationConfig };
    if (request.system) body.systemInstruction = { parts: [{ text: request.system }] };
    return fetchImpl(`${GEMINI_BASE}${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(request.timeoutMs),
    });
  };

  const supportsBudget = /2\.5|latest/.test(model);
  let res = await send(supportsBudget);
  if (res.status === 400 && supportsBudget) res = await send(false);
  if (!res.ok) return { ok: false, status: res.status };
  const data = await res.json();
  const text = (data?.candidates?.[0]?.content?.parts || [])
    .map(part => (typeof part?.text === 'string' ? part.text : ''))
    .join('')
    .trim();
  return text ? { ok: true, text } : { ok: false, status: 0, empty: true };
}

/**
 * Pergunta à primeira IA disponível. Devolve { text, provider, model } ou null.
 * `errors` (opcional) recebe o motivo de cada falha, para o painel mostrar.
 */
export async function askLlm({
  prompt,
  system = '',
  history = [],
  settings = {},
  image = null,
  mime = 'image/jpeg',
  maxTokens = 420,
  temperature = 0.6,
  timeoutMs = 25_000,
  only = null,
  errors = null,
  fetchImpl = globalThis.fetch,
} = {}) {
  const text = String(prompt || '').slice(0, 6000);
  if (!text) return null;
  const request = {
    prompt: text,
    system: String(system || '').slice(0, 2000),
    history: (Array.isArray(history) ? history : [])
      .filter(item => item && typeof item.content === 'string' && item.content.trim())
      .slice(-6)
      .map(item => ({ role: item.role, content: item.content.slice(0, 1500) })),
    image: image ? (Buffer.isBuffer(image) ? image.toString('base64') : String(image)) : null,
    mime,
    maxTokens,
    temperature,
    timeoutMs,
  };

  for (const provider of listProviders(settings)) {
    if (only && provider.id !== only) continue;
    for (const model of modelsFor(provider.id, settings, Boolean(request.image))) {
      let result;
      try {
        result = provider.id === 'gemini'
          ? await callGemini(provider.key, model, request, fetchImpl)
          : await callOpenAiStyle(provider.id === 'groq' ? GROQ_URL : OPENAI_URL, provider.key, model, request, fetchImpl);
      } catch {
        result = { ok: false, status: 0 };
      }
      if (result.ok) return { text: result.text, provider: provider.id, model };
      if (errors) errors.push({ provider: provider.id, model, message: result.empty ? 'Resposta vazia.' : friendlyError(result.status) });
      // Modelo aposentado/inexistente: tenta o próximo modelo. Outros erros: próximo provedor.
      if (result.status !== 400 && result.status !== 404 && !result.empty) break;
    }
  }
  return null;
}

export function chatSystemPrompt({ name = 'Bmax 2.0', author = 'Andrey', prefix = '!' } = {}, groupContext = '') {
  const base =
    `Você é o ${name}, assistente de WhatsApp em português do Brasil criado por ${author}. ` +
    'Seja simpático, direto e útil. Respostas curtas (até uns 900 caracteres), em texto simples; ' +
    'use *negrito* do WhatsApp com moderação e nunca use títulos com #. ' +
    `Se não tiver certeza, diga isso com clareza e sugira ${prefix}p para pesquisar na web. ` +
    'Não invente fatos, links nem notícias recentes. ' +
    `Você também cria figurinhas (${prefix}f, ${prefix}fs, ${prefix}fsa, ${prefix}fst), baixa vídeos (${prefix}b), tem jogos (${prefix}jogos) e ranking (${prefix}rank).`;
  if (!groupContext) return base;
  return base +
    '\n\nVocê conhece este grupo. Use o que aprendeu para responder no tom da turma, lembrar fatos combinados e ' +
    'entender referências internas, sem repetir o resumo literalmente nem expor dados pessoais. Se alguém perguntar algo ' +
    'que está nas lembranças, responda com base nelas.\n\n' + groupContext;
}

/** Reduz a imagem antes de enviar: resposta mais rápida e menos consumo da cota gratuita. */
export async function prepareImageForVision(buffer) {
  return sharp(buffer, { limitInputPixels: 20_000_000, animated: false })
    .rotate()
    .resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 72 })
    .toBuffer();
}

export function sanitizeSpokenLine(value, maxChars = 110) {
  let text = String(value ?? '')
    .split(/\r?\n/).map(line => line.trim()).filter(Boolean)[0] || '';
  text = text
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, ' ')
    .replace(/["“”«»*_`#~]/g, '')
    .replace(/^(fala|frase|legenda|narra[cç][aã]o)\s*:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length > maxChars) {
    const cut = text.slice(0, maxChars);
    const lastSpace = cut.lastIndexOf(' ');
    text = (lastSpace > 40 ? cut.slice(0, lastSpace) : cut).replace(/[,;:\-–—]+$/, '').trim();
  }
  return text.length >= 3 ? text : '';
}

const VISION_SYSTEM =
  'Você é a voz zoeira e carismática de um bot brasileiro de figurinhas de WhatsApp. ' +
  'Você olha a imagem e narra UMA frase curta e engraçada sobre o que realmente aparece nela ' +
  '(personagem, animal, comida, objeto, cena ou expressão), como narrador de meme. ' +
  'Regras: português do Brasil coloquial; no máximo 14 palavras; sem emojis, hashtags, aspas ou markdown; ' +
  'nada ofensivo, sexual ou que zombe de aparência física, raça, religião, gênero ou deficiência; ' +
  'não diga nomes de pessoas reais nem tente identificar quem é; responda apenas com a frase.';

/**
 * Olha a imagem e cria a fala divertida da figurinha.
 * Devolve { line, provider } ou null quando nenhuma IA com visão respondeu.
 */
export async function describeImageForVoice({ image, settings = {}, hint = '', fetchImpl = globalThis.fetch } = {}) {
  if (!Buffer.isBuffer(image) || !hasLlmProvider(settings)) return null;
  const prepared = await prepareImageForVision(image);
  const theme = sanitizeSpokenLine(hint, 80);
  const result = await askLlm({
    prompt: 'Crie a fala desta figurinha.' + (theme ? ` Tema sugerido por quem pediu: ${theme}.` : ''),
    system: VISION_SYSTEM,
    settings,
    image: prepared,
    mime: 'image/jpeg',
    maxTokens: 90,
    temperature: 0.95,
    timeoutMs: 20_000,
    fetchImpl,
  });
  const line = sanitizeSpokenLine(result?.text);
  return line ? { line, provider: result.provider } : null;
}

const LOCAL_LINES = {
  dark: [
    'Essa saiu das sombras, mas chegou brilhando no grupo!',
    'Modo noturno ativado, figurinha misteriosa na área!',
  ],
  bright: [
    'Clareou o grupo inteiro com essa figurinha!',
    'Tanta luz que parece até propaganda de margarina!',
  ],
  green: [
    'Tudo verde por aqui, figurinha aprovada pela natureza!',
    'Essa veio direto do mato, fresquinha!',
  ],
  blue: [
    'Azul que só o céu, essa figurinha veio voando!',
    'Mergulhou no azul e saiu figurinha!',
  ],
  warm: [
    'Essa veio pegando fogo, cuidado para não queimar o dedo!',
    'Esquentou o grupo, figurinha no ponto!',
  ],
  colorful: [
    'Quanta cor! Essa chegou fazendo carnaval no grupo!',
    'Arco-íris em forma de figurinha, pode usar sem dó!',
  ],
  neutral: [
    'Figurinha novinha saindo do forno, pode usar sem moderação!',
    'Mais uma para a coleção, e essa ficou braba!',
    'Atenção grupo, figurinha nova na área!',
    'Essa aqui vai rodar em todo grupo, pode anotar!',
  ],
};

/**
 * Plano B sem internet/sem chave/sem cota: escolhe uma frase pelo "clima" das
 * cores da imagem. Não reconhece o conteúdo — só mantém a figurinha divertida.
 */
export async function localFunLine(image, hint = '', random = Math.random) {
  const spokenHint = sanitizeSpokenLine(hint, 100);
  if (spokenHint) return spokenHint;
  let mood = 'neutral';
  try {
    const stats = await sharp(image, { limitInputPixels: 20_000_000, animated: false })
      .resize(64, 64, { fit: 'inside' })
      .flatten({ background: '#808080' })
      .stats();
    const [r, g, b] = stats.channels.slice(0, 3).map(channel => channel.mean);
    const spread = stats.channels.slice(0, 3).reduce((sum, channel) => sum + channel.stdev, 0) / 3;
    const brightness = (r + g + b) / 3;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (brightness < 60) mood = 'dark';
    else if (brightness > 205) mood = 'bright';
    else if (max - min < 14 && spread > 62) mood = 'colorful';
    else if (max - min >= 18) mood = max === g ? 'green' : max === b ? 'blue' : 'warm';
  } catch {}
  const pool = LOCAL_LINES[mood] || LOCAL_LINES.neutral;
  return pool[Math.floor(random() * pool.length)];
}

/** Usado pelo painel: testa cada chave configurada com uma pergunta mínima. */
export async function testProviders(settings = {}, fetchImpl = globalThis.fetch) {
  const report = [];
  for (const provider of listProviders(settings)) {
    const errors = [];
    const started = Date.now();
    const result = await askLlm({
      prompt: 'Responda apenas com a palavra: ok',
      settings,
      only: provider.id,
      errors,
      maxTokens: 20,
      temperature: 0,
      timeoutMs: 15_000,
      fetchImpl,
    });
    report.push({
      id: provider.id,
      label: provider.label,
      ok: Boolean(result),
      model: result?.model || null,
      ms: Date.now() - started,
      error: result ? null : (errors.at(-1)?.message || 'Sem resposta.'),
    });
  }
  return report;
}
