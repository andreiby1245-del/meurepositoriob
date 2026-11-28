import { getWorkspace } from '@/lib/workspace';
import { BOT_CHANGELOG, BOT_RELEASE, buildPackageJson, gitBlobSha, readBotScripts } from '@/lib/bot-files';
import { createHash } from 'node:crypto';

export const dynamic = 'force-dynamic';

/**
 * Manifesto de atualização ao vivo para o bot local (http://127.0.0.1:3001 → Atualizações).
 * GET /api/update              → { version, notes, files: [{ path, sha, size }] }
 * GET /api/update?file=app.mjs → conteúdo bruto do arquivo
 */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const scripts = await readBotScripts();
    let author = 'Andrey';
    try { author = (await getWorkspace()).settings.author || author; } catch {}
    const files: Record<string, string> = { ...scripts, 'package.json': buildPackageJson(author) };

    const wanted = url.searchParams.get('file');
    if (wanted) {
      if (!Object.prototype.hasOwnProperty.call(files, wanted)) {
        return Response.json({ error: 'Arquivo não faz parte da atualização.' }, { status: 404 });
      }
      const type = wanted.endsWith('.html') ? 'text/html' : wanted.endsWith('.css') ? 'text/css' : wanted.endsWith('.json') ? 'application/json' : 'text/javascript';
      return new Response(files[wanted], {
        headers: { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' },
      });
    }

    const list = Object.entries(files).map(([path, content]) => ({
      path,
      sha: gitBlobSha(content),
      size: Buffer.byteLength(content, 'utf8'),
    }));
    const version = `${BOT_RELEASE}-${createHash('sha1').update(list.map(f => f.path + f.sha).join('|')).digest('hex').slice(0, 7)}`;
    return Response.json(
      { app: 'bmax-2.0', version, release: BOT_RELEASE, builtAt: new Date().toISOString(), notes: BOT_CHANGELOG, files: list },
      { headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } },
    );
  } catch {
    return Response.json({ error: 'Não foi possível montar o manifesto de atualização.' }, { status: 500 });
  }
}
