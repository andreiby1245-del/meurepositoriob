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
  makeTalkingImageSticker,
  makeVoiceFaceSticker,
  trimVideoForSticker,
  parseStartTime,
} from './media.mjs';
import { describeImageFun, voicePresetForMood, moodFromText } from './llm.mjs';
import { createGameManager, gamesMenu, parseDifficulty } from './games.mjs';
import { POINTS, POINT_REASONS, formatRanking } from './store.mjs';
import { downloadVideo, isPlatformUrl, detectPlatform } from './download.mjs';
import { installSoundStickerCodec, buildSoundStickerEnvelope } from './sound-sticker.mjs';
import { runAiAssistant, detectIntent, summarizeForWhatsApp, buildResearchQuery, matchCustomCommand, stickerCaptionFromRequest } from './ai.mjs';
import { forwardToChannels } from './channel.mjs';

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

const FEATURE_MODULES = {
  f: 'multimedia',
  figurinha: 'multimedia',
  fs: 'multimedia',
  figsom: 'multimedia',
  fst: 'multimedia',
  figsomtext: 'multimedia',
  fstext: 'multimedia',
  a: 'multimedia',
  animar: 'multimedia',
  b: 'download',
  baixar: 'download',
  p: 'search',
  pesquisar: 'search',
  ia: 'ai',
  ai: 'ai',
  chat: 'ai',
};

const COMMAND_ALIASES = {
  f: ['f', 'figurinha'],
  figurinha: ['f', 'figurinha'],
  fs: ['fs', 'figsom'],
  figsom: ['fs', 'figsom'],
  fst: ['fst', 'figsomtext', 'fstext'],
  fstext: ['fst', 'figsomtext', 'fstext'],
  figsomtext: ['fst', 'figsomtext', 'fstext'],
  a: ['a', 'animar'],
  animar: ['a', 'animar'],
  b: ['b', 'baixar'],
  baixar: ['b', 'baixar'],
  p: ['p', 'pesquisar'],
  pesquisar: ['p', 'pesquisar'],
  ia: ['ia', 'ai', 'chat'],
  ai: ['ia', 'ai', 'chat'],
  chat: ['ia', 'ai', 'chat'],
};

function resolveFeatureName(name) {
  if (name === 'f' || name === 'figurinha') return 'f';
  if (name === 'fs' || name === 'figsom') return 'fs';
  if (name === 'fst' || name === 'fstext' || name === 'figsomtext') return 'fst';
  if (name === 'a' || name === 'animar') return 'a';
  if (name === 'b' || name === 'baixar') return 'b';
  if (name === 'p' || name === 'pesquisar') return 'p';
  if (name === 'ia' || name === 'ai' || name === 'chat') return 'ia';
  return name;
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

const BUILTIN_COMMAND_NAMES = [
  'f', 'figurinha', 'fs', 'figsom', 'fst', 'fstext', 'figsomtext', 'a', 'animar', 'b', 'baixar', 'p', 'pesquisar',
  'ia', 'ai', 'chat', 'rank', 'pontos', 'jogo', 'jogos', 'quiz', 'adivinha', 'embaralha', 'desistir', 'limite', 'r', 'resposta',
];

function isKnownCommand(config, name) {
  return BUILTIN_COMMAND_NAMES.includes(name) || (config.commands || []).some(c => c.name === name);
}

function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) dp[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1);
    }
  }
  return dp[a.length][b.length];
}

function suggestCommand(config, name) {
  if (!/^[a-z0-9_-]{3,24}$/.test(name)) return null;
  const names = [...new Set([...(config.commands || []).filter(c => c.enabled).map(c => c.name), 'rank', 'pontos', 'jogo', 'quiz', 'adivinha', 'embaralha'])];
  let best = null;
  for (const candidate of names) {
    if (candidate.length < 3) continue;
    const d = editDistance(name, candidate);
    if (d <= (candidate.length >= 6 ? 2 : 1) && (!best || d < best.d)) best = { name: candidate, d };
  }
  return best?.name || null;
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
  store = null,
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

  // Intervalos inteligentes: cada comando tem um tempo mínimo entre usos (configurável no painel)
  // + um teto por minuto. O aviso é enviado só uma vez por intervalo para não poluir o grupo.
  const DEFAULT_COOLDOWNS = { f: 5, fs: 10, fst: 10, a: 10, b: 20, p: 5, ia: 4, game: 3 };
  const PER_MINUTE = { media: 6, download: 3, search: 8, game: 12 };
  const KIND_OF = { f: 'media', fs: 'media', fst: 'media', a: 'media', b: 'download', p: 'search', ia: 'search', game: 'game' };
  const lastUse = new Map();
  const warnedUntil = new Map();
  const busyUsers = new Set();

  function cooldownError(text, silent = false) {
    const err = new Error(text);
    err.silent = silent;
    return err;
  }

  function checkRate(sender, feature, config, isOwner = false) {
    if (isOwner) return;
    const now = Date.now();
    const custom = config?.settings?.cooldowns || {};
    const seconds = Number.isFinite(Number(custom[feature])) ? Number(custom[feature]) : (DEFAULT_COOLDOWNS[feature] ?? 4);
    const key = `${sender}|${feature}`;
    const kind = KIND_OF[feature] || 'media';
    const prefix = config?.settings?.prefix || '!';
    const last = lastUse.get(key) || 0;
    const waitMs = seconds * 1000 - (now - last);
    if (waitMs > 0) {
      const warnKey = key;
      if ((warnedUntil.get(warnKey) || 0) > now) throw cooldownError('', true);
      warnedUntil.set(warnKey, last + seconds * 1000);
      throw cooldownError(`⏳ Calma! Aguarde *${Math.ceil(waitMs / 1000)}s* para usar *${prefix}${feature === 'game' ? 'jogo' : feature}* de novo.`);
    }
    const list = (rateBuckets.get(`${sender}|${kind}`) || []).filter(t => now - t < 60_000);
    if (list.length >= (PER_MINUTE[kind] || 6)) {
      const waitSec = Math.ceil((60_000 - (now - list[0])) / 1000);
      const warnKey = `${sender}|${kind}|min`;
      if ((warnedUntil.get(warnKey) || 0) > now) throw cooldownError('', true);
      warnedUntil.set(warnKey, list[0] + 60_000);
      throw cooldownError(`🚦 Muitos pedidos seguidos! Respira um pouco e tente de novo em *${waitSec}s*.`);
    }
    list.push(now);
    rateBuckets.set(`${sender}|${kind}`, list);
    lastUse.set(key, now);
    if (lastUse.size > 3000) {
      for (const [k, t] of lastUse) if (now - t > 600_000) lastUse.delete(k);
      for (const [k, t] of warnedUntil) if (t < now) warnedUntil.delete(k);
    }
  }

  const games = createGameManager({
    send: (jid, text) => (sock ? sendSafe(sock, jid, { text }) : Promise.resolve()),
    onWin: ({ jid, sender, name, points }) => store?.addPoints({ jid: sender, name, group: jid, points, kind: 'game' }),
    log: (level, text) => emitLog(level, text),
  });

  function quotaFor(sender, config, isOwner) {
    if (!store) return undefined;
    const limit = Number.isFinite(Number(config.settings.aiDailyLimit)) ? Number(config.settings.aiDailyLimit) : 25;
    const unlimited = !limit || (isOwner && config.settings.ownerUnlimited !== false);
    if (unlimited) {
      const u = { used: 0, limit: 0, remaining: Infinity, unlimited: true };
      return { peek: () => u, consume: () => u };
    }
    return { peek: () => store.aiPeek(sender, limit), consume: () => store.aiConsume(sender, limit) };
  }

  async function award(activeSock, { kind, sender, name, jid, rawMsg }) {
    if (!store || !POINTS[kind] || typeof POINTS[kind] !== 'number') return;
    try {
      const before = store.getUser(sender)?.points || 0;
      const { total, added } = store.addPoints({ jid: sender, name, group: jid, points: POINTS[kind], kind });
      emitLog('OK', `+${added} pts para ${name || 'usuário'} (${POINT_REASONS[kind]}) · total ${total}.`);
      if (rawMsg?.key) await activeSock.sendMessage(jid, { react: { text: '⭐', key: rawMsg.key } }).catch(() => {});
      if (Math.floor(total / 50) > Math.floor(before / 50)) {
        await sendSafe(activeSock, jid, { text: `🎉 *${name || 'Você'}* chegou a *${total} pontos*! Veja o ranking com *!rank*.` }).catch(() => {});
      }
    } catch {}
  }

  async function funVoiceForImage(activeSock, { imgBuffer, config, sender, jid, rawMsg, isOwner, hint }) {
    const quota = quotaFor(sender, config, isOwner);
    const q = quota?.peek();
    const allowAi = !q || q.unlimited || q.remaining > 0;
    const guess = await describeImageFun(imgBuffer, { settings: config.settings, hint, allowAi });
    if (guess.usedAi) quota?.consume();
    else if (!allowAi && store?.aiShouldWarnLimit(sender)) {
      await sendSafe(activeSock, jid, {
        text: `⚠️ Você atingiu o limite diário de IA (${q.limit}). As figurinhas continuam saindo, mas com falas mais simples até amanhã!`,
      }, rawMsg).catch(() => {});
    }
    emitLog('AI', `Imagem detectada: ${guess.subject} → "${guess.phrase.slice(0, 50)}" (${guess.provider}).`);
    return guess;
  }

  async function downloadBoundedMedia(activeSock, target, maxBytes) {
    const declared = Number(target.media?.fileLength || 0);
    if (declared > maxBytes) {
      throw new Error(maxBytes <= 5 * 1024 * 1024
        ? 'A imagem ultrapassa 5 MB. Envie uma foto menor.'
        : `O vídeo ultrapassa ${Math.round(maxBytes / 1024 / 1024)} MB. Envie um vídeo menor.`);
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
    let parsed = parseCommandText(config.settings.prefix, extracted.text);
    let fromNatural = false;
    const senderJid = rawMsg.key?.participant || jid;
    const senderName = String(rawMsg.pushName || '').slice(0, 40) || null;
    const isOwner = Boolean(rawMsg.key?.fromMe);

    if (!parsed && games.isActive(jid)) {
      const answer = games.handleAnswer({ jid, sender: senderJid, name: senderName, text: extracted.text });
      if (answer) {
        if (msgId) processedIds.set(msgId, Date.now());
        await sendSafe(activeSock, jid, { text: answer }, rawMsg).catch(() => {});
        state.messagesHandled += 1;
        notifyState();
        return;
      }
    }

    const aiOn = config.settings.aiEnabled !== false &&
      (!config.modules || config.modules.some(m => m.id !== 'ai' || m.enabled));
    // Modo "somente comandos" (padrão): ignora conversa comum e responde só a !comandos.
    const commandsOnly = config.settings.commandsOnly !== false;
    const naturalOn = !commandsOnly && aiOn && config.settings.aiNaturalLanguage !== false;

    // IA entende linguagem natural quando não há prefixo, sem monopolizar conversas comuns de grupo.
    if (!parsed && naturalOn) {
      const hasImage = extracted.mediaTarget?.kind === 'image';
      const hasVideo = extracted.mediaTarget?.kind === 'video';
      const detected = detectIntent(extracted.text, { hasImage, hasVideo });
      const custom = matchCustomCommand(extracted.text, config.commands || [], config.modules || []);
      const groupChat = /@g\.us$/i.test(jid);
      const ctx = rawMsg.message?.extendedTextMessage?.contextInfo;
      const ownIds = [activeSock.user?.id, activeSock.user?.lid].filter(Boolean);
      const ownUser = value => Boolean(value) && ownIds.some(id =>
        String(id).split(':')[0].split('@')[0] === String(value).split(':')[0].split('@')[0]);
      const addressed = (ctx?.mentionedJid || []).some(ownUser) || ownUser(ctx?.participant);
      const explicitMediaRequest = (hasImage || hasVideo) && ['f', 'fs', 'fst', 'a'].includes(detected.command) && detected.confidence >= 0.72;
      if (groupChat && !addressed && !explicitMediaRequest) return;

      if (custom && (!detected.command || custom.confidence >= detected.confidence)) {
        parsed = { name: custom.command, args: '', text: `${config.settings.prefix}${custom.command}` };
        fromNatural = true;
        emitLog('AI', `Comando personalizado entendido: ${config.settings.prefix}${custom.command}.`);
      } else if (detected.command && detected.command !== 'ia' && detected.confidence >= 0.62) {
        parsed = { name: detected.command, args: detected.args, text: `${config.settings.prefix}${detected.command}${detected.args ? ' ' + detected.args : ''}` };
        fromNatural = true;
        emitLog('AI', `IA entendeu "${extracted.text.slice(0, 40)}" → ${config.settings.prefix}${detected.command} (${Math.round(detected.confidence * 100)}%)`);
      } else if (extracted.text.trim().length >= 3) {
        if (msgId) processedIds.set(msgId, Date.now());
        emitLog('CMD', extracted.text.slice(0, 60));
        try {
          await activeSock.sendPresenceUpdate?.('composing', jid).catch?.(() => {});
          const ai = await runAiAssistant({
            text: extracted.text,
            context: { hasImage, hasVideo },
            settings: config.settings,
            quota: quotaFor(senderJid, config, isOwner),
            history: topicByJid.get(jid) || [],
            searchImpl: async (query, options) => {
              if (options?.raw) return searchWebResults(query, { braveKey: config.settings.braveKey });
              return searchWeb(query, { braveKey: config.settings.braveKey });
            },
          });
          if (ai.mode === 'route' && ai.command) {
            parsed = { name: ai.command, args: ai.args, text: `${config.settings.prefix}${ai.command}${ai.args ? ' ' + ai.args : ''}` };
            fromNatural = true;
            emitLog('AI', `IA acionou ${config.settings.prefix}${ai.command}.`);
          } else if (ai.reply) {
            await sendSafe(activeSock, jid, { text: ai.reply }, rawMsg);
            state.messagesHandled += 1;
            emitLog('BOT', `IA respondeu (${ai.intent}).`);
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

    if (msgId && !processedIds.has(msgId)) {
      processedIds.set(msgId, Date.now());
      if (processedIds.size > 2000) {
        const cutoff = Date.now() - 3_600_000;
        for (const [k, at] of processedIds) if (at < cutoff) processedIds.delete(k);
      }
    }

    const senderKey = senderJid;
    emitLog('CMD', `${config.settings.prefix}${parsed.name}${parsed.args ? ' ' + parsed.args.slice(0, 40) : ''}`);

    const stickerMeta = { packName: config.settings.name, author: config.settings.author };
    const featureName = resolveFeatureName(parsed.name);
    const featureModule = FEATURE_MODULES[parsed.name] || FEATURE_MODULES[featureName];

    let acquiredBusy = false;
    try {
      store?.touch({ jid: senderKey, name: senderName, group: jid });
      if ((parsed.name === 'r' || parsed.name === 'resposta') && games.isActive(jid)) {
        const answer = games.handleAnswer({ jid, sender: senderKey, name: senderName, text: parsed.args });
        if (answer) await sendSafe(activeSock, jid, { text: answer }, rawMsg);
        return;
      }
      const GAME_CMDS = ['rank', 'pontos', 'jogo', 'jogos', 'quiz', 'adivinha', 'embaralha', 'desistir', 'limite'];
      if (GAME_CMDS.includes(parsed.name)) {
        const gamesModule = (config.modules || []).find(m => m.id === 'games');
        const cmdEntry = (config.commands || []).find(c => c.name === (parsed.name === 'jogos' ? 'jogo' : parsed.name));
        const allowed = parsed.name === 'limite' ? cmdEntry?.enabled !== false : (gamesModule?.enabled !== false && cmdEntry?.enabled !== false);
        if (allowed) {
          const prefix = config.settings.prefix;
          const isGroup = /@g\.us$/i.test(jid);
          let text = '';
          if (parsed.name === 'rank') {
            const geral = /^(geral|global|todos)$/i.test(parsed.args.trim());
            text = store
              ? formatRanking(store, { group: isGroup && !geral ? jid : undefined, requester: senderKey, name: senderName, prefix, botName: config.settings.name })
              : 'Ranking indisponível neste modo.';
          } else if (parsed.name === 'pontos') {
            const u = store?.getUser(senderKey);
            const pos = store?.position(senderKey);
            text = u && u.points
              ? `⭐ *${senderName || 'Você'}*: *${u.points} pts* · ${pos}º no rank geral\n🖼️ ${u.stickers} figurinhas · 📥 ${u.downloads} downloads · 🎮 ${u.gamesWon} vitórias`
              : `Você ainda não tem pontos. Crie uma figurinha (${prefix}f) ou jogue (${prefix}jogo)!`;
          } else if (parsed.name === 'limite') {
            const q = quotaFor(senderKey, config, isOwner)?.peek();
            text = !q || q.unlimited
              ? '🧠 Seu uso de IA é *ilimitado*.'
              : `🧠 *IA hoje:* ${q.used}/${q.limit} usos · restam *${q.remaining}*.\nO limite renova à meia-noite.`;
          } else if (parsed.name === 'jogo' || parsed.name === 'jogos') {
            text = gamesMenu(prefix);
          } else if (parsed.name === 'desistir') {
            text = games.stop(jid, prefix);
          } else {
            checkRate(senderKey, 'game', config, isOwner);
            const diff = parseDifficulty(parsed.args.split(/\s+/)[0]) || 'facil';
            text = games.start(jid, parsed.name, diff, { prefix });
          }
          await sendSafe(activeSock, jid, { text }, rawMsg);
          state.messagesHandled += 1;
          notifyState();
          return;
        }
      }
      if (featureModule) {
        if (!isCommandActive(config, parsed.name, featureModule)) {
          const disabledText = reply(config, parsed.text);
          if (disabledText) await sendSafe(activeSock, jid, { text: disabledText }, rawMsg);
          return;
        }
        checkRate(senderKey, featureName, config, isOwner);
        if (['f', 'fs', 'fst', 'a', 'b'].includes(featureName)) {
          if (busyUsers.has(senderKey)) {
            await sendSafe(activeSock, jid, { text: '⏳ Ainda estou terminando seu pedido anterior, já já sai!' }, rawMsg);
            return;
          }
          busyUsers.add(senderKey);
          acquiredBusy = true;
        }

        if (featureName === 'ia') {
          const question = parsed.args || extracted.text;
          if (!question || question.length < 2) {
            await sendSafe(activeSock, jid, {
              text: `Escreva sua pergunta depois do comando.\nEx.: *${config.settings.prefix}ia o que é energia solar?*`,
            }, rawMsg);
            return;
          }
          await activeSock.sendPresenceUpdate?.('composing', jid).catch?.(() => {});
          const ai = await runAiAssistant({
            text: question,
            quota: quotaFor(senderKey, config, isOwner),
            context: {
              hasImage: extracted.mediaTarget?.kind === 'image',
              hasVideo: extracted.mediaTarget?.kind === 'video',
            },
            settings: config.settings,
            history: topicByJid.get(jid) || [],
            searchImpl: async (query, options) => {
              if (options?.raw) return searchWebResults(query, { braveKey: config.settings.braveKey });
              return searchWeb(query, { braveKey: config.settings.braveKey });
            },
          });
          const topics = topicByJid.get(jid) || [];
          topics.push(question.slice(0, 60));
          topicByJid.set(jid, topics.slice(-4));
          await sendSafe(activeSock, jid, { text: ai.reply || 'Não consegui responder agora.' }, rawMsg);
          state.messagesHandled += 1;
          emitLog('BOT', `IA respondeu (${ai.intent}).`);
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
          await award(activeSock, { kind: 'b', sender: senderKey, name: senderName, jid, rawMsg });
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
        const mediaTarget = extracted.mediaTarget || (cachedMedia && Date.now() - cachedMedia.at < 180_000 ? cachedMedia : null);

        if (featureName === 'f') {
          if (mediaTarget?.kind !== 'image') {
            await sendSafe(activeSock, jid, {
              text: `Envie ou encaminhe uma foto com a legenda *${config.settings.prefix}f*${parsed.args ? ' ' + parsed.args : ''}, ou responda a uma foto da conversa.`,
            }, rawMsg);
            return;
          }
          const imgBuffer = await downloadBoundedMedia(activeSock, mediaTarget, 5 * 1024 * 1024);
          const sticker = await makeSticker(imgBuffer, '', stickerMeta);
          await sendSafe(activeSock, jid, { sticker, isAnimated: false }, rawMsg);
          state.messagesHandled += 1;
          emitLog('BOT', 'Figurinha com autoria enviada.');
          notifyState();
          await award(activeSock, { kind: 'f', sender: senderKey, name: senderName, jid, rawMsg });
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
            // Corte automático: vídeos longos viram um trecho de até 9,9s.
            // "!fs 15" ou "!fs 1:05" escolhe de onde começar o corte.
            const declaredSec = Number(mediaTarget.media?.seconds || 0);
            const requestedStart = parseStartTime(parsed.args.split(/\s+/)[0]) ?? 0;
            const willTrim = declaredSec > 10 || requestedStart > 0;
            if (willTrim) {
              await sendSafe(activeSock, jid, {
                text: `✂️ Cortando ${declaredSec ? `o vídeo de ${declaredSec}s` : 'o vídeo'} para ~10s a partir de *${requestedStart}s*…`,
              }, rawMsg).catch(() => {});
            }
            const rawVideo = await downloadBoundedMedia(activeSock, mediaTarget, 64 * 1024 * 1024);
            const cut = await trimVideoForSticker(rawVideo, { maxSeconds: 9.9, start: requestedStart, totalSeconds: declaredSec });
            const videoBuffer = cut.buffer;
            if (cut.trimmed) emitLog('INFO', `Vídeo cortado automaticamente: ${cut.start}s → ${Math.round((cut.start + cut.seconds) * 10) / 10}s.`);
            const opusResult = await encodeOggOpusForSoundSticker(videoBuffer, {
              ext: 'mp4',
              maxSeconds: 9.9,
              allowMissingAudio: true,
            });
            const animated = await makeAnimatedSticker(
              videoBuffer,
              { ...stickerMeta, soundSha256: opusResult?.sha256Base64 },
              { maxSeconds: 10, allowSoundLimit: true }
            );
            if (opusResult) {
              await sendNativeSoundSticker(activeSock, jid, { webpBuffer: animated, opusResult, quoted: rawMsg });
              emitLog('BOT', `Figurinha com som nativo (${opusResult.seconds}s) enviada!`);
            } else {
              await sendSafe(activeSock, jid, { sticker: animated, isAnimated: true }, rawMsg);
              await sendSafe(activeSock, jid, {
                text: 'Figurinha animada criada! (Esse vídeo estava sem áudio para embutir.)',
              }, rawMsg);
              emitLog('BOT', 'Figurinha animada enviada (vídeo sem faixa de áudio).');
            }
            state.messagesHandled += 1;
            notifyState();
            await award(activeSock, { kind: 'fs', sender: senderKey, name: senderName, jid, rawMsg });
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
            const imgBuffer = await downloadBoundedMedia(activeSock, mediaTarget, 5 * 1024 * 1024);
            const guess = await funVoiceForImage(activeSock, { imgBuffer, config, sender: senderKey, jid, rawMsg, isOwner, hint: parsed.args });
            const generateTts = ttsGenerator || textToSpeechMp3;
            let opusResult = null;
            try {
              const spoken = await generateTts(guess.phrase, {
                voicePreset: voicePresetForMood(guess.mood, config.settings.voicePreset || 'natural'),
                humanize: config.settings.voiceHumanized !== false,
              });
              opusResult = await encodeOggOpusForSoundSticker(spoken, { ext: 'mp3', maxSeconds: 9.9 });
            } catch {}
            if (!opusResult) opusResult = await makeChimeOgg();
            if (opusResult) {
              const animImg = await makeTalkingImageSticker(imgBuffer, { ...stickerMeta, soundSha256: opusResult.sha256Base64 });
              await sendNativeSoundSticker(activeSock, jid, { webpBuffer: animImg, opusResult, quoted: rawMsg });
              emitLog('BOT', `Figurinha falante enviada: "${guess.phrase.slice(0, 40)}".`);
              state.messagesHandled += 1;
              notifyState();
              await award(activeSock, { kind: 'fs', sender: senderKey, name: senderName, jid, rawMsg });
              await publishToChannels(activeSock, {
                kind: 'sound_sticker',
                config,
                rawMsg,
                jid,
                sendContent: async targetJid =>
                  sendNativeSoundSticker(activeSock, targetJid, { webpBuffer: animImg, opusResult }),
              });
            } else {
              const sticker = await makeSticker(imgBuffer, '', stickerMeta);
              await sendSafe(activeSock, jid, { sticker, isAnimated: false }, rawMsg);
              emitLog('BOT', 'Figurinha de foto enviada (sem FFmpeg para som).');
              state.messagesHandled += 1;
              notifyState();
              await award(activeSock, { kind: 'f', sender: senderKey, name: senderName, jid, rawMsg });
            }
            return;
          }
          await sendSafe(activeSock, jid, {
            text: `Encaminhe ou envie um *vídeo* (qualquer duração — eu corto ~10s automaticamente) ou foto e mande *${config.settings.prefix}fs* (na legenda, respondendo ao vídeo ou logo depois).\n✂️ Quer outro trecho? Use *${config.settings.prefix}fs 15* (começa no segundo 15) ou *${config.settings.prefix}fs 1:05*.\n\nPara gerar figurinha com som a partir de um texto escrito, use: *${config.settings.prefix}fst seu texto*`,
          }, rawMsg);
          return;
        }

        if (featureName === 'fst') {
          const fstMedia = parsed.args ? extracted.mediaTarget : mediaTarget;
          if (!parsed.args && fstMedia?.kind !== 'image') {
            await sendSafe(activeSock, jid, {
              text: `Escreva o texto na frente do comando!\nExemplo: *${config.settings.prefix}fst Bom dia galera!*\n\n💡 Ou envie uma *foto* com *${config.settings.prefix}fst* (sem texto) e eu invento uma fala divertida sobre ela!`,
            }, rawMsg);
            return;
          }
          let imgBuffer = null;
          let spokenText = parsed.args;
          let mood = moodFromText(parsed.args);
          if (fstMedia?.kind === 'image') {
            imgBuffer = await downloadBoundedMedia(activeSock, fstMedia, 5 * 1024 * 1024);
            if (!spokenText) {
              const guess = await funVoiceForImage(activeSock, { imgBuffer, config, sender: senderKey, jid, rawMsg, isOwner });
              spokenText = guess.phrase;
              mood = guess.mood;
            }
          }
          const generateTts = ttsGenerator || textToSpeechMp3;
          const spokenMp3 = await generateTts(spokenText, {
            voicePreset: parsed.args ? (config.settings.voicePreset || 'natural') : voicePresetForMood(mood, config.settings.voicePreset || 'natural'),
            humanize: config.settings.voiceHumanized !== false,
          });
          const opusResult = await encodeOggOpusForSoundSticker(spokenMp3, { ext: 'mp3', maxSeconds: 9.9 });
          if (!opusResult) {
            throw new Error('Não foi possível converter a voz para Ogg Opus. Confira o FFmpeg no PC.');
          }
          const soundMeta = { ...stickerMeta, soundSha256: opusResult.sha256Base64 };
          let stickerBuf;
          if (imgBuffer) {
            stickerBuf = await makeTalkingImageSticker(imgBuffer, soundMeta);
          } else if (fstMedia?.kind === 'video') {
            const videoBuffer = await downloadBoundedMedia(activeSock, fstMedia, 15 * 1024 * 1024);
            stickerBuf = await makeAnimatedSticker(videoBuffer, soundMeta, { maxSeconds: 10, allowSoundLimit: true });
          } else {
            stickerBuf = await makeVoiceFaceSticker(mood, soundMeta);
          }
          await sendNativeSoundSticker(activeSock, jid, { webpBuffer: stickerBuf, opusResult, quoted: rawMsg });
          state.messagesHandled += 1;
          emitLog('BOT', `Figurinha com voz ("${spokenText.slice(0, 26)}") enviada!`);
          notifyState();
          await award(activeSock, { kind: 'fst', sender: senderKey, name: senderName, jid, rawMsg });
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
          await award(activeSock, { kind: 'a', sender: senderKey, name: senderName, jid, rawMsg });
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

      const known = isKnownCommand(config, parsed.name);
      if (!known && config.settings.commandsOnly !== false) {
        // Nada fora do padrão: comando desconhecido fica em silêncio, salvo erro de digitação provável.
        const suggestion = suggestCommand(config, parsed.name);
        if (suggestion) {
          await sendSafe(activeSock, jid, { text: `🤔 Comando *${config.settings.prefix}${parsed.name}* não existe. Você quis dizer *${config.settings.prefix}${suggestion}*?` }, rawMsg);
        } else {
          emitLog('INFO', `Ignorado (fora do padrão): ${config.settings.prefix}${parsed.name}`);
        }
        return;
      }
      const textReply = reply(config, parsed.text);
      if (textReply) {
        await sendSafe(activeSock, jid, { text: textReply }, rawMsg);
        state.messagesHandled += 1;
        emitLog('BOT', `Resposta enviada para ${config.settings.prefix}${parsed.name}.`);
        notifyState();
      }
    } catch (error) {
      if (error?.silent) return;
      const friendly = String(error?.message || 'Não consegui concluir esse comando agora.').slice(0, 800);
      emitLog('WARN', friendly);
      notifyState();
      await sendSafe(activeSock, jid, { text: friendly }, rawMsg).catch(() => {});
    } finally {
      if (acquiredBusy) busyUsers.delete(senderJid);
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
        reconnectTimer = setTimeout(() => {
          if (!manualStop) void connect().catch(() => {});
        }, 2500);
        if (reconnectTimer.unref) reconnectTimer.unref();
      }
    });

    activeSock.ev.on('messages.upsert', async upsert => {
      if (sock !== activeSock) return;
      if (upsert.type && upsert.type !== 'notify') return;
      for (const message of upsert.messages || []) {
        await processIncomingMessage(activeSock, message);
      }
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
  };
}
