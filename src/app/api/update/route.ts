import { zipSync } from 'fflate';
import { getWorkspace } from '@/lib/workspace';
import { BOT_RELEASE_NOTES, BOT_VERSION, botPackageJson, gitBlobSha, readBotScripts } from '@/lib/bot-files';

export const dynamic = 'force-dynamic';

/**
 * Origem de atualizações do bot local.
 *
 *   GET /api/update             → lista { version, notes, files: [{ name, sha, size }] }
 *   GET /api/update?file=nome   → conteúdo do arquivo
 *   GET /api/update?format=zip  → pasta bmax-2.0 pronta para enviar ao GitHub
 *
 * O painel em http://127.0.0.1:3001 compara esses hashes com os arquivos do PC,
 * baixa só o que mudou e religa o núcleo sozinho. Só código do bot é servido —
 * nunca o config.json, chaves ou a sessão do WhatsApp.
 */
async function loadFiles(): Promise<Map<string, Buffer>> {
  const files = await readBotScripts();
  let author = 'Andrey';
  try {
    author = (await getWorkspace()).settings.author || author;
  } catch {
    // Sem banco, o pacote ainda pode ser servido com a autoria padrão.
  }
  files.set('package.json', Buffer.from(JSON.stringify(botPackageJson(author), null, 2), 'utf8'));
  return files;
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const wanted = url.searchParams.get('file');
    const files = await loadFiles();

    if (wanted !== null) {
      const content = files.get(wanted);
      if (!content) return Response.json({ error: 'Arquivo não faz parte do pacote do bot.' }, { status: 404 });
      return new Response(new Uint8Array(content), {
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(content.length),
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    if (url.searchParams.get('format') === 'zip') {
      // Mesmos arquivos da lista, dentro de bmax-2.0/ — sem config.json, para não trocar o do repositório.
      const archive = zipSync(Object.fromEntries([...files].map(([name, content]) => ['bmax-2.0/' + name, new Uint8Array(content)])));
      return new Response(Buffer.from(archive), {
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="bmax-2.0-atualizacao-v${BOT_VERSION}.zip"`,
          'Content-Length': String(archive.length),
          'Cache-Control': 'no-store',
        },
      });
    }

    return Response.json(
      {
        name: 'bmax-2.0',
        version: BOT_VERSION,
        notes: BOT_RELEASE_NOTES,
        generatedAt: new Date().toISOString(),
        files: [...files].map(([name, content]) => ({ name, sha: gitBlobSha(content), size: content.length })),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    return Response.json({ error: 'Não foi possível montar o pacote de atualização.' }, { status: 500 });
  }
}
