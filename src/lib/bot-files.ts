import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

/** Arquivos do bot exportados no ZIP e servidos pela atualização ao vivo (/api/update). */
export const BOT_SCRIPT_NAMES = [
  'main.mjs', 'app.mjs', 'wa-client.mjs', 'sound-sticker.mjs', 'ai.mjs', 'llm.mjs', 'store.mjs', 'games.mjs',
  'updater.mjs', 'channel.mjs', 'engine.mjs', 'media.mjs', 'search.mjs', 'download.mjs',
  'panel.html', 'panel-extra.js', 'panel-extra.css', 'panel-update.js',
] as const;

export const BOT_RELEASE = '2.2.2';

export const BOT_CHANGELOG = [
  `Bmax ${BOT_RELEASE}`,
  '• NOVO: modo somente comandos — o bot ignora conversa comum e só responde a !comandos (sugere o certo em erros de digitação, ex.: !rakn → !rank).',
  '• Jogos aceitam resposta também por !r resposta.',
  '• NOVO: !fs corta vídeos longos automaticamente (~10s). Escolha o trecho com !fs 15 ou !fs 1:05.',
  '• Atualização ao vivo pelo painel 127.0.0.1:3001 (sem fechar a janela, com backup e rollback automático).',
  '• Voz das figurinhas detecta o que há na imagem e cria falas divertidas — sem texto escrito na figurinha.',
  '• IA gratuita em cadeia: Gemini → Groq → OpenAI → Pollinations, com limite diário por usuário e avisos.',
  '• Jogos com dificuldade (!quiz, !adivinha, !embaralha) e rank interno com pontos (!rank, !pontos).',
  '• Intervalos inteligentes entre comandos, configuráveis no painel, com aviso único de espera.',
].join('\n');

export function botDir() {
  return path.join(process.cwd(), 'src', 'bot');
}

export function gitBlobSha(content: string | Buffer) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  return createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
}

export function buildPackageJson(author: string) {
  return JSON.stringify({
    name: 'bmax-2-0-whatsapp-pc',
    version: BOT_RELEASE,
    private: true,
    type: 'module',
    author,
    engines: { node: '>=20' },
    dependencies: {
      baileys: '7.0.0-rc14',
      protobufjs: '^7.5.6',
      qrcode: '^1.5.4',
      'qrcode-terminal': '^0.12.0',
      sharp: '^0.34.5',
    },
    scripts: {
      start: 'node --env-file-if-exists=.env main.mjs',
      console: 'node main.mjs --console',
    },
  }, null, 2);
}

export async function readBotScripts(): Promise<Record<string, string>> {
  const dir = botDir();
  const entries = await Promise.all(BOT_SCRIPT_NAMES.map(async name => [name, await readFile(path.join(dir, name), 'utf8')] as const));
  return Object.fromEntries(entries);
}

export function publicOrigin(request: Request) {
  const url = new URL(request.url);
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host') || url.host;
  const proto = request.headers.get('x-forwarded-proto') || url.protocol.replace(':', '');
  return `${proto.split(',')[0].trim()}://${host.split(',')[0].trim()}`;
}
