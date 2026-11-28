import { getWhatsAppController, waitForQrOrOpen } from '@/lib/whatsapp-session';
import { getWorkspace, updateWorkspace } from '@/lib/workspace';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const controller = getWhatsAppController();
    if (new URL(request.url).searchParams.get('groups') === '1') {
      return Response.json({ groups: await controller.getGroups() }, { headers: { 'Cache-Control': 'no-store' } });
    }
    return Response.json({ state: controller.getState() }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ error: 'Não foi possível consultar o WhatsApp Web.' }, { status: 500 });
  }
}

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
    if (raw.length > 4096) return Response.json({ error: 'Requisição muito grande.' }, { status: 413 });
    const body = JSON.parse(raw || '{}') as { action?: string; phone?: string };
    const controller = getWhatsAppController();
    const entered = typeof body.phone === 'string' ? body.phone.replace(/\D/g, '') : '';
    if (body.phone && !/^\d{10,15}$/.test(entered)) {
      return Response.json({ error: 'Use o número completo com DDI + DDD + telefone (ex.: 5511999999999).' }, { status: 400 });
    }
    if (entered && ['connect', 'reset', 'pair'].includes(body.action || '')) {
      const w = await getWorkspace();
      if (w.settings.pairingPhone !== entered) {
        await updateWorkspace({ type: 'settings', settings: { ...w.settings, pairingPhone: entered } });
      }
    }

    if (body.action === 'connect') {
      await controller.connect(entered || undefined);
      const state = await waitForQrOrOpen(controller, 4500);
      return Response.json({ state }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (body.action === 'disconnect') {
      const state = await controller.disconnect();
      return Response.json({ state }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (body.action === 'reset') {
      await controller.resetSession(entered || undefined);
      const state = await waitForQrOrOpen(controller, 4500);
      return Response.json({ state }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (body.action === 'pair') {
      const phone = entered || (await getWorkspace()).settings.pairingPhone || '';
      const state = await controller.requestPairing(phone);
      return Response.json({ state }, { headers: { 'Cache-Control': 'no-store' } });
    }
    return Response.json({ error: 'Ação desconhecida.' }, { status: 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Falha ao comunicar com o WhatsApp Web.';
    return Response.json({ error: message }, { status: 400 });
  }
}
