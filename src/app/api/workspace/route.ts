import { getWorkspace, updateWorkspace, InputError } from '@/lib/workspace';
export const dynamic = 'force-dynamic';
export async function GET() {
  try { return Response.json({ workspace: await getWorkspace() }, { headers: { 'Cache-Control': 'no-store' } }); }
  catch { return Response.json({ error: 'Não foi possível acessar o banco do workspace.' }, { status: 503 }); }
}
export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  if (request.headers.get('sec-fetch-site') === 'cross-site' || (origin && ![request.headers.get('host'), request.headers.get('x-forwarded-host')].includes(new URL(origin).host))) return Response.json({ error: 'Origem não permitida.' }, { status: 403 });
  if (!request.headers.get('content-type')?.includes('application/json')) return Response.json({ error: 'Envie dados JSON.' }, { status: 415 });
  try {
    if (Number(request.headers.get('content-length')) > 20000) throw new InputError('Requisição muito grande.');
    const body = await request.text();
    if (body.length > 20000) throw new InputError('Requisição muito grande.');
    return Response.json({ workspace: await updateWorkspace(JSON.parse(body)) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    const invalid = e instanceof InputError || e instanceof SyntaxError;
    return Response.json({ error: e instanceof InputError ? e.message : invalid ? 'JSON inválido.' : 'Não foi possível salvar. Tente novamente.' }, { status: invalid ? 400 : 500 });
  }
}
