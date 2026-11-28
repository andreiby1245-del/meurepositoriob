import { getWorkspace, appendWorkspaceLog } from '@/lib/workspace';
import { runAiAssistant } from '@/bot/ai.mjs';
import { searchWeb, searchWebResults } from '@/bot/search.mjs';
import { reply } from '@/bot/engine.mjs';
import { randomUUID } from 'node:crypto';

export const dynamic = 'force-dynamic';

function guard(request: Request) {
  const origin = request.headers.get('origin');
  if (
    request.headers.get('sec-fetch-site') === 'cross-site' ||
    (origin && ![request.headers.get('host'), request.headers.get('x-forwarded-host')].includes(new URL(origin).host))
  ) {
    return Response.json({ error: 'Origem não permitida.' }, { status: 403 });
  }
  if (!request.headers.get('content-type')?.includes('application/json')) {
    return Response.json({ error: 'Envie dados JSON.' }, { status: 415 });
  }
  return null;
}

export async function POST(request: Request) {
  const blocked = guard(request);
  if (blocked) return blocked;

  try {
    const raw = await request.text();
    if (raw.length > 6000) return Response.json({ error: 'Mensagem muito grande.' }, { status: 413 });
    const body = JSON.parse(raw || '{}') as { input?: string };
    const input = String(body.input || '').trim().slice(0, 400);
    if (input.length < 2) return Response.json({ error: 'Escreva ao menos duas letras.' }, { status: 400 });

    const w = await getWorkspace();
    const settings = {
      name: w.settings.name,
      author: w.settings.author,
      prefix: w.settings.prefix,
      greeting: w.settings.greeting,
      openaiKey: w.settings.openaiKey,
      braveKey: w.settings.braveKey,
    };

    const result = await runAiAssistant({
      text: input,
      context: {},
      settings,
      searchImpl: async (query: string, options?: { raw?: boolean }) => {
        if (options?.raw) {
          const { searchWebResults } = await import('@/bot/search.mjs');
          return searchWebResults(query, { braveKey: w.settings.braveKey });
        }
        return searchWeb(query, { braveKey: w.settings.braveKey });
      },
    });

    await appendWorkspaceLog({ id: randomUUID(), at: new Date().toISOString(), level: 'CMD', text: input });

    if (result.mode === 'route' && result.command) {
      await appendWorkspaceLog({
        id: randomUUID(),
        at: new Date().toISOString(),
        level: 'AI',
        text: `IA roteou "${input.slice(0, 40)}" → ${w.settings.prefix}${result.command} (${Math.round(result.confidence * 100)}%)`,
      });

      const cmdName = result.command;
      const args = String(result.args || '').trim();
      let replyText = '';

      // Pesquisa: a IA executa de verdade e devolve o resumo com fontes
      if (cmdName === 'p') {
        try {
          const results = await searchWebResults(args || input, { braveKey: w.settings.braveKey });
          const { summarizeForWhatsApp } = await import('@/bot/ai.mjs');
          replyText = summarizeForWhatsApp(results, args || input) || '';
        } catch {}
        if (!replyText) {
          try {
            replyText = await searchWeb(args || input, { braveKey: w.settings.braveKey });
          } catch (error) {
            replyText = `Não consegui pesquisar agora: ${error instanceof Error ? error.message : 'erro'}`;
          }
        }
      } else {
        const actions: Record<string, string> = {
          f: `🖼️ Entendi! No WhatsApp eu transformaria a foto em *figurinha* com pacote ${w.settings.name} e autoria ${w.settings.author}.\n\nNo chat: envie a foto com a legenda *${w.settings.prefix}f*${args ? ' ' + args : ''} ou responda a foto com esse comando.`,
          fs: `🔊 Entendi! Eu geraria uma *figurinha com som nativo* (ícone 🔊).\n\nNo chat: envie ou responda um vídeo curto (até 10s) ou foto com *${w.settings.prefix}fs*.`,
          fst: `🎙️ Entendi! Eu criaria uma figurinha com *voz humanizada* falando${args ? `: "${args}"` : ' o seu texto'}.\n\nNo chat: *${w.settings.prefix}fst${args ? ' ' + args : ' seu texto'}*`,
          a: `🎞️ Entendi! Eu animaria o vídeo em figurinha WebP + áudio do trecho.\n\nNo chat: envie ou responda um vídeo MP4 curto com *${w.settings.prefix}a*.`,
          b: `📥 Entendi! Eu baixaria o vídeo${args ? ` de ${args}` : ''} e enviaria no chat.\n\nNo chat: *${w.settings.prefix}b${args ? ' ' + args : ' <link>'}*`,
          ajuda: reply(w, `${w.settings.prefix}ajuda`) || '',
        };
        replyText = actions[cmdName] || `Entendi! Isso aciona *${w.settings.prefix}${cmdName}*${args ? ' ' + args : ''} no WhatsApp.`;
      }

      await appendWorkspaceLog({ id: randomUUID(), at: new Date().toISOString(), level: 'BOT', text: replyText.slice(0, 300) });
      return Response.json({
        mode: 'route',
        command: cmdName,
        args,
        intent: result.intent,
        confidence: result.confidence,
        reply: replyText,
      });
    }

    await appendWorkspaceLog({
      id: randomUUID(),
      at: new Date().toISOString(),
      level: 'AI',
      text: `IA respondeu (${result.intent}, ${Math.round(result.confidence * 100)}%).`,
    });
    await appendWorkspaceLog({
      id: randomUUID(),
      at: new Date().toISOString(),
      level: 'BOT',
      text: String(result.reply || '').slice(0, 300),
    });

    return Response.json({
      mode: 'reply',
      command: null,
      args: result.args,
      intent: result.intent,
      confidence: result.confidence,
      reply: result.reply,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Falha ao processar a IA.';
    return Response.json({ error: message }, { status: 400 });
  }
}
