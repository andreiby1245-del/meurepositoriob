import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import https from 'node:https';

export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const MAX_PUBLIC_VIDEO = MAX_VIDEO_BYTES;

const PLATFORM_PATTERNS = [
  { id: 'instagram', re: /(^|\.)instagram\.com$/i, label: 'Instagram' },
  { id: 'tiktok', re: /(^|\.)(tiktok\.com|vm\.tiktok\.com|vt\.tiktok\.com)$/i, label: 'TikTok' },
  { id: 'youtube', re: /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/i, label: 'YouTube' },
  { id: 'twitter', re: /(^|\.)(twitter\.com|x\.com|t\.co)$/i, label: 'X/Twitter' },
  { id: 'facebook', re: /(^|\.)(facebook\.com|fb\.watch|fb\.com)$/i, label: 'Facebook' },
  { id: 'kwai', re: /(^|\.)(kwai\.com|kwai\.video|kw\.ai)$/i, label: 'Kwai' },
  { id: 'pinterest', re: /(^|\.)(pinterest\.com|pin\.it)$/i, label: 'Pinterest' },
  { id: 'reddit', re: /(^|\.)(reddit\.com|redd\.it)$/i, label: 'Reddit' },
  { id: 'vimeo', re: /(^|\.)(vimeo\.com)$/i, label: 'Vimeo' },
  { id: 'twitch', re: /(^|\.)(twitch\.tv|clips\.twitch\.tv)$/i, label: 'Twitch' },
  { id: 'dailymotion', re: /(^|\.)(dailymotion\.com|dai\.ly)$/i, label: 'Dailymotion' },
  { id: 'streamable', re: /(^|\.)(streamable\.com)$/i, label: 'Streamable' },
  { id: 'threads', re: /(^|\.)(threads\.net|threads\.com)$/i, label: 'Threads' },
  { id: 'tumblr', re: /(^|\.)(tumblr\.com)$/i, label: 'Tumblr' },
  { id: 'bsky', re: /(^|\.)(bsky\.app)$/i, label: 'Bluesky' },
  { id: 'loom', re: /(^|\.)(loom\.com)$/i, label: 'Loom' },
  { id: 'vk', re: /(^|\.)(vk\.com|vkvideo\.ru)$/i, label: 'VK' },
  { id: 'rumble', re: /(^|\.)(rumble\.com)$/i, label: 'Rumble' },
  { id: 'odysee', re: /(^|\.)(odysee\.com)$/i, label: 'Odysee' },
];

export function detectPlatform(rawUrl) {
  try {
    const url = new URL(String(rawUrl).trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    for (const p of PLATFORM_PATTERNS) {
      if (p.re.test(host) || p.re.test(url.hostname.toLowerCase())) return p;
    }
    return null;
  } catch {
    return null;
  }
}

export function isPlatformUrl(rawUrl) {
  return Boolean(detectPlatform(rawUrl));
}

function ytDlpPath() {
  if (process.env.YT_DLP_PATH) return process.env.YT_DLP_PATH;
  if (process.platform === 'win32') {
    const local = join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links', 'yt-dlp.exe');
    if (existsSync(/* turbopackIgnore: true */ local)) return local;
    const local2 = join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python312', 'Scripts', 'yt-dlp.exe');
    if (existsSync(/* turbopackIgnore: true */ local2)) return local2;
    return 'yt-dlp';
  }
  const home = process.env.HOME || process.env.USERPROFILE || '';
  const candidates = [
    join(home, '.local', 'bin', 'yt-dlp'),
    '/usr/local/bin/yt-dlp',
    '/usr/bin/yt-dlp',
  ];
  for (const c of candidates) {
    if (existsSync(/* turbopackIgnore: true */ c)) return c;
  }
  return 'yt-dlp';
}

function runYtDlp(args, timeout = 90_000, guard = null) {
  return new Promise((resolve, reject) => {
    const bin = ytDlpPath();
    let child;
    try {
      child = spawn(/* turbopackIgnore: true */ bin, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch {
      reject(new Error('yt-dlp não encontrado. Windows: winget install yt-dlp.yt-dlp; Linux/macOS: pip install -U yt-dlp.'));
      return;
    }
    let stdout = '';
    let stderr = '';
    let exceeded = false;
    let checking = false;
    const stop = () => { clearTimeout(timer); if (watchdog) clearInterval(watchdog); };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('O download demorou demais (limite de 90s). Tente um vídeo mais curto.'));
    }, timeout);
    const watchdog = guard?.directory ? setInterval(async () => {
      if (checking || exceeded) return;
      checking = true;
      try {
        const files = await readdir(guard.directory);
        let total = 0;
        for (const filename of files) {
          const info = await stat(join(guard.directory, filename)).catch(() => null);
          if (info?.isFile()) total += info.size;
          if (total > guard.maxBytes) {
            exceeded = true;
            child.kill('SIGKILL');
            break;
          }
        }
      } catch {} finally { checking = false; }
    }, 250) : null;
    child.stdout.on('data', c => { if (stdout.length < 100_000) stdout += c.toString(); });
    child.stderr.on('data', c => { if (stderr.length < 30_000) stderr += c.toString(); });
    child.once('error', error => {
      stop();
      reject(error.code === 'ENOENT'
        ? new Error('yt-dlp não encontrado. Windows: winget install yt-dlp.yt-dlp; Linux/macOS: pip install -U yt-dlp.')
        : new Error('Falha ao executar yt-dlp: ' + (error.message || error)));
    });
    child.once('close', code => {
      stop();
      if (exceeded) reject(new Error('O vídeo excedeu o limite de segurança de 50 MB; download interrompido.'));
      else resolve({ code, stdout, stderr });
    });
  });
}

function friendlyYtError(stderr, platform) {
  const text = String(stderr || '');
  if (/sign in|login|cookies|not a bot|empty media|not granting access|private|age-restricted|login required/i.test(text)) {
    return (
      `O ${platform || 'site'} pediu login/cookies para esse vídeo.\n` +
      'Tente um vídeo *público* (Reels/TikTok/Shorts abertos) ou, se for seu, exporte os cookies do navegador.\n' +
      'Dica: vídeos privados ou com restrição de idade não baixam sem cookies.'
    );
  }
  if (/requested format is not available|no video formats|format is not available/i.test(text)) {
    return `Não achei formato de vídeo disponível nesse link do ${platform || 'site'}. Tente outro Reels/TikTok/Shorts público.`;
  }
  if (/unsupported url|is not a valid url|unable to extract/i.test(text)) {
    return 'Esse link não parece ser de Instagram, TikTok ou YouTube. Envie o link completo do Reels/TikTok/Shorts.';
  }
  if (/http error 403|forbidden|blocked/i.test(text)) {
    return `O ${platform || 'site'} bloqueou o download agora. Aguarde um pouco e tente outro link público.`;
  }
  if (/enoent|not found|no such file/i.test(text)) {
    return (
      'yt-dlp não está instalado no PC.\n' +
      'Windows: winget install yt-dlp.yt-dlp\n' +
      'Linux/Mac: pip install -U yt-dlp\n' +
      'Reinicie o bot depois.'
    );
  }
  const short = text.split('\n').filter(Boolean).slice(-3).join(' ').slice(0, 220);
  return short
    ? `Não consegui baixar esse vídeo do ${platform || 'site'}. ${short}`
    : `Não consegui baixar esse vídeo do ${platform || 'site'}. Tente outro link público de Reels/TikTok/Shorts.`;
}

export async function downloadPlatformVideo(rawUrl, options = {}) {
  const platform = detectPlatform(rawUrl);
  if (!platform) {
    throw new Error(
      'Envie um link de *Instagram Reels*, *TikTok* ou *YouTube/Shorts*.\n' +
      `Exemplo: ${options.prefix || '!'}b https://www.instagram.com/reel/...`
    );
  }

  const url = new URL(String(rawUrl).trim());
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) {
    throw new Error('Use um link HTTPS público da plataforma, sem credenciais ou porta alternativa.');
  }

  const dir = await mkdtemp(join(tmpdir(), 'bmax-dl-'));
  const outTemplate = join(dir, 'video.%(ext)s');
  const maxBytes = Math.min(MAX_VIDEO_BYTES, Math.max(1, Number(options.maxBytes) || MAX_VIDEO_BYTES));

  try {
    const args = [
      '--no-playlist',
      '--no-warnings',
      '--no-progress',
      '--socket-timeout', '12',
      '--retries', '2',
      '--fragment-retries', '2',
      '--max-filesize', String(Math.floor(maxBytes / (1024 * 1024))) + 'M',
      '--merge-output-format', 'mp4',
      '-f', 'best[ext=mp4][height<=720]/best[ext=mp4]/18/best[height<=720]/best',
      '-o', outTemplate,
      '--restrict-filenames',
      '--no-part',
      '--extractor-args', 'youtube:player_client=android,web',
      '--print', 'after_move:%(title)s',
    ];

    if (options.cookiesFile && existsSync(/* turbopackIgnore: true */ options.cookiesFile)) {
      args.push('--cookies', options.cookiesFile);
    }

    args.push(url.toString());

    if (options.runImpl) {
      const result = await options.runImpl(args, platform, dir, outTemplate);
      if (!result || !Buffer.isBuffer(result.buffer) || result.buffer.length > maxBytes || result.size > maxBytes) {
        throw new Error('O vídeo excedeu o limite de segurança de 50 MB.');
      }
      return result;
    }

    const { code, stderr, stdout } = await runYtDlp(args, options.timeout || 90_000, { directory: dir, maxBytes });
    if (code !== 0) {
      throw new Error(friendlyYtError(stderr || stdout, platform.label));
    }

    const files = await readdir(dir);
    const videoName = files.find(f => /\.(mp4|mkv|webm|mov|m4v)$/i.test(f)) || files.find(f => !f.endsWith('.part'));
    if (!videoName) {
      throw new Error(friendlyYtError(stderr || 'Nenhum arquivo foi gerado.', platform.label));
    }

    const filePath = join(dir, videoName);
    const info = await stat(filePath);
    if (info.size < 256) {
      throw new Error('O vídeo baixado ficou vazio. Tente outro link público.');
    }
    if (info.size > maxBytes) {
      throw new Error(`O vídeo tem ${(info.size / (1024 * 1024)).toFixed(1)} MB. Limite: ${Math.round(maxBytes / (1024 * 1024))} MB. Tente um Reels/Shorts mais curto.`);
    }

    const buffer = await readFile(filePath);
    const title = String(stdout.split(/\r?\n/).filter(Boolean).at(-1) || '').replace(/[\r\n\u0000-\u001f]/g, ' ').slice(0, 80);

    return {
      buffer,
      size: info.size,
      platform: platform.label,
      platformId: platform.id,
      title,
      url: url.toString(),
      ext: videoName.split('.').pop() || 'mp4',
    };
  } finally {
    try {
      await rm(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
    } catch {}
  }
}

export function isPublicIPv4(address) {
  if (isIP(address) !== 4) return false;
  const [a, b, c] = address.split('.').map(Number);
  if (a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0 && c === 0) || (a === 192 && b === 0 && c === 2) || (a === 192 && b === 88 && c === 99) || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113)) return false;
  return true;
}

function safeDownloadUrl(input) {
  if (typeof input !== 'string' || input.length > 2048) throw new Error('Envie um link HTTPS público e direto para um arquivo MP4.');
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
  }).catch(error => {
    if (error.message.includes('público seguro')) throw error;
    throw new Error('Não consegui validar o domínio para um download seguro.');
  });
}

function requestMp4(url, address, redirects) {
  return new Promise((resolve, reject) => {
    const options = {
      protocol: 'https:', hostname: url.hostname, port: 443, method: 'GET', path: url.pathname + url.search, agent: false,
      servername: isIP(url.hostname) ? undefined : url.hostname,
      lookup: (_host, opts, callback) => {
        if (opts && typeof opts === 'object' && opts.all) callback(null, [address]);
        else callback(null, address.address, 4);
      },
      headers: { Accept: 'video/mp4', 'Accept-Encoding': 'identity', 'User-Agent': 'Bmax-2.0-WhatsAppBot/2.0', Connection: 'close' },
    };
    const req = https.request(options, res => {
      const status = res.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(status)) {
        const location = res.headers.location;
        res.resume();
        if (!location || redirects >= 3) {
          reject(new Error('O servidor redirecionou muitas vezes. Use o endereço direto do vídeo.'));
          return;
        }
        let next;
        try { next = safeDownloadUrl(new URL(location, url).toString()); } catch (e) { reject(e); return; }
        resolve(publicLookup(next.hostname).then(nextAddress => requestMp4(next, nextAddress, redirects + 1)));
        return;
      }
      if (status !== 200) {
        res.resume();
        reject(new Error(status === 404 ? 'O arquivo MP4 não foi encontrado.' : 'O servidor do vídeo recusou o download (HTTP ' + status + ').'));
        return;
      }
      const mime = String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (mime !== 'video/mp4' && mime !== 'application/mp4') {
        res.resume();
        reject(new Error('Este endereço não é um arquivo MP4 direto. Para Instagram/TikTok/YouTube use !b com o link do Reels/TikTok/Shorts.'));
        return;
      }
      const length = Number(res.headers['content-length'] || 0);
      if (length > MAX_PUBLIC_VIDEO) {
        res.resume();
        reject(new Error('O vídeo ultrapassa o limite de 50 MB para links .mp4 diretos.'));
        return;
      }
      const chunks = [];
      let total = 0;
      res.on('data', chunk => {
        total += chunk.length;
        if (total > MAX_PUBLIC_VIDEO) {
          req.destroy(new Error('O vídeo ultrapassa o limite de 50 MB.'));
          return;
        }
        chunks.push(chunk);
      });
      res.once('error', reject);
      res.once('end', () => {
        const video = Buffer.concat(chunks, total);
        if (video.length < 16 || video.toString('ascii', 4, 8) !== 'ftyp') {
          reject(new Error('O arquivo recebido não passou na validação MP4.'));
        } else {
          resolve({ buffer: video, size: video.length, url: url.hostname, platform: 'Link direto', title: '' });
        }
      });
    });
    req.setTimeout(10_000, () => req.destroy(new Error('O servidor do vídeo demorou demais para responder.')));
    req.once('error', error => reject(
      error.message.includes('50 MB') || error.message.includes('demorou demais')
        ? error
        : new Error('Não consegui baixar este vídeo. Confira o link HTTPS público e tente novamente.')
    ));
    req.end();
  });
}

export async function downloadDirectMp4(input) {
  const url = safeDownloadUrl(input);
  if (!/\.mp4$/i.test(url.pathname)) {
    throw new Error('Use um link direto terminado em .mp4, ou um link de Instagram/TikTok/YouTube com o comando de download.');
  }
  const address = await publicLookup(url.hostname);
  return requestMp4(url, address, 0);
}

export async function downloadVideo(rawUrl, options = {}) {
  const text = String(rawUrl || '').trim().split(/\s/)[0];
  if (!text) {
    throw new Error(
      `Envie o link do vídeo.\n` +
      `Ex.: ${options.prefix || '!'}b https://www.instagram.com/reel/...\n` +
      `${options.prefix || '!'}b https://www.tiktok.com/@user/video/...\n` +
      `${options.prefix || '!'}b https://youtube.com/shorts/...`
    );
  }
  if (isPlatformUrl(text)) {
    return downloadPlatformVideo(text, options);
  }
  try {
    return await downloadDirectMp4(text);
  } catch (error) {
    if (detectPlatform(text)) throw error;
    throw new Error(
      String(error?.message || error) +
      `\n\nPara Instagram, TikTok ou YouTube, envie o link do Reels/TikTok/Shorts com ${options.prefix || '!'}b`
    );
  }
}

export { ytDlpPath, friendlyYtError };
