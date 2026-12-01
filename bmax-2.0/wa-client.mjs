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
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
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
  extractVideoFrame,
} from './media.mjs';
import { downloadVideo, isPlatformUrl, detectPlatform } from './download.mjs';
import { installSoundStickerCodec, buildSoundStickerEnvelope } from './sound-sticker.mjs';
import { runAiAssistant, detectIntent, summarizeForWhatsApp, buildResearchQuery, matchCustomCommand, stickerCaptionFromRequest } from './ai.mjs';
import { forwardToChannels } from './channel.mjs';
import { createDataStore, formatDuration } from './store.mjs';
import { createGameEngine, parseDifficulty, GAME_LIST } from './games.mjs';
import { describeImageForVoice, localFunLine, hasLlmProvider, hasVisionProvider, askLlm, planImageReply, chatSystemPrompt, tidyChatReply } from './llm.mjs';
import { createMemeMatcher } from './matcher.mjs';
import { detectImageRequest, findImage } from './images.mjs';
import { createTasteMemory } from './taste.mjs';
import { createSoundMenu, parseMenuCommand } from './sound-menu.mjs';
import { createGroupGreeter, buildUpdateNotice, buildWelcomeImage } from './greeter.mjs';
import { stickerTimings } from './media.mjs';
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
  fsw: { module: 'multimedia', aliases: ['fsw', 'somde', 'memede'] },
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
  memeMatcher: injectedMatcher,
  taste: injectedTaste,
  greeter: injectedGreeter,
  // Mensagens de grupo (boas-vindas, aviso de atualização). `null` desliga tudo (testes).
  groupAnnouncements = true,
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
  const memeMatcher = injectedMatcher || createMemeMatcher();
  const memeRecent = new Map();
  const taste = injectedTaste || createTasteMemory({ dir: dataDir || null });
  const soundMenu = createSoundMenu();
  const greeter = injectedGreeter || createGroupGreeter();
  const stickerSounds = new Map(); // id da figurinha enviada → { file, mood } (para 👍/👎 respondendo a ela)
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

  /** Aviso de atualização: depois que a conexão abre, manda nos grupos (e para o dono) que o bot foi atualizado. */
  async function announceUpdateIfPending(activeSock) {
    if (!groupAnnouncements || announcedUpdate) return;
    announcedUpdate = true;
    const pending = await readUpdateNotice();
    if (!pending) return;
    try {
      const config = await Promise.resolve(getConfig());
      const on = isModuleOn(config, 'core') && (config.commands || []).some(c => c.name === 'avisodeatualizacao' && c.enabled);
      if (!on) { await clearUpdateNotice(); return; }
      const text = buildUpdateNotice({ fromVersion: pending.fromVersion, toVersion: pending.toVersion, notes: pending.notes, files: pending.files, botName: config.settings.name, prefix: config.settings.prefix });
      const targets = [];
      if (typeof activeSock.groupFetchAllParticipating === 'function') {
        const all = await activeSock.groupFetchAllParticipating().catch(() => ({}));
        for (const jid of Object.keys(all || {})) if (/@g\.us$/i.test(jid)) targets.push(jid);
      }
      const own = normalizeUserId(activeSock.user?.id);
      let sent = 0;
      for (const jid of targets.slice(0, 50)) { try { await activeSock.sendMessage(jid, { text }); sent += 1; } catch {} }
      if (own) { try { await activeSock.sendMessage(own, { text: text + '\n\n_(Enviado para ' + sent + ' grupo(s).)_' }); } catch {} }
      emitLog('OK', `Aviso de atualização v${pending.toVersion} enviado para ${sent} grupo(s).`);
      state.messagesHandled += sent;
      notifyState();
    } catch (error) {
      emitLog('WARN', 'Não consegui avisar os grupos sobre a atualização: ' + String(error?.message || error).slice(0, 100));
    } finally {
      await clearUpdateNotice();
    }
  }

  /** Entrada de participantes: saúda quem chega (uma vez por pessoa, com limite de ritmo). */
  async function handleParticipants(activeSock, event) {
    if (!groupAnnouncements || !event?.id || event.action !== 'add' || /@g\.us$/i.test(event.id) === false) return;
    const config = await Promise.resolve(getConfig());
    const ownIds = [activeSock.user?.id, activeSock.user?.lid].filter(Boolean);
    const sameUser = (a, b) => String(a).split('@')[0].split(':')[0] === String(b).split('@')[0].split(':')[0];
    const groupName = typeof activeSock.groupMetadata === 'function'
      ? await activeSock.groupMetadata(event.id).then(meta => String(meta?.subject || '').slice(0, 40) || null).catch(() => null) : null;

    for (const jid of event.participants || []) {
      try {
        // O próprio bot foi adicionado: apresentação em vez de boas-vindas.
        if (ownIds.some(id => sameUser(id, jid))) {
          await activeSock.sendMessage(event.id, { text: greeter.botJoined({ chatId: event.id, config, groupName }) });
          emitLog('BOT', `Apresentação enviada ao entrar no grupo${groupName ? ' ' + groupName : ''}.`);
          continue;
        }
        const welcome = greeter.onParticipant({ action: 'add', chatId: event.id, userId: jid, pushName: null, botIds: ownIds, config, groupName });
        if (!welcome) continue;
        const number = String(jid).split('@')[0].split(':')[0].replace(/\D/g, '');
        const caption = number && /^\d+$/.test(number) && !String(jid).endsWith('@lid') ? `${welcome.text}\n@${number}` : welcome.text;
        const mentions = number && /^\d+$/.test(number) && !String(jid).endsWith('@lid') ? [jid] : undefined;
        let content = { text: caption, mentions };
        if (config.settings.welcomeImage !== false) {
          const image = await buildWelcomeImage({ groupName, botName: config.settings.name, prefix: config.settings.prefix }).catch(() => null);
          if (image) content = { image, caption, mentions };
        }
        await activeSock.sendMessage(event.id, content);
        state.messagesHandled += 1;
        emitLog('BOT', `Boas-vindas enviadas${groupName ? ' em ' + groupName : ''}.`);
      } catch (error) {
        emitLog('WARN', 'Não consegui enviar boas-vindas: ' + String(error?.message || error).slice(0, 100));
      }
    }
  }

  const UPDATE_NOTICE_FILE = 'aviso-atualizacao.json';
  async function readUpdateNotice() {
    const base = dataDir || process.cwd();
    try { return JSON.parse(await readFile(join(base, UPDATE_NOTICE_FILE), 'utf8')); } catch {}
    // Caso especial: a atualização que instalou esta função (2.7.0) não gravou o aviso. O supervisor marca o restart;
    // o manifesto do atualizador guarda de onde viemos e o que mudou.
    if (process.env.BMAX_UPDATED_FROM) {
      try {
        const pending = JSON.parse(await readFile(join(base, 'atualizacao-pendente.json'), 'utf8'));
        if (pending && pending.fromVersion && pending.toVersion) return { fromVersion: pending.fromVersion, toVersion: pending.toVersion, notes: 'Esta versão passou a avisar os grupos quando é atualizada, a dar boas-vindas a quem entra e traz o !menu novo.', files: pending.files || [] };
      } catch {}
    }
    return null;
  }
  async function clearUpdateNotice() {
    try { await rm(join(dataDir || process.cwd(), UPDATE_NOTICE_FILE)); } catch {}
  }

  let announcedUpdate = false;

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
    if (!entry || Date.now() - entry.at > 30 * 60_000) return [];
    return entry.turns;
  }

  function remember(key, question, answer) {
    const turns = [
      ...recallMemory(key),
      { role: 'user', content: String(question).slice(0, 600) },
      { role: 'assistant', content: String(answer).slice(0, 1200) },
    ].slice(-10);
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
  /**
   * "!ia me mostra uma foto da Torre Eiffel": a IA refina o assunto, o bot busca uma foto
   * com licença aberta (Wikipédia/Commons) e envia com legenda e crédito.
   * Devolve true quando tratou o pedido (com foto ou com aviso).
   */
  async function handleImageRequest(activeSock, jid, rawMsg, { question, config, sender }) {
    const detected = detectImageRequest(question);
    if (!detected.wants) return false;
    const quota = aiQuota(sender, config);
    if (!quota.hasProvider) return false; // sem IA, segue o fluxo normal
    if (!quota.allow) {
      await sendSafe(activeSock, jid, { text: `🚫 Limite diário de IA atingido (${quota.limit}/${quota.limit}). Renova em ${resetLabel()}.` }, rawMsg);
      return true;
    }
    let plan = null;
    try { plan = await planImageReply(question, config.settings); } catch { plan = null; }
    if (plan?.refused) {
      await sendSafe(activeSock, jid, { text: 'Não consigo buscar esse tipo de imagem. Peça algo como um lugar, animal, objeto ou obra de arte.' }, rawMsg);
      return true;
    }
    const subject = plan?.subject || detected.subject;
    if (typeof activeSock.sendPresenceUpdate === 'function') { try { await activeSock.sendPresenceUpdate('composing', jid); } catch {} }
    const image = await findImage(subject).catch(() => null);
    if (!quota.unlimited) store.consume(sender.id, 'ai');
    if (!image) {
      const used = store.usage(sender.id, 'ai');
      await sendSafe(activeSock, jid, {
        text: `Não achei uma foto de *${subject}* nas bibliotecas livres. Tente descrever de outro jeito (ex.: o nome oficial do lugar ou do animal).` +
          (quota.unlimited ? '' : quotaFooter(used, quota.limit)),
      }, rawMsg);
      return true;
    }
    const caption = (plan?.caption || image.caption || subject) + `\n_📷 ${image.credit}_` + (quota.unlimited ? '' : quotaFooter(store.usage(sender.id, 'ai'), quota.limit));
    await sendSafe(activeSock, jid, { image: image.buffer, mimetype: image.mime, caption }, rawMsg);
    remember(`${jid}|${sender.id}`, question, `[enviei uma foto de ${subject}]`);
    state.messagesHandled += 1;
    emitLog('BOT', `Imagem enviada pela IA: ${subject} (${image.credit.split(' · ')[0]}).`);
    notifyState();
    return true;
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
        if (options?.raw) return searchWebResults(query, { braveKey: config.settings.braveKey, tavilyKey: config.settings.tavilyKey, serperKey: config.settings.serperKey });
        return searchWeb(query, { braveKey: config.settings.braveKey, tavilyKey: config.settings.tavilyKey, serperKey: config.settings.serperKey });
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
      if (hasVisionProvider(config.settings)) extras.push(free || limits.visionDaily <= 0 ? '🎙️ Narração inteligente hoje: sem limite' : `🎙️ Narração inteligente hoje: ${store.usage(sender.id, 'vision')}/${limits.visionDaily}`);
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
    const hasProvider = Boolean(visionDescriber) || hasVisionProvider(settings);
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

  function fitFor(config) {
    return { fit: config.settings.stickerFit === 'cover' ? 'cover' : 'contain' };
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
      const sticker = await makeSticker(imgBuffer, caption, stickerMeta, fitFor(config));
      await sendSafe(activeSock, jid, { sticker, isAnimated: false }, rawMsg);
      emitLog('BOT', 'Figurinha de foto enviada.');
      state.messagesHandled += 1;
      notifyState();
      await rewardMedia(activeSock, jid, rawMsg, sender, 'sticker', config);
      return;
    }

    const animImg = await makeAnimatedCardFromImage(imgBuffer, caption, { ...stickerMeta, soundSha256: opusResult.sha256Base64 }, fitFor(config));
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

  // ───────── !fsa (menu de sons) / !fsw (som pelo texto): figurinha com som de meme ─────────

  function parseReaction(text) {
    const value = String(text || '').trim().toLowerCase();
    if (!value) return null;
    // (sem \b: limite de palavra não funciona depois de emoji)
    if (/^(👍|❤️|😂|🤣|gostei|boa|top|curti|perfeito|massa|like)(?=$|[\s!.,]|\p{Emoji})/u.test(value)) return 'like';
    if (/^(👎|ruim|nao gostei|não gostei|horrivel|horrível|péssimo|pessimo|odiei|dislike)(?=$|[\s!.,]|\p{Emoji})/u.test(value)) return 'dislike';
    return null;
  }

  function mediaKeyOf(mediaTarget) {
    const media = mediaTarget?.media || {};
    return String(media.fileSha256 || media.fileEncSha256 || media.url || media.directPath || '').slice(0, 64) || `${mediaTarget?.kind || 'x'}:${Number(media.fileLength || 0)}`;
  }

  /** Baixa a foto ou o vídeo (com corte automático em 10 s) e um quadro para a IA olhar. */
  async function prepareMemeMedia(activeSock, mediaTarget) {
    const isVideo = mediaTarget.kind === 'video';
    if (isVideo) {
      const original = await downloadBoundedMedia(activeSock, mediaTarget, FS_VIDEO_MAX_BYTES);
      const declaredSec = Number(mediaTarget.media?.seconds || 0);
      const videoBuffer = declaredSec > 10.5 || original.length > DIRECT_VIDEO_BYTES ? await trimVideoClip(original, { start: 0, seconds: 10 }) : original;
      const frame = await extractVideoFrame(videoBuffer, { maxSeconds: 10 }).catch(() => null);
      return { isVideo, videoBuffer, imgBuffer: null, frame };
    }
    const imgBuffer = await downloadBoundedMedia(activeSock, mediaTarget, 5 * 1024 * 1024);
    return { isVideo, videoBuffer: null, imgBuffer, frame: imgBuffer };
  }

  /** Sugestões da IA para o menu (até 5 sons), respeitando a cota diária de visão. Devolve { files, seen }. */
  async function suggestSounds({ jid, frame, isVideo, items, config, sender }) {
    const visionLimit = resolveLimits(config.settings).visionDaily;
    const visionFree = sender.fromMe || visionLimit <= 0;
    const canSee = config.settings.smartVoice !== false && hasVisionProvider(config.settings) && (visionFree || store.usage(sender.id, 'vision') < visionLimit);
    if (!canSee || !frame) return { files: [], seen: null };
    let analysis = null;
    try { analysis = await memeMatcher.analyzeImage(frame, config.settings, { isVideoFrame: isVideo }); } catch { analysis = null; }
    if (!analysis) return { files: [], seen: null };
    if (!visionFree) store.consume(sender.id, 'vision');
    const tasteProfile = await taste.profile(jid).catch(() => null);
    const bonus = tasteProfile?.scores ? file => Math.max(-6, Math.min(6, (tasteProfile.scores[file] || 0) * 2)) : null;
    const avoid = new Set(tasteProfile?.avoid || []);
    const ranked = memeMatcher.shortlist(items.filter(item => !avoid.has(item.file)), analysis, { limit: 12, taste: bonus });
    let first = null;
    try { first = await memeMatcher.pickWithAi(ranked.slice(0, 12), analysis, config.settings, tasteProfile ? taste.describe(tasteProfile) : ''); } catch { first = null; }
    const ordered = first ? [first, ...ranked.filter(item => item.file !== first.file)] : ranked;
    return { files: ordered.slice(0, 5).map(item => item.file), seen: analysis.description || analysis.mood, mood: analysis.mood };
  }
  /** Monta e envia a figurinha com um som já decidido. */
  async function deliverMemeSticker(activeSock, jid, rawMsg, { item, media, mediaTarget, config, sender, stickerCaption, stickerMeta, origin, query = '', seen = null, mood = null, method = 'menu' }) {
    const prefix = config.settings.prefix;
    const meme = await memes.audioFor(item);
    const opusResult = await encodeOggOpusForSoundSticker(meme.mp3, { ext: meme.ext || 'mp3', maxSeconds: 9.9 });
    if (!opusResult) throw new Error('Não consegui converter o áudio do meme. Confira o FFmpeg no PC.');
    const soundMeta = { ...stickerMeta, soundSha256: opusResult.sha256Base64 };
    const webpBuffer = media.isVideo
      ? await makeAnimatedSticker(media.videoBuffer, soundMeta, { maxSeconds: 10, allowSoundLimit: true, ...fitFor(config) })
      : await makeAnimatedCardFromImage(media.imgBuffer, stickerCaption, soundMeta, fitFor(config));
    const sentSticker = await sendNativeSoundSticker(activeSock, jid, { webpBuffer, opusResult, quoted: rawMsg });
    if (sentSticker?.key?.id) {
      stickerSounds.set(sentSticker.key.id, { file: meme.file, mood });
      if (stickerSounds.size > 500) stickerSounds.delete(stickerSounds.keys().next().value);
    }

    // Gosto do grupo: escolha explícita (menu/!fsw) conta como "gostou"; repetir na mesma mídia = "não gostou" do anterior.
    const learned = await taste.recordChoice(jid, {
      userId: sender.id, mediaKey: mediaKeyOf(mediaTarget), file: meme.file, mood, method, explicit: origin === 'menu' || origin === 'fsw', byText: origin === 'fsw',
    }).catch(() => ({ redo: false }));
    memeRecent.set(jid, [...(memeRecent.get(jid) || []), meme.file].slice(-30));
    if (memeRecent.size > 500) memeRecent.delete(memeRecent.keys().next().value);

    const sourceLabel = meme.source === 'melhoresmemes' ? 'Melhores Memes' : 'Myinstants';
    const where = media.isVideo ? 'no vídeo' : 'na foto';
    let how;
    if (origin === 'menu') how = `🎵 *Som escolhido:* ${meme.title} (${opusResult.seconds}s, ${sourceLabel})`;
    else if (origin === 'ai') how = `✨ *Sugestão da IA:* ${meme.title} (${opusResult.seconds}s, ${sourceLabel})${seen ? `\n_Vi ${where}: ${seen}._` : ''}`;
    else if (origin === 'random') how = `🎲 *Sorteado:* ${meme.title} (${opusResult.seconds}s, ${sourceLabel})`;
    else if (origin === 'fsw' && method === 'link') how = `🔗 *Som do link:* ${meme.title} (${opusResult.seconds}s, ${sourceLabel})`;
    else if (origin === 'fsw') how = method === 'random'
      ? `🔎 Não achei um som parecido com "*${query}*"; usei um aleatório: *${meme.title}* (${opusResult.seconds}s, ${sourceLabel}).`
      : `🔎 *Som para "${query}":* ${meme.title} (${opusResult.seconds}s, ${sourceLabel})\n_${method === 'ai' ? 'Escolhido pela IA' : 'Escolhido por palavras-chave'}._`;
    else how = `🎵 ${meme.title} (${opusResult.seconds}s, ${sourceLabel})`;
    const tips = [`${prefix}fsa abre o menu de sons de novo`, `${prefix}fsw texto acha pelo nome`, `responda 👍 ou 👎 para eu aprender o gosto do grupo`];
    if (learned.redo) tips.unshift('anotei que o anterior não agradou');
    await sendSafe(activeSock, jid, { text: `${how}\n_${tips.join(' · ')}._` }, rawMsg).catch(() => {});
    state.messagesHandled += 1;
    emitLog('BOT', `Figurinha com som de meme (${origin}${media.isVideo ? '/vídeo' : ''}): ${meme.title} [${meme.source}].`);
    notifyState();
    await rewardMedia(activeSock, jid, rawMsg, sender, 'soundSticker', config);
    await publishToChannels(activeSock, {
      kind: 'sound_sticker',
      config,
      rawMsg,
      jid,
      sendContent: async targetJid => sendNativeSoundSticker(activeSock, targetJid, { webpBuffer, opusResult }),
    });
  }

  /** !fsw: a pessoa escreveu o som que quer; a IA (ou as palavras-chave) escolhe entre os candidatos. */
  async function sendMemeSoundSticker(activeSock, jid, rawMsg, { mediaTarget, query, config, sender, stickerCaption, stickerMeta, fixedItem = null }) {
    const { items } = await memes.ensure();
    const tasteProfile = await taste.profile(jid).catch(() => null);
    const tasteForChoice = tasteProfile ? { avoid: tasteProfile.avoid, scores: tasteProfile.scores, note: taste.describe(tasteProfile) } : null;
    const media = await prepareMemeMedia(activeSock, mediaTarget);
    const choice = fixedItem
      ? { item: fixedItem, method: 'link', analysis: null }
      : await memeMatcher.choose({ image: null, text: query, isVideo: media.isVideo, items, settings: config.settings, allowAi: hasLlmProvider(config.settings), recentFiles: [], taste: tasteForChoice });
    await deliverMemeSticker(activeSock, jid, rawMsg, { item: choice.item, media, mediaTarget, config, sender, stickerCaption, stickerMeta, origin: 'fsw', query, method: choice.method, mood: choice.analysis?.mood || null });
  }

  /** !fsa: abre o menu de sons para a mídia enviada (sugestões da IA primeiro, quando há chave com visão). */
  async function openSoundMenu(activeSock, jid, rawMsg, { mediaTarget, config, sender }) {
    const prefix = config.settings.prefix;
    const { items, source } = await memes.ensure();
    const media = await prepareMemeMedia(activeSock, mediaTarget);
    const suggestion = await suggestSounds({ jid, frame: media.frame, isVideo: media.isVideo, items, config, sender }).catch(() => ({ files: [], seen: null }));
    const tasteProfile = await taste.profile(jid).catch(() => null);
    const session = soundMenu.open(jid, sender.id, {
      mediaTarget, items, suggested: suggestion.files, avoid: tasteProfile?.avoid || [], favorites: tasteProfile?.favorites || [],
      title: media.isVideo ? 'Sons para o seu vídeo' : 'Sons para a sua foto',
    });
    session.media = media;
    session.seen = suggestion.seen || null;
    session.mood = suggestion.mood || null;
    let intro = '';
    if (suggestion.seen) intro = `👀 Vi ${media.isVideo ? 'no vídeo' : 'na foto'}: _${suggestion.seen}_.\n`;
    else if (source === 'fallback') intro = '_Sites de som fora do ar: mostrando a lista reserva._\n';
    await sendSafe(activeSock, jid, { text: intro + soundMenu.render(session, { prefix, strict: isStrict(config) }) }, rawMsg);
    state.messagesHandled += 1;
    emitLog('BOT', `Menu de sons aberto (${items.length} sons${suggestion.files.length ? ', ' + suggestion.files.length + ' sugestões da IA' : ''}).`);
    notifyState();
  }

  /** Trata "!fsa 3", "!fsa mais", "!fsa buscar gato", "!fsa sorteio", "!fsa ia" com um menu aberto. Devolve true se tratou. */
  async function handleSoundMenuCommand(activeSock, jid, rawMsg, { command, config, sender, stickerCaption, stickerMeta, gate, working }) {
    const prefix = config.settings.prefix;
    const session = soundMenu.get(jid, sender.id);
    if (!session) return false;
    const respond = text => sendSafe(activeSock, jid, { text }, rawMsg);
    const show = () => respond(soundMenu.render(session, { prefix, strict: isStrict(config) }));

    if (command.kind === 'next') { soundMenu.next(session); await show(); return true; }
    if (command.kind === 'prev') { soundMenu.prev(session); await show(); return true; }
    if (command.kind === 'all') { soundMenu.clearSearch(session); await show(); return true; }
    if (command.kind === 'cancel') { soundMenu.close(jid, sender.id); await respond('Menu de sons fechado. Mande outra foto ou vídeo com *' + prefix + 'fsa* quando quiser.'); return true; }
    if (command.kind === 'search') {
      const found = soundMenu.search(session, command.query);
      if (!found) await respond(`Não achei nenhum som com "*${command.query}*". Tente outra palavra (ex.: risada, gato, explosão, funk), *${prefix}fsa todos* para a lista completa ou *${prefix}fsa sorteio*.`);
      else await show();
      return true;
    }

    let item = null;
    let origin = 'menu';
    if (command.kind === 'pick') {
      item = soundMenu.pick(session, command.number);
      if (!item) { await respond(`Não existe o número *${command.number}* nesta lista (1 a ${session.list.length}). Veja a página com *${prefix}fsa mais* ou *${prefix}fsa voltar*.`); return true; }
    } else if (command.kind === 'random') {
      const avoid = new Set((await taste.profile(jid).catch(() => null))?.avoid || []);
      const pool = session.items.filter(entry => !avoid.has(entry.file));
      item = memes.pick(pool.length ? pool : session.items, jid);
      origin = 'random';
    } else if (command.kind === 'ai') {
      if (!session.suggestedCount) { await respond(`Não tenho sugestão da IA para esta mídia${hasVisionProvider(config.settings) ? ' (cota do dia esgotada ou a IA não conseguiu ver a imagem)' : ' (nenhuma chave de IA com visão configurada)'}. Escolha um número ou use *${prefix}fsa sorteio*.`); return true; }
      item = session.items[0];
      origin = 'ai';
    } else {
      return false;
    }

    if (!(await gate('soundSticker'))) return true;
    await working('recording');
    soundMenu.close(jid, sender.id);
    await deliverMemeSticker(activeSock, jid, rawMsg, {
      item, media: session.media, mediaTarget: session.mediaTarget, config, sender, stickerCaption, stickerMeta, origin, seen: session.seen, mood: session.mood,
    });
    return true;
  }

  /**
   * !p com mídia: quando a pergunta pede foto/imagem, envia uma foto livre (Wikipédia/Commons);
   * quando pede vídeo, procura um link público e usa o download do !b. Caso contrário, só texto.
   */
  async function searchMediaFor(activeSock, jid, rawMsg, { query, config, answerText }) {
    const wantsVideo = /\b(v[íi]deo|videos?|clipe|trailer|filme|shorts?|reels?|tiktok)\b/i.test(query);
    const image = detectImageRequest(query);
    if (!wantsVideo && !image.wants) return false;
    if (image.wants && !wantsVideo) {
      const found = await findImage(image.subject || query).catch(() => null);
      if (!found) return false;
      await sendSafe(activeSock, jid, { image: found.buffer, mimetype: found.mime, caption: `${answerText}\n\n_📷 ${found.credit}_`.slice(0, 1024) }, rawMsg);
      return true;
    }
    // Vídeo: procura um link de plataforma nos resultados da pesquisa e baixa com o !b.
    if (!isCommandActive(config, 'b', 'download')) return false;
    const subject = query.replace(/\b(v[íi]deo|videos?|clipe|trailer|de|do|da|sobre|me\s+(mostra|manda|envia|traz))\b/gi, ' ').replace(/\s+/g, ' ').trim() || query;
    const results = await searchWebResults(`${subject} vídeo youtube`, { braveKey: config.settings.braveKey, tavilyKey: config.settings.tavilyKey, serperKey: config.settings.serperKey }).catch(() => []);
    const link = results.map(item => item.url).find(url => isPlatformUrl(url));
    if (!link) return false;
    const clip = await downloadVideo(link, { prefix: config.settings.prefix, cookiesFile: config.settings.cookiesFile || process.env.YT_DLP_COOKIES }).catch(() => null);
    if (!clip) return false;
    await sendSafe(activeSock, jid, { video: clip.buffer, mimetype: clip.ext === 'webm' ? 'video/webm' : 'video/mp4', caption: `${answerText}\n\n_🎬 ${clip.title || clip.platform}_`.slice(0, 1024) }, rawMsg);
    return true;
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

    // Reação a uma figurinha de meme: "👍"/"👎"/"gostei"/"ruim" respondendo à figurinha do bot ensina o gosto.
    if (!parsed && isModuleOn(config, 'multimedia')) {
      const quotedId = rawMsg.message?.extendedTextMessage?.contextInfo?.stanzaId;
      const verdict = quotedId && sentIds.has(quotedId) ? parseReaction(extracted.text) : null;
      if (verdict) {
        markProcessed();
        if (await taste.react(jid, verdict, stickerSounds.get(quotedId) || null).catch(() => false)) {
          try { await activeSock.sendMessage(jid, { react: { text: verdict === 'like' ? '🧠' : '📝', key: rawMsg.key } }); } catch {}
          emitLog('AI', `Gosto do grupo atualizado (${verdict}).`);
        }
        return;
      }
    }
    // Menu de sons aberto: fora do modo "só comandos", um número solto ("3") também escolhe o som.
    if (!parsed && !isStrict(config) && /^\d{1,3}$/.test(extracted.text.trim()) && soundMenu.get(jid, sender.id) && isModuleOn(config, 'multimedia')) {
      parsed = { name: 'fsa', args: extracted.text.trim(), text: `${config.settings.prefix}fsa ${extracted.text.trim()}` };
    }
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
    // Enquadramento 512×512: 'contain' (inteira, padrão do WhatsApp) ou 'cover' (cheia, recortada).
    const fitOptions = { fit: config.settings.stickerFit === 'cover' ? 'cover' : 'contain' };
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
          if (await handleImageRequest(activeSock, jid, rawMsg, { question, config, sender })) return;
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
          const wantsFull = /\s(completo|completa|links?|fontes)\s*$/i.test(parsed.args);
          if (wantsFull) parsed.args = parsed.args.replace(/\s(completo|completa|links?|fontes)\s*$/i, '').trim();
          const query = buildResearchQuery(parsed.args, topicByJid.get(jid) || []);
          const useAi = !wantsFull && config.settings.aiEnabled !== false && config.settings.aiAutoSearch !== false;

          let answer = null;
          if (useAi) {
            try {
              const results = await searchWebResults(query, { braveKey: config.settings.braveKey, tavilyKey: config.settings.tavilyKey, serperKey: config.settings.serperKey });
              answer = summarizeForWhatsApp(results, query);
            } catch {}
          }
          if (!answer) {
            answer = await searchWeb(query, { braveKey: config.settings.braveKey || process.env.BRAVE_SEARCH_API_KEY, tavilyKey: config.settings.tavilyKey, serperKey: config.settings.serperKey });
          }

          const topics = topicByJid.get(jid) || [];
          topics.push(query.slice(0, 60));
          topicByJid.set(jid, topics.slice(-4));

          // Resposta curta da IA (quando há chave) + foto/vídeo quando a pergunta pede.
          let shortAnswer = null;
          if (useAi && hasLlmProvider(config.settings)) {
            try {
              const llm = await askLlm({
                prompt: `Pergunta: ${parsed.args}\n\nResultados de pesquisa (use só como base; não cite links nem sites):\n${String(answer).slice(0, 2500)}`,
                system: chatSystemPrompt({ name: config.settings.name, author: config.settings.author, prefix: config.settings.prefix }),
                settings: config.settings,
                maxTokens: 320,
                temperature: 0.4,
                timeoutMs: 20_000,
              });
              if (llm?.text) shortAnswer = tidyChatReply(llm.text, 900);
            } catch {}
          }
          const sentMedia = await searchMediaFor(activeSock, jid, rawMsg, { query: parsed.args, config, answerText: shortAnswer || `🔎 *${parsed.args}*` }).catch(() => false);
          if (!sentMedia) await sendSafe(activeSock, jid, { text: shortAnswer ? `${shortAnswer}\n\n_Fontes: ${config.settings.prefix}p ${parsed.args} completo mostra os links._` : answer }, rawMsg);
          else if (!shortAnswer) await sendSafe(activeSock, jid, { text: answer }, rawMsg).catch(() => {});
          state.messagesHandled += 1;
          emitLog('BOT', `Pesquisa enviada (${query.slice(0, 32)})${sentMedia ? ' + mídia' : ''}${shortAnswer ? ' + resumo IA' : ''}`);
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
          const sticker = await makeSticker(imgBuffer, stickerCaption, stickerMeta, fitOptions);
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
              { maxSeconds: clipSeconds, allowSoundLimit: true, ...fitOptions }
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

        if (featureName === 'fsa' || featureName === 'fsw') {
          const mode = featureName;
          const prefix = config.settings.prefix;
          const query = mode === 'fsw' ? (parsed.args || '').trim() : '';
          const reaction = mode === 'fsa' ? parseReaction(parsed.args) : null;
          if (reaction) {
            const ok = await taste.react(jid, reaction).catch(() => false);
            await sendSafe(activeSock, jid, { text: ok ? (reaction === 'like' ? '👍 Anotado! Vou puxar mais sons nessa linha aqui.' : '👎 Anotado! Vou evitar esse som e esse estilo aqui.') : 'Ainda não mandei nenhum som nesta conversa para avaliar.' }, rawMsg);
            return;
          }
          if (mode === 'fsa') {
            // Com um menu aberto, "!fsa 3", "!fsa mais", "!fsa buscar x", "!fsa sorteio" e "!fsa ia" operam o menu.
            const command = parseMenuCommand(parsed.args);
            if (command.kind !== 'open' && !(command.kind === 'unknown' && extracted.mediaTarget)) {
              if (await handleSoundMenuCommand(activeSock, jid, rawMsg, { command, config, sender, stickerCaption, stickerMeta, gate, working })) return;
              if (command.kind !== 'unknown') {
                await sendSafe(activeSock, jid, { text: `Não há menu de sons aberto para você aqui (ele dura 10 minutos). Envie ou responda a uma *foto ou vídeo* com *${prefix}fsa* para abrir um novo.` }, rawMsg);
                return;
              }
            }
          }
          // !fsw com LINK de som (Myinstants ou Melhores Memes): usa exatamente aquele som.
          // Link em qualquer posição do texto (e com pontuação no fim, ex.: "...51320/)").
          const linkMatch = mode === 'fsw' ? query.match(/https?:\/\/[^\s]+/i) : null;
          const link = linkMatch ? linkMatch[0].replace(/[),.;!?]+$/, '') : null;
          const linkItem = link ? await memes.resolveSoundLink(link).catch(() => null) : null;
          if (link && !linkItem) {
            await sendSafe(activeSock, jid, { text: `Esse link não é de um som que eu reconheça. Aceito links do *Myinstants* (página do som ou .mp3) e do *Melhores Memes* (página do post). Ou descreva o som: *${prefix}fsw risada de bebê*.` }, rawMsg);
            return;
          }
          if (mode === 'fsw' && query.length < 2) {
            await sendSafe(activeSock, jid, {
              text: `🔎 *${prefix}fsw* = figurinha com um *som de meme parecido com o que você escrever*.\n\nEnvie, encaminhe ou responda a uma *foto ou vídeo* com *${prefix}fsw risada de bebê* (ou "gato assustado", "tiro", "sad violin"…). Também aceita o *link* de um som do Myinstants ou do Melhores Memes: *${prefix}fsw https://www.myinstants.com/pt/instant/…*`,
            }, rawMsg);
            return;
          }
          if (mediaTarget?.kind !== 'image' && mediaTarget?.kind !== 'video') {
            await sendSafe(activeSock, jid, {
              text: mode === 'fsa'
                ? `🎵 *${prefix}fsa* = figurinha com um *som de meme que você escolhe no menu*.\n\nEnvie, encaminhe ou responda a uma *foto ou vídeo* com *${prefix}fsa*: eu mostro a lista de sons (Myinstants + Melhores Memes) e você escolhe com *${prefix}fsa 3*. Com chave de IA, as sugestões para a sua mídia vêm primeiro.`
                : `Envie, encaminhe ou responda a uma *foto ou vídeo* junto com *${prefix}fsw ${query}*.`,
            }, rawMsg);
            return;
          }
          if (mediaTarget.kind === 'video') {
            const declaredSec = Number(mediaTarget.media?.seconds || 0);
            if (declaredSec > 0 && declaredSec > 60 * 10) {
              await sendSafe(activeSock, jid, { text: `Esse vídeo é longo demais (${formatClock(declaredSec)}). Envie um trecho de até alguns minutos; eu uso os primeiros 10s.` }, rawMsg);
              return;
            }
          }
          if (mode === 'fsa') {
            // Abrir o menu não gasta o intervalo da figurinha; a escolha é que gasta.
            await working('composing');
            await openSoundMenu(activeSock, jid, rawMsg, { mediaTarget, config, sender });
            return;
          }
          if (!(await gate('soundSticker'))) return;
          await working('recording');
          await sendMemeSoundSticker(activeSock, jid, rawMsg, { mediaTarget, query: linkItem ? linkItem.title : query, config, sender, stickerCaption, stickerMeta, fixedItem: linkItem });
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
            stickerBuf = await makeAnimatedCardFromImage(imgBuffer, writtenText, soundMeta, fitOptions);
          } else if (explicitMedia?.kind === 'video') {
            const videoBuffer = await downloadBoundedMedia(activeSock, explicitMedia, 15 * 1024 * 1024);
            stickerBuf = await makeAnimatedSticker(videoBuffer, soundMeta, { maxSeconds: 10, allowSoundLimit: true, ...fitOptions });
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
          const animated = await makeAnimatedSticker(videoBuffer, stickerMeta, { maxSeconds: 10, ...fitOptions });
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

      let textReply = reply(config, parsed.text);
      if (parsed.name === 'ping' && textReply) {
        const latency = rawTs > 0 ? Math.max(0, Math.round(Date.now() - rawTs * 1000)) : null;
        const rows = stickerTimings.summary();
        const fmt = ms => ms >= 1000 ? (ms / 1000).toFixed(1).replace('.', ',') + ' s' : ms + ' ms';
        const lines = rows.length ? rows.map(row => `• *${row.kind}*: ${fmt(row.avg)} em média (${row.count}x) · última ${fmt(row.last)}`).join('\n') : '• _Nenhuma figurinha gerada nesta sessão ainda._';
        textReply += `\n\n⏱️ *Tempo das figurinhas (geração):*\n${lines}` + (latency !== null ? `\n_${latency} ms entre sua mensagem chegar e eu responder._` : '');
      }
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
    activeSock.ev.on('group-participants.update', event => { void handleParticipants(activeSock, event).catch(() => {}); });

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
        // Aviso de atualização (se o núcleo acabou de ser atualizado) — depois que a conexão abre.
        setTimeout(() => { void announceUpdateIfPending(activeSock).catch(() => {}); }, 2500);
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
    getTaste: () => taste,
  };
}
