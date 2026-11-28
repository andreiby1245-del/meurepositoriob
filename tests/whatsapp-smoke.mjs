// Smoke test do pacote exportado para PC + geração ao vivo de QR Code WhatsApp Web.
import assert from 'node:assert/strict';
import { unzipSync } from 'fflate';

const base = (process.env.BOTFORGE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');

const health = await fetch(base + '/api/health');
assert.equal(health.status, 200, 'Healthcheck OK');

const exportRes = await fetch(base + '/api/export', { cache: 'no-store' });
assert.equal(exportRes.status, 200, 'Exportação ZIP OK');
const archive = unzipSync(new Uint8Array(await exportRes.arrayBuffer()));

const expectedFiles = [
  'INICIAR-WINDOWS.bat',
  'MODO-CONSOLE.bat',
  'iniciar.sh',
  'panel.html',
  'main.mjs',
  'wa-client.mjs',
  'sound-sticker.mjs',
  'engine.mjs',
  'media.mjs',
  'search.mjs',
  'download.mjs',
  'config.json',
  'package.json',
  'README.md',
  '.env.example',
];
for (const file of expectedFiles) {
  assert.ok(archive['bmax-2.0/' + file], 'ZIP contém ' + file);
}
const exportedPkg = JSON.parse(Buffer.from(archive['bmax-2.0/package.json']).toString('utf8'));
assert.ok(exportedPkg.dependencies.baileys, 'ZIP inclui baileys para QR Code');
assert.ok(exportedPkg.dependencies.protobufjs, 'ZIP inclui protobufjs para figurinhas com som nativo');
assert.ok(exportedPkg.dependencies.sharp, 'ZIP inclui sharp para figurinhas');
const exportedConfig = JSON.parse(Buffer.from(archive['bmax-2.0/config.json']).toString('utf8'));
assert.equal(exportedConfig.settings.author, 'Andrey');
const cmdNames = exportedConfig.commands.map(c => c.name);
for (const n of ['f', 'a', 'b', 'p', 'fs', 'fst']) {
  assert.ok(cmdNames.includes(n), 'config.json inclui comando ' + n);
}
assert.equal(exportedPkg.scripts.configurar, undefined, 'Sem assistente antigo da API Meta');

// Testa geração real do QR Code WhatsApp Web pela rota /api/whatsapp e desconecta em seguida
const connectRes = await fetch(base + '/api/whatsapp', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'connect' }),
});
assert.equal(connectRes.status, 200, 'POST /api/whatsapp connect OK');
const connectData = await connectRes.json();
assert.ok(
  connectData.state.status === 'qr' || connectData.state.status === 'connecting' || connectData.state.status === 'connected',
  'Controlador WhatsApp Web iniciou'
);
if (connectData.state.status === 'qr') {
  assert.match(connectData.state.qrDataUrl, /^data:image\/png;base64,/, 'QR Code real gerado em PNG Data URL');
}

const discRes = await fetch(base + '/api/whatsapp', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'disconnect' }),
});
assert.equal(discRes.status, 200, 'POST /api/whatsapp disconnect OK');

console.log('Smoke test WhatsApp Web QR + Pacote PC (.bat/.sh) concluído com sucesso!');
