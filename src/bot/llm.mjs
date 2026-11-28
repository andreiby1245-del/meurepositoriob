// Bmax 2.0 — IA gratuita em cadeia (fallback automático).
// 1) Google Gemini (chave grátis em https://aistudio.google.com/apikey) — texto + visão
// 2) Groq (chave grátis em https://console.groq.com/keys) — Llama 3.3 70B + Llama 4 Scout (visão)
// 3) OpenAI (opcional, pago)
// 4) Pollinations (sem chave, apenas texto, limitado por IP)
// Sem nenhuma chave o bot continua funcionando com o motor local + pesquisa.

import sharp from 'sharp';

const SYSTEM_CHAT = (name, author) =>
  `Você é o ${name}, um assistente de WhatsApp divertido e inteligente em português do Brasil, criado por ${author}. ` +
  'Responda de forma clara, correta e natural, no máximo 900 caracteres. Use *negrito* do WhatsApp com moderação e emojis com parcimônia. ' +
  'Se não tiver certeza, diga isso e sugira usar !p para pesquisar.';

const SYSTEM_VISION =
  'Você cria falas engraçadas para figurinhas de WhatsApp no Brasil. Olhe a imagem, identifique o que aparece (pessoa, animal, comida, objeto, meme, paisagem, etc.) ' +
  'e invente UMA fala curta e divertida, como se o assunto da imagem estivesse falando (gírias leves brasileiras, sem palavrões, sem ofender aparência, etnia ou religião). ' +
  'Responda SOMENTE com JSON: {"assunto":"o que é a imagem em até 4 palavras","fala":"frase de 4 a 14 palavras","humor":"feliz|engracado|surpreso|bravo|fofo|dramatico|preguicoso"}';

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function getProviderKeys(settings = {}) {
  return {
    gemini: clean(settings.geminiKey) || clean(process.env.GEMINI_API_KEY),
    groq: clean(settings.groqKey) || clean(process.env.GROQ_API_KEY),
    openai: clean(settings.openaiKey) || clean(process.env.OPENAI_API_KEY),
    pollinations: settings.pollinationsEnabled !== false,
  };
}

export function describeProviders(settings = {}) {
  const k = getProviderKeys(settings);
  const list = [];
  if (k.gemini) list.push('Gemini');
  if (k.groq) list.push('Groq');
  if (k.openai) list.push('OpenAI');
  if (k.pollinations) list.push('Pollinations');
  return list;
}

async function postJson(url, body, headers = {}, timeout = 25_000) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    const err = new Error(`HTTP ${res.status} ${detail.slice(0, 160)}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

function toGeminiContents(messages) {
  return messages.filter(m => m.role !== 'system').map(m => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [
      ...(m.image ? [{ inline_data: { mime_type: m.image.mime, data: m.image.base64 } }] : []),
      { text: m.content },
    ],
  }));
}

async function callGemini(key, { system, messages, json, temperature, model }) {
  const models = [model || process.env.GEMINI_MODEL || 'gemini-2.5-flash', 'gemini-flash-latest', 'gemini-2.0-flash'];
  let lastErr = null;
  for (const m of [...new Set(models)]) {
    try {
      const data = await postJson(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`,
        {
          systemInstruction: { parts: [{ text: system }] },
          contents: toGeminiContents(messages),
          generationConfig: {
            temperature,
            maxOutputTokens: 700,
            ...(json ? { responseMimeType: 'application/json' } : {}),
            thinkingConfig: m.includes('2.5') || m.includes('latest') ? { thinkingBudget: 0 } : undefined,
          },
        },
        { 'x-goog-api-key': key },
      );
      const text = (data?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
      if (text) return text;
    } catch (error) {
      lastErr = error;
      if (error?.status === 401 || error?.status === 403) break;
    }
  }
  if (lastErr) throw lastErr;
  return null;
}

function toOpenAiMessages(system, messages) {
  return [
    { role: 'system', content: system },
    ...messages.filter(m => m.role !== 'system').map(m => ({
      role: m.role,
      content: m.image
        ? [{ type: 'text', text: m.content }, { type: 'image_url', image_url: { url: `data:${m.image.mime};base64,${m.image.base64}` } }]
        : m.content,
    })),
  ];
}

async function callOpenAiCompatible(url, key, { system, messages, json, temperature, model }) {
  const data = await postJson(
    url,
    {
      model,
      temperature,
      max_tokens: 700,
      messages: toOpenAiMessages(system, messages),
      ...(json ? { response_format: { type: 'json_object' } } : {}),
    },
    key ? { Authorization: `Bearer ${key}` } : {},
  );
  const text = data?.choices?.[0]?.message?.content;
  return typeof text === 'string' && text.trim() ? text.trim() : null;
}

/**
 * Chama a melhor IA disponível. Retorna { text, provider } ou null.
 */
export async function callLLM({ settings = {}, system, messages, json = false, temperature = 0.6, vision = false }) {
  const keys = getProviderKeys(settings);
  const attempts = [];
  if (keys.gemini) attempts.push(['Gemini', () => callGemini(keys.gemini, { system, messages, json, temperature, model: settings.geminiModel })]);
  if (keys.groq) {
    const model = vision
      ? (settings.groqVisionModel || process.env.GROQ_VISION_MODEL || 'meta-llama/llama-4-scout-17b-16e-instruct')
      : (settings.groqModel || process.env.GROQ_MODEL || 'llama-3.3-70b-versatile');
    attempts.push(['Groq', () => callOpenAiCompatible('https://api.groq.com/openai/v1/chat/completions', keys.groq, { system, messages, json, temperature, model })]);
  }
  if (keys.openai) {
    attempts.push(['OpenAI', () => callOpenAiCompatible('https://api.openai.com/v1/chat/completions', keys.openai, {
      system, messages, json, temperature, model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    })]);
  }
  if (keys.pollinations && !vision) {
    attempts.push(['Pollinations', () => callOpenAiCompatible('https://text.pollinations.ai/openai', '', {
      system, messages, json: false, temperature, model: 'openai-fast',
    })]);
  }
  for (const [provider, run] of attempts) {
    try {
      const text = await run();
      if (text) return { text: text.slice(0, 1800), provider };
    } catch {}
  }
  return null;
}

export function hasSmartProvider(settings = {}, { vision = false } = {}) {
  const k = getProviderKeys(settings);
  return Boolean(k.gemini || k.groq || k.openai || (!vision && k.pollinations));
}

export async function askSmartAI(prompt, { settings = {}, history = [] } = {}) {
  const name = settings.name || 'Bmax 2.0';
  const author = settings.author || 'Andrey';
  const context = history.length ? `\n\n(Assuntos recentes da conversa: ${history.slice(-4).join(' | ')})` : '';
  return callLLM({
    settings,
    system: SYSTEM_CHAT(name, author),
    messages: [{ role: 'user', content: String(prompt).slice(0, 3500) + context }],
    temperature: 0.55,
  });
}

function parseJsonLoose(text) {
  if (!text) return null;
  const match = String(text).match(/\{[\s\S]*\}/);
  if (!match) return null;
  try { return JSON.parse(match[0]); } catch { return null; }
}

const MOOD_TO_PRESET = {
  feliz: 'bright', engracado: 'bright', surpreso: 'bright',
  bravo: 'warm', dramatico: 'warm',
  fofo: 'calm', preguicoso: 'calm',
};

export function voicePresetForMood(mood, fallback = 'natural') {
  return MOOD_TO_PRESET[String(mood || '').toLowerCase()] || fallback;
}

// ---------- Fallback local (sem chave): analisa cores/brilho e escolhe uma fala divertida ----------
const LOCAL_LINES = {
  dark: ['Quem apagou a luz? Eu tô com medo!', 'Modo noturno ativado, ninguém me vê aqui.', 'Shhh, tô escondido no escuro, ninguém conta.'],
  bright: ['Brilhando mais que meu futuro, meu filho!', 'Óculos escuros, por favor, tô ofuscando!', 'Iluminado igual sexta-feira depois do expediente.'],
  red: ['Tô pegando fogo, bicho! Sai da frente!', 'Vermelho de raiva ou de vergonha? Os dois!', 'Picante demais pra esse grupo, hein!'],
  green: ['Natureza viva, respira fundo e relaxa!', 'Verdinho igual meu saldo... mentira, tá zerado.', 'Modo planta: só tomando sol e existindo.'],
  blue: ['Calma, respira, tá tudo azul por aqui!', 'Olha esse céu! Bora marcar uma praia?', 'Tranquilo igual mar em dia de folga.'],
  warm: ['Olha essa beleza toda, hein! Arrasei!', 'Foto aprovada pelo comitê de lindezas!', 'Posando igual capa de revista, né?'],
  gray: ['Segunda-feira em forma de foto, socorro!', 'Sem cor, sem graça, mas com muito estilo.', 'Tô cinza igual meu humor antes do café.'],
  default: ['Eita! Olha só quem chegou no grupo!', 'Essa foto merecia um prêmio, sério!', 'Para tudo! Que figurinha é essa, gente?', 'Chegou a figurinha que faltava nesse grupo!'],
};

function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

export async function localImageGuess(buffer) {
  try {
    const { dominant, channels } = await sharp(buffer, { failOn: 'none' }).resize(64, 64, { fit: 'inside' }).stats();
    const brightness = (channels[0].mean + channels[1].mean + channels[2].mean) / 3;
    const { r, g, b } = dominant;
    const sat = Math.max(r, g, b) - Math.min(r, g, b);
    let key = 'default';
    if (brightness < 55) key = 'dark';
    else if (brightness > 215) key = 'bright';
    else if (sat < 22) key = 'gray';
    else if (r > g + 35 && r > b + 35 && g < 120) key = 'red';
    else if (r > 150 && g > 100 && b < 140 && r > b + 30) key = 'warm';
    else if (g > r + 15 && g > b) key = 'green';
    else if (b > r + 15 && b >= g) key = 'blue';
    const mood = key === 'dark' ? 'surpreso' : key === 'red' ? 'bravo' : key === 'blue' || key === 'green' ? 'fofo' : 'engracado';
    return { subject: 'imagem', phrase: pick(LOCAL_LINES[key]), mood, provider: 'local' };
  } catch {
    return { subject: 'imagem', phrase: pick(LOCAL_LINES.default), mood: 'engracado', provider: 'local' };
  }
}

/**
 * Detecta o que é a imagem e cria uma fala divertida para a voz da figurinha.
 * Nunca escreve texto na figurinha — a fala vira somente áudio.
 */
export async function describeImageFun(buffer, { settings = {}, hint = '', allowAi = true } = {}) {
  if (allowAi && hasSmartProvider(settings, { vision: true })) {
    try {
      const small = await sharp(buffer, { failOn: 'none' }).rotate().resize(512, 512, { fit: 'inside' }).jpeg({ quality: 70 }).toBuffer();
      const result = await callLLM({
        settings,
        vision: true,
        json: true,
        temperature: 0.95,
        system: SYSTEM_VISION,
        messages: [{
          role: 'user',
          content: hint ? `Contexto extra do usuário: "${hint.slice(0, 120)}". Crie a fala.` : 'Crie a fala divertida para esta imagem.',
          image: { mime: 'image/jpeg', base64: small.toString('base64') },
        }],
      });
      const parsed = parseJsonLoose(result?.text);
      const phrase = clean(parsed?.fala).replace(/["“”]/g, '').slice(0, 140);
      if (phrase.length >= 3) {
        return { subject: clean(parsed?.assunto).slice(0, 40) || 'imagem', phrase, mood: clean(parsed?.humor) || 'engracado', provider: result.provider, usedAi: true };
      }
    } catch {}
  }
  return { ...(await localImageGuess(buffer)), usedAi: false };
}

/** Deixa uma fala do usuário mais divertida/natural para o TTS, mantendo o sentido. */
export function moodFromText(text) {
  const t = String(text || '').toLowerCase();
  if (/[!]{2,}|kkk|haha|rs\b|😂|🤣/.test(t)) return 'engracado';
  if (/raiva|odeio|droga|aff|pqp|irritad/.test(t)) return 'bravo';
  if (/amo|fofo|lindo|linda|❤|💕|beijo/.test(t)) return 'fofo';
  if (/\?{1,}|nossa|eita|caramba|uau|socorro/.test(t)) return 'surpreso';
  if (/sono|cansad|preguiça|dormir|segunda/.test(t)) return 'preguicoso';
  return 'feliz';
}
