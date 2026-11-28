import {
  makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  Browsers,
  extractMessageContent,
  isJidBroadcast,
  isJidNewsletter,
  isJidStatusBroadcast,
  prepareWAMessageMedia,
  generateWAMessageFromContent,
  proto,
} from 'baileys';
import QRCode from 'qrcode';
import { mkdir, rm } from 'node:fs/promises';
import { reply } from './engine.mjs';
import { searchWeb, searchWebResults } from './search.mjs';
import {
  makeSticker,
  makeAnimatedCardFromImage,
  makeAnimatedTextSticker,
  makeAnimatedSticker,
  makeChimeOgg,
  encodeOggOpusForSoundSticker,
  textToSpeechMp3,
  extractVideoAudio,
  makeVoiceCardSticker,
  trimVideoClip,
  parseClipRange,
  formatClock,
} from './media.mjs';
import { downloadVideo, isPlatformUrl, detectPlatform } from './download.mjs';
import { installSoundStickerCodec, buildSoundStickerEnvelope } from './sound-sticker.mjs';
import { runAiAssistant, detectIntent, summarizeForWhatsApp, buildResearchQuery, matchCustomCommand, stickerCaptionFromRequest } from './ai.mjs';
import { forwardToChannels } from './channel.mjs';
import { createDataStore, formatDuration } from './store.mjs';
import { createGameEngine, parseDifficulty, GAME_LIST } from './games.mjs';
import { describeImageForVoice, localFunLine, hasLlmProvider, askLlm } from './llm.mjs';
import { createMemeCatalog } from './memes.mjs';
import { createAiMemory, parseMemoryCommand, buildProfilePrompt, PROFILE_SYSTEM } from './memory.mjs';
import { resolveIntervals, resolvePoints, resolveLimits } from './defaults.mjs';

installSoundStickerCodec(proto);

const silentLogger = {
  level: 'silent',
  child() { return silentLogger; },
  trace() {},
  debug() {},
  info() {},
  warn() {},
  error() {},
  fatal() {},
};

const FEATURES = {
  f: { module: 'multimedia', aliases: ['f', 'figurinha'] },
  fs: { module: 'multimedia', aliases: ['fs', 'figsom'] },
  fst: { module: 'multimedia', aliases: ['fst', 'figsomtext', 'fstext'] },
  fsa: { module: 'multimedia', aliases: ['fsa', 'figsomaleatorio', 'memesom'] },
  a: { module: 'multimedia', aliases: ['a', 'animar'] },
  b: { module: 'download', aliases: ['b', 'baixar'] },
  p: { module: 'search', aliases: ['p', 'pesquisar'] },
  ia: { module: 'ai', aliases: ['ia', 'ai', 'chat'] },
  rank: { module: 'games', aliases: ['rank', 'ranking', 'top'] },
  pontos: { module: 'games', aliases: ['pontos', 'perfil', 'pts'] },
  jogos: { module: 'games', aliases: ['jogos', 'jogo', 'games'] },
  quiz: { module: 'games', aliases: ['quiz'] },
  forca: { module: 'games', aliases: ['forca'] },
  conta: { module: 'games', aliases: ['conta', 'math', 'matematica'] },
  numero: { module: 'games', aliases: ['numero', 'adivinha'] },
  anagrama: { module: 'games', aliases: ['anagrama'] },
  parar: { module: 'games', aliases: ['parar', 'desistir'] },
  r: { module: 'games', aliases: ['r', 'resposta', 'resp'] },
};

// Objetos sem protótipo: um comando chamado "constructor" não pode virar recurso por engano.
const FEATURE_BY_ALIAS = Object.create(null);
const FEATURE_MODULES = Object.create(null);
const COMMAND_ALIASES = Object.create(null);
for (const [feature, info] of Object.entries(FEATURES)) {
  for (const alias of info.aliases) {
    FEATURE_BY_ALIAS[alias] = feature;
    FEATURE_MODULES[alias] = info.module;
    COMMAND_ALIASES[alias] = info.aliases;
  }
}

const COOLDOWN_LABELS = {
  sticker: 'criar outra figurinha',
  soundSticker: 'criar outra figurinha animada ou com som',
  download: 'baixar outro vídeo',
  search: 'fazer outra pesquisa',
  ai: 'perguntar de novo para a IA',
  game: 'começar outro jogo',
};
const MEDIA_STATS = { sticker: 'stickers', animated: 'stickers', soundSticker: 'stickers', download: 'downloads' };
const MAX_PARALLEL_TASKS = 3;
// !fs aceita vídeos longos: até 64 MB entram e são cortados; até 15 MB seguem direto para a conversão.
const FS_VIDEO_MAX_BYTES = 64 * 1024 * 1024;
const DIRECT_VIDEO_BYTES = 15 * 1024 * 1024;

function resolveFeatureName(name) {
  return FEATURE_BY_ALIAS[name] || name;
}
function formatPhoneFromJid(jid) {
  if (!jid || typeof jid !== 'string') return null;
  const digits = jid.split('@')[0].split(':')[0].replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) {
    const ddd = digits.slice(2, 4);
    const rest = digits.slice(4);
    const split = rest.length === 9 ? 5 : 4;
    return `+55 (${ddd}) ${rest.slice(0, split)}-${rest.slice(split)}`;
  }
  return '+' + digits;
}

export function parseCommandText(prefix, rawText) {
  const value = String(rawText || '').trim();
  if (!prefix || !value.startsWith(prefix)) return null;
  const remainder = value.slice(prefix.length).trim();
  if (!remainder) return null;
  const split = remainder.search(/\s/);
  const name = (split < 0 ? remainder : remainder.slice(0, split)).toLowerCase();
  const args = (split < 0 ? '' : remainder.slice(split)).trim();
  return name ? { name, args, text: value } : null;
}

function isViewOnceWrapper(rawMessage) {
  return Boolean(
    rawMessage?.viewOnceMessage ||
    rawMessage?.viewOnceMessageV2 ||
    rawMessage?.viewOnceMessageV2Extension
  );
}

export function extractIncomingPayload(rawMsg) {
  if (!rawMsg?.message || isViewOnceWrapper(rawMsg.message)) return null;
  const content = extractMessageContent(rawMsg.message);
  if (!content) return null;

  const text = (
    content.conversation ||
    content.extendedTextMessage?.text ||
    content.imageMessage?.caption ||
    content.videoMessage?.caption ||
    ''
  ).trim();

  let mediaTarget = null;
  if (content.imageMessage) {
    mediaTarget = { kind: 'image', media: content.imageMessage, downloadable: rawMsg };
  } else if (content.videoMessage) {
    mediaTarget = { kind: 'video', media: content.videoMessage, downloadable: rawMsg };
  } else {
    const ctx = content.extendedTextMessage?.contextInfo;
    const quotedRaw = ctx?.quotedMessage;
    if (quotedRaw && !isViewOnceWrapper(quotedRaw)) {
      const quoted = extractMessageContent(quotedRaw);
      const key = {
        remoteJid: rawMsg.key?.remoteJid,
        id: ctx.stanzaId || 'quoted-media',
        participant: ctx.participant || undefined,
      };
      if (quoted?.imageMessage) {
        mediaTarget = { kind: 'image', media: quoted.imageMessage, downloadable: { key, message: quoted } };
      } else if (quoted?.videoMessage) {
        mediaTarget = { kind: 'video', media: quoted.videoMessage, downloadable: { key, message: quoted } };
      }
    }
  }
  return { text, mediaTarget };
}

export function createWhatsAppController({
  authDir,
  getConfig,
  onLog,
  onQr,
  onStateChange,
  onChannelForward,
  socketFactory,
  mediaDownloader,
  ttsGenerator,
  visionDescriber,
  store: injectedStore,
  memes: injectedMemes,
  aiMemory: injectedMemory,
  dataDir,
}) {
  let sock = null;
  let manualStop = false;
  let reconnectTimer = null;
  let connectPromise = null;
  let pairingPromise = null;
  let pairRequestedForSocket = false;
  let desiredPhone = '';
  const sentIds = new Set();
  const processedIds = new Map();
  const rateBuckets = new Map();
  const recentMediaByJid = new Map();
  const topicByJid = new Map();
  const recentEvents = [];
  const cooldowns = new Map();
  const chatChains = new Map();
  const slotWaiters = [];
  const gameTimers = new Map();
  const chatMemory = new Map();
  let runningSlots = 0;
  let reconnectAttempts = 0;
  let liveIntervals = resolveIntervals({});
  let liveGamePoints = { easy: 10, medium: 20, hard: 35 };
  let liveTimezone = 'America/Sao_Paulo';
  const store = injectedStore || createDataStore({ dir: dataDir || null, getTimezone: () => liveTimezone });
  const games = createGameEngine({ getPoints: () => liveGamePoints });
  const memes = injectedMemes || createMemeCatalog({ dir: dataDir || null, log: (level, text) => emitLog(level, text) });
  let liveSettingsForMemory = {};
  const aiMemory = injectedMemory || createAiMemory({
    dir: dataDir || null,
    log: (level, text) => emitLog(level, text),
    summarize: async ({ messages, previousProfile, chatName }) => {
      const result = await askLlm({
        prompt: buildProfilePrompt({ messages, previousProfile, chatName }),
        system: PROFILE_SYSTEM,
        settings: liveSettingsForMemory,
        maxTokens: 320,
        temperature: 0.3,
        timeoutMs: 25_000,
      });
      return result?.text || null;
    },
  });

  const state = {
    status: 'disconnected',
    qr: null,
    qrDataUrl: null,
    qrUpdatedAt: null,
    pairingCode: null,
    pairingPhone: null,
    pairingError: null,
    phone: null,
    userName: null,
    connectedAt: null,
    messagesHandled: 0,
    lastError: null,
  };

  function emitLog(level, text) {
    const entry = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, at: new Date().toISOString(), level, text };
    recentEvents.push(entry);
    if (recentEvents.length > 80) recentEvents.splice(0, recentEvents.length - 80);
    if (onLog) {
      Promise.resolve(onLog(entry)).catch(() => {});
    }
  }

  function notifyState() {
    if (onStateChange) {
      try { onStateChange(snapshot()); } catch {}
    }
  }

  function snapshot() {
    return { ...state, recentEvents: [...recentEvents] };
  }

  function rememberSent(id) {
    if (!id) return;
    sentIds.add(id);
    if (sentIds.size > 600) {
      const first = sentIds.values().next().value;
      if (first) sentIds.delete(first);
    }
  }

  function normalizeUserId(value) {
    const raw = String(value || '');
    if (!raw) return '';
    const [user, server = 's.whatsapp.net'] = raw.split('@');
    return `${user.split(':')[0]}@${server}`;
  }

  function cleanName(value, fallback) {
    const text = String(value || '').replace(/[*_~`\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 32);
    return text || fallback;
  }

  function senderOf(activeSock, rawMsg, jid) {
    const fromMe = rawMsg.key?.fromMe === true;
    const own = normalizeUserId(activeSock.user?.id);
    const id = (fromMe && own) || normalizeUserId(rawMsg.key?.participant || jid);
    const fallback = 'Jogador ' + (id.split('@')[0].replace(/\D/g, '').slice(-4) || '0000');
    return { id, fromMe, name: cleanName(fromMe ? activeSock.user?.name : rawMsg.pushName, fallback) };
  }

  /**
   * Intervalo por pessoa e por tipo de comando (configurável no painel), mais um
   * teto de rajada por minuto. O aviso sai uma única vez por espera, para o bot
   * não ficar repetindo mensagem. O dono do bot não tem espera.
   */
  function checkCooldown(sender, kind) {
    if (sender.fromMe) return { ok: true };
    const now = Date.now();
    const key = `${sender.id}|${kind}`;
    const entry = cooldowns.get(key);
    if (entry && entry.until > now) {
      const warn = !entry.warned;
      entry.warned = true;
      return { ok: false, wait: Math.max(1, Math.ceil((entry.until - now) / 1000)), warn };
    }

    const burstKey = `${sender.id}|rajada`;
    const recent = (rateBuckets.get(burstKey) || []).filter(at => now - at < 60_000);
    if (recent.length >= liveIntervals.burstPerMinute) {
      const until = recent[0] + 60_000;
      cooldowns.set(key, { until, warned: true });
      return { ok: false, wait: Math.max(1, Math.ceil((until - now) / 1000)), warn: true };
    }
    recent.push(now);
    rateBuckets.set(burstKey, recent);

    const seconds = Number(liveIntervals[kind] || 0);
    if (seconds > 0) cooldowns.set(key, { until: now + seconds * 1000, warned: false });
    else cooldowns.delete(key);

    if (cooldowns.size > 3000) {
      for (const [k, value] of cooldowns) if (value.until <= now) cooldowns.delete(k);
    }
    if (rateBuckets.size > 3000) {
      for (const [k, list] of rateBuckets) if (!list.length || now - list[list.length - 1] > 60_000) rateBuckets.delete(k);
    }
    return { ok: true };
  }

  async function withSlot(task) {
    if (runningSlots >= MAX_PARALLEL_TASKS) await new Promise(resolve => slotWaiters.push(resolve));
    runningSlots += 1;
    try {
      return await task();
    } finally {
      runningSlots -= 1;
      const next = slotWaiters.shift();
      if (next) next();
    }
  }

  /**
   * Fila por conversa: mensagens do mesmo chat seguem em ordem, mas um download
   * demorado em um grupo não trava mais as respostas dos outros.
   */
  function enqueueMessage(chatId, task) {
    const previous = chatChains.get(chatId) || Promise.resolve();
    const next = previous.then(() => withSlot(task)).catch(() => {});
    chatChains.set(chatId, next);
    void next.then(() => { if (chatChains.get(chatId) === next) chatChains.delete(chatId); });
    return next;
  }

  /** "Digitando..." + pequena pausa aleatória antes de textos: resposta com ritmo humano. */
  async function humanPause(activeSock, jid) {
    if (typeof activeSock.sendPresenceUpdate !== 'function') return;
    try { await activeSock.sendPresenceUpdate('composing', jid); } catch {}
    const min = liveIntervals.replyDelayMin;
    const max = Math.max(min, liveIntervals.replyDelayMax);
    const wait = min + Math.random() * (max - min);
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
  }
  async function downloadBoundedMedia(activeSock, target, maxBytes) {
    const declared = Number(target.media?.fileLength || 0);
    if (declared > maxBytes) {
      throw new Error(maxBytes <= 5 * 1024 * 1024
        ? 'A imagem ultrapassa 5 MB. Envie uma foto menor.'
        : `O vídeo ultrapassa ${Math.round(maxBytes / (1024 * 1024))} MB. Envie um arquivo menor.`);
    }
    if (mediaDownloader) {
      const buf = await mediaDownloader(target, maxBytes);
      if (!Buffer.isBuffer(buf) || buf.length > maxBytes) throw new Error('Arquivo de mídia inválido ou acima do limite.');
      return buf;
    }
    const stream = await downloadMediaMessage(
      target.downloadable,
      'stream',
      {},
      { logger: silentLogger, reuploadRequest: activeSock.updateMediaMessage }
    );
    const chunks = [];
    let total = 0;
    for await (const chunk of stream) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        stream.destroy();
        throw new Error('O arquivo enviado ultrapassa o limite de segurança.');
      }
      chunks.push(buf);
    }
    return Buffer.concat(chunks, total);
  }

  async function sendSafe(activeSock, jid, content, quotedMsg) {
    if (content && typeof content.text === 'string') await humanPause(activeSock, jid);
    const opts = quotedMsg ? { quoted: quotedMsg } : undefined;
    const sent = await activeSock.sendMessage(jid, content, opts);
    if (sent?.key?.id) rememberSent(sent.key.id);
    return sent;
  }
  function isCommandActive(config, name, expectedModule) {
    const aliases = COMMAND_ALIASES[name] || [name];
    const cmd = config.commands.find(item => aliases.includes(item.name) && item.enabled && (!expectedModule || item.module === expectedModule));
    return Boolean(cmd && config.modules.some(mod => mod.id === cmd.module && mod.enabled));
  }

  async function sendNativeSoundSticker(activeSock, jid, { webpBuffer, opusResult, quoted }) {
    if (typeof activeSock.waUploadToServer === 'function' && typeof activeSock.relayMessage === 'function') {
      const uploadOpts = { upload: activeSock.waUploadToServer, logger: silentLogger };
      const [{ stickerMessage }, { audioMessage }] = await Promise.all([
        prepareWAMessageMedia({ sticker: webpBuffer }, uploadOpts),
        prepareWAMessageMedia({ audio: opusResult.ogg, mimetype: 'audio/ogg; codecs=opus' }, uploadOpts),
      ]);

      const fullAudio = {
        ...audioMessage,
        mimetype: 'audio/ogg; codecs=opus',
        seconds: opusResult.seconds,
        ptt: false,
        waveform: opusResult.waveform,
        mediaKeyTimestamp: audioMessage.mediaKeyTimestamp || Math.floor(Date.now() / 1000),
      };

      const fullSticker = {
        ...stickerMessage,
        mimetype: 'image/webp',
        isAnimated: true,
        width: 512,
        height: 512,
      };

      const me = activeSock.user || {};
      const userJid = jid.endsWith('@lid') && me.lid ? me.lid : me.id;
      const waMsg = buildSoundStickerEnvelope({
        proto,
        generateWAMessageFromContent,
        jid,
        stickerMessage: fullSticker,
        audioMessage: fullAudio,
        quoted,
        userJid,
      });

      rememberSent(waMsg.key?.id);
      await activeSock.relayMessage(jid, waMsg.message, { messageId: waMsg.key.id });
      return waMsg;
    }

    return sendSafe(activeSock, jid, {
      sticker: webpBuffer,
      isAnimated: true,
      soundSticker: true,
      audio: opusResult.ogg,
      mimetype: 'audio/ogg; codecs=opus',
      seconds: opusResult.seconds,
    }, quoted);
  }

  async function publishToChannels(activeSock, { kind, config, rawMsg, jid, sendContent }) {
    const channels = Array.isArray(config.channels) ? config.channels : [];
    if (!channels.length) return;

    const fromGroup = /@g\.us$/i.test(jid);
    let groupName = null;
    if (fromGroup && typeof activeSock.groupMetadata === 'function') {
      groupName = await activeSock.groupMetadata(jid).then(m => m?.subject || null).catch(() => null);
    }

    const result = await forwardToChannels({
      sock: activeSock,
      channels,
      event: {
        kind,
        fromGroup,
        sourceGroupJid: fromGroup ? jid : undefined,
        primaryGroupJid: config.settings?.primaryGroupJid,
        senderName: rawMsg?.pushName || null,
        groupName,
      },
      settings: config.settings,
      sendContent,
      logger: (level, text) => emitLog(level, text),
    });

    if (result.sent > 0) {
      for (const entry of result.results) {
        if (entry.ok && onChannelForward) {
          await Promise.resolve(onChannelForward({ id: entry.id, jid: entry.jid })).catch(() => {});
        }
      }
      state.messagesHandled += result.sent;
      emitLog('OK', `Encaminhado para ${result.sent} canal(is).`);
      notifyState();
    }
  }

  function isModuleOn(config, id) {
    return Array.isArray(config.modules) && config.modules.some(mod => mod.id === id && mod.enabled);
  }

  /** Modo padrão ("só comandos"): o bot só reconhece prefixo + comando ativo da lista. */
  function isStrict(config) {
    return config.settings.strictCommands !== false;
  }

  /** Resposta de jogo sem prefixo: só fora do modo "só comandos" ou quando o dono liga a opção. */
  function freeGameAnswers(config) {
    return !isStrict(config) || config.settings.gameAnswersWithoutPrefix === true;
  }

  /** O nome digitado é um comando ativo: atalho interno (ou apelido dele) ou comando da lista do dono. */
  function isRecognizedCommand(config, name) {
    const commands = Array.isArray(config.commands) ? config.commands : [];
    const sameName = commands.find(item => item.name === name);
    const featureModule = FEATURE_MODULES[name];
    if (featureModule && !(sameName && sameName.module !== featureModule)) return isCommandActive(config, name, featureModule);
    return Boolean(sameName && sameName.enabled && isModuleOn(config, sameName.module));
  }

  async function deliverGameOutcome(activeSock, jid, rawMsg, outcome) {
    let text = outcome.text;
    if (outcome.award) text += rewardGame(jid, outcome.award);
    if (outcome.finished) {
      clearGameTimer(jid);
      for (const id of outcome.participants || []) store.recordStat(id, 'gamesPlayed');
    }
    await sendSafe(activeSock, jid, { text }, rawMsg).catch(() => {});
    state.messagesHandled += 1;
    emitLog('BOT', outcome.finished ? `Jogo encerrado (${outcome.game}).` : `Jogada registrada (${outcome.game}).`);
    notifyState();
  }

  function resetLabel() {
    return formatDuration(store.msUntilReset());
  }

  // ───────── IA: limite diário por usuário + memória curta da conversa ─────────
  function aiQuota(sender, config) {
    const limit = resolveLimits(config.settings).aiDaily;
    const hasProvider = hasLlmProvider(config.settings);
    if (!hasProvider) return { hasProvider, allow: false, unlimited: true, limit, used: 0 };
    if (sender.fromMe || limit <= 0) return { hasProvider, allow: true, unlimited: true, limit, used: 0 };
    const used = store.usage(sender.id, 'ai');
    return { hasProvider, allow: used < limit, unlimited: false, limit, used };
  }

  function quotaFooter(used, limit) {
    const left = Math.max(0, limit - used);
    let footer = `\n\n_🤖 IA ${used}/${limit} hoje_`;
    if (left === 0) footer += `\n⚠️ Essa foi sua última pergunta de IA de hoje. O limite renova em ${resetLabel()}.`;
    else if (left <= 3) footer += `\n⚠️ Restam só *${left}* pergunta${left === 1 ? '' : 's'} de IA hoje.`;
    return footer;
  }

  function recallMemory(key) {
    const entry = chatMemory.get(key);
    if (!entry || Date.now() - entry.at > 20 * 60_000) return [];
    return entry.turns;
  }

  function remember(key, question, answer) {
    const turns = [
      ...recallMemory(key),
      { role: 'user', content: String(question).slice(0, 600) },
      { role: 'assistant', content: String(answer).slice(0, 900) },
    ].slice(-6);
    chatMemory.delete(key);
    chatMemory.set(key, { at: Date.now(), turns });
    if (chatMemory.size > 300) chatMemory.delete(chatMemory.keys().next().value);
  }

  /** "!ia lembre que…", "!ia esqueça", "!ia o que você sabe": memória do grupo sem gastar a cota de IA. */
  async function handleMemoryCommand(activeSock, jid, rawMsg, { question, config, sender, isGroup }) {
    const command = parseMemoryCommand(question);
    if (!command) return false;
    const prefix = config.settings.prefix;
    const learning = config.settings.aiGroupLearning !== false;
    let text;
    if (command.kind === 'teach') {
      if (!learning) {
        text = `A memória da IA está desligada no painel (Intervalos & IA grátis → IA aprende com o grupo).`;
      } else {
        const result = await aiMemory.teach(jid, command.text, { by: sender.name });
        text = !result.ok ? `🙅 ${result.reason}`
          : result.duplicate ? `🧠 Isso eu já sabia! (${result.total} lembrança${result.total === 1 ? '' : 's'} ${isGroup ? 'deste grupo' : 'desta conversa'})`
          : `🧠 Anotado! Vou lembrar disso ${isGroup ? 'neste grupo' : 'aqui'}. (${result.total}/40) · *${prefix}ia esqueça* apaga tudo.`;
      }
    } else if (command.kind === 'forget') {
      const allowed = !isGroup || sender.fromMe || await isGroupAdmin(activeSock, jid, sender.id);
      if (!allowed) text = `Só administradores do grupo (ou o dono do bot) podem apagar a memória da IA.`;
      else text = (await aiMemory.forget(jid)) ? `🧹 Pronto, esqueci tudo o que tinha aprendido ${isGroup ? 'neste grupo' : 'nesta conversa'}.` : `Não havia nada guardado ${isGroup ? 'deste grupo' : 'desta conversa'}.`;
    } else {
      const snap = await aiMemory.snapshot(jid);
      const facts = await aiMemory.facts(jid);
      const lines = [];
      if (snap.profile) lines.push(`*O que aprendi ${isGroup ? 'do grupo' : 'da conversa'}:*\n${snap.profile}`);
      if (facts.length) lines.push(`*Lembranças (${facts.length}):*\n` + facts.slice(-15).map(fact => `• ${fact.text}`).join('\n'));
      if (!lines.length) lines.push(learning
        ? `Ainda não aprendi nada ${isGroup ? 'deste grupo' : 'desta conversa'}. Ensine com *${prefix}ia lembre que …*; com o tempo eu também resumo os assuntos daqui sozinho.`
        : 'A memória da IA está desligada no painel.');
      text = `🧠 *Memória do ${config.settings.name}*\n\n${lines.join('\n\n')}`;
    }
    await sendSafe(activeSock, jid, { text }, rawMsg);
    state.messagesHandled += 1;
    emitLog('BOT', `Memória da IA: ${command.kind}.`);
    notifyState();
    return true;
  }

  async function isGroupAdmin(activeSock, jid, userId) {
    if (typeof activeSock.groupMetadata !== 'function') return false;
    try {
      const meta = await activeSock.groupMetadata(jid);
      const me = normalizeUserId(userId);
      return (meta?.participants || []).some(p => p.admin && normalizeUserId(p.id) === me);
    } catch { return false; }
  }

  function extractGroupHint(config) {
    return config.settings.aiGroupLearning !== false;
  }
  async function askAssistant({ question, config, sender, jid, context, explicit }) {
    const quota = aiQuota(sender, config);
    const memoryKey = `${jid}|${sender.id}`;
    const groupContext = extractGroupHint(config) ? await aiMemory.contextFor(jid).catch(() => '') : '';
    const ai = await runAiAssistant({
      text: question,
      context,
      settings: config.settings,
      history: topicByJid.get(jid) || [],
      memory: recallMemory(memoryKey),
      groupContext,
      allowLlm: quota.allow,
      explicit,
      searchImpl: async (query, options) => {
        if (options?.raw) return searchWebResults(query, { braveKey: config.settings.braveKey });
        return searchWeb(query, { braveKey: config.settings.braveKey });
      },
    });

    if (ai.mode === 'route' && ai.command) {
      if (!explicit) return { route: ai, ai };
      const hint = reply(config, `${config.settings.prefix}${ai.command}`);
      return { text: hint || `Para isso, use *${config.settings.prefix}${ai.command}*.`, ai };
    }

    let text = ai.reply || 'Não consegui responder agora.';
    if (ai.usedLlm) {
      remember(memoryKey, question, text);
      if (!quota.unlimited) text += quotaFooter(store.consume(sender.id, 'ai'), quota.limit);
    } else if (quota.hasProvider && !quota.allow) {
      const firstNotice = store.flagOnce(sender.id, 'aiLimit');
      const prefix = config.settings.prefix;
      const notice = `🚫 *Limite diário de IA atingido* (${quota.limit}/${quota.limit}). Renova em ${resetLabel()}.`;
      if (ai.intent === 'fallback') {
        // O modo básico não achou resposta: avisa do limite sem sugerir o que está bloqueado.
        text = explicit || firstNotice
          ? `${notice}\n\nEnquanto isso, use *${prefix}p assunto* para pesquisar na web ou *${prefix}jogos* para jogar.`
          : null;
      } else if (explicit || firstNotice) {
        text = `${notice}\n\nEnquanto isso, respondi no modo básico (pesquisa):\n\n${text}`;
      }
    }
    return { text, ai };
  }

  // ───────── Pontos ─────────
  async function rewardMedia(activeSock, jid, rawMsg, sender, kind, config) {
    try {
      if (!isModuleOn(config, 'games')) return;
      const points = resolvePoints(config.settings);
      const result = store.addPoints(sender.id, {
        name: sender.name,
        points: points[kind] || 0,
        groupId: /@g\.us$/i.test(jid) ? jid : null,
        kind: 'media',
        stat: MEDIA_STATS[kind],
        dailyCap: points.dailyMediaCap,
      });
      const mode = config.settings.pointsNotify || 'smart';
      if (mode === 'never') return;
      const prefix = config.settings.prefix;
      let text = null;
      if (result.leveledUp) {
        text = `🎉 *${sender.name}* subiu para o *nível ${result.level} — ${result.title}*! Total: *${result.total} pts*.`;
      } else if (result.capNotice) {
        text = `🏁 *${sender.name}*, você bateu o limite de *${points.dailyMediaCap} pts* de mídia por hoje. ` +
          `Pode continuar criando; essa pontuação volta em ${resetLabel()}. Os jogos (*${prefix}jogos*) continuam valendo!`;
      } else if (result.awarded > 0 && (mode === 'always' || result.firstToday)) {
        text = `⭐ *+${result.awarded} pts* para *${sender.name}* · total *${result.total} pts*. Veja o *${prefix}rank*!`;
      }
      if (text) await sendSafe(activeSock, jid, { text }, rawMsg);
    } catch {}
  }

  function rewardGame(jid, award) {
    const result = store.addPoints(award.playerId, {
      name: award.name,
      points: award.points,
      groupId: /@g\.us$/i.test(jid) ? jid : null,
      kind: 'game',
      stat: 'gamesWon',
    });
    let text = `\n\n⭐ *+${result.awarded} pts* · total de ${award.name}: *${result.total} pts*`;
    if (result.leveledUp) text += `\n🎉 Subiu para o *nível ${result.level} — ${result.title}*!`;
    return text;
  }

  // ───────── Jogos ─────────
  function clearGameTimer(jid) {
    const timer = gameTimers.get(jid);
    if (timer) clearTimeout(timer);
    gameTimers.delete(jid);
  }

  function armGameTimer(activeSock, jid, token, timeoutMs) {
    clearGameTimer(jid);
    const timer = setTimeout(async () => {
      gameTimers.delete(jid);
      const expired = games.expire(jid, token);
      if (!expired || sock !== activeSock) return;
      for (const id of expired.participants || []) store.recordStat(id, 'gamesPlayed');
      await sendSafe(activeSock, jid, { text: expired.text }).catch(() => {});
    }, timeoutMs + 400);
    if (timer.unref) timer.unref();
    gameTimers.set(jid, timer);
  }

  function rankText(config, { jid, sender, scope, groupName }) {
    const prefix = config.settings.prefix;
    const points = resolvePoints(config.settings);
    const groupId = scope === 'group' ? jid : null;
    const top = store.leaderboard({ groupId, limit: 10 });
    const title = scope === 'group'
      ? `🏆 *Ranking — ${cleanName(groupName, 'este grupo')}*`
      : `🏆 *Ranking geral do ${config.settings.name}*`;
    const howTo = `_Como pontuar: figurinha +${points.sticker} · animada +${points.animated} · com som +${points.soundSticker} · ` +
      `vídeo baixado +${points.download} · jogos em ${prefix}jogos_`;
    const other = scope === 'group' ? `\n_${prefix}rank geral mostra o ranking de todos os chats._` : '';
    if (!top.length) return `${title}\n\nNinguém pontuou ainda. Seja o primeiro!\n\n${howTo}${other}`;

    const medals = ['🥇', '🥈', '🥉'];
    const lines = top.map(row => `${medals[row.position - 1] || `${row.position}º`} *${cleanName(row.name, 'Jogador')}* — ${row.points} pts · Nv ${row.level} ${row.title}`);
    const mine = store.position(sender.id, groupId);
    let footer = '';
    if (!mine) footer = `\n\n📍 Você ainda não pontuou${scope === 'group' ? ' neste grupo' : ''}.`;
    else if (mine.position > top.length) footer = `\n\n📍 Você: *${mine.position}º* com ${mine.points} pts`;
    return `${title}\n\n${lines.join('\n')}${footer}\n\n${howTo}${other}`;
  }

  function profileText(config, sender) {
    const prefix = config.settings.prefix;
    const limits = resolveLimits(config.settings);
    const extras = [];
    if (hasLlmProvider(config.settings)) {
      const free = sender.fromMe;
      extras.push(free || limits.aiDaily <= 0 ? '🤖 IA hoje: sem limite' : `🤖 IA hoje: ${store.usage(sender.id, 'ai')}/${limits.aiDaily}`);
      extras.push(free || limits.visionDaily <= 0 ? '🎙️ Narração inteligente hoje: sem limite' : `🎙️ Narração inteligente hoje: ${store.usage(sender.id, 'vision')}/${limits.visionDaily}`);
      extras.push(`_Os limites renovam em ${resetLabel()}._`);
    }
    const tail = extras.length ? `\n${extras.join('\n')}` : '';
    const profile = store.profile(sender.id);
    if (!profile || profile.points <= 0) {
      return `👤 *${sender.name}*\n\nVocê ainda não tem pontos. Crie uma figurinha (*${prefix}f*), baixe um vídeo (*${prefix}b*) ` +
        `ou jogue (*${prefix}jogos*) para entrar no ranking!${tail ? '\n' + tail : ''}`;
    }
    const next = profile.nextAt ? `faltam ${profile.missing} pts para o nível ${profile.level + 1}` : 'nível máximo!';
    return `👤 *${cleanName(profile.name, sender.name)}*\n` +
      `⭐ *${profile.points} pts* · Nível ${profile.level} — ${profile.title} (${next})\n` +
      `📍 Posição geral: ${profile.position ? profile.position + 'º' : '—'}\n` +
      `🖼️ Figurinhas: ${profile.stickers} · 📥 Vídeos: ${profile.downloads} · 🎮 Vitórias: ${profile.gamesWon}${tail}`;
  }

  function gamesMenuText(config) {
    const prefix = config.settings.prefix;
    const points = resolvePoints(config.settings);
    const list = GAME_LIST.map(game => `${game.emoji} *${prefix}${game.id}* — ${game.description}`).join('\n');
    const howToAnswer = freeGameAnswers(config)
      ? 'escreva a resposta direto no chat enquanto o jogo estiver ativo'
      : `*${prefix}r sua resposta* — ex.: *${prefix}r b*`;
    return `🎮 *Jogos do ${config.settings.name}*\n\n${list}\n\n` +
      `*Dificuldade:* acrescente _facil_, _medio_ ou _dificil_ — ex.: *${prefix}quiz dificil*\n` +
      `*Como responder:* ${howToAnswer}\n` +
      `*Pontos:* fácil ${points.gameEasy} · médio ${points.gameMedium} · difícil ${points.gameHard} (+ bônus de velocidade)\n\n` +
      `*${prefix}parar* encerra o jogo · *${prefix}rank* mostra o ranking · *${prefix}pontos* mostra seu perfil`;
  }
  async function handleGameCommand(activeSock, jid, rawMsg, { featureName, parsed, config, sender, isGroup, gate }) {
    const prefix = config.settings.prefix;
    const respond = async text => {
      await sendSafe(activeSock, jid, { text }, rawMsg);
      state.messagesHandled += 1;
      notifyState();
    };

    if (featureName === 'rank') {
      const wantsGlobal = /\b(geral|global|todos)\b/i.test(parsed.args || '');
      const scope = isGroup && !wantsGlobal ? 'group' : 'global';
      let groupName = null;
      if (scope === 'group' && typeof activeSock.groupMetadata === 'function') {
        groupName = await activeSock.groupMetadata(jid).then(meta => meta?.subject || null).catch(() => null);
      }
      await respond(rankText(config, { jid, sender, scope, groupName }));
      emitLog('BOT', `Ranking ${scope === 'group' ? 'do grupo' : 'geral'} enviado.`);
      return;
    }
    if (featureName === 'pontos') {
      await respond(profileText(config, sender));
      emitLog('BOT', `Perfil de pontos enviado para ${sender.name}.`);
      return;
    }
    if (featureName === 'jogos') {
      await respond(gamesMenuText(config));
      emitLog('BOT', 'Lista de jogos enviada.');
      return;
    }
    if (featureName === 'parar') {
      const stopped = games.stop(jid);
      clearGameTimer(jid);
      await respond(stopped ? stopped.text : `Não há jogo em andamento aqui. Veja as opções em *${prefix}jogos*.`);
      return;
    }

    const current = games.active(jid);
    if (featureName === 'r') {
      // Resposta de jogo por comando (ex.: !r b) — é assim que se joga no modo "só comandos".
      if (!current) {
        await respond(`Não há jogo em andamento aqui. Comece um em *${prefix}jogos*.`);
        return;
      }
      const guess = (parsed.args || '').trim();
      const outcome = guess ? games.answer(jid, { id: sender.id, name: sender.name }, guess) : null;
      if (!outcome) {
        await respond(guess ? `Essa resposta não vale agora. ${current.answerHelp}.` : `${current.answerHelp}.`);
        return;
      }
      await deliverGameOutcome(activeSock, jid, rawMsg, outcome);
      return;
    }
    if (current) {
      await respond(`🎮 Já tem um jogo de *${current.label}* rolando aqui! ${current.answerHelp}, ou use *${prefix}parar* para encerrar.`);
      return;
    }
    if (!(await gate('game'))) return;
    const started = games.start(jid, featureName, parseDifficulty(parsed.args), { id: sender.id, name: sender.name }, {
      answerCommand: freeGameAnswers(config) ? null : `${prefix}r`,
    });
    if (!started) {
      await respond(gamesMenuText(config));
      return;
    }
    armGameTimer(activeSock, jid, started.token, started.timeoutMs);
    await respond(started.text);
    emitLog('BOT', `Jogo iniciado: ${started.label} (${started.difficultyLabel}).`);
  }
  // ───────── Voz inteligente das figurinhas ─────────
  /**
   * Cria a fala da figurinha: a IA com visão olha a imagem e narra algo divertido.
   * Sem chave, sem cota ou sem internet, cai em frases locais — a figurinha sai sempre.
   */
  async function smartNarration(imgBuffer, { config, sender, hint }) {
    const settings = config.settings;
    if (settings.smartVoice === false) return null;
    const limit = resolveLimits(settings).visionDaily;
    const hasProvider = Boolean(visionDescriber) || hasLlmProvider(settings);
    const unlimited = sender.fromMe || limit <= 0;
    let line = null;
    let source = 'local';
    let notice = null;

    if (hasProvider && (unlimited || store.usage(sender.id, 'vision') < limit)) {
      const describe = visionDescriber || describeImageForVoice;
      const described = await Promise.resolve().then(() => describe({ image: imgBuffer, settings, hint })).catch(() => null);
      if (described?.line) {
        line = described.line;
        source = described.provider || 'ia';
        if (!unlimited && store.consume(sender.id, 'vision') >= limit) {
          notice = `🎙️ *${sender.name}*, essa foi sua última narração inteligente de hoje (${limit}/${limit}). ` +
            `As próximas figurinhas saem com frases prontas; a IA volta em ${resetLabel()}.`;
        }
      }
    } else if (hasProvider && store.flagOnce(sender.id, 'visionLimit')) {
      notice = `🎙️ Limite diário de narração inteligente atingido (${limit}/${limit}). ` +
        `Sua figurinha saiu com uma frase pronta; a IA volta em ${resetLabel()}.`;
    }

    if (!line) line = await localFunLine(imgBuffer, hint).catch(() => null);
    return line ? { line, source, notice } : null;
  }

  async function voiceFromLine(line, config, preset) {
    try {
      const generateTts = ttsGenerator || textToSpeechMp3;
      const mp3 = await generateTts(line, { voicePreset: preset, humanize: config.settings.voiceHumanized !== false });
      return await encodeOggOpusForSoundSticker(mp3, { ext: 'mp3', maxSeconds: 9.9 });
    } catch {
      return null;
    }
  }

  async function sendNarratedImageSticker(activeSock, jid, rawMsg, { mediaTarget, config, sender, hint, caption, stickerMeta }) {
    const imgBuffer = await downloadBoundedMedia(activeSock, mediaTarget, 5 * 1024 * 1024);
    const narration = await smartNarration(imgBuffer, { config, sender, hint });
    let opusResult = narration ? await voiceFromLine(narration.line, config, config.settings.smartVoicePreset || 'fun') : null;
    const narrated = Boolean(opusResult);
    if (!opusResult) {
      // Sem FFmpeg não há som: a figurinha ainda é entregue e o painel registra o motivo.
      opusResult = await makeChimeOgg().catch(error => {
        emitLog('WARN', `Figurinha enviada sem som: ${String(error?.message || 'FFmpeg indisponível.').slice(0, 140)}`);
        return null;
      });
    }

    if (!opusResult) {
      const sticker = await makeSticker(imgBuffer, caption, stickerMeta);
      await sendSafe(activeSock, jid, { sticker, isAnimated: false }, rawMsg);
      emitLog('BOT', 'Figurinha de foto enviada.');
      state.messagesHandled += 1;
      notifyState();
      await rewardMedia(activeSock, jid, rawMsg, sender, 'sticker', config);
      return;
    }

    const animImg = await makeAnimatedCardFromImage(imgBuffer, caption, { ...stickerMeta, soundSha256: opusResult.sha256Base64 });
    await sendNativeSoundSticker(activeSock, jid, { webpBuffer: animImg, opusResult, quoted: rawMsg });
    emitLog('BOT', narrated
      ? `Figurinha narrada (${narration.source}): "${narration.line.slice(0, 60)}"`
      : 'Figurinha com som nativo (a partir da foto) enviada!');
    state.messagesHandled += 1;
    notifyState();
    if (narrated && narration.notice) await sendSafe(activeSock, jid, { text: narration.notice }, rawMsg).catch(() => {});
    await rewardMedia(activeSock, jid, rawMsg, sender, 'soundSticker', config);
    await publishToChannels(activeSock, {
      kind: 'sound_sticker',
      config,
      rawMsg,
      jid,
      sendContent: async targetJid => sendNativeSoundSticker(activeSock, targetJid, { webpBuffer: animImg, opusResult }),
    });
  }

  async function processIncomingMessage(activeSock, rawMsg) {
    const jid = rawMsg?.key?.remoteJid;
    if (!jid || isJidBroadcast(jid) || isJidStatusBroadcast(jid) || isJidNewsletter(jid)) return;
    const msgId = rawMsg.key?.id;
    if (msgId && (sentIds.has(msgId) || processedIds.has(msgId))) return;

    const rawTs = Number(rawMsg.messageTimestamp?.low ?? rawMsg.messageTimestamp ?? 0);
    if (rawTs > 0 && Date.now() / 1000 - rawTs > 180) return;

    const extracted = extractIncomingPayload(rawMsg);
    if (!extracted) return;
    if (extracted.mediaTarget && !rawMsg.key?.fromMe && !sentIds.has(msgId)) {
      recentMediaByJid.set(jid, { ...extracted.mediaTarget, at: Date.now() });
      if (recentMediaByJid.size > 400) {
        const firstKey = recentMediaByJid.keys().next().value;
        if (firstKey) recentMediaByJid.delete(firstKey);
      }
    } else if (extracted.mediaTarget && rawMsg.key?.fromMe && !sentIds.has(msgId) && !extracted.text) {
      recentMediaByJid.set(jid, { ...extracted.mediaTarget, at: Date.now() });
    }
    if (!extracted.text) return;

    const config = await Promise.resolve(getConfig());
    liveIntervals = resolveIntervals(config.settings);
    const pointsConfig = resolvePoints(config.settings);
    liveGamePoints = { easy: pointsConfig.gameEasy, medium: pointsConfig.gameMedium, hard: pointsConfig.gameHard };
    if (config.settings.timezone) liveTimezone = config.settings.timezone;
    await store.ready();

    const sender = senderOf(activeSock, rawMsg, jid);
    const isGroup = /@g\.us$/i.test(jid);
    // IA que aprende com o grupo: observa conversas comuns (só em RAM) e, de tempos em tempos,
    // resume o que o grupo fala. Mensagens de comando não entram.
    liveSettingsForMemory = config.settings;
    if (config.settings.aiGroupLearning !== false && hasLlmProvider(config.settings) && !extracted.text.startsWith(config.settings.prefix)) {
      aiMemory.observe(jid, { name: sender.name, text: extracted.text });
      if (aiMemory.dueForProfile(jid)) {
        const chatName = /@g\.us$/i.test(jid) && typeof activeSock.groupMetadata === 'function'
          ? await activeSock.groupMetadata(jid).then(meta => meta?.subject || null).catch(() => null) : null;
        void aiMemory.maybeSummarize(jid, { chatName });
      }
    }
    const markProcessed = () => {
      if (!msgId || processedIds.has(msgId)) return;
      processedIds.set(msgId, Date.now());
      if (processedIds.size > 2000) {
        const cutoff = Date.now() - 3_600_000;
        for (const [k, at] of processedIds) if (at < cutoff) processedIds.delete(k);
      }
    };

    let parsed = parseCommandText(config.settings.prefix, extracted.text);
    let fromNatural = false;

    // Resposta de jogo sem prefixo: só quando o dono permite (ou fora do modo "só comandos").
    if (!parsed && freeGameAnswers(config) && games.active(jid) && isModuleOn(config, 'games')) {
      const outcome = games.answer(jid, { id: sender.id, name: sender.name }, extracted.text);
      if (outcome) {
        markProcessed();
        await deliverGameOutcome(activeSock, jid, rawMsg, outcome);
        return;
      }
    }
    const aiOn = config.settings.aiEnabled !== false &&
      (!config.modules || config.modules.some(m => m.id !== 'ai' || m.enabled));
    const naturalOn = !isStrict(config) && aiOn && config.settings.aiNaturalLanguage !== false;

    // IA entende linguagem natural quando não há prefixo, sem monopolizar conversas comuns de grupo.
    if (!parsed && naturalOn) {
      const hasImage = extracted.mediaTarget?.kind === 'image';
      const hasVideo = extracted.mediaTarget?.kind === 'video';
      const detected = detectIntent(extracted.text, { hasImage, hasVideo });
      const custom = matchCustomCommand(extracted.text, config.commands || [], config.modules || []);
      const ctx = rawMsg.message?.extendedTextMessage?.contextInfo;
      const ownIds = [activeSock.user?.id, activeSock.user?.lid].filter(Boolean);
      const ownUser = value => Boolean(value) && ownIds.some(id =>
        String(id).split(':')[0].split('@')[0] === String(value).split(':')[0].split('@')[0]);
      const addressed = (ctx?.mentionedJid || []).some(ownUser) || ownUser(ctx?.participant);
      const explicitMediaRequest = (hasImage || hasVideo) && ['f', 'fs', 'fst', 'a'].includes(detected.command) && detected.confidence >= 0.72;
      if (isGroup && !addressed && !explicitMediaRequest) return;

      if (custom && (!detected.command || custom.confidence >= detected.confidence)) {
        parsed = { name: custom.command, args: '', text: `${config.settings.prefix}${custom.command}` };
        fromNatural = true;
        emitLog('AI', `Comando personalizado entendido: ${config.settings.prefix}${custom.command}.`);
      } else if (detected.command && detected.command !== 'ia' && detected.confidence >= 0.62) {
        parsed = { name: detected.command, args: detected.args, text: `${config.settings.prefix}${detected.command}${detected.args ? ' ' + detected.args : ''}` };
        fromNatural = true;
        emitLog('AI', `IA entendeu "${extracted.text.slice(0, 40)}" → ${config.settings.prefix}${detected.command} (${Math.round(detected.confidence * 100)}%)`);
      } else if (extracted.text.trim().length >= 3) {
        markProcessed();
        // Conversa natural respeita o intervalo em silêncio (sem aviso a cada mensagem).
        if (!checkCooldown(sender, 'ai').ok) return;
        emitLog('CMD', extracted.text.slice(0, 60));
        try {
          const answer = await askAssistant({ question: extracted.text, config, sender, jid, context: { hasImage, hasVideo }, explicit: false });
          if (answer.route) {
            const ai = answer.route;
            parsed = { name: ai.command, args: ai.args, text: `${config.settings.prefix}${ai.command}${ai.args ? ' ' + ai.args : ''}` };
            fromNatural = true;
            emitLog('AI', `IA acionou ${config.settings.prefix}${ai.command}.`);
          } else {
            if (!answer.text) return; // limite diário já avisado hoje: não repete a cada mensagem
            await sendSafe(activeSock, jid, { text: answer.text }, rawMsg);
            state.messagesHandled += 1;
            emitLog('BOT', `IA respondeu (${answer.ai.intent}${answer.ai.provider ? ' · ' + answer.ai.provider : ''}).`);
            notifyState();
            return;
          }
        } catch (error) {
          emitLog('WARN', String(error?.message || 'IA indisponível.').slice(0, 160));
          return;
        }
      }
    }

    if (!parsed) return;
    // Modo "só comandos": texto com prefixo que não é um comando ativo da lista — "!!!", "! oi",
    // comando de outro bot, comando pausado — é ignorado em silêncio, sem resposta automática.
    if (isStrict(config) && !fromNatural) {
      const afterPrefix = extracted.text.trim().slice(config.settings.prefix.length);
      const wellFormed = !/^\s/.test(afterPrefix) && /^[a-z0-9][a-z0-9_-]{0,23}$/.test(parsed.name);
      if (!wellFormed || !isRecognizedCommand(config, parsed.name)) return;
    }
    markProcessed();
    emitLog('CMD', `${config.settings.prefix}${parsed.name}${parsed.args ? ' ' + parsed.args.slice(0, 40) : ''}`);

    // Por padrão a figurinha sai limpa, sem texto escrito por cima (ajustável no painel).
    const overlayOn = config.settings.stickerTextOverlay === true;
    const stickerMeta = { packName: config.settings.name, author: config.settings.author };
    const requestedCaption = fromNatural ? stickerCaptionFromRequest(extracted.text) : parsed.args;
    const stickerCaption = overlayOn ? requestedCaption : '';
    const featureName = resolveFeatureName(parsed.name);
    let featureModule = FEATURE_MODULES[parsed.name] || null;
    // Um comando personalizado com o mesmo nome de um atalho continua sendo do dono.
    const sameName = (config.commands || []).find(item => item.name === parsed.name);
    if (featureModule && sameName && sameName.module !== featureModule) featureModule = null;

    const gate = async kind => {
      const result = checkCooldown(sender, kind);
      if (result.ok) return true;
      if (result.warn) {
        await sendSafe(activeSock, jid, {
          text: `⏳ *Calma aí, ${sender.name}!* Aguarde *${result.wait}s* para ${COOLDOWN_LABELS[kind] || 'usar esse comando de novo'}.`,
        }, rawMsg).catch(() => {});
      }
      return false;
    };
    const working = async mode => {
      if (typeof activeSock.sendPresenceUpdate !== 'function') return;
      try { await activeSock.sendPresenceUpdate(mode, jid); } catch {}
    };

    try {
      if (featureModule) {
        if (!isCommandActive(config, parsed.name, featureModule)) {
          const disabledText = reply(config, parsed.text);
          if (disabledText) await sendSafe(activeSock, jid, { text: disabledText }, rawMsg);
          return;
        }

        if (featureModule === 'games') {
          await handleGameCommand(activeSock, jid, rawMsg, { featureName, parsed, config, sender, isGroup, gate });
          return;
        }

        if (featureName === 'ia') {
          const question = (parsed.args || '').trim();
          if (question.length < 2) {
            await sendSafe(activeSock, jid, {
              text: `Escreva sua pergunta depois do comando.\nEx.: *${config.settings.prefix}ia o que é energia solar?*`,
            }, rawMsg);
            return;
          }
          if (!(await gate('ai'))) return;
          if (await handleMemoryCommand(activeSock, jid, rawMsg, { question, config, sender, isGroup })) return;
          await working('composing');
          const answer = await askAssistant({
            question,
            config,
            sender,
            jid,
            context: {
              hasImage: extracted.mediaTarget?.kind === 'image',
              hasVideo: extracted.mediaTarget?.kind === 'video',
            },
            explicit: true,
          });
          const topics = topicByJid.get(jid) || [];
          topics.push(question.slice(0, 60));
          topicByJid.set(jid, topics.slice(-4));
          await sendSafe(activeSock, jid, { text: answer.text }, rawMsg);
          state.messagesHandled += 1;
          emitLog('BOT', `IA respondeu (${answer.ai.intent}${answer.ai.provider ? ' · ' + answer.ai.provider : ''}).`);
          notifyState();
          return;
        }

        if (featureName === 'p') {
          if (!parsed.args || parsed.args.length < 2) {
            await sendSafe(activeSock, jid, {
              text: `Diga o que pesquisar.\nEx.: *${config.settings.prefix}p melhor celular custo benefício*`,
            }, rawMsg);
            return;
          }
          if (!(await gate('search'))) return;
          await working('composing');
          const query = buildResearchQuery(parsed.args, topicByJid.get(jid) || []);
          const useAi = config.settings.aiEnabled !== false && config.settings.aiAutoSearch !== false;

          let answer = null;
          if (useAi) {
            try {
              const results = await searchWebResults(query, { braveKey: config.settings.braveKey });
              answer = summarizeForWhatsApp(results, query);
            } catch {}
          }
          if (!answer) {
            answer = await searchWeb(query, { braveKey: config.settings.braveKey || process.env.BRAVE_SEARCH_API_KEY });
          }

          const topics = topicByJid.get(jid) || [];
          topics.push(query.slice(0, 60));
          topicByJid.set(jid, topics.slice(-4));

          await sendSafe(activeSock, jid, { text: answer }, rawMsg);
          state.messagesHandled += 1;
          emitLog('BOT', `Pesquisa IA enviada (${query.slice(0, 32)})`);
          notifyState();
          return;
        }

        if (featureName === 'b') {
          if (!parsed.args) {
            await sendSafe(activeSock, jid, {
              text:
                `📥 *Download de vídeo*\n\n` +
                `Envie o link de *Instagram Reels*, *TikTok* ou *YouTube/Shorts*:\n` +
                `${config.settings.prefix}b https://www.instagram.com/reel/...\n` +
                `${config.settings.prefix}b https://www.tiktok.com/@user/video/...\n` +
                `${config.settings.prefix}b https://youtube.com/shorts/...\n\n` +
                `Também aceita link direto terminado em .mp4`,
            }, rawMsg);
            return;
          }
          if (!(await gate('download'))) return;
          const link = parsed.args.split(/\s/)[0];
          const platform = detectPlatform(link);
          await sendSafe(activeSock, jid, {
            text: platform
              ? `⏳ Baixando vídeo do *${platform.label}*… aguarde alguns segundos.`
              : '⏳ Baixando vídeo…',
          }, rawMsg);
          const clip = await downloadVideo(link, {
            prefix: config.settings.prefix,
            cookiesFile: config.settings.cookiesFile || process.env.YT_DLP_COOKIES,
          });
          const caption = clip.title
            ? `📥 *${clip.title}*\n_${clip.platform} · ${config.settings.name} por ${config.settings.author}_`
            : `📥 Vídeo de ${clip.platform} · ${config.settings.name} por ${config.settings.author}`;
          await sendSafe(activeSock, jid, {
            video: clip.buffer,
            mimetype: clip.ext === 'webm' ? 'video/webm' : 'video/mp4',
            caption,
          }, rawMsg);
          state.messagesHandled += 1;
          emitLog('BOT', `Vídeo ${clip.platform} enviado (${Math.round(clip.size / 1024)} KB)`);
          notifyState();
          await rewardMedia(activeSock, jid, rawMsg, sender, 'download', config);
          await publishToChannels(activeSock, {
            kind: 'video',
            config,
            rawMsg,
            jid,
            sendContent: async targetJid =>
              activeSock.sendMessage(targetJid, {
                video: clip.buffer,
                mimetype: clip.ext === 'webm' ? 'video/webm' : 'video/mp4',
                caption,
              }),
          });
          return;
        }

        const cachedMedia = recentMediaByJid.get(jid);
        const mediaWindowMs = liveIntervals.mediaWindow * 1000;
        const mediaTarget = extracted.mediaTarget || (cachedMedia && Date.now() - cachedMedia.at < mediaWindowMs ? cachedMedia : null);

        if (featureName === 'f') {
          if (mediaTarget?.kind !== 'image') {
            await sendSafe(activeSock, jid, {
              text: `Envie ou encaminhe uma foto com a legenda *${config.settings.prefix}f*, ou responda a uma foto da conversa.`,
            }, rawMsg);
            return;
          }
          if (!(await gate('sticker'))) return;
          const imgBuffer = await downloadBoundedMedia(activeSock, mediaTarget, 5 * 1024 * 1024);
          const sticker = await makeSticker(imgBuffer, stickerCaption, stickerMeta);
          await sendSafe(activeSock, jid, { sticker, isAnimated: false }, rawMsg);
          state.messagesHandled += 1;
          emitLog('BOT', 'Figurinha com autoria enviada.');
          notifyState();
          await rewardMedia(activeSock, jid, rawMsg, sender, 'sticker', config);
          await publishToChannels(activeSock, {
            kind: 'sticker',
            config,
            rawMsg,
            jid,
            sendContent: async targetJid => activeSock.sendMessage(targetJid, { sticker, isAnimated: false }),
          });
          return;
        }

        if (featureName === 'fs') {
          if (mediaTarget?.kind === 'video') {
            const declaredSec = Number(mediaTarget.media?.seconds || 0);
            // Corte automático: qualquer duração é aceita. Sem pedido, entram os primeiros 10s;
            // "!fs 0:20" começa em 20s e "!fs 5-12" usa de 5s a 12s.
            const range = fromNatural ? null : parseClipRange(parsed.args, 10);
            const clipStart = range ? range.start : 0;
            const clipSeconds = range ? range.seconds : 10;
            if (declaredSec > 0 && clipStart > Math.max(0, declaredSec - 1)) {
              await sendSafe(activeSock, jid, {
                text: `Esse vídeo tem ${formatClock(declaredSec)}. Escolha um início antes disso — ex.: *${config.settings.prefix}fs ${formatClock(Math.max(0, declaredSec - 10))}*.`,
              }, rawMsg);
              return;
            }
            if (!(await gate('soundSticker'))) return;
            await working('recording');
            const original = await downloadBoundedMedia(activeSock, mediaTarget, FS_VIDEO_MAX_BYTES);
            // Vídeo pesado ou trecho escolhido: recorta um clipe curto antes de montar a figurinha.
            // Vídeo leve sem pedido de trecho segue direto: a própria conversão já usa só os 10s iniciais.
            const needsTrim = Boolean(range) || original.length > DIRECT_VIDEO_BYTES;
            const videoBuffer = needsTrim
              ? await trimVideoClip(original, { start: clipStart, seconds: clipSeconds })
              : original;
            const opusResult = await encodeOggOpusForSoundSticker(videoBuffer, {
              ext: 'mp4',
              maxSeconds: Math.min(9.9, clipSeconds),
              allowMissingAudio: true,
            });
            const animated = await makeAnimatedSticker(
              videoBuffer,
              { ...stickerMeta, soundSha256: opusResult?.sha256Base64 },
              { maxSeconds: clipSeconds, allowSoundLimit: true }
            );
            const autoCut = !range && (declaredSec > 10.5 || original.length > DIRECT_VIDEO_BYTES);
            const cutNote = range
              ? ` · trecho ${formatClock(clipStart)}–${formatClock(clipStart + clipSeconds)}`
              : autoCut ? ` · vídeo${declaredSec ? ' de ' + formatClock(declaredSec) : ' longo'} cortado nos primeiros 10s` : '';
            if (opusResult) {
              await sendNativeSoundSticker(activeSock, jid, { webpBuffer: animated, opusResult, quoted: rawMsg });
              emitLog('BOT', `Figurinha com som nativo (${opusResult.seconds}s) enviada!${cutNote}`);
            } else {
              await sendSafe(activeSock, jid, { sticker: animated, isAnimated: true }, rawMsg);
              await sendSafe(activeSock, jid, {
                text: 'Figurinha animada criada! (Esse vídeo estava sem áudio para embutir.)',
              }, rawMsg);
              emitLog('BOT', `Figurinha animada enviada (vídeo sem faixa de áudio)${cutNote}.`);
            }
            state.messagesHandled += 1;
            notifyState();
            // Explica o corte uma vez por dia para cada pessoa, sem repetir a cada figurinha.
            if (autoCut && store.flagOnce(sender.id, 'trimTip')) {
              await sendSafe(activeSock, jid, {
                text: `✂️ ${declaredSec > 10.5 ? `Seu vídeo tinha ${formatClock(declaredSec)}: usei` : 'Vídeo longo: usei'} os *primeiros 10s*.\n` +
                  `Para escolher o trecho: *${config.settings.prefix}fs 0:20* (começa em 20s) ou *${config.settings.prefix}fs 5-12* (de 5s a 12s).`,
              }, rawMsg).catch(() => {});
            }
            await rewardMedia(activeSock, jid, rawMsg, sender, opusResult ? 'soundSticker' : 'animated', config);
            await publishToChannels(activeSock, {
              kind: opusResult ? 'sound_sticker' : 'sticker',
              config,
              rawMsg,
              jid,
              sendContent: async targetJid => {
                if (opusResult) {
                  return sendNativeSoundSticker(activeSock, targetJid, { webpBuffer: animated, opusResult });
                }
                return activeSock.sendMessage(targetJid, { sticker: animated, isAnimated: true });
              },
            });
            return;
          }
          if (mediaTarget?.kind === 'image') {
            if (!(await gate('soundSticker'))) return;
            await working('recording');
            // A IA olha a foto e narra algo divertido; o texto digitado vira só o tema da fala.
            await sendNarratedImageSticker(activeSock, jid, rawMsg, {
              mediaTarget, config, sender, hint: parsed.args, caption: stickerCaption, stickerMeta,
            });
            return;
          }
          await sendSafe(activeSock, jid, {
            text: `Encaminhe ou envie um *vídeo* (qualquer duração — eu corto os primeiros 10s sozinho) ou uma *foto* e mande *${config.settings.prefix}fs* (na legenda, respondendo à mídia ou logo depois).\n\n` +
              `Vídeo longo? Escolha o trecho: *${config.settings.prefix}fs 0:20* (começa em 20s) ou *${config.settings.prefix}fs 5-12*.\n` +
              `Com foto, eu olho a imagem e narro uma fala divertida sozinho. Para escolher a fala, use: *${config.settings.prefix}fst seu texto*`,
          }, rawMsg);
          return;
        }

        if (featureName === 'fsa') {
          if (mediaTarget?.kind !== 'image') {
            await sendSafe(activeSock, jid, {
              text: `🎲 *${config.settings.prefix}fsa* = figurinha com um *áudio de meme aleatório*.\n\nEnvie, encaminhe ou responda a uma *foto* com *${config.settings.prefix}fsa* e eu sorteio um som do Myinstants para ela.`,
            }, rawMsg);
            return;
          }
          if (!(await gate('soundSticker'))) return;
          await working('recording');
          const imgBuffer = await downloadBoundedMedia(activeSock, mediaTarget, 5 * 1024 * 1024);
          const meme = await memes.randomAudio(jid);
          const opusResult = await encodeOggOpusForSoundSticker(meme.mp3, { ext: 'mp3', maxSeconds: 9.9 });
          if (!opusResult) throw new Error('Não consegui converter o áudio do meme. Confira o FFmpeg no PC.');
          const animImg = await makeAnimatedCardFromImage(imgBuffer, stickerCaption, { ...stickerMeta, soundSha256: opusResult.sha256Base64 });
          await sendNativeSoundSticker(activeSock, jid, { webpBuffer: animImg, opusResult, quoted: rawMsg });
          const pool = meme.source === 'fallback' ? 'lista reserva' : `${meme.total} sons do Myinstants`;
          await sendSafe(activeSock, jid, {
            text: `🎲 *Áudio aleatório:* ${meme.title} (${opusResult.seconds}s)\n_Sorteado entre ${pool}. Não gostou? Mande ${config.settings.prefix}fsa de novo para outro som._`,
          }, rawMsg).catch(() => {});
          state.messagesHandled += 1;
          emitLog('BOT', `Figurinha com áudio aleatório enviada: ${meme.title} (${meme.file}).`);
          notifyState();
          await rewardMedia(activeSock, jid, rawMsg, sender, 'soundSticker', config);
          await publishToChannels(activeSock, {
            kind: 'sound_sticker',
            config,
            rawMsg,
            jid,
            sendContent: async targetJid => sendNativeSoundSticker(activeSock, targetJid, { webpBuffer: animImg, opusResult }),
          });
          return;
        }
        if (featureName === 'fst') {
          const explicitMedia = extracted.mediaTarget;
          if (!parsed.args) {
            if (explicitMedia?.kind === 'image') {
              if (!(await gate('soundSticker'))) return;
              await working('recording');
              await sendNarratedImageSticker(activeSock, jid, rawMsg, {
                mediaTarget: explicitMedia, config, sender, hint: '', caption: '', stickerMeta,
              });
              return;
            }
            await sendSafe(activeSock, jid, {
              text: `Escreva o texto na frente do comando!\nExemplo: *${config.settings.prefix}fst Bom dia galera!*\n\n` +
                `Dica: envie uma foto com *${config.settings.prefix}fst* (sem texto) e eu crio a fala olhando a imagem.`,
            }, rawMsg);
            return;
          }
          if (!(await gate('soundSticker'))) return;
          await working('recording');
          const generateTts = ttsGenerator || textToSpeechMp3;
          const spokenMp3 = await generateTts(parsed.args, {
            voicePreset: config.settings.voicePreset || 'natural',
            humanize: config.settings.voiceHumanized !== false,
          });
          const opusResult = await encodeOggOpusForSoundSticker(spokenMp3, { ext: 'mp3', maxSeconds: 9.9 });
          if (!opusResult) {
            throw new Error('Não foi possível converter a voz para Ogg Opus. Confira o FFmpeg no PC.');
          }
          const soundMeta = { ...stickerMeta, soundSha256: opusResult.sha256Base64 };
          const writtenText = overlayOn ? parsed.args : '';
          let stickerBuf;
          if (explicitMedia?.kind === 'image') {
            const imgBuffer = await downloadBoundedMedia(activeSock, explicitMedia, 5 * 1024 * 1024);
            stickerBuf = await makeAnimatedCardFromImage(imgBuffer, writtenText, soundMeta);
          } else if (explicitMedia?.kind === 'video') {
            const videoBuffer = await downloadBoundedMedia(activeSock, explicitMedia, 15 * 1024 * 1024);
            stickerBuf = await makeAnimatedSticker(videoBuffer, soundMeta, { maxSeconds: 10, allowSoundLimit: true });
          } else if (overlayOn) {
            stickerBuf = await makeAnimatedTextSticker(parsed.args, soundMeta);
          } else {
            // Sem texto escrito: um equalizador animado representa a voz.
            stickerBuf = await makeVoiceCardSticker(soundMeta, { seed: parsed.args });
          }
          await sendNativeSoundSticker(activeSock, jid, { webpBuffer: stickerBuf, opusResult, quoted: rawMsg });
          state.messagesHandled += 1;
          emitLog('BOT', `Figurinha com voz humanizada ("${parsed.args.slice(0, 26)}") enviada!`);
          notifyState();
          await rewardMedia(activeSock, jid, rawMsg, sender, 'soundSticker', config);
          await publishToChannels(activeSock, {
            kind: 'sound_sticker',
            config,
            rawMsg,
            jid,
            sendContent: async targetJid =>
              sendNativeSoundSticker(activeSock, targetJid, { webpBuffer: stickerBuf, opusResult }),
          });
          return;
        }

        if (featureName === 'a') {
          if (mediaTarget?.kind !== 'video') {
            await sendSafe(activeSock, jid, {
              text: `Envie ou encaminhe um vídeo MP4 curto (até 10s / 15 MB) com *${config.settings.prefix}a* ou responda a um vídeo da conversa.`,
            }, rawMsg);
            return;
          }
          if (!(await gate('soundSticker'))) return;
          const videoBuffer = await downloadBoundedMedia(activeSock, mediaTarget, 15 * 1024 * 1024);
          const animated = await makeAnimatedSticker(videoBuffer, stickerMeta, { maxSeconds: 10 });
          await sendSafe(activeSock, jid, { sticker: animated, isAnimated: true }, rawMsg);
          const extractedAudio = await extractVideoAudio(videoBuffer, { maxSeconds: 10 }).catch(() => null);
          if (extractedAudio) {
            await sendSafe(activeSock, jid, { audio: extractedAudio, mimetype: 'audio/mpeg', ptt: false }, rawMsg);
          }
          state.messagesHandled += 1;
          emitLog('BOT', extractedAudio ? 'Figurinha animada + som do vídeo enviados.' : 'Figurinha animada enviada.');
          notifyState();
          await rewardMedia(activeSock, jid, rawMsg, sender, 'animated', config);
          await publishToChannels(activeSock, {
            kind: 'sticker',
            config,
            rawMsg,
            jid,
            sendContent: async targetJid => activeSock.sendMessage(targetJid, { sticker: animated, isAnimated: true }),
          });
          return;
        }
      }

      const textReply = reply(config, parsed.text);
      if (textReply) {
        await sendSafe(activeSock, jid, { text: textReply }, rawMsg);
        state.messagesHandled += 1;
        emitLog('BOT', `Resposta enviada para ${config.settings.prefix}${parsed.name}.`);
        notifyState();
      }
    } catch (error) {
      const friendly = String(error?.message || 'Não consegui concluir esse comando agora.').slice(0, 800);
      emitLog('WARN', friendly);
      notifyState();
      await sendSafe(activeSock, jid, { text: friendly }, rawMsg).catch(() => {});
    }
  }
  function validatePairingPhone(phoneInput) {
    const digits = String(phoneInput || '').replace(/\D/g, '');
    if (!/^\d{10,15}$/.test(digits)) {
      throw new Error('Informe o número com DDI + DDD + telefone (ex.: 5511999999999).');
    }
    return digits;
  }

  async function issuePairingCode(phone, activeSock, automatic = false) {
    if (sock !== activeSock || state.status === 'connected') return snapshot();
    if (!activeSock?.requestPairingCode) {
      throw new Error('Código de pareamento indisponível nesta conexão. Use o QR Code.');
    }
    if (state.pairingCode && state.pairingPhone === phone) return snapshot();
    if (pairingPromise) return pairingPromise;
    if (automatic && pairRequestedForSocket) return snapshot();

    pairRequestedForSocket = true;
    state.pairingPhone = phone;
    state.pairingError = null;
    notifyState();
    pairingPromise = (async () => {
      try {
        const raw = await activeSock.requestPairingCode(phone);
        if (sock !== activeSock || state.status === 'connected') return snapshot();
        const code = String(raw || '').replace(/[^a-z0-9]/gi, '').toUpperCase();
        if (code.length !== 8) throw new Error('O WhatsApp não retornou um código válido. Tente novamente ou escaneie o QR.');
        state.pairingCode = `${code.slice(0, 4)}-${code.slice(4)}`;
        state.pairingError = null;
        emitLog('INFO', 'Código de pareamento gerado para o número configurado. Digite-o no celular.');
        notifyState();
        return snapshot();
      } catch (error) {
        if (sock === activeSock) {
          state.pairingCode = null;
          state.pairingError = String(error?.message || 'O código não pôde ser gerado.').slice(0, 180);
          emitLog('WARN', 'Código indisponível. O QR Code continua disponível.');
          notifyState();
        }
        if (!automatic) throw error;
        return snapshot();
      } finally {
        pairingPromise = null;
      }
    })();
    return pairingPromise;
  }

  async function startSocket() {
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    pairRequestedForSocket = false;
    pairingPromise = null;
    await mkdir(authDir, { recursive: true, mode: 0o700 });
    if (!desiredPhone) {
      const current = await Promise.resolve(getConfig()).catch(() => null);
      const savedPhone = String(current?.settings?.pairingPhone || '').replace(/\D/g, '');
      if (/^\d{10,15}$/.test(savedPhone)) desiredPhone = savedPhone;
    }
    state.pairingPhone = desiredPhone || null;
    state.pairingCode = null;
    state.pairingError = null;
    state.status = 'connecting';
    state.lastError = null;
    notifyState();

    const { state: authState, saveCreds } = await useMultiFileAuthState(authDir);
    const versionInfo = socketFactory
      ? { version: [2, 3000, 0] }
      : await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));

    const activeSock = socketFactory
      ? await socketFactory({ auth: authState, saveCreds })
      : makeWASocket({
          auth: authState,
          version: versionInfo.version,
          logger: silentLogger,
          browser: Browsers.windows('Desktop'),
          syncFullHistory: false,
          markOnlineOnConnect: false,
          generateHighQualityLinkPreview: false,
        });

    sock = activeSock;
    activeSock.ev.on('creds.update', saveCreds);

    activeSock.ev.on('connection.update', async update => {
      if (sock !== activeSock) return;
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        const dataUrl = await QRCode.toDataURL(qr, {
          width: 320,
          margin: 2,
          color: { dark: '#101511', light: '#f4faef' },
        });
        reconnectAttempts = 0;
        state.status = 'qr';
        state.qr = qr;
        state.qrDataUrl = dataUrl;
        state.qrUpdatedAt = new Date().toISOString();
        state.lastError = null;
        emitLog('INFO', 'QR Code gerado. Escaneie no WhatsApp → Aparelhos conectados.');
        if (onQr) {
          try { onQr(qr, dataUrl); } catch {}
        }
        notifyState();
        if (desiredPhone && !pairRequestedForSocket) {
          void issuePairingCode(desiredPhone, activeSock, true);
        }
      }

      if (connection === 'open') {
        reconnectAttempts = 0;
        state.status = 'connected';
        state.qr = null;
        state.qrDataUrl = null;
        state.pairingCode = null;
        state.pairingError = null;
        state.phone = formatPhoneFromJid(activeSock.user?.id);
        state.userName = activeSock.user?.name || null;
        state.connectedAt = new Date().toISOString();
        state.lastError = null;
        emitLog('OK', `WhatsApp conectado${state.phone ? ' (' + state.phone + ')' : ''}!`);
        notifyState();
      }

      if (connection === 'close') {
        const statusCode = Number(lastDisconnect?.error?.output?.statusCode || lastDisconnect?.error?.statusCode || 0);
        const loggedOut = statusCode === DisconnectReason.loggedOut || statusCode === 401;
        sock = null;
        state.qr = null;
        state.qrDataUrl = null;
        state.pairingCode = null;
        state.pairingError = null;
        pairRequestedForSocket = false;

        if (manualStop) {
          state.status = 'disconnected';
          emitLog('INFO', 'Sessão WhatsApp desconectada.');
          notifyState();
          return;
        }

        if (loggedOut) {
          await rm(authDir, { recursive: true, force: true }).catch(() => {});
          state.status = 'disconnected';
          state.phone = null;
          state.userName = null;
          state.connectedAt = null;
          state.lastError = 'O aparelho foi desconectado no celular. Clique em Gerar QR Code para conectar novamente.';
          emitLog('WARN', 'Sessão encerrada pelo celular. Gere um novo QR Code quando quiser reconectar.');
          notifyState();
          return;
        }

        state.status = 'connecting';
        emitLog('INFO', 'Conexão oscilou; reconectando automaticamente ao WhatsApp Web...');
        notifyState();
        reconnectAttempts += 1;
        // Espera progressiva (2,5s → 5s → 10s … até 60s) em vez de martelar o WhatsApp a cada 2,5s.
        const backoff = Math.min(60_000, 2500 * 2 ** Math.min(6, reconnectAttempts - 1)) + Math.floor(Math.random() * 800);
        reconnectTimer = setTimeout(() => {
          if (!manualStop) void connect().catch(() => {});
        }, backoff);
        if (reconnectTimer.unref) reconnectTimer.unref();
      }
    });

    activeSock.ev.on('messages.upsert', async upsert => {
      if (sock !== activeSock) return;
      if (upsert.type && upsert.type !== 'notify') return;
      await Promise.all((upsert.messages || []).map(message =>
        enqueueMessage(message?.key?.remoteJid || 'desconhecido', () => processIncomingMessage(activeSock, message))));
    });

    return snapshot();
  }

  async function connect(phoneInput) {
    if (phoneInput !== undefined && String(phoneInput).trim()) {
      const nextPhone = validatePairingPhone(phoneInput);
      if (desiredPhone !== nextPhone) {
        state.pairingCode = null;
        pairRequestedForSocket = false;
      }
      desiredPhone = nextPhone;
      state.pairingPhone = desiredPhone;
      state.pairingError = null;
      notifyState();
    }
    manualStop = false;
    if (sock && (state.status === 'connected' || state.status === 'qr' || state.status === 'connecting')) {
      if (desiredPhone && state.status === 'qr' && !state.pairingCode) {
        return issuePairingCode(desiredPhone, sock, false);
      }
      return snapshot();
    }
    if (!connectPromise) {
      connectPromise = startSocket().finally(() => { connectPromise = null; });
    }
    return connectPromise;
  }

  async function requestPairing(phoneInput) {
    const digits = validatePairingPhone(phoneInput);
    if (desiredPhone !== digits) {
      state.pairingCode = null;
      pairRequestedForSocket = false;
    }
    desiredPhone = digits;
    state.pairingPhone = digits;
    if (!sock) await connect();
    for (let attempt = 0; attempt < 25 && state.status === 'connecting'; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 180));
    }
    if (state.status === 'connected') {
      throw new Error('O WhatsApp já está conectado.');
    }
    if (!sock || state.status !== 'qr') throw new Error('Aguarde o QR Code aparecer e tente gerar o código novamente.');
    if (state.pairingCode && state.pairingPhone === digits) {
      state.pairingCode = null; // botão manual permite renovar um código expirado
      pairRequestedForSocket = false;
    }
    return issuePairingCode(digits, sock, false);
  }

  async function getGroups() {
    if (!sock || state.status !== 'connected' || typeof sock.groupFetchAllParticipating !== 'function') return [];
    const all = await sock.groupFetchAllParticipating();
    return Object.entries(all || {})
      .filter(([jid]) => /@g\.us$/i.test(jid))
      .map(([id, meta]) => ({ id, subject: String(meta?.subject || id).slice(0, 100) }))
      .sort((a, b) => a.subject.localeCompare(b.subject, 'pt-BR'))
      .slice(0, 500);
  }

  async function disconnect() {
    manualStop = true;
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    const active = sock;
    sock = null;
    if (active) {
      try { active.end(undefined); } catch {}
    }
    state.status = 'disconnected';
    state.qr = null;
    state.qrDataUrl = null;
    state.pairingCode = null;
    state.pairingError = null;
    pairRequestedForSocket = false;
    emitLog('INFO', 'Conexão pausada (sessão mantida no PC).');
    notifyState();
    return snapshot();
  }

  async function resetSession(phoneInput) {
    if (phoneInput !== undefined && String(phoneInput).trim()) {
      desiredPhone = validatePairingPhone(phoneInput);
      state.pairingPhone = desiredPhone;
    }
    manualStop = true;
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    const active = sock;
    sock = null;
    if (active) {
      try { await active.logout().catch(() => {}); } catch {}
      try { active.end(undefined); } catch {}
    }
    await rm(authDir, { recursive: true, force: true }).catch(() => {});
    state.status = 'disconnected';
    state.qr = null;
    state.qrDataUrl = null;
    state.pairingCode = null;
    state.pairingError = null;
    pairRequestedForSocket = false;
    state.phone = null;
    state.userName = null;
    state.connectedAt = null;
    state.lastError = null;
    emitLog('INFO', 'Sessão antiga apagada. Gerando novo QR Code...');
    notifyState();
    return connect();
  }

  return {
    connect,
    requestPairing,
    getGroups,
    disconnect,
    resetSession,
    getState: snapshot,
    getStore: () => store,
    getMemes: () => memes,
    getAiMemory: () => aiMemory,
  };
}
