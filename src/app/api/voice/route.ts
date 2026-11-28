import { getWorkspace } from '@/lib/workspace';
import { textToSpeechMp3 } from '@/bot/media.mjs';

export const dynamic = 'force-dynamic';

const ALLOWED = new Set(['natural', 'warm', 'bright', 'calm', 'fun']);

export async function POST(request: Request) {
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

  try {
    const raw = await request.text();
    if (raw.length > 4000) return Response.json({ error: 'Requisição muito grande.' }, { status: 413 });
    const body = JSON.parse(raw || '{}') as { preset?: string; text?: string; humanized?: boolean };

    const w = await getWorkspace();
    const preset = ALLOWED.has(String(body.preset)) ? String(body.preset) : (w.settings.voicePreset || 'natural');
    const text = String(body.text || `Olá! Eu sou o ${w.settings.name}, criado por ${w.settings.author}.`).slice(0, 220);
    const humanized = typeof body.humanized === 'boolean' ? body.humanized : w.settings.voiceHumanized !== false;

    const mp3 = await textToSpeechMp3(text, { voicePreset: preset, humanize: humanized });

    return new Response(new Uint8Array(mp3), {
      headers: {
        'Content-Type': 'audio/mpeg',
        'Content-Length': String(mp3.length),
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Não foi possível gerar a prévia de voz.';
    return Response.json({ error: message }, { status: 400 });
  }
}
