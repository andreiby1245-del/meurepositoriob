import sharp from 'sharp';
import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import https from 'node:https';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const STICKER_BYTES = 100 * 1024;
const ANIMATED_BYTES = 500 * 1024;
const SOUND_STICKER_BYTES = 850 * 1024;
const MAX_INPUT_PIXELS = 20_000_000;
const MAX_PUBLIC_VIDEO = 15 * 1024 * 1024;

const WA_EXIF_HEADER = Buffer.from([
  0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
  0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x16, 0x00, 0x00, 0x00,
]);

export function escapeXml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function buildRiffChunk(fourcc, payload) {
  const header = Buffer.alloc(8);
  header.write(fourcc, 0, 4, 'ascii');
  header.writeUInt32LE(payload.length, 4);
  const pad = payload.length % 2 === 1 ? Buffer.from([0x00]) : Buffer.alloc(0);
  return Buffer.concat([header, payload, pad]);
}

function buildVp8xChunk({ width, height, hasAlpha = false, hasAnim = false, hasExif = true }) {
  const payload = Buffer.alloc(10);
  let flags = 0;
  if (hasExif) flags |= 0x08;
  if (hasAlpha) flags |= 0x10;
  if (hasAnim) flags |= 0x02;
  payload[0] = flags;
  payload.writeUIntLE(Math.max(1, width) - 1, 4, 3);
  payload.writeUIntLE(Math.max(1, height) - 1, 7, 3);
  return buildRiffChunk('VP8X', payload);
}

export async function attachStickerMetadata(webpBuffer, meta = {}) {
  if (
    !Buffer.isBuffer(webpBuffer) ||
    webpBuffer.length < 12 ||
    webpBuffer.toString('ascii', 0, 4) !== 'RIFF' ||
    webpBuffer.toString('ascii', 8, 12) !== 'WEBP'
  ) {
    throw new Error('Buffer WebP inválido para gravar metadados.');
  }

  const packName = String(meta.packName || 'Bmax 2.0').trim().slice(0, 60) || 'Bmax 2.0';
  const author = String(meta.author || 'Bmax 2.0').trim().slice(0, 60) || 'Bmax 2.0';
  const metadata = {
    'sticker-pack-id': 'bmax-2-0-custom-pack',
    'sticker-pack-name': packName,
    'sticker-pack-publisher': author,
    emojis: Array.isArray(meta.emojis) && meta.emojis.length ? meta.emojis : ['🔊'],
  };
  if (meta.soundSha256) {
    metadata['sound-sha256'] = String(meta.soundSha256);
  }
  const jsonBuf = Buffer.from(JSON.stringify(metadata), 'utf8');
  const exifHeader = Buffer.from(WA_EXIF_HEADER);
  exifHeader.writeUInt32LE(jsonBuf.length, 14);
  const exifPayload = Buffer.concat([exifHeader, jsonBuf]);

  const chunks = [];
  let hasVp8x = false;
  let hasAlpha = false;
  let hasAnim = false;
  let offset = 12;

  while (offset + 8 <= webpBuffer.length) {
    const fourcc = webpBuffer.toString('ascii', offset, offset + 4);
    const size = webpBuffer.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + size;
    if (dataEnd > webpBuffer.length) break;

    if (fourcc !== 'EXIF') {
      const payload = Buffer.from(webpBuffer.subarray(dataStart, dataEnd));
      if (fourcc === 'VP8X' && payload.length >= 10) {
        payload[0] |= 0x08;
        hasVp8x = true;
      } else if (fourcc === 'ALPH') {
        hasAlpha = true;
      } else if (fourcc === 'ANIM') {
        hasAnim = true;
      }
      chunks.push(buildRiffChunk(fourcc, payload));
    }
    offset = dataEnd + (size % 2);
  }

  const width = Number(meta.width || 512);
  const height = Number(meta.height || 512);
  if (!hasVp8x) {
    chunks.unshift(buildVp8xChunk({ width, height, hasAlpha, hasAnim, hasExif: true }));
  }
  chunks.push(buildRiffChunk('EXIF', exifPayload));

  const body = Buffer.concat(chunks);
  const riffHeader = Buffer.alloc(12);
  riffHeader.write('RIFF', 0, 4, 'ascii');
  riffHeader.writeUInt32LE(4 + body.length, 4);
  riffHeader.write('WEBP', 8, 4, 'ascii');
  return Buffer.concat([riffHeader, body]);
}

async function safeCleanup(dir) {
  if (!dir) return;
  try {
    await rm(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
  } catch {
    // No Windows, arquivos temporários podem ficar travados brevemente pelo antivírus; ignorar o cleanup evita falhar o sticker.
  }
}

function sanitizeControlChars(value) {
  return [...String(value)].map(char => {
    const code = char.codePointAt(0) ?? 0;
    return code < 32 || code === 127 ? ' ' : char;
  }).join('').trim();
}

function wrapLines(value, maxPerLine = 21, maxLines = 2, maxTotalChars = 42) {
  const original = sanitizeControlChars(value);
  const rest = [...original].slice(0, 180).join('').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  while (rest.length && lines.length < maxLines) {
    let word = rest.shift();
    while ([...word].length > maxPerLine && lines.length < maxLines) {
      if (line) { lines.push(line); line = ''; if (lines.length >= maxLines) break; }
      lines.push([...word].slice(0, maxPerLine).join(''));
      word = [...word].slice(maxPerLine).join('');
    }
    if (lines.length >= maxLines) break;
    if (!word) continue;
    if (!line) line = word;
    else if ([...line + ' ' + word].length <= maxPerLine) line += ' ' + word;
    else { lines.push(line); line = word; }
  }
  if (line && lines.length < maxLines) lines.push(line);
  if ([...original].length > maxTotalChars && lines.length) {
    lines[lines.length - 1] = [...lines[lines.length - 1]].slice(0, Math.max(4, maxPerLine - 3)).join('') + '…';
  }
  return lines.slice(0, maxLines);
}

function captionSvg(value) {
  const lines = wrapLines(value, 21, 2, 42);
  if (!lines.length) return null;
  const y = lines.length === 1 ? [432] : [414, 459];
  const text = lines.map((line, i) => `<text x="256" y="${y[i]}" text-anchor="middle" dominant-baseline="middle" font-family="Arial,Helvetica,sans-serif" font-size="30" font-weight="700" fill="#f7fbf2" stroke="#151c12" stroke-width="1.3" paint-order="stroke">${escapeXml(line)}</text>`).join('');
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect x="14" y="376" width="484" height="120" rx="32" fill="#111811" fill-opacity=".88" stroke="#c7edaa" stroke-opacity=".62" stroke-width="3"/>${text}</svg>`);
}

function textCardSvg(text, meta = {}) {
  const clean = sanitizeControlChars(text);
  if (!clean) throw new Error('Escreva algum texto na frente do comando (ex: !fst Bom dia galera).');
  const lines = wrapLines(clean, 17, 4, 72);
  const packBadge = escapeXml(String(meta.packName || 'Bmax 2.0').slice(0, 26));
  const lineHeight = 56;
  const startY = 264 - ((lines.length - 1) * lineHeight) / 2;
  const textEls = lines
    .map((line, i) => `<text x="256" y="${Math.round(startY + i * lineHeight)}" text-anchor="middle" dominant-baseline="middle" font-family="Arial,Helvetica,sans-serif" font-size="40" font-weight="800" fill="#f3f8ef">${escapeXml(line)}</text>`)
    .join('');

  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512">` +
    `<rect x="18" y="34" width="476" height="444" rx="54" fill="#131914" stroke="#b6ed85" stroke-width="6"/>` +
    `<rect x="126" y="64" width="260" height="36" rx="18" fill="#22311f" stroke="#45653b" stroke-width="2"/>` +
    `<text x="256" y="83" text-anchor="middle" dominant-baseline="middle" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="700" fill="#b6ed85">${packBadge}</text>` +
    `${textEls}` +
    `<rect x="176" y="424" width="160" height="6" rx="3" fill="#b6ed85" fill-opacity=".65"/>` +
    `</svg>`
  );
}

export async function makeSticker(source, text = '', meta = {}) {
  if (!Buffer.isBuffer(source) || source.length < 16 || source.length > 8 * 1024 * 1024) {
    throw new Error('Envie ou responda a uma imagem JPEG, PNG ou WebP com até 5 MB.');
  }
  const overlay = captionSvg(text);
  const qualities = [68, 56, 45, 36, 28, 20];
  for (const quality of qualities) {
    const operation = sharp(source, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'warning', animated: false })
      .rotate()
      .resize({ width: 512, height: 512, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 }, withoutEnlargement: false });
    if (overlay) operation.composite([{ input: overlay, left: 0, top: 0 }]);
    const raw = await operation.webp({ quality, effort: 6, alphaQuality: 75, smartSubsample: true }).toBuffer();
    const out = await attachStickerMetadata(raw, { ...meta, width: 512, height: 512, emojis: ['🤖'] });
    if (out.length <= STICKER_BYTES) return out;
  }
  throw new Error('A imagem ficou grande demais para uma figurinha do WhatsApp (100 KB). Tente uma foto mais simples ou retire o texto.');
}

export async function makeTextSticker(text, meta = {}) {
  const svg = textCardSvg(text, meta);
  for (const quality of [80, 62, 46]) {
    const raw = await sharp(svg).resize(512, 512).webp({ quality, effort: 6, alphaQuality: 85 }).toBuffer();
    const out = await attachStickerMetadata(raw, { ...meta, width: 512, height: 512 });
    if (out.length <= STICKER_BYTES) return out;
  }
  throw new Error('Não foi possível gerar a figurinha de texto dentro do limite de 100 KB.');
}

export async function makeAnimatedCardFromImage(source, text = '', meta = {}) {
  if (!Buffer.isBuffer(source) || source.length < 16 || source.length > 8 * 1024 * 1024) {
    throw new Error('Envie ou responda a uma imagem JPEG, PNG ou WebP com até 5 MB.');
  }
  const overlay = captionSvg(text);
  const operation = sharp(source, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'warning', animated: false })
    .rotate()
    .resize({ width: 512, height: 512, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 }, withoutEnlargement: false });
  if (overlay) operation.composite([{ input: overlay, left: 0, top: 0 }]);
  const pngBuffer = await operation.png().toBuffer();

  const dir = await mkdtemp(join(tmpdir(), 'bmax-animimg-'));
  const inFile = join(dir, 'quadro.png');
  const outFile = join(dir, 'anim.webp');
  try {
    await writeFile(inFile, pngBuffer, { mode: 0o600 });
    await run(ffmpegPath(), [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
      '-loop', '1', '-t', '0.4', '-i', inFile,
      '-vf', 'fps=5,scale=512:512,format=yuva420p',
      '-loop', '0', '-c:v', 'libwebp_anim', '-quality', '68', '-compression_level', '3',
      outFile,
    ], 12_000);
    const raw = await readFile(outFile);
    return await attachStickerMetadata(raw, { ...meta, width: 512, height: 512 });
  } finally {
    await safeCleanup(dir);
  }
}

export async function makeAnimatedTextSticker(text, meta = {}) {
  const svg = textCardSvg(text, meta);
  const pngBuffer = await sharp(svg).resize(512, 512).png().toBuffer();
  const dir = await mkdtemp(join(tmpdir(), 'bmax-animtxt-'));
  const inFile = join(dir, 'card.png');
  const outFile = join(dir, 'card.webp');
  try {
    await writeFile(inFile, pngBuffer, { mode: 0o600 });
    await run(ffmpegPath(), [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
      '-loop', '1', '-t', '0.4', '-i', inFile,
      '-vf', 'fps=5,scale=512:512,format=yuva420p',
      '-loop', '0', '-c:v', 'libwebp_anim', '-quality', '76', '-compression_level', '3',
      outFile,
    ], 12_000);
    const raw = await readFile(outFile);
    return await attachStickerMetadata(raw, { ...meta, width: 512, height: 512 });
  } finally {
    await safeCleanup(dir);
  }
}

function ffmpegPath() {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    const wingetLink = join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe');
    if (existsSync(wingetLink)) return wingetLink;
  }
  return 'ffmpeg';
}

function run(executable, args, timeout = 24_000) {
  return new Promise((resolve, reject) => {
    let stderr = '';
    let child;
    try { child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true }); }
    catch { reject(new Error('FFmpeg não foi encontrado no PC. No Windows, rode: winget install --id Gyan.FFmpeg.Shared --exact')); return; }
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('A conversão de mídia excedeu o tempo máximo.')); }, timeout);
    child.stderr.on('data', chunk => { if (stderr.length < 5000) stderr += chunk.toString(); });
    child.once('error', error => {
      clearTimeout(timer);
      reject(error.code === 'ENOENT'
        ? new Error('FFmpeg não foi encontrado no PC. No Windows, instale com: winget install --id Gyan.FFmpeg.Shared --exact')
        : new Error('O FFmpeg não conseguiu processar esta mídia.'));
    });
    child.once('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else if (/unknown encoder|encoder .* not found|error initializing output stream/i.test(stderr)) reject(new Error('Seu FFmpeg não tem suporte a WebP/Opus/MP3. Instale uma versão completa do FFmpeg.'));
      else if (stderr.length > 100) reject(new Error('O FFmpeg não conseguiu processar esta mídia. Confira se o vídeo é MP4 válido.'));
      else reject(new Error('O FFmpeg não conseguiu processar esta mídia.'));
    });
  });
}

function runBuffer(executable, args, timeout = 14_000) {
  return new Promise((resolve, reject) => {
    let child;
    try { child = spawn(executable, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); }
    catch { reject(new Error('FFmpeg não foi encontrado no PC.')); return; }
    const out = [];
    let stderr = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('Tempo excedido no FFmpeg.')); }, timeout);
    child.stdout.on('data', c => out.push(c));
    child.stderr.on('data', c => { if (stderr.length < 3000) stderr += c.toString(); });
    child.once('error', err => { clearTimeout(timer); reject(err); });
    child.once('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error(stderr || 'Erro no FFmpeg'));
    });
  });
}

export function waveformFromPcm(pcm, bars = 64) {
  const samples = Math.floor(pcm.length / 2);
  const levels = new Array(bars).fill(0);
  if (samples === 0) return Uint8Array.from(levels);
  const perBar = Math.max(1, Math.floor(samples / bars));
  for (let bar = 0; bar < bars; bar++) {
    const from = bar * perBar;
    const to = bar === bars - 1 ? samples : Math.min(samples, from + perBar);
    let sum = 0;
    for (let i = from; i < to; i++) {
      sum += Math.abs(pcm.readInt16LE(i * 2));
    }
    levels[bar] = to > from ? sum / (to - from) : 0;
  }
  const peak = Math.max(...levels) || 1;
  return Uint8Array.from(levels.map(v => Math.round((v / peak) * 100)));
}

export async function encodeOggOpusForSoundSticker(mediaBuffer, options = {}) {
  const maxSeconds = Math.max(0.4, Math.min(9.9, Number(options.maxSeconds || 9.9)));
  if (!Buffer.isBuffer(mediaBuffer) || mediaBuffer.length < 16) return null;

  const dir = await mkdtemp(join(tmpdir(), 'bmax-opus-'));
  const ext = options.ext || 'bin';
  const input = join(dir, `entrada.${ext}`);
  const step1 = join(dir, 'pass1.ogg');
  const step2 = join(dir, 'final.ogg');
  try {
    await writeFile(input, mediaBuffer, { mode: 0o600 });
    try {
      await run(ffmpegPath(), [
        '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
        '-i', input,
        '-vn', '-map', '0:a:0',
        '-t', maxSeconds.toFixed(2),
        '-c:a', 'libopus', '-b:a', '64k',
        step1,
      ], 16_000);
    } catch (error) {
      if (/no stream|stream map|matches no streams|does not contain any stream/i.test(String(error?.message))) {
        return null;
      }
      // Alguns builds não trazem erro detalhado quando não há faixa de áudio; devolve null silenciosamente para vídeo mudo.
      if (options.allowMissingAudio) return null;
      throw error;
    }

    await run(ffmpegPath(), [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
      '-i', step1,
      '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '32k', '-map_metadata', '-1',
      step2,
    ], 14_000);

    const ogg = await readFile(step2);
    if (ogg.length < 100 || ogg.length > 900 * 1024) return null;

    const pcm = await runBuffer(ffmpegPath(), [
      '-nostdin', '-hide_banner', '-loglevel', 'error',
      '-i', step2, '-vn', '-f', 's16le', '-ac', '1', '-ar', '8000', '-',
    ], 10_000).catch(() => Buffer.alloc(0));

    const seconds = Math.max(1, Math.min(10, Math.round(pcm.length / 2 / 8000) || 1));
    const waveform = waveformFromPcm(pcm);
    const sha256Base64 = createHash('sha256').update(ogg).digest('base64');
    return { ogg, seconds, waveform, sha256Base64 };
  } finally {
    await safeCleanup(dir);
  }
}

export async function makeChimeOgg() {
  const dir = await mkdtemp(join(tmpdir(), 'bmax-chime-'));
  const step1 = join(dir, 'chime.wav');
  try {
    const tones = ['659:0.20', '831:0.20', '988:0.24', '1318:0.35'];
    const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];
    tones.forEach(tone => args.push('-f', 'lavfi', '-i', `sine=frequency=${tone.split(':')[0]}:duration=${tone.split(':')[1]}`));
    const fades = tones.map((_, i) => `[${i}:a]volume=0.8,afade=t=out:st=0.12:d=0.08[a${i}]`).join(';');
    const concat = tones.map((_, i) => `[a${i}]`).join('') + 'concat=n=4:v=0:a=1,afade=t=in:st=0:d=0.02,afade=t=out:st=0.72:d=0.25[out]';
    args.push('-filter_complex', fades + ';' + concat, '-map', '[out]', '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', step1);
    await run(ffmpegPath(), args, 10_000);
    const wav = await readFile(step1);
    return await encodeOggOpusForSoundSticker(wav, { ext: 'wav', maxSeconds: 1.2 });
  } finally {
    await safeCleanup(dir);
  }
}

export async function makeChime() {
  const dir = await mkdtemp(join(tmpdir(), 'bmax-som-'));
  const output = join(dir, 'som.mp3');
  try {
    const tones = ['659:0.22', '831:0.22', '988:0.27', '1318:0.40'];
    const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];
    tones.forEach(tone => args.push('-f', 'lavfi', '-i', `sine=frequency=${tone.split(':')[0]}:duration=${tone.split(':')[1]}`));
    const fades = tones.map((_, i) => `[${i}:a]volume=0.8,afade=t=out:st=0.14:d=0.08[a${i}]`).join(';');
    const concat = tones.map((_, i) => `[a${i}]`).join('') + 'concat=n=4:v=0:a=1,afade=t=in:st=0:d=0.02,afade=t=out:st=0.82:d=0.28[out]';
    args.push('-filter_complex', fades + ';' + concat, '-map', '[out]', '-ar', '44100', '-ac', '1', '-b:a', '64k', '-c:a', 'libmp3lame', output);
    await run(ffmpegPath(), args, 10_000);
    const bytes = await readFile(output);
    if (bytes.length < 500 || bytes.length > 128 * 1024 || !(bytes.subarray(0, 3).toString() === 'ID3' || bytes[0] === 0xff)) {
      throw new Error('Não foi possível gerar o efeito sonoro MP3. Confira a instalação do FFmpeg.');
    }
    return bytes;
  } finally {
    await safeCleanup(dir);
  }
}

/**
 * Prepara o texto para soar natural: expande abreviações, números e insere
 * micro-pausas de respiração em vírgulas e pontos.
 */
export function humanizeTextForSpeech(raw) {
  let text = sanitizeControlChars(raw);
  if (!text) return '';

  const abbr = [
    [/\bvc\b/gi, 'você'], [/\bvcs\b/gi, 'vocês'], [/\bpq\b/gi, 'porque'], [/\btb\b/gi, 'também'],
    [/\btbm\b/gi, 'também'], [/\bq\b/gi, 'que'], [/\bkd\b/gi, 'cadê'], [/\bblz\b/gi, 'beleza'],
    [/\bvlw\b/gi, 'valeu'], [/\bobg\b/gi, 'obrigado'], [/\bflw\b/gi, 'falou'], [/\bmsg\b/gi, 'mensagem'],
    [/\bpls\b/gi, 'por favor'], [/\bpfv\b/gi, 'por favor'], [/\bpfvr\b/gi, 'por favor'],
    [/\btd\b/gi, 'tudo'], [/\bmt\b/gi, 'muito'], [/\bmto\b/gi, 'muito'], [/\bngm\b/gi, 'ninguém'],
    [/\bhrs?\b/gi, 'horas'], [/\bmin\b/gi, 'minutos'], [/\bseg\b/gi, 'segundos'],
    [/\bwpp\b/gi, 'whatsapp'], [/\bzap\b/gi, 'whatsapp'], [/\binsta\b/gi, 'instagram'],
    [/\btt\b/gi, 'tiktok'], [/\byt\b/gi, 'youtube'], [/\bbmax\b/gi, 'Bmax'],
    [/\bia\b/gi, 'I.A.'], [/\bex\b/gi, 'por exemplo'],
  ];
  for (const [re, rep] of abbr) text = text.replace(re, rep);

  // Números com leitura natural
  text = text.replace(/(\d)[.,](\d)/g, '$1 vírgula $2');
  text = text.replace(/\bR\$\s?(\d+)/gi, '$1 reais');
  text = text.replace(/%/g, ' por cento');
  text = text.replace(/\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/g, '$1 de $2 de $3');
  text = text.replace(/\b(\d{1,2}):(\d{2})\b/g, '$1 e $2');

  // Emojis e símbolos não devem ser lidos
  text = text.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, ' ');
  text = text.replace(/[*_~`#>|\\[\]{}]/g, ' ');

  // Reticências e travessões viram pausa
  text = text.replace(/\s*[—–]\s*/g, ', ');
  text = text.replace(/\.{3,}/g, '. ');

  // Micro-pausas: vírgula dupla simula respiração curta
  text = text.replace(/,\s*/g, ', ');
  text = text.replace(/;\s*/g, '. ');
  text = text.replace(/:\s*/g, ': ');

  // Garante pontuação final para entonação de fim de frase
  if (!/[.!?…]$/.test(text)) text += '.';

  // Evita frases gigantes sem respiro
  const sentences = text.split(/(?<=[.!?])\s+/);
  const rebuilt = [];
  for (const s of sentences) {
    if (s.length <= 130) { rebuilt.push(s); continue; }
    const words = s.split(/\s+/);
    let line = '';
    for (const w of words) {
      if ((line + ' ' + w).trim().length > 110) { rebuilt.push(line.trim() + ','); line = w; }
      else line += ' ' + w;
    }
    if (line.trim()) rebuilt.push(line.trim());
  }

  return rebuilt.join(' ').replace(/\s+/g, ' ').trim();
}

function splitTtsChunks(text, maxChunk = 140) {
  // Divide preferencialmente em fronteiras de frase para manter a entonação
  const sentences = String(text).split(/(?<=[.!?])\s+/).filter(Boolean);
  const chunks = [];
  let current = '';
  const pushCurrent = () => { if (current.trim()) chunks.push(current.trim()); current = ''; };

  for (const sentence of sentences) {
    if (sentence.length > maxChunk) {
      pushCurrent();
      const words = sentence.split(/\s+/);
      for (const word of words) {
        if ((current + ' ' + word).trim().length > maxChunk) pushCurrent();
        current += (current ? ' ' : '') + word;
      }
      pushCurrent();
      continue;
    }
    if ((current + ' ' + sentence).trim().length > maxChunk) pushCurrent();
    current += (current ? ' ' : '') + sentence;
  }
  pushCurrent();
  return chunks.slice(0, 6);
}

async function fetchGoogleTtsChunk(chunk, lang, fetchImpl, slow = false) {
  const speed = slow ? '&ttsspeed=0.9' : '';
  const url =
    'https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=' +
    encodeURIComponent(lang) + speed + '&q=' + encodeURIComponent(chunk);
  const res = await fetchImpl(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', Accept: 'audio/mpeg,*/*' },
    signal: AbortSignal.timeout(9000),
  });
  if (!res.ok) throw new Error('Serviço de voz retornou HTTP ' + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 256 || buf.length > 512 * 1024) throw new Error('Áudio de voz inválido ou vazio.');
  return buf;
}

/**
 * Cadeia de humanização de voz: aquece o timbre, ajusta ritmo, comprime e
 * normaliza para soar como gravação de pessoa e não como robô.
 */
export function buildHumanVoiceFilter(preset = 'natural') {
  const presets = {
    natural: {
      pitch: 0.972, tempo: 1.028, warm: 2.6, presence: 2.0, air: -1.6,
      comp: 'threshold=-18dB:ratio=2.5:attack=14:release=190:makeup=2.1', vol: 1.14,
    },
    warm: {
      pitch: 0.955, tempo: 1.045, warm: 3.4, presence: 1.4, air: -2.4,
      comp: 'threshold=-19dB:ratio=2.8:attack=18:release=220:makeup=2.3', vol: 1.16,
    },
    bright: {
      pitch: 0.988, tempo: 1.014, warm: 1.8, presence: 2.6, air: -0.8,
      comp: 'threshold=-17dB:ratio=2.3:attack=11:release=165:makeup=2.0', vol: 1.12,
    },
    calm: {
      pitch: 0.962, tempo: 1.052, warm: 3.0, presence: 1.2, air: -2.8,
      comp: 'threshold=-20dB:ratio=3.0:attack=22:release=260:makeup=2.4', vol: 1.10,
    },
  };
  const p = presets[preset] || presets.natural;

  return [
    'aresample=44100',
    `asetrate=44100*${p.pitch}`,
    'aresample=44100',
    `atempo=${p.tempo}`,
    'highpass=f=72',
    'lowpass=f=13500',
    `equalizer=f=190:t=q:w=1.05:g=${p.warm}`,
    `equalizer=f=420:t=q:w=1.3:g=0.9`,
    `equalizer=f=2900:t=q:w=1.35:g=${p.presence}`,
    `equalizer=f=6800:t=q:w=1.2:g=${p.air}`,
    'deesser=i=0.28:m=0.5:f=0.5',
    `acompressor=${p.comp}`,
    'alimiter=limit=0.94:level=disabled',
    'loudnorm=I=-15.5:TP=-1.2:LRA=9',
    `volume=${p.vol}`,
    'afade=t=in:st=0:d=0.055',
  ].join(',');
}

async function humanizeVoiceBuffer(mp3Buffer, preset = 'natural') {
  if (!Buffer.isBuffer(mp3Buffer) || mp3Buffer.length < 256) return mp3Buffer;
  const dir = await mkdtemp(join(tmpdir(), 'bmax-voice-'));
  const inFile = join(dir, 'bruto.mp3');
  const outFile = join(dir, 'humano.mp3');
  try {
    await writeFile(inFile, mp3Buffer, { mode: 0o600 });
    await run(ffmpegPath(), [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
      '-i', inFile,
      '-af', buildHumanVoiceFilter(preset),
      '-c:a', 'libmp3lame', '-b:a', '96k', '-ar', '44100', '-ac', '1',
      outFile,
    ], 20_000);
    const out = await readFile(outFile);
    return out.length > 400 ? out : mp3Buffer;
  } catch {
    return mp3Buffer;
  } finally {
    await safeCleanup(dir);
  }
}

/**
 * Concatena trechos com um respiro curto entre frases (soa humano).
 */
async function joinChunksWithBreath(buffers) {
  const parts = buffers.filter(b => Buffer.isBuffer(b) && b.length > 256);
  if (!parts.length) throw new Error('Nenhum áudio de voz foi gerado.');
  if (parts.length === 1) return parts[0];

  const dir = await mkdtemp(join(tmpdir(), 'bmax-join-'));
  try {
    const inputs = [];
    const filters = [];
    for (let i = 0; i < parts.length; i++) {
      const f = join(dir, `p${i}.mp3`);
      await writeFile(f, parts[i], { mode: 0o600 });
      inputs.push('-i', f);
      filters.push(`[${i}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=mono[a${i}]`);
    }
    const concatInputs = parts.map((_, i) => `[a${i}]`).join('');
    const filter = `${filters.join(';')};${concatInputs}concat=n=${parts.length}:v=0:a=1[out]`;
    const outFile = join(dir, 'junto.mp3');
    await run(ffmpegPath(), [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
      ...inputs,
      '-filter_complex', filter,
      '-map', '[out]', '-c:a', 'libmp3lame', '-b:a', '96k', '-ar', '44100', '-ac', '1',
      outFile,
    ], 20_000);
    const out = await readFile(outFile);
    return out.length > 400 ? out : Buffer.concat(parts);
  } catch {
    return Buffer.concat(parts);
  } finally {
    await safeCleanup(dir);
  }
}

async function windowsSpeechFallback(text) {
  if (process.platform !== 'win32') return null;
  const dir = await mkdtemp(join(tmpdir(), 'bmax-tts-'));
  const wav = join(dir, 'voz.wav');
  const mp3 = join(dir, 'voz.mp3');
  try {
    const safeText = sanitizeControlChars(text).slice(0, 350).replace(/'/g, "''");
    const safeWav = wav.replace(/'/g, "''");
    const ps = `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile('${safeWav}'); $s.Speak('${safeText}'); $s.Dispose()`;
    await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], 15_000);
    await run(ffmpegPath(), ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', wav, '-ac', '1', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '64k', mp3], 10_000);
    const out = await readFile(mp3);
    return out.length > 400 ? out : null;
  } catch {
    return null;
  } finally {
    await safeCleanup(dir);
  }
}

export async function textToSpeechMp3(text, options = {}) {
  const clean = sanitizeControlChars(text);
  if (!clean || clean.length < 2) {
    throw new Error('Escreva ao menos 2 letras após !fst (ex: !fst Bom dia galera).');
  }

  const humanized = humanizeTextForSpeech(clean);
  const spoken = humanized && humanized.length >= 2 ? humanized : clean;
  const lang = options.lang || 'pt-BR';
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const preset = options.voicePreset || options.preset || 'natural';
  const humanize = options.humanize !== false;
  const chunks = splitTtsChunks(spoken);

  try {
    const buffers = [];
    for (const chunk of chunks) {
      buffers.push(await fetchGoogleTtsChunk(chunk, lang, fetchImpl, options.slow === true));
    }
    const joined = await joinChunksWithBreath(buffers);
    return humanize ? await humanizeVoiceBuffer(joined, preset) : joined;
  } catch {
    const localSpeech = await windowsSpeechFallback(spoken);
    if (localSpeech) {
      return humanize ? await humanizeVoiceBuffer(localSpeech, preset) : localSpeech;
    }
    throw new Error('Não consegui gerar a voz para esse texto agora. Verifique a internet do PC e tente novamente.');
  }
}

export const VOICE_PRESETS = [
  { id: 'natural', label: 'Natural', description: 'Equilibrada — ritmo e timbre de conversa real.' },
  { id: 'warm', label: 'Grave e acolhedora', description: 'Mais corpo e calor na voz, ritmo tranquilo.' },
  { id: 'bright', label: 'Clara e animada', description: 'Mais presença e brilho, ritmo levemente rápido.' },
  { id: 'calm', label: 'Calma e suave', description: 'Ritmo pausado, ideal para recados e avisos.' },
];

export async function makeAnimatedSticker(video, meta = {}, options = {}) {
  const maxSeconds = Math.max(1, Math.min(10, Number(options.maxSeconds || 10)));
  const maxBytes = Number(options.maxBytes || ANIMATED_BYTES);
  if (!Buffer.isBuffer(video) || video.length < 16 || video.length > MAX_PUBLIC_VIDEO) {
    throw new Error('Use um vídeo MP4 curto de até 10 segundos (máximo 15 MB).');
  }
  if (video.toString('ascii', 4, 8) !== 'ftyp') {
    throw new Error('O vídeo recebido não é MP4. Envie ou encaminhe um vídeo .mp4 curto.');
  }
  const dir = await mkdtemp(join(tmpdir(), 'bmax-animacao-'));
  const input = join(dir, 'entrada.mp4');
  try {
    await writeFile(input, video, { mode: 0o600 });
    const presets = [
      [12, 512, 48],
      [10, 360, 36],
      [8, 300, 28],
      [7, 240, 22],
      [6, 200, 18],
      [5, 180, 14],
    ];
    let bestFallback = null;
    for (let idx = 0; idx < presets.length; idx++) {
      const [fps, size, quality] = presets[idx];
      const output = join(dir, `figurinha-${idx}.webp`);
      const filter = `fps=${fps},scale=${size}:${size}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${size}:${size}:(ow-iw)/2:(oh-ih)/2:color=0x00000000,setsar=1,format=yuva420p`;
      await run(
        ffmpegPath(),
        ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-ss', '0', '-i', input, '-t', String(maxSeconds), '-an', '-vf', filter, '-loop', '0', '-c:v', 'libwebp_anim', '-quality', String(quality), '-compression_level', '3', output],
        24_000
      );
      const info = await stat(output);
      if (info.size > 64) {
        const withExif = await attachStickerMetadata(await readFile(output), { ...meta, width: size, height: size });
        if (withExif.length <= maxBytes) return withExif;
        if (withExif.length <= SOUND_STICKER_BYTES && !bestFallback) bestFallback = withExif;
      }
    }
    if (options.allowSoundLimit && bestFallback) return bestFallback;
    throw new Error('Este vídeo ficou acima do limite de 500 KB do WhatsApp. Encaminhe um vídeo mais curto (até 10s).');
  } finally {
    await safeCleanup(dir);
  }
}

export async function extractVideoAudio(video, options = {}) {
  const maxSeconds = Math.max(1, Math.min(10, Number(options.maxSeconds || 10)));
  if (!Buffer.isBuffer(video) || video.length > MAX_PUBLIC_VIDEO || video.toString('ascii', 4, 8) !== 'ftyp') return null;
  const dir = await mkdtemp(join(tmpdir(), 'bmax-audio-'));
  const input = join(dir, 'entrada.mp4');
  const output = join(dir, 'trilha.mp3');
  try {
    await writeFile(input, video, { mode: 0o600 });
    try {
      await run(
        ffmpegPath(),
        ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-map', '0:a:0?', '-t', String(maxSeconds), '-vn', '-ac', '1', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '64k', output],
        15_000
      );
    } catch (error) {
      if (/no stream|stream map|matches no streams|does not contain any stream/i.test(String(error?.message))) return null;
      throw error;
    }
    const info = await stat(output);
    if (!info.isFile() || info.size < 500 || info.size > 512 * 1024) return null;
    const audio = await readFile(output);
    return audio.subarray(0, 3).toString() === 'ID3' || audio[0] === 0xff ? audio : null;
  } finally {
    await safeCleanup(dir);
  }
}

export function isPublicIPv4(address) {
  if (isIP(address) !== 4) return false;
  const [a, b, c] = address.split('.').map(Number);
  if (a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0 && c === 0) || (a === 192 && b === 0 && c === 2) || (a === 192 && b === 88 && c === 99) || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113)) return false;
  return true;
}

function safeDownloadUrl(input) {
  if (typeof input !== 'string' || input.length > 2048) throw new Error('Envie um link HTTPS público e direto para um arquivo MP4 de até 15 MB.');
  let url;
  try { url = new URL(input.trim()); } catch { throw new Error('Não reconheci o endereço. Envie um link HTTPS direto terminado em .mp4.'); }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') || !host || /(?:^|\.)(?:localhost|local|internal|test|lan|home|invalid)$/.test(host) || host.endsWith('.localhost')) {
    throw new Error('Por segurança, só aceito links HTTPS públicos, sem login embutido ou portas alternativas.');
  }
  if (isIP(host) === 6) throw new Error('Links IPv6 diretos não são aceitos. Use um domínio HTTPS público.');
  url.hash = '';
  return url;
}

function publicLookup(host) {
  return lookup(host, { family: 4, all: true, verbatim: true }).then(addresses => {
    if (!addresses.length || addresses.some(address => !isPublicIPv4(address.address))) throw new Error('O endereço não aponta para um servidor público seguro.');
    return addresses[0];
  }).catch(error => { if (error.message.includes('público seguro')) throw error; throw new Error('Não consegui validar o domínio para um download seguro.'); });
}

function requestMp4(url, address, redirects) {
  return new Promise((resolve, reject) => {
    const options = {
      protocol: 'https:', hostname: url.hostname, port: 443, method: 'GET', path: url.pathname + url.search, agent: false,
      servername: isIP(url.hostname) ? undefined : url.hostname,
      lookup: (_host, opts, callback) => { if (opts && typeof opts === 'object' && opts.all) callback(null, [address]); else callback(null, address.address, 4); },
      headers: { Accept: 'video/mp4', 'Accept-Encoding': 'identity', 'User-Agent': 'Bmax-2.0-WhatsAppBot/2.0', Connection: 'close' },
    };
    const req = https.request(options, res => {
      const status = res.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(status)) {
        const location = res.headers.location; res.resume();
        if (!location || redirects >= 3) { reject(new Error('O servidor redirecionou muitas vezes. Use o endereço direto do vídeo.')); return; }
        let next;
        try { next = safeDownloadUrl(new URL(location, url).toString()); } catch (e) { reject(e); return; }
        resolve(publicLookup(next.hostname).then(nextAddress => requestMp4(next, nextAddress, redirects + 1)));
        return;
      }
      if (status !== 200) { res.resume(); reject(new Error(status === 404 ? 'O arquivo MP4 não foi encontrado.' : 'O servidor do vídeo recusou o download (HTTP ' + status + '). Use um link direto acessível.')); return; }
      const mime = String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (mime !== 'video/mp4' && mime !== 'application/mp4') { res.resume(); reject(new Error('Este endereço não é um arquivo MP4 direto. Páginas de sites e links HLS (.m3u8) não são baixados.')); return; }
      const length = Number(res.headers['content-length'] || 0);
      if (length > MAX_PUBLIC_VIDEO) { res.resume(); reject(new Error('O vídeo ultrapassa o limite de 15 MB.')); return; }
      const chunks = []; let total = 0;
      res.on('data', chunk => { total += chunk.length; if (total > MAX_PUBLIC_VIDEO) { req.destroy(new Error('O vídeo ultrapassa o limite de 15 MB.')); return; } chunks.push(chunk); });
      res.once('error', reject);
      res.once('end', () => { const video = Buffer.concat(chunks, total); if (video.length < 16 || video.toString('ascii', 4, 8) !== 'ftyp') reject(new Error('O arquivo recebido não passou na validação MP4.')); else resolve({ buffer: video, size: video.length, url: url.hostname }); });
    });
    req.setTimeout(10_000, () => req.destroy(new Error('O servidor do vídeo demorou demais para responder.')));
    req.once('error', error => reject(error.message.includes('15 MB') || error.message.includes('demorou demais') ? error : new Error('Não consegui baixar este vídeo. Confira o link HTTPS público e tente novamente.')));
    req.end();
  });
}

export async function downloadDirectMp4(input) {
  const url = safeDownloadUrl(input);
  if (!/\.mp4$/i.test(url.pathname)) throw new Error('Use um link direto cujo arquivo termine em .mp4. Páginas de plataformas não são links diretos.');
  const address = await publicLookup(url.hostname);
  return requestMp4(url, address, 0);
}

// ---------- Figurinhas falantes SEM texto escrito (a fala vai só no áudio) ----------
async function framesToAnimatedWebp(frames, meta, { fps = 6, quality = 62 } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'bmax-talk-'));
  const outFile = join(dir, 'talk.webp');
  try {
    for (let i = 0; i < frames.length; i += 1) {
      await writeFile(join(dir, `q${String(i).padStart(2, '0')}.png`), frames[i], { mode: 0o600 });
    }
    for (const q of [quality, Math.max(30, quality - 18)]) {
      await run(ffmpegPath(), [
        '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
        '-framerate', String(fps), '-i', join(dir, 'q%02d.png'),
        '-vf', 'scale=512:512,format=yuva420p',
        '-loop', '0', '-c:v', 'libwebp_anim', '-quality', String(q), '-compression_level', '3',
        outFile,
      ], 15_000);
      const raw = await readFile(outFile);
      const out = await attachStickerMetadata(raw, { ...meta, width: 512, height: 512, emojis: ['😂'] });
      if (out.length <= SOUND_STICKER_BYTES) return out;
    }
    throw new Error('A figurinha animada ficou grande demais. Tente uma imagem mais simples.');
  } finally {
    await safeCleanup(dir);
  }
}

/** Foto "falando": leve balanço/zoom no ritmo da voz, sem nenhum texto por cima. */
export async function makeTalkingImageSticker(source, meta = {}) {
  if (!Buffer.isBuffer(source) || source.length < 16 || source.length > 8 * 1024 * 1024) {
    throw new Error('Envie ou responda a uma imagem JPEG, PNG ou WebP com até 5 MB.');
  }
  const base = await sharp(source, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'warning', animated: false })
    .rotate()
    .resize({ width: 470, height: 470, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  const poses = [
    { scale: 1, angle: 0, dy: 0 },
    { scale: 1.06, angle: -3, dy: -8 },
    { scale: 1.02, angle: 2, dy: -3 },
    { scale: 1.07, angle: 3, dy: -9 },
    { scale: 1, angle: -1, dy: 0 },
    { scale: 1.05, angle: -2, dy: -6 },
  ];
  const frames = [];
  for (const pose of poses) {
    const size = Math.round(470 * pose.scale);
    const layer = await sharp(base).resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .rotate(pose.angle, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png().toBuffer();
    const m = await sharp(layer).metadata();
    const w = Math.min(512, m.width || size);
    const h = Math.min(512, m.height || size);
    const fitted = (m.width || 0) > 512 || (m.height || 0) > 512
      ? await sharp(layer).resize(512, 512, { fit: 'inside' }).png().toBuffer() : layer;
    const left = Math.max(0, Math.round((512 - w) / 2));
    const top = Math.max(0, Math.min(512 - h, Math.round((512 - h) / 2 + pose.dy)));
    frames.push(await sharp({ create: { width: 512, height: 512, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: fitted, left, top }]).png().toBuffer());
  }
  return framesToAnimatedWebp(frames, meta, { fps: 6 });
}

const FACE_COLORS = {
  feliz: ['#ffd84d', '#f5a623'], engracado: ['#ffcf3f', '#ff8a3d'], surpreso: ['#9be7ff', '#4fb3e8'],
  bravo: ['#ff7a6b', '#d93a2b'], fofo: ['#ffb3d9', '#f06fb0'], dramatico: ['#c9a7ff', '#8f5cf0'], preguicoso: ['#b8e3a1', '#6fb552'],
};

function faceSvg(mood, mouthOpen, blink) {
  const [c1, c2] = FACE_COLORS[mood] || FACE_COLORS.feliz;
  const eyeY = 210;
  const eyes = blink
    ? `<path d="M170 ${eyeY} q25 12 50 0" stroke="#2b1d0e" stroke-width="10" fill="none" stroke-linecap="round"/><path d="M292 ${eyeY} q25 12 50 0" stroke="#2b1d0e" stroke-width="10" fill="none" stroke-linecap="round"/>`
    : mood === 'bravo'
      ? `<path d="M160 175 l70 22" stroke="#2b1d0e" stroke-width="12" stroke-linecap="round"/><path d="M352 175 l-70 22" stroke="#2b1d0e" stroke-width="12" stroke-linecap="round"/><circle cx="195" cy="${eyeY + 12}" r="20" fill="#2b1d0e"/><circle cx="317" cy="${eyeY + 12}" r="20" fill="#2b1d0e"/>`
      : `<ellipse cx="195" cy="${eyeY}" rx="24" ry="${mood === 'surpreso' ? 34 : 28}" fill="#fff"/><ellipse cx="317" cy="${eyeY}" rx="24" ry="${mood === 'surpreso' ? 34 : 28}" fill="#fff"/><circle cx="200" cy="${eyeY + 4}" r="13" fill="#2b1d0e"/><circle cx="322" cy="${eyeY + 4}" r="13" fill="#2b1d0e"/>`;
  const mouth = mouthOpen === 2
    ? '<ellipse cx="256" cy="345" rx="70" ry="52" fill="#5a1a14"/><ellipse cx="256" cy="372" rx="40" ry="18" fill="#ff6f8f"/>'
    : mouthOpen === 1
      ? '<ellipse cx="256" cy="340" rx="58" ry="28" fill="#5a1a14"/><ellipse cx="256" cy="355" rx="30" ry="9" fill="#ff6f8f"/>'
      : mood === 'bravo'
        ? '<path d="M200 350 q56 -30 112 0" stroke="#5a1a14" stroke-width="14" fill="none" stroke-linecap="round"/>'
        : '<path d="M190 325 q66 55 132 0" stroke="#5a1a14" stroke-width="14" fill="none" stroke-linecap="round"/>';
  const cheeks = mood === 'fofo' || mood === 'feliz' || mood === 'engracado'
    ? '<ellipse cx="150" cy="290" rx="28" ry="16" fill="#ff7aa8" opacity=".55"/><ellipse cx="362" cy="290" rx="28" ry="16" fill="#ff7aa8" opacity=".55"/>' : '';
  const waves = mouthOpen
    ? `<path d="M440 220 q22 36 0 72" stroke="${c2}" stroke-width="10" fill="none" stroke-linecap="round" opacity=".9"/><path d="M468 200 q34 56 0 112" stroke="${c2}" stroke-width="8" fill="none" stroke-linecap="round" opacity="${mouthOpen === 2 ? '.8' : '.35'}"/>` : '';
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
<defs><radialGradient id="g" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></radialGradient></defs>
<circle cx="256" cy="262" r="196" fill="url(#g)" stroke="#2b1d0e" stroke-width="10"/>${cheeks}${eyes}${mouth}${waves}</svg>`);
}

/** Carinha animada falando (sem texto) para !fst sem foto. */
export async function makeVoiceFaceSticker(mood = 'feliz', meta = {}) {
  const sequence = [[0, false], [1, false], [2, false], [1, false], [2, false], [0, true], [1, false], [2, false]];
  const frames = [];
  for (const [mouth, blink] of sequence) {
    frames.push(await sharp(faceSvg(mood, mouth, blink)).resize(512, 512).png().toBuffer());
  }
  return framesToAnimatedWebp(frames, meta, { fps: 7, quality: 70 });
}

// ---------- Corte automático de vídeo para figurinha com som (!fs) ----------
/** Converte "15", "1:05", "0:01:05" ou "15s" em segundos. Retorna null se inválido. */
export function parseStartTime(raw) {
  const t = String(raw || '').trim().toLowerCase().replace(/s$/, '');
  if (!t) return null;
  if (/^\d{1,5}(?:[.,]\d+)?$/.test(t)) return Number(t.replace(',', '.'));
  const m = t.match(/^(?:(\d{1,2}):)?(\d{1,3}):(\d{2})$/);
  if (m) return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return null;
}

/**
 * Corta o vídeo automaticamente para o tamanho de figurinha com som.
 * Mantém áudio, reduz resolução e devolve um MP4 leve pronto para !fs.
 * @returns {{ buffer: Buffer, start: number, seconds: number, trimmed: boolean, total: number }}
 */
export async function trimVideoForSticker(video, options = {}) {
  const maxSeconds = Math.max(1, Math.min(9.9, Number(options.maxSeconds || 9.9)));
  const total = Number(options.totalSeconds || 0);
  let start = Math.max(0, Number(options.start || 0));
  if (total > 0 && start >= total) {
    throw new Error(`O vídeo tem só ${Math.floor(total)}s — escolha um início menor (ex.: !fs ${Math.max(0, Math.floor(total - maxSeconds))}).`);
  }
  if (total > 0 && start + maxSeconds > total) start = Math.max(0, total - maxSeconds);
  if (!Buffer.isBuffer(video) || video.length < 16) throw new Error('Vídeo inválido para figurinha.');
  const needsCut = start > 0 || total === 0 || total > maxSeconds + 0.2 || video.length > MAX_PUBLIC_VIDEO;
  if (!needsCut && video.toString('ascii', 4, 8) === 'ftyp') {
    return { buffer: video, start: 0, seconds: total || maxSeconds, trimmed: false, total };
  }
  const dir = await mkdtemp(join(tmpdir(), 'bmax-corte-'));
  const input = join(dir, 'entrada.bin');
  const output = join(dir, 'corte.mp4');
  try {
    await writeFile(input, video, { mode: 0o600 });
    const base = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-ss', start.toFixed(2), '-i', input, '-t', maxSeconds.toFixed(2)];
    const videoArgs = ['-map', '0:v:0', '-vf', "scale='min(512,iw)':-2,fps=15", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-pix_fmt', 'yuv420p'];
    try {
      await run(ffmpegPath(), [...base, ...videoArgs, '-map', '0:a:0?', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', output], 45_000);
    } catch {
      // alguns arquivos têm faixa de áudio quebrada: tenta só o vídeo
      await run(ffmpegPath(), [...base, ...videoArgs, '-an', '-movflags', '+faststart', output], 45_000);
    }
    const buffer = await readFile(output);
    if (buffer.length < 64) throw new Error('Não consegui cortar esse vídeo. Tente outro arquivo.');
    const seconds = total > 0 ? Math.min(maxSeconds, total - start) : maxSeconds;
    return { buffer, start, seconds: Math.round(seconds * 10) / 10, trimmed: true, total };
  } finally {
    await safeCleanup(dir);
  }
}
