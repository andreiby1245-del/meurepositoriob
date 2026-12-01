import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { watchFile, unwatchFile } from 'node:fs';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import qrcodeTerminal from 'qrcode-terminal';
import { reply } from './engine.mjs';
import { createWhatsAppController } from './wa-client.mjs';
import { normalizeChannelEntry } from './channel.mjs';
import { runAiAssistant, summarizeForWhatsApp } from './ai.mjs';
import { searchWebResults } from './search.mjs';
import { textToSpeechMp3 } from './media.mjs';
import { createDataStore, LEVELS } from './store.mjs';
import { createUpdater, describeSource, RESTART_CODE, RESTART_INSTALL_CODE } from './updater.mjs';
import { migrateConfig, resolveIntervals, resolvePoints, resolveLimits, resolveUpdate, VOICE_PRESET_IDS, POINTS_NOTIFY_MODES } from './defaults.mjs';
import { listProviders, testProviders, PROVIDER_ORDER, PROVIDERS, KEY_SETTINGS, keylessEnabled, resetModelCache } from './llm.mjs';
import { GAME_LIST } from './games.mjs';

const baseDir = dirname(fileURLToPath(import.meta.url));
const configPath = join(baseDir, 'config.json');
const panelPath = join(baseDir, 'panel.html');
const panelExtraPath = join(baseDir, 'panel-extra.js');
const panelExtraCssPath = join(baseDir, 'panel-extra.css');
const panelPlusPath = join(baseDir, 'panel-plus.js');
const panelPlusCssPath = join(baseDir, 'panel-plus.css');
const dataDir = join(baseDir, 'dados');
const supervised = process.env.BMAX_SUPERVISED === '1';
const bootId = randomUUID();

async function loadConfig() {
  return JSON.parse(await readFile(configPath, 'utf8'));
}

let initialConfig = await loadConfig();
// Recursos novos (jogos, ranking, limites) entram no config.json sem apagar o que já existe.
const migration = migrateConfig(initialConfig);
initialConfig = migration.config;
if (migration.changed) {
  await writeFile(configPath, JSON.stringify(initialConfig, null, 2), 'utf8');
}

if (process.argv.includes('--console')) {
  console.log(`${initialConfig.settings.name} | Modo de teste offline no terminal.`);
  console.log(`Digite ${initialConfig.settings.prefix}menu para listar os comandos; Ctrl+C para sair.`);
  const cli = createInterface({ input: process.stdin, output: process.stdout, prompt: '> ' });
  cli.prompt();
  cli.on('line', async text => {
    const cfg = await loadConfig().catch(() => initialConfig);
    console.log(reply(cfg, text) ?? `Use o prefixo ${cfg.settings.prefix} antes do comando (ex: ${cfg.settings.prefix}menu).`);
    cli.prompt();
  });
} else {
  const port = Number(process.env.PORT || 3001);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Configure uma porta válida em PORT (padrão: 3001).');
  }

  const localLogs = [
    { id: 'boot-1', at: new Date().toISOString(), level: 'INFO', text: `Iniciando painel HTML local de ${initialConfig.settings.name}...` },
    { id: 'boot-2', at: new Date().toISOString(), level: 'OK', text: `${initialConfig.commands.length} comandos carregados de config.json.` },
  ];
  const eventClients = new Set();
  let revision = 0;
  let broadcastTimer = null;
  let lastGoodConfig = initialConfig;
  let exiting = false;
  let updateTimer = null;
  let announcedUpdate = false;

  const store = createDataStore({
    dir: dataDir,
    getTimezone: () => lastGoodConfig?.settings?.timezone || 'America/Sao_Paulo',
  });
  await store.ready();

  const updater = createUpdater({
    baseDir,
    dataDir,
    getUpdateSettings: async () => resolveUpdate((await loadConfig().catch(() => lastGoodConfig)).settings),
    onChange: () => scheduleBroadcast(),
    onLog: entry => pushLog(entry),
  });
  await updater.init();
  const appVersion = (await updater.localVersion()) || '2.2.0';
  localLogs.push({ id: 'boot-3', at: new Date().toISOString(), level: 'INFO', text: `Versão ${appVersion} · atualizações pelo painel ${supervised ? 'ativas (sem fechar o bot)' : 'disponíveis'}.` });
  if (migration.added.length) {
    localLogs.push({ id: 'boot-4', at: new Date().toISOString(), level: 'OK', text: `Novidades ativadas: ${migration.added.join(', ')}.` });
  }

  async function saveConfig(cfg) {
    await writeFile(configPath, JSON.stringify(cfg, null, 2), 'utf8');
    lastGoodConfig = cfg;
  }

  function maskKey(value) {
    const key = String(value || '').trim();
    if (!key) return null;
    return key.length <= 10 ? '••••••' : `${key.slice(0, 4)}••••${key.slice(-4)}`;
  }

  /** As chaves das IAs gratuitas nunca vão inteiras para o navegador — só uma prévia mascarada. */
  function publicConfig(cfg) {
    const settings = { ...(cfg?.settings || {}) };
    const aiKeys = {};
    for (const id of PROVIDER_ORDER) {
      const info = PROVIDERS[id];
      aiKeys[id] = maskKey(settings[info.setting] || info.keys.map(name => process.env[name]).find(Boolean));
      delete settings[info.setting];
    }
    return { ...cfg, settings: { ...settings, aiKeys } };
  }

  function maskPhone(id) {
    const digits = String(id || '').split('@')[0].replace(/\D/g, '');
    if (String(id).endsWith('@lid') || digits.length < 8) return 'ID interno';
    return `+${digits.slice(0, 2)} •••• ${digits.slice(-4)}`;
  }

  async function plusState() {
    const cfg = await loadConfig().catch(() => lastGoodConfig);
    return {
      version: appVersion,
      bootId,
      supervised,
      update: updater.status(),
      updateSettings: resolveUpdate(cfg.settings),
      rank: {
        summary: store.summary(),
        top: store.leaderboard({ limit: 50 }).map(row => ({ ...row, phone: maskPhone(row.id) })),
      },
      levels: LEVELS,
      games: GAME_LIST,
      intervals: resolveIntervals(cfg.settings),
      points: resolvePoints(cfg.settings),
      limits: resolveLimits(cfg.settings),
      ai: {
        providers: listProviders(cfg.settings).map(provider => ({ id: provider.id, label: provider.label })),
        keyless: keylessEnabled(cfg.settings),
        catalog: PROVIDER_ORDER.map(id => ({ id, label: PROVIDERS[id].label, signup: PROVIDERS[id].signup, setting: PROVIDERS[id].setting, note: PROVIDERS[id].note || '', vision: PROVIDERS[id].preferVision.length > 0 || PROVIDERS[id].fallbackVision.length > 0 })),
      },
      memory: await controller.getAiMemory().summary().catch(() => null),
      memes: await controller.getMemes().info().catch(() => null),
      taste: await controller.getTaste().summary().catch(() => null),
    };
  }

  /** Encerra com calma (salva o ranking, fecha o painel) e devolve o código ao supervisor. */
  function exitWith(code) {
    if (exiting) return;
    exiting = true;
    unwatchFile(configPath);
    if (broadcastTimer) clearTimeout(broadcastTimer);
    if (updateTimer) clearInterval(updateTimer);
    const force = setTimeout(() => process.exit(code), 5000);
    void (async () => {
      try { await store.flush(); } catch {}
      for (const client of eventClients) { try { client.end(); } catch {} }
      eventClients.clear();
      try { await controller.disconnect(); } catch {}
      server.close(() => { clearTimeout(force); process.exit(code); });
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    })();
  }

  function requestRestart(code) {
    if (!supervised) return false;
    setTimeout(() => exitWith(code), 800);
    return true;
  }

  async function applyUpdate(origin) {
    const result = await updater.apply();
    let restarting = false;
    if (result.applied > 0) {
      // Deixa o aviso para a próxima conexão: o núcleo vai reiniciar e o WhatsApp reconecta.
      try {
        await mkdir(dataDir, { recursive: true });
        await writeFile(join(dataDir, 'aviso-atualizacao.json'), JSON.stringify({ fromVersion: result.fromVersion || appVersion, toVersion: result.version, notes: updater.status().notes || null, files: result.files || [], at: new Date().toISOString() }, null, 2), 'utf8');
      } catch (error) {
        pushLog({ level: 'WARN', text: 'Não consegui preparar o aviso de atualização para os grupos: ' + String(error?.message || error).slice(0, 100) });
      }
      pushLog({ level: 'OK', text: `Atualização ${origin} importada: ${result.applied} arquivo(s)${result.version ? ' · v' + result.version : ''}.` });
      if (result.restart) {
        restarting = requestRestart(result.needsInstall ? RESTART_INSTALL_CODE : RESTART_CODE);
        pushLog(restarting
          ? { level: 'INFO', text: 'Reiniciando o núcleo sozinho para carregar a nova versão (o WhatsApp reconecta em segundos)...' }
          : { level: 'WARN', text: 'Arquivos atualizados. O bot foi aberto sem o supervisor: feche e abra uma vez para concluir.' });
      }
    }
    return { ...result, supervised, restarting };
  }

  async function runUpdateCheck() {
    try {
      const status = await updater.check();
      if (!status.available) { announcedUpdate = false; return; }
      const cfg = await loadConfig().catch(() => lastGoodConfig);
      if (status.rejected) {
        if (!announcedUpdate) {
          announcedUpdate = true;
          pushLog({ level: 'WARN', text: 'A atualização disponível já foi testada, não iniciou e foi desfeita. Aguardando uma correção na origem.' });
        }
      } else if (resolveUpdate(cfg.settings).auto) {
        await applyUpdate('automática');
      } else if (!announcedUpdate) {
        announcedUpdate = true;
        pushLog({ level: 'INFO', text: `Nova atualização disponível (${status.changed.length} arquivo(s)). Abra "Atualizações" no painel para importar.` });
      }
    } catch {}
  }

  function scheduleUpdateChecks() {
    if (updateTimer) clearInterval(updateTimer);
    const minutes = resolveUpdate(lastGoodConfig.settings).checkMinutes;
    updateTimer = setInterval(() => void runUpdateCheck(), minutes * 60_000);
    if (updateTimer.unref) updateTimer.unref();
  }

  async function currentState() {
    try { lastGoodConfig = await loadConfig(); } catch {}
    return {
      config: publicConfig(lastGoodConfig),
      wa: controller.getState(),
      logs: localLogs.slice(-80),
      revision,
      version: appVersion,
      bootId,
      supervised,
      update: updater.status(),
    };
  }

  function scheduleBroadcast() {
    revision += 1;
    if (broadcastTimer) return;
    broadcastTimer = setTimeout(async () => {
      broadcastTimer = null;
      if (!eventClients.size) return;
      const payload = `data: ${JSON.stringify(await currentState())}\n\n`;
      for (const client of eventClients) {
        try { client.write(payload); } catch { eventClients.delete(client); }
      }
    }, 100);
  }

  watchFile(configPath, { interval: 650 }, (current, previous) => {
    if (current.mtimeMs !== previous.mtimeMs || current.size !== previous.size) scheduleBroadcast();
  });

  function pushLog(entry) {
    localLogs.push({ id: entry.id || randomUUID(), at: entry.at || new Date().toISOString(), level: entry.level || 'INFO', text: entry.text });
    if (localLogs.length > 150) localLogs.splice(0, localLogs.length - 150);
    scheduleBroadcast();
  }

  let lastPrintedPairingCode = null;
  const controller = createWhatsAppController({
    authDir: join(baseDir, 'sessao-whatsapp'),
    store,
    getConfig: async () => ({ ...(await loadConfig().catch(() => initialConfig)), version: appVersion }),
    onLog(entry) {
      pushLog(entry);
      const time = new Date(entry.at).toLocaleTimeString('pt-BR', { hour12: false });
      console.log(`[${time}] [${entry.level}] ${entry.text}`);
    },
    onQr(qr) {
      console.log('\n================ ESCANEIE O QR CODE NO WHATSAPP ================');
      console.log('Abra o WhatsApp no celular → Aparelhos conectados → Conectar aparelho');
      qrcodeTerminal.generate(qr, { small: true });
      console.log(`Painel HTML local (QR + código de pareamento): http://127.0.0.1:${port}`);
      console.log('Se preferir código: informe seu DDI + DDD + número no painel.\n');
    },
    async onChannelForward({ id, jid }) {
      try {
        const cfg = await loadConfig();
        const channel = (cfg.channels || []).find(item => item.id === id);
        if (!channel) return;
        channel.resolvedJid = jid;
        channel.lastForwardAt = new Date().toISOString();
        channel.forwardCount = Number(channel.forwardCount || 0) + 1;
        await writeFile(configPath, JSON.stringify(cfg, null, 2), 'utf8');
        scheduleBroadcast();
      } catch (error) {
        pushLog({ level: 'WARN', text: 'Canal enviado, mas não consegui salvar a contagem no config.json.' });
      }
    },
    onStateChange(next) {
      scheduleBroadcast();
      if (next.pairingCode && next.pairingCode !== lastPrintedPairingCode) {
        lastPrintedPairingCode = next.pairingCode;
        console.log(`\n========== CÓDIGO DE PAREAMENTO: ${next.pairingCode} ==========`);
        console.log('No celular: WhatsApp → Aparelhos conectados → Conectar um aparelho → Conectar com número.\n');
      }
      if (next.status === 'disconnected' || next.status === 'connected') lastPrintedPairingCode = null;
    },
  });

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);
      // O painel só responde pelo próprio PC (protege contra sites tentando acessar 127.0.0.1).
      const allowedHosts = [`127.0.0.1:${port}`, `localhost:${port}`];
      if (!allowedHosts.includes(String(req.headers.host || ''))) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Painel disponível apenas no próprio PC (127.0.0.1).');
        return;
      }
      const isLocalOrigin = () => {
        const site = req.headers['sec-fetch-site'];
        if (site && site !== 'same-origin' && site !== 'none') return false;
        const origin = req.headers.origin;
        if (!origin) return true;
        try { return allowedHosts.includes(new URL(origin).host); } catch { return false; }
      };
      const sendJson = (status, payload) => {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(payload));
      };
      const readJsonBody = async () => {
        const chunks = [];
        let bytes = 0;
        for await (const chunk of req) {
          bytes += chunk.length;
          if (bytes > 24_000) throw new Error('Requisição muito grande.');
          chunks.push(chunk);
        }
        return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      };

      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/panel.html')) {
        const html = await readFile(panelPath, 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(html);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/panel-extra.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(await readFile(panelExtraPath, 'utf8'));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/panel-extra.css') {
        res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(await readFile(panelExtraCssPath, 'utf8'));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/status') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(controller.getState()));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/state') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(await currentState()));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/events') {
        if (eventClients.size >= 12) { res.writeHead(503); res.end('Muitas abas abertas.'); return; }
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        res.write(`retry: 1500\ndata: ${JSON.stringify(await currentState())}\n\n`);
        eventClients.add(res);
        const heartbeat = setInterval(() => {
          try { res.write(': ping\n\n'); } catch { clearInterval(heartbeat); eventClients.delete(res); }
        }, 25000);
        req.on('close', () => { clearInterval(heartbeat); eventClients.delete(res); });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/groups') {
        const groups = await controller.getGroups();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ groups }));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/panel-plus.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(await readFile(panelPlusPath, 'utf8'));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/panel-plus.css') {
        res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(await readFile(panelPlusCssPath, 'utf8'));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/plus') {
        sendJson(200, await plusState());
        return;
      }
      if (req.method === 'POST' && url.pathname === '/update') {
        if (!isLocalOrigin()) { sendJson(403, { error: 'Origem não permitida.' }); return; }
        const body = await readJsonBody();
        if (body.action === 'check') {
          const status = await updater.check();
          pushLog({
            level: 'INFO',
            text: status.available
              ? `Atualização disponível: ${status.changed.length} arquivo(s) novo(s) ou alterado(s).`
              : 'Nenhuma atualização nova: o bot já está igual à origem.',
          });
          sendJson(200, { update: status });
          return;
        }
        if (body.action === 'apply') {
          const result = await applyUpdate('manual');
          sendJson(200, { result, update: updater.status() });
          return;
        }
        if (body.action === 'rollback') {
          const result = await updater.rollback();
          const restarting = result.restart ? requestRestart(RESTART_CODE) : false;
          sendJson(200, { result: { ...result, supervised, restarting }, update: updater.status() });
          return;
        }
        if (body.action === 'settings') {
          const cfg = await loadConfig();
          const incoming = body.update && typeof body.update === 'object' ? body.update : {};
          const next = resolveUpdate({ update: { ...resolveUpdate(cfg.settings), ...incoming } });
          describeSource(next); // valida e devolve erro amigável se a origem estiver errada
          cfg.settings.update = next;
          await saveConfig(cfg);
          updater.resetCache();
          scheduleUpdateChecks();
          pushLog({ level: 'OK', text: 'Origem e modo das atualizações salvos.' });
          sendJson(200, { updateSettings: next, update: updater.status() });
          return;
        }
        throw new Error('Ação de atualização inválida.');
      }
      if (req.method === 'POST' && url.pathname === '/rank') {
        if (!isLocalOrigin()) { sendJson(403, { error: 'Origem não permitida.' }); return; }
        const body = await readJsonBody();
        if (body.action === 'reset') {
          if (body.confirm !== 'ZERAR') throw new Error('Confirmação ausente para zerar o ranking.');
          store.reset();
          pushLog({ level: 'WARN', text: 'Ranking zerado pelo painel.' });
        } else if (body.action === 'adjust') {
          const delta = Math.round(Number(body.delta));
          if (!Number.isFinite(delta) || Math.abs(delta) > 100000) throw new Error('Informe um ajuste de pontos válido.');
          if (store.adjust(String(body.id || ''), delta) === null) throw new Error('Jogador não encontrado.');
          pushLog({ level: 'INFO', text: `Pontos ajustados manualmente (${delta > 0 ? '+' : ''}${delta}).` });
        } else if (body.action === 'remove') {
          if (!store.remove(String(body.id || ''))) throw new Error('Jogador não encontrado.');
          pushLog({ level: 'INFO', text: 'Jogador removido do ranking.' });
        } else {
          throw new Error('Ação de ranking inválida.');
        }
        await store.flush();
        scheduleBroadcast();
        sendJson(200, await plusState());
        return;
      }
      if (req.method === 'POST' && url.pathname === '/plus-config') {
        if (!isLocalOrigin()) { sendJson(403, { error: 'Origem não permitida.' }); return; }
        const body = await readJsonBody();
        const cfg = await loadConfig();
        const s = cfg.settings;
        const isObject = value => value && typeof value === 'object' && !Array.isArray(value);
        if (isObject(body.intervals)) s.intervals = resolveIntervals({ intervals: { ...resolveIntervals(s), ...body.intervals } });
        if (isObject(body.points)) s.points = resolvePoints({ points: { ...resolvePoints(s), ...body.points } });
        if (isObject(body.limits)) s.limits = resolveLimits({ limits: { ...resolveLimits(s), ...body.limits } });
        if (POINTS_NOTIFY_MODES.includes(body.pointsNotify)) s.pointsNotify = body.pointsNotify;
        if (typeof body.smartVoice === 'boolean') s.smartVoice = body.smartVoice;
        if (VOICE_PRESET_IDS.includes(body.smartVoicePreset)) s.smartVoicePreset = body.smartVoicePreset;
        if (typeof body.stickerTextOverlay === 'boolean') s.stickerTextOverlay = body.stickerTextOverlay;
        if (body.stickerFit === 'contain' || body.stickerFit === 'cover') s.stickerFit = body.stickerFit;
        if (typeof body.welcomeImage === 'boolean') s.welcomeImage = body.welcomeImage;
        for (const field of ['tavilyKey', 'serperKey']) {
          if (typeof body[field] !== 'string') continue;
          const value = body[field].trim();
          if (!value) { delete s[field]; continue; }
          if (!/^[\x21-\x7E]{10,240}$/.test(value)) throw new Error('A chave de pesquisa parece inválida (confira se copiou inteira, sem espaços).');
          s[field] = value;
        }
        if (typeof body.strictCommands === 'boolean') s.strictCommands = body.strictCommands;
        if (typeof body.gameAnswersWithoutPrefix === 'boolean') s.gameAnswersWithoutPrefix = body.gameAnswersWithoutPrefix;
        if (typeof body.aiGroupLearning === 'boolean') s.aiGroupLearning = body.aiGroupLearning;
        if (typeof body.aiKeylessFallback === 'boolean') s.aiKeylessFallback = body.aiKeylessFallback;
        let keysChanged = false;
        for (const field of KEY_SETTINGS) {
          if (body[field] === null) { delete s[field]; keysChanged = true; continue; }
          if (typeof body[field] !== 'string' || !body[field].trim()) continue;
          const value = body[field].trim();
          if (!/^[\x21-\x7E]{10,240}$/.test(value)) throw new Error('A chave de API parece inválida (confira se copiou inteira, sem espaços).');
          s[field] = value;
          keysChanged = true;
        }
        if (keysChanged) resetModelCache();
        await saveConfig(cfg);
        pushLog({ level: 'OK', text: 'Intervalos, pontos, limites e IA salvos — já valem sem reiniciar.' });
        sendJson(200, { config: publicConfig(cfg), plus: await plusState() });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/ai-test') {
        if (!isLocalOrigin()) { sendJson(403, { error: 'Origem não permitida.' }); return; }
        const cfg = await loadConfig();
        const report = await testProviders(cfg.settings);
        pushLog({
          level: report.some(item => item.ok && !item.keyless) ? 'OK' : 'WARN',
          text: report.length
            ? `Teste das IAs: ${report.map(item => `${item.label} ${item.ok ? 'ok' + (item.vision ? (item.vision.ok ? ' (visão ok)' : ' (sem visão)') : '') : 'falhou'}`).join(' · ')}.`
            : 'Teste das IAs: nenhuma chave configurada e a reserva sem chave está desligada.',
        });
        sendJson(200, { report });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/config') {
        if (!isLocalOrigin()) { res.writeHead(403); res.end(); return; }
        const body = await readJsonBody();
        const cfg = await loadConfig().catch(() => initialConfig);
        const name = String(body.name || '').trim().slice(0, 40);
        const author = String(body.author || '').trim().slice(0, 60);
        const prefix = String(body.prefix || '').trim();
        const greeting = String(body.greeting || '').trim().slice(0, 500);
        const timezone = String(body.timezone || cfg.settings.timezone || 'America/Sao_Paulo').trim();
        const primaryGroupJid = typeof body.primaryGroupJid === 'string'
          ? body.primaryGroupJid.trim().slice(0, 80) : cfg.settings.primaryGroupJid || '';
        if (!name || !author || !greeting || !/^[!./?#$%&*+~-]{1,3}$/.test(prefix)) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Confira nome, autoria, saudação e prefixo (1 a 3 símbolos).' }));
          return;
        }
        if (primaryGroupJid && !/^\d+(?:-\d+)?@g\.us$/.test(primaryGroupJid)) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Escolha o Grupo principal na lista ou informe um JID terminado em @g.us.' }));
          return;
        }
        const voicePreset = VOICE_PRESET_IDS.includes(body.voicePreset)
          ? body.voicePreset : cfg.settings.voicePreset || 'natural';
        cfg.settings = {
          ...cfg.settings, name, author, prefix, greeting, timezone,
          primaryGroupJid: primaryGroupJid || undefined,
          aiEnabled: typeof body.aiEnabled === 'boolean' ? body.aiEnabled : cfg.settings.aiEnabled !== false,
          aiNaturalLanguage: typeof body.aiNaturalLanguage === 'boolean' ? body.aiNaturalLanguage : cfg.settings.aiNaturalLanguage !== false,
          aiAutoSearch: typeof body.aiAutoSearch === 'boolean' ? body.aiAutoSearch : cfg.settings.aiAutoSearch !== false,
          voiceHumanized: typeof body.voiceHumanized === 'boolean' ? body.voiceHumanized : cfg.settings.voiceHumanized !== false,
          voicePreset,
          openaiKey: typeof body.openaiKey === 'string' ? body.openaiKey.trim().slice(0, 240) || undefined : cfg.settings.openaiKey,
        };
        await writeFile(configPath, JSON.stringify(cfg, null, 2), 'utf8');
        pushLog({ level: 'OK', text: `Configurações de ${name} salvas; bot atualizado sem reiniciar.` });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ settings: publicConfig(cfg).settings }));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/commands') {
        if (!isLocalOrigin()) { res.writeHead(403); res.end(); return; }
        const body = await readJsonBody();
        const cfg = await loadConfig().catch(() => initialConfig);
        if (body.action === 'save') {
          const c = body.command || {};
          const name = String(c.name || '').trim().toLowerCase();
          if (!/^[a-z0-9][a-z0-9_-]{0,23}$/.test(name)) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: 'Use letras sem acento, números, hífen ou sublinhado no nome.' }));
            return;
          }
          if (cfg.commands.some(x => x.name === name && x.id !== c.id)) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: 'Já existe um comando com esse nome.' }));
            return;
          }
          const description = String(c.description || '').trim().slice(0, 120);
          const response = String(c.response || '').trim().slice(0, 2000);
          const modExists = cfg.modules.some(m => m.id === c.module);
          if (!description || !response || !modExists) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: 'Preencha descrição, resposta e módulo válido.' }));
            return;
          }
          const existing = c.id ? cfg.commands.find(x => x.id === c.id) : null;
          if (existing) {
            existing.name = name;
            existing.description = description;
            existing.response = response;
            existing.module = c.module;
          } else {
            cfg.commands.push({ id: randomUUID(), name, description, response, module: c.module, enabled: c.enabled !== false });
          }
          await writeFile(configPath, JSON.stringify(cfg, null, 2), 'utf8');
          pushLog({ level: 'OK', text: `Comando ${cfg.settings.prefix}${name} ${existing ? 'atualizado' : 'criado'}.` });
        } else if (body.action === 'toggle') {
          const cmd = cfg.commands.find(x => x.id === body.id);
          if (!cmd) throw new Error('Comando não encontrado.');
          cmd.enabled = !cmd.enabled;
          await writeFile(configPath, JSON.stringify(cfg, null, 2), 'utf8');
          pushLog({ level: 'INFO', text: `${cfg.settings.prefix}${cmd.name}: ${cmd.enabled ? 'ativado' : 'pausado'}.` });
        } else if (body.action === 'delete') {
          const cmd = cfg.commands.find(x => x.id === body.id);
          if (!cmd) throw new Error('Comando não encontrado.');
          cfg.commands = cfg.commands.filter(x => x.id !== body.id);
          await writeFile(configPath, JSON.stringify(cfg, null, 2), 'utf8');
          pushLog({ level: 'INFO', text: `Comando ${cfg.settings.prefix}${cmd.name} excluído.` });
        } else {
          throw new Error('Ação de comando inválida.');
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ config: publicConfig(cfg) }));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/modules') {
        if (!isLocalOrigin()) { res.writeHead(403); res.end(); return; }
        const body = await readJsonBody();
        const cfg = await loadConfig().catch(() => initialConfig);
        const mod = cfg.modules.find(m => m.id === body.id);
        if (!mod) throw new Error('Módulo não encontrado.');
        mod.enabled = !mod.enabled;
        await writeFile(configPath, JSON.stringify(cfg, null, 2), 'utf8');
        pushLog({ level: 'INFO', text: `Módulo ${mod.name} ${mod.enabled ? 'ativado' : 'pausado'}.` });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ config: publicConfig(cfg) }));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/channels') {
        if (!isLocalOrigin()) { res.writeHead(403); res.end(); return; }
        const body = await readJsonBody();
        const cfg = await loadConfig();
        if (!Array.isArray(cfg.channels)) cfg.channels = [];
        if (body.action === 'save') {
          const candidate = body.channel || {};
          const current = candidate.id ? cfg.channels.find(ch => ch.id === candidate.id) : null;
          if (candidate.id && !current) throw new Error('Canal não encontrado.');
          if (!current && cfg.channels.length >= 20) throw new Error('Limite de 20 canais atingido.');
          const label = String(candidate.label || '').trim().slice(0, 60);
          const target = String(candidate.target || '').trim().slice(0, 300);
          if (!label || !target) throw new Error('Informe nome e destino do canal.');
          const ch = normalizeChannelEntry({
            ...current,
            ...candidate,
            id: current?.id || randomUUID(),
            label, target,
            resolvedJid: current?.target === target ? current?.resolvedJid : null,
            jid: current?.target === target ? current?.jid : null,
            forwardCount: current?.forwardCount || 0,
          });
          if (!ch) throw new Error('Destino de canal inválido.');
          if (current) cfg.channels[cfg.channels.indexOf(current)] = ch;
          else cfg.channels.push(ch);
          pushLog({ level: 'OK', text: `Canal "${label}" ${current ? 'atualizado' : 'adicionado'}.` });
        } else if (body.action === 'toggle') {
          const ch = cfg.channels.find(c => c.id === body.id);
          if (!ch) throw new Error('Canal não encontrado.');
          ch.enabled = !ch.enabled;
          pushLog({ level: 'INFO', text: `Canal "${ch.label}" ${ch.enabled ? 'ativado' : 'pausado'}.` });
        } else if (body.action === 'delete') {
          const before = cfg.channels.length;
          cfg.channels = cfg.channels.filter(c => c.id !== body.id);
          if (cfg.channels.length === before) throw new Error('Canal não encontrado.');
          pushLog({ level: 'INFO', text: 'Canal removido do encaminhamento.' });
        } else throw new Error('Ação de canal inválida.');
        await writeFile(configPath, JSON.stringify(cfg, null, 2), 'utf8');
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ config: publicConfig(cfg) }));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/test') {
        if (!isLocalOrigin()) { res.writeHead(403); res.end(); return; }
        const body = await readJsonBody();
        const cfg = { ...(await loadConfig().catch(() => initialConfig)), version: appVersion };
        const input = String(body.input || '').trim();
        pushLog({ level: 'CMD', text: input });
        const out = reply(cfg, input);
        pushLog({ level: out === null ? 'WARN' : 'BOT', text: out ?? `Comece o comando com o prefixo ${cfg.settings.prefix}` });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ reply: out ?? `Comece o comando com o prefixo ${cfg.settings.prefix}`, logs: localLogs.slice(-80) }));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/ai') {
        if (!isLocalOrigin()) { res.writeHead(403); res.end(); return; }
        const body = await readJsonBody();
        const input = String(body.input || '').trim().slice(0, 400);
        if (input.length < 2) throw new Error('Escreva ao menos duas letras para a IA.');
        const cfg = await loadConfig();
        const result = await runAiAssistant({
          text: input,
          settings: cfg.settings,
          searchImpl: async query => searchWebResults(query, { braveKey: cfg.settings.braveKey }),
        });
        let answer = result.reply;
        if (result.mode === 'route') {
          if (result.command === 'p') {
            const sources = await searchWebResults(result.args || input, { braveKey: cfg.settings.braveKey });
            answer = summarizeForWhatsApp(sources, result.args || input) || 'Não encontrei fontes para essa pesquisa.';
          } else {
            answer = reply(cfg, `${cfg.settings.prefix}${result.command}${result.args ? ' ' + result.args : ''}`)
              || `No WhatsApp, acione ${cfg.settings.prefix}${result.command} com sua mídia.`;
          }
        }
        pushLog({ level: 'AI', text: `IA interpretou pedido: ${input.slice(0, 70)}` });
        pushLog({ level: 'BOT', text: String(answer || 'Sem resposta').slice(0, 300) });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ...result, reply: answer }));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/voice') {
        if (!isLocalOrigin()) { res.writeHead(403); res.end(); return; }
        const body = await readJsonBody();
        const cfg = await loadConfig();
        const preset = VOICE_PRESET_IDS.includes(body.preset)
          ? body.preset : cfg.settings.voicePreset || 'natural';
        const input = String(body.text || `Olá! Sou o ${cfg.settings.name}, criado por ${cfg.settings.author}.`).trim().slice(0, 200);
        const mp3 = await textToSpeechMp3(input, {
          voicePreset: preset,
          humanize: body.humanized !== false && cfg.settings.voiceHumanized !== false,
        });
        res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': String(mp3.length), 'Cache-Control': 'no-store' });
        res.end(mp3);
        return;
      }
      if (req.method === 'POST' && url.pathname === '/action') {
        if (!isLocalOrigin()) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Origem não permitida.' }));
          return;
        }
        const body = await readJsonBody();
        const entered = typeof body.phone === 'string' ? body.phone.replace(/\D/g, '') : '';
        if (body.phone && !/^\d{10,15}$/.test(entered)) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Use DDI + DDD + número (ex.: 5511999999999).' }));
          return;
        }
        if (entered && ['connect', 'pair', 'reset'].includes(body.action)) {
          const cfg = await loadConfig();
          if (cfg.settings.pairingPhone !== entered) {
            cfg.settings.pairingPhone = entered;
            await writeFile(configPath, JSON.stringify(cfg, null, 2), 'utf8');
            pushLog({ level: 'INFO', text: 'Número de pareamento salvo no PC.' });
          }
        }
        let nextState;
        if (body.action === 'connect') nextState = await controller.connect(entered || undefined);
        else if (body.action === 'disconnect') nextState = await controller.disconnect();
        else if (body.action === 'reset') nextState = await controller.resetSession(entered || undefined);
        else if (body.action === 'pair') {
          const cfg = await loadConfig();
          nextState = await controller.requestPairing(entered || cfg.settings.pairingPhone);
        } else { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Ação inválida.' })); return; }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ state: nextState }));
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Não encontrado');
    } catch (error) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: String(error?.message || 'Erro ao executar ação.') }));
    }
  });

  server.listen(port, '127.0.0.1', () => {
    console.log(`\n${initialConfig.settings.name} pronto no PC!`);
    console.log(`Painel HTML completo + QR Code: http://127.0.0.1:${port}`);
    console.log(`Versão ${appVersion} · atualizações direto pelo painel${supervised ? ' (sem fechar o bot)' : ''}.`);
    // Depois de alguns segundos estável, a última atualização é considerada boa.
    const healthy = setTimeout(() => void updater.confirmHealthy(), 12_000);
    if (healthy.unref) healthy.unref();
    const firstCheck = setTimeout(() => void runUpdateCheck(), 6_000);
    if (firstCheck.unref) firstCheck.unref();
    scheduleUpdateChecks();
    void controller.connect().catch(err => {
      console.error('Falha ao iniciar conexão com WhatsApp Web:', String(err?.message || err));
    });
  });

  server.on('error', error => {
    if (error?.code === 'EADDRINUSE') {
      console.error(`A porta ${port} já está em uso. Feche a outra janela do bot ou defina PORT=3002 no arquivo .env.`);
    } else {
      console.error('Falha no painel local:', String(error?.message || error));
    }
    process.exit(1);
  });

  const shutdown = () => exitWith(0);
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
