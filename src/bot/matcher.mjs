/**
 * Bmax 2.0 — escolha de áudio de meme que combina com a foto (!fsa).
 *
 * 1) A IA com visão descreve a foto em poucas palavras + clima (engraçado, fofo, tenso…).
 * 2) Uma pré-seleção local (palavras-chave do título) reduz o catálogo a ~40 candidatos.
 * 3) A IA de texto escolhe o som que mais combina entre os candidatos (resposta só com o número).
 * Sem IA ou sem cota, cai em escolha por palavras-chave; sem nada, sorteio puro.
 */
import { askLlm, hasVisionProvider, hasLlmProvider, prepareImageForVision, sanitizeSpokenLine } from './llm.mjs';

const MOODS = ['engraçado', 'fofo', 'tenso', 'triste', 'épico', 'nojento', 'assustador', 'romântico', 'raiva', 'surpresa', 'festa', 'neutro'];

/** Palavras do título do som que casam com cada clima/assunto (em várias línguas, como no Myinstants). */
const MOOD_HINTS = {
  'engraçado': ['laugh', 'risada', 'haha', 'funny', 'lol', 'meme', 'bruh', 'huh', 'wow', 'fart', 'peido', 'quack', 'duck', 'bonk', 'boing'],
  'fofo': ['cute', 'fofo', 'aww', 'baby', 'cat', 'gato', 'kitten', 'dog', 'cachorro', 'uwu', 'meow', 'miau'],
  'tenso': ['dun dun', 'suspense', 'alert', 'alarm', 'siren', 'tension', 'dramatic', 'vine boom', 'boom', 'tum', 'sus', 'among us'],
  'triste': ['sad', 'triste', 'violin', 'violino', 'cry', 'chor', 'rip', 'death', 'morte', 'fail', 'womp', 'piano'],
  'épico': ['epic', 'épico', 'win', 'victory', 'vitória', 'goal', 'gol', 'phonk', 'rock', 'metal', 'boss', 'power', 'anime'],
  'nojento': ['fart', 'peido', 'burp', 'arroto', 'eww', 'bleh', 'vomit', 'nojo'],
  'assustador': ['scream', 'grito', 'horror', 'terror', 'jumpscare', 'scary', 'ghost', 'fantasma', 'creepy'],
  'romântico': ['love', 'amor', 'kiss', 'beijo', 'romantic', 'sexy', 'careless', 'sax'],
  'raiva': ['angry', 'raiva', 'rage', 'punch', 'soco', 'slap', 'tapa', 'gunshot', 'tiro', 'explosion', 'explos'],
  'surpresa': ['shocked', 'surprise', 'wow', 'omg', 'oh my god', 'what', 'huh', 'record scratch', 'plot twist', 'vine boom'],
  'festa': ['party', 'festa', 'funk', 'dance', 'dança', 'music', 'música', 'song', 'remix', 'beat', 'phonk'],
  'neutro': [],
};

function norm(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/** Pontua um título do catálogo contra a descrição + clima; 0 = nenhuma relação. */
export function scoreTitle(title, { keywords = [], mood = 'neutro', bonus = null } = {}) {
  const text = norm(title);
  let score = typeof bonus === 'function' ? bonus(title) : 0;
  for (const word of keywords) {
    const w = norm(word);
    if (w.length >= 3 && text.includes(w)) score += w.length >= 5 ? 3 : 2;
  }
  for (const hint of MOOD_HINTS[mood] || []) if (text.includes(norm(hint))) score += 1;
  return score;
}

/** Até `limit` candidatos: os que mais pontuam primeiro, completados com sorteio para dar variedade. */
export function shortlist(items, analysis, { limit = 40, random = Math.random, taste = null } = {}) {
  const scored = items.map(item => ({ item, score: scoreTitle(item.title, analysis) + (taste ? taste(item.file) : 0) }));
  const hits = scored.filter(entry => entry.score > 0).sort((a, b) => b.score - a.score).slice(0, Math.ceil(limit * 0.6)).map(entry => entry.item);
  const rest = scored.filter(entry => entry.score <= 0).map(entry => entry.item);
  for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
  const chosen = [...hits];
  for (const item of rest) { if (chosen.length >= limit) break; chosen.push(item); }
  return chosen;
}

/** Interpreta a resposta "descrição | clima | palavras" da IA de visão. */
export function parseAnalysis(text) {
  const line = String(text ?? '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).join(' ');
  if (!line) return null;
  const parts = line.split('|').map(part => part.trim());
  const description = sanitizeSpokenLine(parts[0] || '', 120);
  const moodRaw = norm(parts[1] || '');
  const mood = MOODS.find(m => norm(m) === moodRaw) || MOODS.find(m => moodRaw.includes(norm(m))) || 'neutro';
  const keywords = String(parts[2] || '').split(/[,;]/).map(k => k.trim().toLowerCase()).filter(k => k.length >= 3).slice(0, 8);
  if (!description && !keywords.length) return null;
  return { description, mood, keywords: keywords.length ? keywords : description.split(/\s+/).filter(w => w.length >= 4).slice(0, 6) };
}

/**
 * Palavras do texto escrito (!fsw) → análise no mesmo formato da visão, sem IA.
 * Ex.: "gato assustado" → keywords [gato, cat, assustado, scared], clima surpresa.
 */
const PT_EN = {
  gato: 'cat', cachorro: 'dog', risada: 'laugh', rindo: 'laugh', chorando: 'cry', choro: 'cry', grito: 'scream', gritando: 'scream',
  explosao: 'explosion', tiro: 'gunshot', soco: 'punch', tapa: 'slap', queda: 'fall', caiu: 'fall', susto: 'scream', medo: 'scary',
  triste: 'sad', feliz: 'happy', festa: 'party', musica: 'music', funk: 'funk', dancando: 'dance', danca: 'dance', bebe: 'baby',
  pato: 'duck', galinha: 'chicken', vaca: 'cow', cavalo: 'horse', macaco: 'monkey', porco: 'pig', sapo: 'frog', peido: 'fart',
  arroto: 'burp', sirene: 'siren', alarme: 'alarm', aplausos: 'applause', palmas: 'clap', vitoria: 'victory', derrota: 'fail',
  erro: 'error', errou: 'fail', acertou: 'win', gol: 'goal', futebol: 'football', carro: 'car', moto: 'motorcycle', buzina: 'horn',
  telefone: 'phone', campainha: 'doorbell', porta: 'door', agua: 'water', chuva: 'rain', trovao: 'thunder', fogo: 'fire',
  bomba: 'bomb', espada: 'sword', arma: 'gun', fantasma: 'ghost', terror: 'horror', bruxa: 'witch', zumbi: 'zombie',
  dormindo: 'sleep', ronco: 'snore', beijo: 'kiss', amor: 'love', coracao: 'heart', suspense: 'suspense', drama: 'dramatic',
  surpresa: 'surprise', chocado: 'shocked', nojo: 'eww', raiva: 'angry', bravo: 'angry', piada: 'joke', zoeira: 'meme',
};
const MOOD_WORDS = {
  'engraçado': ['engracado', 'risada', 'rindo', 'piada', 'zoeira', 'kkk', 'haha', 'comedia', 'peido', 'arroto'],
  'fofo': ['fofo', 'fofa', 'bebe', 'gatinho', 'cachorrinho', 'amor', 'carinho', 'lindo', 'linda'],
  'tenso': ['tenso', 'suspense', 'tensao', 'perigo', 'alerta', 'alarme', 'sirene', 'drama', 'dramatico'],
  'triste': ['triste', 'chorando', 'choro', 'tristeza', 'saudade', 'derrota', 'perdeu', 'violino'],
  'épico': ['epico', 'vitoria', 'ganhou', 'campeao', 'gol', 'poder', 'heroi', 'batalha', 'rock'],
  'nojento': ['nojo', 'nojento', 'eca', 'vomito', 'peido', 'arroto', 'podre'],
  'assustador': ['medo', 'susto', 'terror', 'horror', 'fantasma', 'assustador', 'zumbi', 'grito'],
  'romântico': ['romantico', 'beijo', 'amor', 'paixao', 'namorado', 'namorada', 'casal'],
  'raiva': ['raiva', 'bravo', 'odio', 'soco', 'tapa', 'tiro', 'explosao', 'briga'],
  'surpresa': ['surpresa', 'chocado', 'uau', 'nossa', 'inacreditavel', 'plot', 'reviravolta'],
  'festa': ['festa', 'musica', 'funk', 'dancando', 'danca', 'balada', 'carnaval', 'comemorar'],
};
export function analysisFromText(text) {
  const clean = norm(text).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  const words = clean.split(' ').filter(w => w.length >= 3);
  const keywords = [];
  for (const word of words) {
    keywords.push(word);
    if (PT_EN[word]) keywords.push(PT_EN[word]);
    const singular = word.replace(/s$/, '');
    if (singular !== word && PT_EN[singular]) keywords.push(PT_EN[singular]);
  }
  let mood = 'neutro';
  let best = 0;
  for (const [candidate, hints] of Object.entries(MOOD_WORDS)) {
    const hits = hints.filter(hint => clean.includes(hint)).length;
    if (hits > best) { best = hits; mood = candidate; }
  }
  return { description: String(text).trim().slice(0, 120), mood, keywords: [...new Set(keywords)].slice(0, 12), fromText: true };
}

const VISION_SYSTEM =
  'Você descreve fotos para um bot de figurinhas de WhatsApp. Responda em UMA linha no formato exato:\n' +
  'descrição curta | clima | palavras-chave\n' +
  '• descrição: até 10 palavras, em português do Brasil, sobre o que aparece (pessoa fazendo algo, animal, objeto, cena, expressão).\n' +
  `• clima: uma destas palavras: ${MOODS.join(', ')}.\n` +
  '• palavras-chave: 4 a 8 palavras em inglês E português que ajudem a achar um efeito sonoro (ex.: cat, gato, laugh, risada, fall, queda).\n' +
  'Sem emojis, sem aspas, sem nomes de pessoas reais, nada ofensivo.';

const PICK_SYSTEM =
  'Você escolhe o efeito sonoro de meme que mais combina com uma foto, vídeo ou pedido escrito, para virar figurinha com som no WhatsApp. ' +
  'Prefira sons que casem com o que acontece na cena ou com a emoção dela; evite músicas longas quando a cena pede um efeito curto. ' +
  'Se houver informação sobre o gosto do grupo, respeite-a (grupo mais zoeiro aceita sons mais escrachados; grupo mais leve prefere sons suaves). ' +
  'Responda APENAS com o número do som escolhido.';

export function createMemeMatcher({ random = Math.random, askLlmImpl = askLlm, hasProvider = hasVisionProvider, prepare = prepareImageForVision } = {}) {
  /** Descreve a foto (ou um quadro do vídeo) com a IA de visão. Devolve { description, mood, keywords, provider } ou null. */
  async function analyzeImage(image, settings, { isVideoFrame = false } = {}) {
    if (!Buffer.isBuffer(image) || !hasProvider(settings)) return null;
    const prepared = await prepare(image);
    const result = await askLlmImpl({
      prompt: isVideoFrame ? 'Este é um quadro de um vídeo curto. Descreva a cena no formato pedido.' : 'Descreva esta foto no formato pedido.',
      system: VISION_SYSTEM,
      settings,
      image: prepared,
      mime: 'image/jpeg',
      maxTokens: 90,
      temperature: 0.3,
      timeoutMs: 20_000,
    });
    const parsed = parseAnalysis(result?.text);
    return parsed ? { ...parsed, provider: result.provider } : null;
  }

  /** Pede à IA de texto o melhor som entre os candidatos. Devolve o item ou null. */
  async function pickWithAi(candidates, analysis, settings, tasteNote = '') {
    if (!candidates.length || !hasLlmProvider(settings)) return null;
    const list = candidates.map((item, index) => `${index + 1}. ${item.title}`).join('\n');
    const subject = analysis.fromText ? 'Pedido escrito' : analysis.isVideo ? 'Cena do vídeo' : 'Foto';
    const result = await askLlmImpl({
      prompt: `${subject}: ${analysis.description || 'sem descrição'}\nClima: ${analysis.mood}\nPalavras-chave: ${analysis.keywords.join(', ')}${tasteNote ? '\nGosto do grupo: ' + tasteNote : ''}\n\nSons disponíveis:\n${list}\n\nQual número combina mais?`,
      allowKeyless: false,
      system: PICK_SYSTEM,
      settings,
      maxTokens: 8,
      temperature: 0.2,
      timeoutMs: 15_000,
    });
    const number = Number(String(result?.text || '').match(/\d{1,3}/)?.[0]);
    if (!Number.isInteger(number) || number < 1 || number > candidates.length) return null;
    return candidates[number - 1];
  }

  /**
   * Escolhe o som para a foto. Devolve { item, method, analysis }.
   * method: 'ai' (visão + escolha por IA), 'keywords' (só pré-seleção local) ou 'random'.
   */
  async function choose({ image, text = '', isVideo = false, items, settings, allowAi = true, recentFiles = [], taste = null }) {
    const avoid = new Set([...(recentFiles || []), ...((taste && taste.avoid) || [])]);
    const pool = items.filter(item => !avoid.has(item.file));
    const usable = pool.length >= 10 ? pool : items;
    const tasteBonus = taste && taste.scores ? file => Math.max(-6, Math.min(6, (taste.scores[file] || 0) * 2)) : null;
    const tasteNote = taste?.note || '';
    let analysis = null;
    if (text && text.trim()) {
      // !fsw: o texto da pessoa manda; a IA só escolhe entre os candidatos.
      analysis = analysisFromText(text);
    } else if (allowAi && image) {
      try { analysis = await analyzeImage(image, settings, { isVideoFrame: isVideo }); } catch { analysis = null; }
      if (analysis) analysis.isVideo = isVideo;
    }
    if (!analysis) {
      const item = usable[Math.floor(random() * usable.length)];
      return { item, method: 'random', analysis: null };
    }
    const candidates = shortlist(usable, analysis, { limit: 40, random, taste: tasteBonus });
    let item = null;
    if (allowAi || analysis.fromText) {
      try { item = await pickWithAi(candidates, analysis, settings, tasteNote); } catch { item = null; }
    }
    if (item) return { item, method: 'ai', analysis };
    const best = candidates.find(candidate => scoreTitle(candidate.title, analysis) > 0);
    if (best) return { item: best, method: 'keywords', analysis };
    return { item: candidates[Math.floor(random() * candidates.length)], method: 'random', analysis };
  }

  return { analyzeImage, pickWithAi, choose, shortlist, analysisFromText };
}
