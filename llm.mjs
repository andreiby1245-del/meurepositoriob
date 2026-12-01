/**
 * Bmax 2.0 — IA por APIs com camada gratuita (texto e visão).
 *
 * Provedores (todos opcionais; o bot usa o primeiro que responder, na ordem abaixo):
 *   groq        https://console.groq.com/keys            texto (gpt-oss) — rápido
 *   gemini      https://aistudio.google.com/apikey       texto + visão
 *   openrouter  https://openrouter.ai/settings/keys      texto + visão (modelos ":free")
 *   nvidia      https://build.nvidia.com                 texto + visão (chave nvapi-, 40 req/min)
 *   mistral     https://console.mistral.ai/api-keys     texto + visão (ative o plano gratuito "Experiment")
 *   sambanova   https://cloud.sambanova.ai               texto + visão (plano gratuito limitado)
 *   openai      pago, mantido por compatibilidade
 *   pollinations sem chave — reserva de texto quando nenhuma chave funciona
 *
 * Os modelos NÃO são fixos: cada provedor é consultado (/models) com a sua chave e a
 * lista fica em cache por 6 h. Assim, quando um modelo é aposentado (como aconteceu
 * com llama-3.3-70b na Groq e gemini-2.5-flash no Google), o bot troca sozinho.
 * Se um provedor falhar (limite, chave inválida, rede), o próximo assume.
 * As chaves ficam só no config.json/.env do PC; nada é embutido no código.
 */
import sharp from 'sharp';

export const PROVIDERS = {
  groq: {
    label: 'Groq',
    kind: 'openai',
    base: 'https://api.groq.com/openai/v1',
    keys: ['GROQ_API_KEY'],
    setting: 'groqKey',
    signup: 'https://console.groq.com/keys',
    note: 'Gratuita, sem cartão. Só texto (a Groq aposentou os modelos gratuitos com visão).',
    // Preferência quando a lista vier da API; qualquer outro modelo de chat entra depois.
    prefer: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
    preferVision: [],
    fallback: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'],
    fallbackVision: [],
    // Visão só se a conta ainda tiver algum modelo multimodal (ex.: Llama 4, Enterprise).
    visionByDiscovery: true,
  },
  gemini: {
    label: 'Google Gemini',
    kind: 'gemini',
    base: 'https://generativelanguage.googleapis.com/v1beta',
    keys: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
    setting: 'geminiKey',
    signup: 'https://aistudio.google.com/apikey',
    note: 'Gratuita, sem cartão. Chaves novas usam o gemini-3.8-flash (o 2.5 foi aposentado).',
    prefer: ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.1-flash-lite', 'gemini-3-flash-preview', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'],
    preferVision: ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.1-flash-lite', 'gemini-3-flash-preview', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'],
    fallback: ['gemini-3.8-flash', 'gemini-3.1-flash-lite', 'gemini-2.5-flash', 'gemini-flash-latest'],
    fallbackVision: ['gemini-3.8-flash', 'gemini-3.1-flash-lite', 'gemini-2.5-flash'],
  },
  openrouter: {
    label: 'OpenRouter',
    kind: 'openai',
    base: 'https://openrouter.ai/api/v1',
    keys: ['OPENROUTER_API_KEY'],
    setting: 'openrouterKey',
    signup: 'https://openrouter.ai/settings/keys',
    note: 'Gratuita (modelos :free, ~50 pedidos/dia).',
    prefer: ['nvidia/nemotron-3.5-super-vl:free', 'google/gemma-4-31b-it:free', 'google/gemma-4-26b-a4b-it:free', 'nvidia/nemotron-3.5-lightning:free', 'nvidia/nemotron-3-ultra-550b-a55b:free'],
    preferVision: ['nvidia/nemotron-3.5-super-vl:free', 'google/gemma-4-31b-it:free', 'google/gemma-4-26b-a4b-it:free', 'particle-ai/particle-1:free'],
    fallback: ['google/gemma-4-31b-it:free', 'nvidia/nemotron-3.5-lightning:free'],
    fallbackVision: ['google/gemma-4-31b-it:free', 'nvidia/nemotron-3.5-super-vl:free'],
    onlyFree: true,
  },
  nvidia: {
    label: 'NVIDIA NIM',
    kind: 'openai',
    base: 'https://integrate.api.nvidia.com/v1',
    keys: ['NVIDIA_API_KEY'],
    setting: 'nvidiaKey',
    signup: 'https://build.nvidia.com',
    note: 'Gratuita (chave começa com nvapi-), ~40 pedidos/min.',
    prefer: ['nvidia/nemotron-3.5-super-vl-120b-a12b', 'moonshotai/kimi-k3.1-pro', 'nvidia/nemotron-3-ultra-550b-a55b', 'nvidia/nemotron-3.5-lightning-30b-a3b', 'google/gemma-3-12b-it'],
    preferVision: ['nvidia/nemotron-3.5-super-vl-120b-a12b', 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', 'google/gemma-3-12b-it', 'google/gemma-3-4b-it'],
    fallback: ['nvidia/nemotron-3.5-lightning-30b-a3b', 'google/gemma-3-12b-it'],
    fallbackVision: ['nvidia/nemotron-3.5-super-vl-120b-a12b', 'google/gemma-3-12b-it'],
  },
  mistral: {
    label: 'Mistral',
    kind: 'openai',
    base: 'https://api.mistral.ai/v1',
    keys: ['MISTRAL_API_KEY'],
    setting: 'mistralKey',
    signup: 'https://console.mistral.ai/api-keys',
    note: 'Gratuita, mas é preciso ativar o plano "Experiment" em console.mistral.ai → Billing (pede verificação por telefone).',
    prefer: ['mistral-small-latest', 'mistral-medium-latest', 'open-mistral-nemo', 'ministral-8b-latest'],
    preferVision: ['mistral-small-latest', 'mistral-medium-latest', 'pixtral-12b-latest', 'pixtral-large-latest'],
    fallback: ['mistral-small-latest', 'open-mistral-nemo'],
    fallbackVision: ['mistral-small-latest', 'pixtral-12b-latest'],
  },
  sambanova: {
    label: 'SambaNova',
    kind: 'openai',
    base: 'https://api.sambanova.ai/v1',
    keys: ['SAMBANOVA_API_KEY'],
    setting: 'sambanovaKey',
    signup: 'https://cloud.sambanova.ai',
    note: 'Plano gratuito limitado; confira os modelos liberados na sua conta.',
    prefer: ['gpt-oss-120b', 'gemma-4-31B-it', 'GLM-5.3', 'MiniMax-M3.1-Flash'],
    preferVision: ['gemma-4-31B-it'],
    fallback: ['gpt-oss-120b', 'gemma-4-31B-it'],
    fallbackVision: ['gemma-4-31B-it'],
  },
  openai: {
    label: 'OpenAI',
    kind: 'openai',
    base: 'https://api.openai.com/v1',
    keys: ['OPENAI_API_KEY'],
    setting: 'openaiKey',
    signup: 'https://platform.openai.com/api-keys',
    note: 'Paga (opcional): sem créditos na conta, não responde.',
    prefer: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o'],
    preferVision: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o'],
    fallback: ['gpt-4o-mini'],
    fallbackVision: ['gpt-4o-mini'],
    discover: false,
  },
  pollinations: {
    label: 'Pollinations (sem chave)',
    kind: 'openai',
    base: 'https://text.pollinations.ai',
    chatPath: '/openai',
    keys: [],
    setting: null,
    signup: 'https://pollinations.ai',
    prefer: ['openai-fast', 'openai'],
    preferVision: [],
    fallback: ['openai-fast', 'openai'],
    fallbackVision: [],
    discover: false,
    keyless: true,
  },
};

export const PROVIDER_ORDER = ['groq', 'gemini', 'openrouter', 'nvidia', 'mistral', 'sambanova', 'openai'];
export const PROVIDER_LABELS = Object.fromEntries(Object.entries(PROVIDERS).map(([id, info]) => [id, info.label]));
export const KEY_SETTINGS = PROVIDER_ORDER.map(id => PROVIDERS[id].setting);
const MODEL_CACHE_MS = 6 * 3600_000;
const MODEL_FAIL_CACHE_MS = 10 * 60_000;

function keyOf(settings, id) {
  const info = PROVIDERS[id];
  if (!info || info.keyless) return null;
  const fromSettings = info.setting ? settings?.[info.setting] : null;
  const fromEnv = info.keys.map(name => process.env[name]).find(Boolean);
  const value = String(fromSettings || fromEnv || '').trim();
  return value || null;
}

export function listProviders(settings = {}) {
  return PROVIDER_ORDER
    .map(id => ({ id, label: PROVIDERS[id].label, key: keyOf(settings, id) }))
    .filter(provider => provider.key);
}

/** Reserva sem chave ligada? (padrão: sim). Só texto; nunca recebe imagens. */
export function keylessEnabled(settings = {}) {
  return settings?.aiKeylessFallback !== false;
}

export function hasLlmProvider(settings = {}) {
  return listProviders(settings).length > 0 || keylessEnabled(settings);
}

/** Há algum provedor com chave que possa olhar imagens? (a reserva sem chave não vê imagens) */
export function hasVisionProvider(settings = {}) {
  return listProviders(settings).some(provider => {
    const info = PROVIDERS[provider.id];
    if (info.preferVision.length > 0 || info.fallbackVision.length > 0) return true;
    // Provedor sem visão gratuita fixa: só conta se a descoberta já achou um modelo multimodal nessa conta.
    if (info.visionByDiscovery) {
      const cached = modelCache.get(`${provider.id}|${keyHash(provider.key)}`);
      return Boolean(cached?.models?.some(model => model.vision));
    }
    return false;
  });
}

// ───────── descoberta de modelos ─────────
const modelCache = new Map(); // `${id}|${keyHash}` → { at, models: [{ id, vision }] | null }

function keyHash(key) {
  let hash = 0;
  for (const ch of String(key)) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return hash.toString(36);
}

const CHAT_EXCLUDE_RE = /whisper|tts|orpheus|guard|safeguard|prompt-guard|embed|rerank|moderation|audio|transcri|dall-e|image-gen|imagen|veo|aqa|-tts|realtime|search|computer-use|codex|ocr|embedding/i;

function sortByPreference(ids, preferred) {
  const rank = id => { const index = preferred.indexOf(id); return index < 0 ? preferred.length + 1 : index; };
  return [...ids].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

async function discoverModels(id, key, fetchImpl) {
  const info = PROVIDERS[id];
  if (info.discover === false) return null;
  const cacheKey = `${id}|${keyHash(key)}`;
  const cached = modelCache.get(cacheKey);
  if (cached && Date.now() - cached.at < (cached.models ? MODEL_CACHE_MS : MODEL_FAIL_CACHE_MS)) return cached.models;

  let models = null;
  try {
    if (info.kind === 'gemini') {
      const res = await fetchImpl(`${info.base}/models?pageSize=200`, { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(12_000) });
      if (res.ok) {
        const data = await res.json();
        models = (data?.models || [])
          .filter(model => (model.supportedGenerationMethods || []).includes('generateContent'))
          .map(model => String(model.name || '').replace(/^models\//, ''))
          .filter(name => /gemini/i.test(name) && !CHAT_EXCLUDE_RE.test(name) && !/embedding|image-generation|image-preview|-image$|native-audio|live|robotics|computer/i.test(name))
          .map(name => ({ id: name, vision: true }));
      }
    } else {
      const res = await fetchImpl(`${info.base}/models`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(12_000) });
      if (res.ok) {
        const data = await res.json();
        models = (data?.data || [])
          .filter(model => model && typeof model.id === 'string' && !CHAT_EXCLUDE_RE.test(model.id))
          .filter(model => !info.onlyFree || model.id.endsWith(':free'))
          .filter(model => id !== 'groq' || model.active !== false)
          .map(model => ({
            id: model.id,
            vision: id === 'openrouter'
              ? (model.architecture?.input_modalities || []).includes('image')
              : id === 'mistral'
                ? Boolean(model.capabilities?.vision)
                : info.preferVision.includes(model.id) || /vision|-vl|omni|pixtral|scout|maverick|gpt-4o|gpt-4\.1|gemma-3-(?!1b)|gemma-4|phi-4-multimodal/i.test(model.id),
          }));
      }
    }
  } catch {
    models = null;
  }
  if (models && !models.length) models = null;
  modelCache.set(cacheKey, { at: Date.now(), models });
  return models;
}

/** Modelos a tentar, em ordem: preferidos encontrados na conta → demais da conta → lista fixa de reserva. */
async function modelsFor(id, key, settings, vision, fetchImpl) {
  const info = PROVIDERS[id];
  const forced = settings?.[`${id}Model`] || process.env[`${id.toUpperCase()}_MODEL`];
  const forcedVision = settings?.[`${id}VisionModel`] || process.env[`${id.toUpperCase()}_VISION_MODEL`];
  const discovered = key ? await discoverModels(id, key, fetchImpl) : null;
  let list;
  if (discovered) {
    const usable = discovered.filter(model => !vision || model.vision).map(model => model.id);
    list = sortByPreference(usable, vision ? info.preferVision : info.prefer).slice(0, 6);
  } else {
    list = vision ? info.fallbackVision : info.fallback;
  }
  const pinned = vision ? forcedVision || null : forced || null;
  return [...new Set([pinned, ...list].filter(Boolean))];
}

export function resetModelCache() {
  modelCache.clear();
}

// ───────── chamadas ─────────
/** 'key' | 'plan' | 'credits' | 'quota' | 'model' | 'server' | 'other' — a partir do código HTTP e do texto da API. */
export function classifyFailure(status, detail = '') {
  const text = String(detail || '');
  if (/need a subscription|subscription required|activate.*plan|plan.*(required|inactive)|not (been )?activated|no active plan/i.test(text)) return 'plan';
  if (/no credits|credits remaining|insufficient.?quota|insufficient.*(credit|balance|funds)|add credits|payment required|billing/i.test(text) || status === 402) return 'credits';
  if (/api key|api_key|invalid key|unauthorized|authentication|wrong api key|permission|forbidden|not valid|incorrect api key/i.test(text)) return 'key';
  // Sobrecarga costuma ser de UM modelo: vale tentar o próximo da mesma conta.
  if (/overloaded|at capacity|over capacity/i.test(text)) return 'model';
  if (/quota|rate limit|too many requests|resource.?exhausted|exceeded|try again later/i.test(text)) return status >= 500 ? 'server' : 'quota';
  // OpenRouter: "Provider returned error" é problema do modelo gratuito escolhido, não da conta — vale tentar o próximo.
  if (/provider returned error|no endpoints found|upstream/i.test(text)) return 'model';
  if (/not found|does not exist|decommissioned|deprecated|no longer (supported|available)|end of life|unknown model|invalid model|not supported|unsupported|model/i.test(text) && status !== 401) return 'model';
  if (status === 401 || status === 403) return 'key';
  if (status === 429) return 'quota';
  if (status === 400 || status === 404 || status === 410 || status === 422) return 'model';
  if (status >= 500) return 'server';
  return 'other';
}

/** Quando o provedor diz qual modelo usar no lugar ("Please update your code to use models/gemini-3.8-flash"), aproveita a dica. */
export function suggestedModelFrom(detail) {
  const match = String(detail || '').match(/use (?:the )?(?:model )?[`']?(?:models\/)?([a-z][a-z0-9_\/:-]*(?:\.[a-z0-9_\/:-]+)*)[`']?(?=[\s,;)]|\.(?:\s|$)|$)/i);
  return match ? match[1] : null;
}

function describeStatus(status, detail) {
  const reason = detail ? ` (${detail})` : '';
  const kind = classifyFailure(status, detail);
  if (kind === 'key') return `Chave inválida ou sem permissão${reason}.`;
  if (kind === 'plan') return `A conta não tem acesso à API nesse provedor — ative o plano gratuito no site dele${reason}.`;
  if (kind === 'credits') return `Sem créditos nessa conta (provedor pago ou cota comprada esgotada)${reason}.`;
  if (kind === 'quota') return `Limite gratuito atingido agora; tente mais tarde${reason}.`;
  if (kind === 'model') return `Modelo indisponível${reason}.`;
  if (kind === 'server') return `Provedor fora do ar no momento${reason}.`;
  return `Erro HTTP ${status}${reason}.`;
}

/** Transforma exceções de rede em mensagens que dizem o que fazer (firewall, DNS, proxy, antivírus). */
export function describeNetworkError(error) {
  const code = error?.cause?.code || error?.code || '';
  const name = error?.name || '';
  if (name === 'TimeoutError' || name === 'AbortError' || code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'ETIMEDOUT') {
    return 'Sem resposta do provedor (tempo esgotado). Verifique a internet do PC ou se um firewall/antivírus/proxy está bloqueando o acesso.';
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'O PC não conseguiu resolver o endereço do provedor (DNS). Confira a internet ou troque o DNS (ex.: 1.1.1.1 ou 8.8.8.8).';
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'EPIPE') return 'A conexão foi recusada ou interrompida (firewall, proxy ou antivírus bloqueando o PC).';
  if (/certificate|CERT_|self.signed|SSL|TLS/i.test(code + ' ' + String(error?.message || error?.cause?.message || ''))) {
    return 'Falha de certificado HTTPS: um antivírus, proxy corporativo ou relógio errado no PC está interferindo na conexão segura.';
  }
  const message = String(error?.cause?.message || error?.message || '').slice(0, 90);
  return `Sem conexão com o provedor${message ? ' (' + message + ')' : ''}.`;
}

async function readError(res) {
  try {
    const text = (await res.text()).slice(0, 2000);
    try {
      const json = JSON.parse(text);
      const message = json?.error?.message || json?.message || json?.detail || json?.error;
      return typeof message === 'string' ? message.slice(0, 140) : '';
    } catch {
      return text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
    }
  } catch {
    return '';
  }
}

async function callOpenAiStyle(info, key, model, request, fetchImpl) {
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
  const headers = { 'Content-Type': 'application/json' };
  if (key) headers.Authorization = `Bearer ${key}`;
  if (info.base.includes('openrouter.ai')) {
    headers['HTTP-Referer'] = 'https://github.com/andreiby1245-del/meurepositoriob';
    headers['X-Title'] = 'Bmax 2.0';
  }
  const body = { model, temperature: request.temperature, max_tokens: request.maxTokens, messages };
  if (info.keyless) body.private = true; // Pollinations: não publicar no feed público
  const res = await fetchImpl(`${info.base}${info.chatPath || '/chat/completions'}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(request.timeoutMs),
  });
  if (!res.ok) return { ok: false, status: res.status, detail: await readError(res) };
  let data;
  try { data = await res.json(); } catch { return { ok: false, status: res.status || 0, detail: 'a resposta não é JSON — proxy/portal de rede no caminho ou serviço desligado', notJson: true }; }
  const content = data?.choices?.[0]?.message?.content;
  const text = typeof content === 'string' ? content : Array.isArray(content) ? content.map(part => part?.text || '').join('') : '';
  return text.trim() ? { ok: true, text: text.trim() } : { ok: false, status: 0, empty: true };
}

async function callGemini(info, key, model, request, fetchImpl) {
  const contents = request.history.map(item => ({
    role: item.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: item.content }],
  }));
  const parts = [{ text: request.prompt }];
  if (request.image) parts.push({ inlineData: { mimeType: request.mime, data: request.image } });
  contents.push({ role: 'user', parts });

  // Gemini 3.x+ só aceita thinkingLevel; o 2.x só thinkingBudget. Mandar o errado dá 400 e, sem controle,
  // o modelo pensa em modo médio e estoura o tempo. Por isso o controle de pensamento é por família.
  const family = Number(String(model).match(/gemini-(\d+)/)?.[1] || (/latest|preview/.test(model) ? 3 : 2));
  const send = async withThinkingOff => {
    const generationConfig = {
      // Modelos "thinking" gastam tokens pensando; a folga evita resposta vazia.
      maxOutputTokens: Math.max(request.maxTokens * 2, withThinkingOff ? 512 : 2048),
    };
    if (family < 3) generationConfig.temperature = request.temperature; // o Google recomenda manter o padrão no 3.x
    if (withThinkingOff) generationConfig.thinkingConfig = family >= 3 ? { thinkingLevel: 'minimal' } : { thinkingBudget: 0 };
    const body = { contents, generationConfig };
    if (request.system) body.systemInstruction = { parts: [{ text: request.system }] };
    return fetchImpl(`${info.base}/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(request.timeoutMs),
    });
  };

  let res = await send(true);
  if (res.status === 400) {
    const detail = await readError(res.clone ? res.clone() : res);
    if (/thinking/i.test(detail)) res = await send(false);
    else return { ok: false, status: 400, detail };
  }
  if (!res.ok) return { ok: false, status: res.status, detail: await readError(res) };
  let data;
  try { data = await res.json(); } catch { return { ok: false, status: res.status || 0, detail: 'a resposta não é JSON — proxy/portal de rede no caminho', notJson: true }; }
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
  allowKeyless = true,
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
  const vision = Boolean(request.image);

  const candidates = listProviders(settings);
  if (!vision && allowKeyless && keylessEnabled(settings) && (!only || only === 'pollinations')) {
    candidates.push({ id: 'pollinations', label: PROVIDERS.pollinations.label, key: null });
  }

  for (const provider of candidates) {
    if (only && provider.id !== only) continue;
    const info = PROVIDERS[provider.id];
    const models = await modelsFor(provider.id, provider.key, settings, vision, fetchImpl);
    if (!models.length) {
      if (errors) errors.push({ provider: provider.id, model: null, message: vision ? 'Esse provedor não tem modelo gratuito com visão.' : 'Nenhum modelo de chat disponível nessa conta.' });
      continue;
    }
    const queue = [...models];
    const tried = new Set();
    while (queue.length) {
      const model = queue.shift();
      if (tried.has(model)) continue;
      tried.add(model);
      let result;
      try {
        result = info.kind === 'gemini'
          ? await callGemini(info, provider.key, model, request, fetchImpl)
          : await callOpenAiStyle(info, provider.key, model, request, fetchImpl);
      } catch (error) {
        result = { ok: false, status: 0, network: describeNetworkError(error) };
      }
      if (result.ok) return { text: result.text, provider: provider.id, model };
      if (errors) {
        errors.push({
          provider: provider.id,
          model,
          message: result.network ? result.network : result.empty ? 'Resposta vazia.' : describeStatus(result.status, result.detail),
        });
      }
      // Só vale tentar o próximo modelo quando o problema é o modelo (aposentado, inexistente, sem visão).
      // Chave inválida, plano, créditos, cota, rede, resposta não-JSON ou servidor fora: próximo provedor.
      const modelProblem = result.empty || (!result.network && !result.notJson && classifyFailure(result.status, result.detail) === 'model');
      if (!modelProblem) break;
      // O provedor indicou o substituto ("use models/gemini-3.8-flash")? Ele vai para a frente da fila.
      const suggested = suggestedModelFrom(result.detail);
      if (suggested && !tried.has(suggested) && tried.size <= 8) queue.unshift(suggested);
    }
  }
  return null;
}

export function chatSystemPrompt({ name = 'Bmax 2.0', author = 'Andrey', prefix = '!' } = {}, groupContext = '') {
  const base =
    `Você é o ${name}, assistente de WhatsApp em português do Brasil criado por ${author}. ` +
    'Responda SOMENTE o que foi perguntado, em frases simples e diretas, como numa conversa de WhatsApp. ' +
    'Tamanho: 1 a 4 frases curtas (até uns 350 caracteres); só passe disso se a pessoa pedir detalhes, lista ou passo a passo. ' +
    'Nunca inclua links, URLs, fontes, referências, títulos com #, listas longas, introduções ("Claro!", "Ótima pergunta") nem fechamentos ("Espero ter ajudado"). ' +
    'Se o assunto render mais, termine com uma frase curta convidando a continuar (ex.: "Quer que eu explique a parte X?"). ' +
    'Quando a pessoa mandar continuar ("continua", "e depois?", "me fala mais"), retome exatamente de onde parou, sem repetir o que já disse. ' +
    'Use *negrito* do WhatsApp só em uma ou duas palavras importantes. ' +
    `Se não souber, diga em uma frase e sugira ${prefix}p para pesquisar na web. Não invente fatos nem notícias recentes. ` +
    `Você também cria figurinhas (${prefix}f, ${prefix}fs, ${prefix}fsa, ${prefix}fst), baixa vídeos (${prefix}b), tem jogos (${prefix}jogos) e ranking (${prefix}rank).`;
  if (!groupContext) return base;
  return base +
    '\n\nVocê conhece este grupo. Use o que aprendeu para responder no tom da turma, lembrar fatos combinados e ' +
    'entender referências internas, sem repetir o resumo literalmente nem expor dados pessoais. Se alguém perguntar algo ' +
    'que está nas lembranças, responda com base nelas.\n\n' + groupContext;
}

const URL_IN_TEXT_RE = /\(?\bhttps?:\/\/[^\s)]+\)?|\bwww\.[^\s)]+/gi;
// "Fonte: …", "Referências: …", "Links: …" — no início da linha ou depois de uma frase — até o fim da linha.
const SOURCE_LINE_RE = /(?:^|(?<=[.!?)]\s*))\(?\s*(?:fontes?|refer[êe]ncias?|links?|saiba mais|leia mais|veja (?:mais|tamb[ée]m))\s*:[^\n]*/gim;

/** Garante o estilo pedido mesmo quando o modelo escorrega: tira links, linhas de fonte e markdown de título. */
export function tidyChatReply(text, maxChars = 1500) {
  let out = String(text ?? '')
    .replace(SOURCE_LINE_RE, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // [texto](url) → texto, antes de apagar URLs soltas
    .replace(URL_IN_TEXT_RE, '')
    // "Veja mais em" / "Mais em" que ficou sem alvo depois de tirar a URL: apaga até o fim da frase.
    .replace(/(?:^|(?<=[.!?]\s)|(?<=\n))(?:(?:veja|saiba|leia|confira)\s+)?mais\s+(?:em|no|na|aqui)\b[^.!?\n]*[.!?]?\s*/gi, '')
    .replace(/^\s*#{1,6}\s*/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '*$1*')
    .replace(/\(\s*\)/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([.,;!?])/g, '$1')
    .replace(/^\s*(claro|com certeza|[óo]tima pergunta|boa pergunta)[!,.:]\s*/i, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (out.length > maxChars) {
    const cut = out.slice(0, maxChars);
    const stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('.\n'), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
    out = (stop > maxChars * 0.5 ? cut.slice(0, stop + 1) : cut).trim() + '\n\nQuer que eu continue?';
  }
  return out;
}

/** "continua", "e aí?", "me fala mais", "mais" — pedidos de seguir a resposta anterior. */
export function isContinuationRequest(text) {
  const value = String(text ?? '').trim().toLowerCase();
  return value.length <= 60 && /^(continua(r|\s+a[ií])?|segue|prossiga|pode continuar|e (depois|a[ií]|ent[ãa]o)\??|(me )?(fala|conta|explica|diz) mais( sobre isso)?|mais( detalhes)?|quero saber mais|e o resto\??|termina(r)?|sim,? (pode|continua|quero)|pode|vai|manda( mais)?)[.!?]*$/i.test(value);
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

const IMAGE_REPLY_SYSTEM =
  'Alguém pediu uma imagem ao bot de WhatsApp. Responda em UMA linha no formato exato:\n' +
  'assunto para buscar | legenda\n' +
  '• assunto: 1 a 5 palavras, o nome mais buscável do que foi pedido (ex.: "Torre Eiffel", "gato siamês", "Cristo Redentor"), sem verbos nem "foto de".\n' +
  '• legenda: uma frase simples e curta em português do Brasil sobre o assunto, sem links e sem emojis.\n' +
  'Se o pedido for impossível ou inadequado (pessoa real específica, conteúdo adulto ou violento), responda apenas: NAO';

/** Refina o assunto da busca e cria a legenda; devolve { subject, caption } ou { refused: true } / null. */
export async function planImageReply(request, settings = {}, fetchImpl = globalThis.fetch) {
  const result = await askLlm({ prompt: request, system: IMAGE_REPLY_SYSTEM, settings, maxTokens: 80, temperature: 0.2, timeoutMs: 15_000, fetchImpl });
  const line = String(result?.text || '').split(/\r?\n/).map(l => l.trim()).find(Boolean) || '';
  if (!line) return null;
  if (/^n[ãa]o\b/i.test(line)) return { refused: true };
  const [subjectRaw, ...rest] = line.split('|');
  const subject = sanitizeSpokenLine(subjectRaw, 60);
  const caption = sanitizeSpokenLine(rest.join('|'), 160);
  return subject ? { subject, caption } : null;
}
/**
 * Diagnóstico de rede para um provedor: DNS → conexão HTTPS → resposta HTTP.
 * Serve para dizer ao dono do bot ONDE a rede dele está travando.
 */
export async function diagnoseNetwork(providerId, fetchImpl = globalThis.fetch) {
  const info = PROVIDERS[providerId];
  if (!info) return { ok: false, step: 'config', message: 'Provedor desconhecido.' };
  const host = new URL(info.base).host;
  try {
    const { lookup } = await import('node:dns/promises');
    await lookup(host);
  } catch (error) {
    return { ok: false, step: 'dns', host, message: `O PC não resolve ${host} (DNS). Confira a internet ou use o DNS 1.1.1.1 / 8.8.8.8.` };
  }
  try {
    const res = await fetchImpl(`${info.base}${info.kind === 'gemini' ? '/models?pageSize=1' : '/models'}`, { signal: AbortSignal.timeout(10_000) });
    // Qualquer resposta HTTP (até 401/403) prova que a conexão segura funciona.
    return { ok: true, step: 'http', host, status: res.status, message: `Conexão com ${host} OK (HTTP ${res.status}).` };
  } catch (error) {
    return { ok: false, step: 'tls', host, message: describeNetworkError(error) + ` [${host}]` };
  }
}

/** Usado pelo painel: testa cada chave configurada (texto e visão) e a reserva sem chave. */
export async function testProviders(settings = {}, fetchImpl = globalThis.fetch) {
  const report = [];
  const pixel = await sharp({ create: { width: 48, height: 48, channels: 3, background: { r: 220, g: 40, b: 40 } } }).jpeg().toBuffer();
  const providers = listProviders(settings);
  if (keylessEnabled(settings)) providers.push({ id: 'pollinations', label: PROVIDERS.pollinations.label, key: null });

  for (const provider of providers) {
    const errors = [];
    const started = Date.now();
    const result = await askLlm({
      prompt: 'Responda apenas com a palavra: ok',
      settings,
      only: provider.id,
      errors,
      maxTokens: 20,
      temperature: 0,
      timeoutMs: 30_000,
      allowKeyless: provider.id === 'pollinations',
      fetchImpl,
    });
    const entry = {
      id: provider.id,
      label: provider.label,
      keyless: provider.id === 'pollinations',
      ok: Boolean(result),
      model: result?.model || null,
      ms: Date.now() - started,
      error: result ? null : (errors.at(-1)?.message || 'Sem resposta.'),
      tried: errors.map(item => `${item.model || '—'}: ${item.message}`).slice(0, 6),
      vision: null,
      network: null,
      hint: result ? null : (PROVIDERS[provider.id]?.note || null),
    };
    if (!result && errors.some(item => /Sem resposta do provedor|Sem conexão|DNS|recusada|certificado/i.test(item.message))) {
      entry.network = await diagnoseNetwork(provider.id, fetchImpl);
    }
    if (result && provider.id !== 'pollinations') {
      const visionErrors = [];
      const vision = await askLlm({
        prompt: 'Qual cor predomina nesta imagem? Responda com uma palavra.',
        settings,
        only: provider.id,
        errors: visionErrors,
        image: pixel,
        maxTokens: 10,
        temperature: 0,
        timeoutMs: 20_000,
        allowKeyless: false,
        fetchImpl,
      });
      entry.vision = vision ? { ok: true, model: vision.model, answer: vision.text.slice(0, 30) } : { ok: false, error: visionErrors.at(-1)?.message || 'Sem modelo com visão.' };
    }
    report.push(entry);
  }
  return report;
}
