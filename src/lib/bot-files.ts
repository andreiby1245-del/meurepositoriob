import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

/** Versão do bot exportado. Suba este número a cada atualização publicada. */
export const BOT_VERSION = '2.8.0';

/** Resumo do que mudou; aparece no painel do PC antes de importar. */
export const BOT_RELEASE_NOTES =
  'v2.8.0 — !fsw aceita o link de um som do Myinstants ou do Melhores Memes; pesquisa !p com APIs Tavily e Serper (além da Brave); !ping mostra o tempo de geração das figurinhas; boas-vindas com menção e cartão de imagem; sons baixados ficam em cache (mais rápidos).';

/** Arquivos de código do bot: usados no ZIP (/api/export) e na origem de atualizações (/api/update). */
export const BOT_SCRIPT_FILES = [
  'main.mjs',
  'nucleo.mjs',
  'memes.mjs',
  'memory.mjs',
  'matcher.mjs',
  'images.mjs',
  'taste.mjs',
  'sound-menu.mjs',
  'greeter.mjs',
  'menu.mjs',
  'wa-client.mjs',
  'sound-sticker.mjs',
  'ai.mjs',
  'llm.mjs',
  'games.mjs',
  'store.mjs',
  'defaults.mjs',
  'updater.mjs',
  'channel.mjs',
  'engine.mjs',
  'media.mjs',
  'search.mjs',
  'download.mjs',
  'panel.html',
  'panel-extra.js',
  'panel-extra.css',
  'panel-plus.js',
  'panel-plus.css',
] as const;

export function botPackageJson(author: string) {
  return {
    name: 'bmax-2-0-whatsapp-pc',
    version: BOT_VERSION,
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
  };
}

export function botDir() {
  return path.join(process.cwd(), 'src', 'bot');
}

export async function readBotScripts(): Promise<Map<string, Buffer>> {
  const dir = botDir();
  const buffers = await Promise.all(BOT_SCRIPT_FILES.map(name => readFile(path.join(dir, name))));
  return new Map(BOT_SCRIPT_FILES.map((name, index) => [name as string, buffers[index]]));
}

/** Mesmo hash que o Git usa por arquivo; o atualizador do bot compara com o que está no PC. */
export function gitBlobSha(buffer: Buffer): string {
  return createHash('sha1').update(`blob ${buffer.length}\0`).update(buffer).digest('hex');
}
