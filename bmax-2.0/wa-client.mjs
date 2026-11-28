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
} from './media.mjs';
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

  function checkRate(sender, kind) {
    const windowMs = 60_000;
    const cap = kind === 'search' ? 10 : 4;
    const now = Date.now();
    const list = (rateBuckets.get(sender) || []).filter(t => now - t < windowMs);
    if (list.length >= cap) {
      throw new Error(kind === 'search'
        ? 'Aguarde alguns segundos antes da próxima pesquisa.'
        : 'Limite de mídia por minuto atingido. Aguarde um instante e tente novamente.');
    }
    list.push(now);
    rateBuckets.set(sender, list);
  }

  async function downloadBoundedMedia(activeSock, target, maxBytes) {
    const declared = Number(target.media?.fileLength || 0);
    if (declared > maxBytes) {
      throw new Error(maxBytes <= 5 * 1024 * 1024
        ? 'A imagem ultrapassa 5 MB. Envie uma foto menor.'
        : 'O vídeo ultrapassa 15 MB. Envie um MP4 mais curto.');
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

    const aiOn = config.settings.aiEnabled !== false &&
      (!config.modules || config.modules.some(m => m.id !== 'ai' || m.enabled));
    const naturalOn = aiOn && config.settings.aiNaturalLanguage !== false;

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
          const ai = await runAiAssistant({
            text: extracted.text,
            context: { hasImage, hasVideo },
            settings: config.settings,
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

    const senderKey = rawMsg.key?.participant || jid;
    emitLog('CMD', `${config.settings.prefix}${parsed.name}${parsed.args ? ' ' + parsed.args.slice(0, 40) : ''}`);

    const stickerMeta = { packName: config.settings.name, author: config.settings.author };
    const stickerCaption = fromNatural ? stickerCaptionFromRequest(extracted.text) : parsed.args;
    const featureName = resolveFeatureName(parsed.name);
    const featureModule = FEATURE_MODULES[parsed.name] || FEATURE_MODULES[featureName];

    try {
      if (featureModule) {
        if (!isCommandActive(config, parsed.name, featureModule)) {
          const disabledText = reply(config, parsed.text);
          if (disabledText) await sendSafe(activeSock, jid, { text: disabledText }, rawMsg);
          return;
        }
        checkRate(senderKey, featureName === 'p' || featureName === 'ia' ? 'search' : featureName === 'b' ? 'download' : 'media');

        if (featureName === 'ia') {
          const question = parsed.args || extracted.text;
          if (!question || question.length < 2) {
            await sendSafe(activeSock, jid, {
              text: `Escreva sua pergunta depois do comando.\nEx.: *${config.settings.prefix}ia o que é energia solar?*`,
            }, rawMsg);
            return;
          }
          const ai = await runAiAssistant({
            text: question,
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
          const sticker = await makeSticker(imgBuffer, stickerCaption, stickerMeta);
          await sendSafe(activeSock, jid, { sticker, isAnimated: false }, rawMsg);
          state.messagesHandled += 1;
          emitLog('BOT', 'Figurinha com autoria enviada.');
          notifyState();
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
            if (declaredSec > 16) {
              await sendSafe(activeSock, jid, {
                text: `Esse vídeo tem ${declaredSec}s. Para *${config.settings.prefix}fs*, encaminhe ou envie um vídeo curto de até *10 segundos*.`,
              }, rawMsg);
              return;
            }
            const videoBuffer = await downloadBoundedMedia(activeSock, mediaTarget, 15 * 1024 * 1024);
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
            const opusResult = await makeChimeOgg();
            if (opusResult) {
              const animImg = await makeAnimatedCardFromImage(imgBuffer, parsed.args, {
                ...stickerMeta,
                soundSha256: opusResult.sha256Base64,
              });
              await sendNativeSoundSticker(activeSock, jid, { webpBuffer: animImg, opusResult, quoted: rawMsg });
              emitLog('BOT', 'Figurinha com som nativo (a partir da foto) enviada!');
              state.messagesHandled += 1;
              notifyState();
              await publishToChannels(activeSock, {
                kind: 'sound_sticker',
                config,
                rawMsg,
                jid,
                sendContent: async targetJid =>
                  sendNativeSoundSticker(activeSock, targetJid, { webpBuffer: animImg, opusResult }),
              });
            } else {
              const sticker = await makeSticker(imgBuffer, parsed.args, stickerMeta);
              await sendSafe(activeSock, jid, { sticker, isAnimated: false }, rawMsg);
              emitLog('BOT', 'Figurinha de foto enviada.');
              state.messagesHandled += 1;
              notifyState();
            }
            return;
          }
          await sendSafe(activeSock, jid, {
            text: `Encaminhe ou envie um *vídeo curto (até 10s)* ou foto e mande *${config.settings.prefix}fs* (na legenda, respondendo ao vídeo ou logo depois).\n\nPara gerar figurinha com som a partir de um texto escrito, use: *${config.settings.prefix}fst seu texto*`,
          }, rawMsg);
          return;
        }

        if (featureName === 'fst') {
          if (!parsed.args) {
            await sendSafe(activeSock, jid, {
              text: `Escreva o texto na frente do comando!\nExemplo: *${config.settings.prefix}fst Bom dia galera!*`,
            }, rawMsg);
            return;
          }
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
          let stickerBuf;
          if (extracted.mediaTarget?.kind === 'image') {
            const imgBuffer = await downloadBoundedMedia(activeSock, extracted.mediaTarget, 5 * 1024 * 1024);
            stickerBuf = await makeAnimatedCardFromImage(imgBuffer, parsed.args, soundMeta);
          } else if (extracted.mediaTarget?.kind === 'video') {
            const videoBuffer = await downloadBoundedMedia(activeSock, extracted.mediaTarget, 15 * 1024 * 1024);
            stickerBuf = await makeAnimatedSticker(videoBuffer, soundMeta, { maxSeconds: 10, allowSoundLimit: true });
          } else {
            stickerBuf = await makeAnimatedTextSticker(parsed.args, soundMeta);
          }
          await sendNativeSoundSticker(activeSock, jid, { webpBuffer: stickerBuf, opusResult, quoted: rawMsg });
          state.messagesHandled += 1;
          emitLog('BOT', `Figurinha com voz humanizada ("${parsed.args.slice(0, 26)}") enviada!`);
          notifyState();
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
