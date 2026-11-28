import { test, expect } from '@playwright/test';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import sharp from 'sharp';
import WebP from 'node-webpmux';
import { proto } from 'baileys';
import { createWhatsAppController } from '../src/bot/wa-client.mjs';
import { installSoundStickerCodec, buildSoundStickerEnvelope } from '../src/bot/sound-sticker.mjs';
import { initialWorkspace } from '../src/lib/model';

const exec = promisify(execFile);

test('gera QR Code nítido, conecta via WhatsApp Web e responde a comandos e figurinhas citadas', async () => {
  const authDir = await mkdtemp(join(tmpdir(), 'wa-qr-spec-'));
  const sentMessages: Array<{ jid: string; content: Record<string, unknown> }> = [];
  const ev = new EventEmitter();
  let nextOutId = 1;

  const mockPhoto = await sharp({
    create: { width: 320, height: 320, channels: 3, background: { r: 65, g: 130, b: 85 } },
  }).jpeg().toBuffer();

  const workspace = initialWorkspace();
  workspace.settings.name = 'ForgePC';
  workspace.settings.author = 'MinhaAutoria';

  const controller = createWhatsAppController({
    authDir,
    getConfig: () => workspace,
    socketFactory: async () => ({
      ev,
      user: { id: '5511987654321:12@s.whatsapp.net', name: 'Meu Celular' },
      updateMediaMessage: async (m: unknown) => m,
      requestPairingCode: async () => 'ABCD1234',
      sendMessage: async (jid: string, content: Record<string, unknown>) => {
        const outId = 'bot-sent-' + nextOutId++;
        sentMessages.push({ jid, content });
        return { key: { id: outId, remoteJid: jid, fromMe: true } };
      },
      logout: async () => {},
      end: () => {},
    }),
    mediaDownloader: async () => mockPhoto,
  });

  try {
    await controller.connect();
    ev.emit('connection.update', { qr: '2@mock-whatsapp-web-qr-payload-123456' });
    await new Promise(r => setTimeout(r, 120));

    const qrState = controller.getState();
    expect(qrState.status).toBe('qr');
    expect(qrState.qrDataUrl).toMatch(/^data:image\/png;base64,/);

    const paired = await controller.requestPairing('+55 (11) 98765-4321');
    expect(paired.pairingCode).toBe('ABCD-1234');

    ev.emit('connection.update', { connection: 'open' });
    await new Promise(r => setTimeout(r, 50));
    const openState = controller.getState();
    expect(openState.status).toBe('connected');
    expect(openState.phone).toBe('+55 (11) 98765-4321');

    const nowSec = Math.floor(Date.now() / 1000);

    // 1. Comando no próprio chat ("Você mesmo") funciona sem loop infinito
    ev.emit('messages.upsert', {
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '5511987654321@s.whatsapp.net', id: 'user-cmd-1', fromMe: true },
          messageTimestamp: nowSec,
          message: { conversation: '!ping' },
        },
      ],
    });
    await new Promise(r => setTimeout(r, 80));
    expect(sentMessages).toHaveLength(1);
    expect(String(sentMessages[0].content.text)).toContain('Pong!');

    // Se o WhatsApp ecoar a própria mensagem enviada pelo bot (bot-sent-1), ela é ignorada
    ev.emit('messages.upsert', {
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '5511987654321@s.whatsapp.net', id: 'bot-sent-1', fromMe: true },
          messageTimestamp: nowSec,
          message: { conversation: '!ping' },
        },
      ],
    });
    await new Promise(r => setTimeout(r, 60));
    expect(sentMessages).toHaveLength(1);

    // 2. Responder a uma foto existente na conversa com !figurinha Legenda
    ev.emit('messages.upsert', {
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '5511999990000@s.whatsapp.net', id: 'user-cmd-2', fromMe: false },
          messageTimestamp: nowSec,
          message: {
            extendedTextMessage: {
              text: '!figurinha Ficou top',
              contextInfo: {
                stanzaId: 'orig-photo-1',
                quotedMessage: {
                  imageMessage: { mimetype: 'image/jpeg', fileLength: mockPhoto.length },
                },
              },
            },
          },
        },
      ],
    });
    await new Promise(r => setTimeout(r, 400));
    // Figurinha + aviso do primeiro ponto do dia (ranking interno da versão 2.2)
    expect(sentMessages).toHaveLength(3);
    expect(String(sentMessages[2].content.text)).toContain('+5 pts');
    const stickerBuf = sentMessages[1].content.sticker as Buffer;
    expect(Buffer.isBuffer(stickerBuf)).toBe(true);
    const mux = new WebP.Image();
    await mux.load(stickerBuf);
    const exif = JSON.parse(mux.exif.subarray(22).toString('utf8'));
    expect(exif['sticker-pack-name']).toBe('ForgePC');
    expect(exif['sticker-pack-publisher']).toBe('MinhaAutoria');
  } finally {
    await controller.disconnect();
    await rm(authDir, { recursive: true, force: true });
  }
});

test('gera QR e código automaticamente usando o número salvo, sem repetir a cada QR', async () => {
  const authDir = await mkdtemp(join(tmpdir(), 'wa-auto-pair-'));
  const ev = new EventEmitter();
  let calls = 0;
  const workspace = initialWorkspace();
  workspace.settings.pairingPhone = '5511987654321';
  const controller = createWhatsAppController({
    authDir,
    getConfig: () => workspace,
    socketFactory: async () => ({
      ev,
      user: null,
      requestPairingCode: async (phone: string) => {
        expect(phone).toBe(calls === 0 ? '5511987654321' : '5511977778888');
        calls++;
        return calls === 1 ? 'ABCD1234' : 'EFGH5678';
      },
      end: () => {},
    }),
  });
  try {
    await controller.connect();
    ev.emit('connection.update', { qr: '2@mock-qr-first-12345678' });
    await expect.poll(() => controller.getState().pairingCode, { timeout: 5000 }).toBe('ABCD-1234');
    const state = controller.getState();
    expect(state.status).toBe('qr');
    expect(state.qrDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(state.pairingPhone).toBe('5511987654321');
    expect(state.pairingError).toBeNull();
    ev.emit('connection.update', { qr: '2@mock-qr-second-87654321' });
    await new Promise(r => setTimeout(r, 250));
    expect(calls).toBe(1);
    expect(controller.getState().pairingCode).toBe('ABCD-1234');
    const changed = await controller.connect('5511977778888');
    expect(changed.pairingCode).toBe('EFGH-5678');
    expect(changed.pairingPhone).toBe('5511977778888');
    expect(calls).toBe(2);
  } finally {
    await controller.disconnect();
    await rm(authDir, { recursive: true, force: true });
  }
});

test('falha de pareamento não remove o QR Code, e permite tentar novamente', async () => {
  const authDir = await mkdtemp(join(tmpdir(), 'wa-pair-error-'));
  const ev = new EventEmitter();
  let calls = 0;
  const workspace = initialWorkspace();
  workspace.settings.pairingPhone = '5511987654321';
  const controller = createWhatsAppController({
    authDir,
    getConfig: () => workspace,
    socketFactory: async () => ({
      ev,
      requestPairingCode: async () => {
        calls++;
        if (calls === 1) throw new Error('Código temporariamente indisponível');
        return 'WXYZ5678';
      },
      end: () => {},
    }),
  });
  try {
    await controller.connect();
    ev.emit('connection.update', { qr: '2@mock-qr-error-12345' });
    await expect.poll(() => controller.getState().pairingError, { timeout: 5000 }).toContain('temporariamente indisponível');
    expect(controller.getState().status).toBe('qr');
    expect(controller.getState().qrDataUrl).toMatch(/^data:image\/png;base64,/);
    const retried = await controller.requestPairing('5511987654321');
    expect(retried.pairingCode).toBe('WXYZ-5678');
    expect(retried.pairingError).toBeNull();
    expect(calls).toBe(2);
  } finally {
    await controller.disconnect();
    await rm(authDir, { recursive: true, force: true });
  }
});

test('codec protobuf audioStickerMessage (campo 134 + campo 26) faz encode/decode em memória', async () => {
  expect(installSoundStickerCodec(proto)).toBe(true);
  const { generateWAMessageFromContent } = await import('baileys');
  const envelope = buildSoundStickerEnvelope({
    proto,
    generateWAMessageFromContent,
    jid: '5511999990000@s.whatsapp.net',
    userJid: '5511987654321@s.whatsapp.net',
    stickerMessage: {
      url: 'https://mmg.whatsapp.net/s',
      mimetype: 'image/webp',
      fileSha256: Buffer.alloc(32, 1),
      fileEncSha256: Buffer.alloc(32, 2),
      mediaKey: Buffer.alloc(32, 3),
      directPath: '/v/s',
      fileLength: 12345,
    },
    audioMessage: {
      url: 'https://mmg.whatsapp.net/a',
      mimetype: 'audio/ogg; codecs=opus',
      fileSha256: Buffer.alloc(32, 4),
      fileEncSha256: Buffer.alloc(32, 5),
      mediaKey: Buffer.alloc(32, 6),
      directPath: '/v/a',
      fileLength: 5678,
      seconds: 4,
      ptt: false,
      waveform: new Uint8Array(64).fill(50),
    },
  });

  const wire = proto.Message.encode(envelope.message as Record<string, unknown>).finish();
  const decoded = proto.Message.decode(wire) as unknown as {
    audioStickerMessage?: {
      message?: {
        stickerMessage?: {
          isAnimated?: boolean;
          audioMessage?: { mimetype?: string; seconds?: number };
        };
      };
    };
  };
  expect(decoded.audioStickerMessage?.message?.stickerMessage?.isAnimated).toBe(true);
  expect(decoded.audioStickerMessage?.message?.stickerMessage?.audioMessage?.mimetype).toBe('audio/ogg; codecs=opus');
  expect(decoded.audioStickerMessage?.message?.stickerMessage?.audioMessage?.seconds).toBe(4);
});

test('!f !a !b !p !fs !fst são os atalhos ativos do Bmax 2.0', () => {
  const w = initialWorkspace();
  expect(w.settings.author).toBe('Andrey');
  const names = w.commands.map(c => c.name);
  for (const n of ['f', 'a', 'b', 'p', 'fs', 'fst']) {
    expect(names).toContain(n);
  }
  expect(names).not.toContain('figurinha');
  expect(names).not.toContain('animar');
  expect(names).not.toContain('baixar');
  expect(names).not.toContain('pesquisar');
  expect(names).not.toContain('figsomtext');
});

test('!fs aceita vídeo curto encaminhado (até 10s) e !fst gera figurinha com som nativo', async () => {
  const authDir = await mkdtemp(join(tmpdir(), 'wa-fs-spec-'));
  const sentMessages: Array<{ jid: string; content: Record<string, unknown> }> = [];
  const ev = new EventEmitter();
  let nextOutId = 1;

  const samplePath = join(authDir, 'sample.mp4');
  await exec('ffmpeg', [
    '-nostdin', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=256x256:rate=10:duration=2',
    '-f', 'lavfi', '-i', 'sine=frequency=520:duration=2',
    '-c:v', 'libx264', '-profile:v', 'main', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-shortest', '-movflags', '+faststart', samplePath,
  ]);
  const sampleMp4 = await readFile(samplePath);

  const ttsMp3Path = join(authDir, 'tts.mp3');
  await exec('ffmpeg', [
    '-nostdin', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.2',
    '-c:a', 'libmp3lame', '-b:a', '64k', ttsMp3Path,
  ]);
  const sampleTtsMp3 = await readFile(ttsMp3Path);

  const workspace = initialWorkspace();
  workspace.settings.name = 'Bmax 2.0';
  workspace.settings.author = 'CriadorPC';
  // Foco no formato da figurinha com som: sem espera entre comandos e sem aviso de pontos.
  workspace.settings.intervals = { sticker: 0, soundSticker: 0, download: 0, search: 0, ai: 0, game: 0, burstPerMinute: 60, replyDelayMin: 0, replyDelayMax: 0, mediaWindow: 300 };
  workspace.settings.pointsNotify = 'never';

  const controller = createWhatsAppController({
    authDir,
    getConfig: () => workspace,
    socketFactory: async () => ({
      ev,
      user: { id: '5511987654321:12@s.whatsapp.net', name: 'Meu Celular' },
      updateMediaMessage: async (m: unknown) => m,
      sendMessage: async (jid: string, content: Record<string, unknown>) => {
        sentMessages.push({ jid, content });
        return { key: { id: 'bot-sent-' + nextOutId++, remoteJid: jid, fromMe: true } };
      },
      logout: async () => {},
      end: () => {},
    }),
    mediaDownloader: async () => sampleMp4,
    ttsGenerator: async () => sampleTtsMp3,
  });

  try {
    await controller.connect();
    ev.emit('connection.update', { connection: 'open' });
    await new Promise(r => setTimeout(r, 40));

    const nowSec = Math.floor(Date.now() / 1000);
    const chatJid = '5511988887777@s.whatsapp.net';

    // 1. Usuário encaminha um vídeo curto sem legenda e manda !fs logo em seguida
    ev.emit('messages.upsert', {
      type: 'notify',
      messages: [
        {
          key: { remoteJid: chatJid, id: 'fwd-video-1', fromMe: false },
          messageTimestamp: nowSec,
          message: { videoMessage: { mimetype: 'video/mp4', seconds: 8, fileLength: sampleMp4.length } },
        },
      ],
    });
    await new Promise(r => setTimeout(r, 40));

    ev.emit('messages.upsert', {
      type: 'notify',
      messages: [
        {
          key: { remoteJid: chatJid, id: 'cmd-fs-1', fromMe: false },
          messageTimestamp: nowSec,
          message: { conversation: '!fs' },
        },
      ],
    });
    await expect.poll(() => sentMessages.length, { timeout: 15_000 }).toBe(1);

    expect(sentMessages[0].content.soundSticker).toBe(true);
    expect(sentMessages[0].content.isAnimated).toBe(true);
    expect(sentMessages[0].content.mimetype).toBe('audio/ogg; codecs=opus');
    expect(Buffer.isBuffer(sentMessages[0].content.sticker)).toBe(true);
    expect((sentMessages[0].content.audio as Buffer).subarray(0, 4).toString('ascii')).toBe('OggS');

    // 2. Usuário envia !fst Bom dia galera!
    ev.emit('messages.upsert', {
      type: 'notify',
      messages: [
        {
          key: { remoteJid: chatJid, id: 'cmd-fst-1', fromMe: false },
          messageTimestamp: nowSec,
          message: { conversation: '!fst Bom dia galera!' },
        },
      ],
    });
    await expect.poll(() => sentMessages.length, { timeout: 15_000 }).toBe(2);

    expect(sentMessages[1].content.soundSticker).toBe(true);
    expect(sentMessages[1].content.isAnimated).toBe(true);
    const txtSticker = sentMessages[1].content.sticker as Buffer;
    const mux = new WebP.Image();
    await mux.load(txtSticker);
    const exif = JSON.parse(mux.exif.subarray(22).toString('utf8'));
    expect(exif['sticker-pack-name']).toBe('Bmax 2.0');
    expect(exif['sticker-pack-publisher']).toBe('CriadorPC');
    expect(typeof exif['sound-sha256']).toBe('string');
    expect((sentMessages[1].content.audio as Buffer).subarray(0, 4).toString('ascii')).toBe('OggS');
  } finally {
    await controller.disconnect();
    await rm(authDir, { recursive: true, force: true });
  }
});
