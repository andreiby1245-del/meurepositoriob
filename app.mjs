import { readFile, writeFile } from 'node:fs/promises';
import { watchFile, unwatchFile, existsSync } from 'node:fs';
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
import { createStore } from './store.mjs';
import { createUpdater, RESTART_EXIT_CODE } from './updater.mjs';
import { describeProviders } from './llm.mjs';

const baseDir = dirname(fileURLToPath(import.meta.url));
const configPath = join(baseDir, 'config.json');
const panelPath = join(baseDir, 'panel.html');
const panelExtraPath = join(baseDir, 'panel-extra.js');
const panelExtraCssPath = join(baseDir, 'panel-extra.css');
const panelUpdatePath = join(baseDir, 'panel-update.js');
const bootId = Date.now().toString(36);

// Comandos e módulo que chegaram com as atualizações (adicionados ao config.json sem apagar nada seu).
const BUILTIN_MODULES = [
  { id: 'games', name: 'Jogos & Rank', description: '!jogo, !quiz, !adivinha, !embaralha e !rank com pontos internos.', enabled: true },
];
const BUILTIN_COMMANDS = [
  { id: 'rank', name: 'rank', description: 'Mostra o ranking de pontos (figurinhas, downloads e jogos).', response: 'Use {{prefixo}}rank no grupo ou {{prefixo}}rank geral.', module: 'games', enabled: true },
  { id: 'pontos', name: 'pontos', description: 'Mostra seus pontos e posição no rank.', response: 'Use {{prefixo}}pontos para ver seu saldo.', module: 'games', enabled: true },
  { id: 'jogo', name: 'jogo', description: 'Lista os jogos com dificuldade (fácil, médio, difícil).', response: 'Use {{prefixo}}jogo para ver os jogos.', module: 'games', enabled: true },
  { id: 'quiz', name: 'quiz', description: 'Quiz de matemática contra o tempo: {{prefixo}}quiz facil|medio|dificil.', response: 'Use {{prefixo}}quiz facil, medio ou dificil.', module: 'games', enabled: true },
  { id: 'adivinha', name: 'adivinha', description: 'Adivinhe o número secreto: {{prefixo}}adivinha facil|medio|dificil.', response: 'Use {{prefixo}}adivinha facil, medio ou dificil.', module: 'games', enabled: true },
  { id: 'embaralha', name: 'embaralha', description: 'Desembaralhe a palavra: {{prefixo}}embaralha facil|medio|dificil.', response: 'Use {{prefixo}}embaralha facil, medio ou dificil.', module: 'games', enabled: true },
  { id: 'desistir', name: 'desistir', description: 'Encerra o jogo em andamento na conversa.', response: 'Nenhum jogo ativo.', module: 'games', enabled: true },
  { id: 'limite', name: 'limite', description: 'Mostra quantos usos de IA você ainda tem hoje.', response: 'Use {{prefixo}}limite para ver seus usos de IA.', module: 'ai', enabled: true },
];

async function ensureBuiltins() {
  try {
    const cfg = JSON.parse(await readFile(configPath, 'utf8'));
    let changed = false;
    if (!Array.isArray(cfg.modules)) cfg.modules = [];
    if (!Array.isArray(cfg.commands)) cfg.commands = [];
    for (const mod of BUILTIN_MODULES) {
      if (!cfg.modules.some(m => m.id === mod.id)) { cfg.modules.push(mod); changed = true; }
    }
    for (const cmd of BUILTIN_COMMANDS) {
      if (!cfg.commands.some(c => c.name === cmd.name)) { cfg.commands.push({ ...cmd }); changed = true; }
    }
    if (cfg.settings && cfg.settings.aiDailyLimit === undefined) { cfg.settings.aiDailyLimit = 25; changed = true; }
    if (cfg.settings && cfg.settings.commandsOnly === undefined) { cfg.settings.commandsOnly = true; changed = true; }
    if (changed) await writeFile(configPath, JSON.stringify(cfg, null, 2), 'utf8');
  } catch {}
}
await ensureBuiltins();

async function loadConfig() {
  return JSON.parse(await readFile(configPath, 'utf8'));
}

const initialConfig = await loadConfig();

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

  async function currentState() {
    try { lastGoodConfig = await loadConfig(); } catch {}
    return {
      config: lastGoodConfig,
      wa: controller.getState(),
      logs: localLogs.slice(-80),
      revision,
      bootId,
      updater: updater.getState(),
      rank: store.summary(),
      providers: describeProviders(lastGoodConfig.settings || {}),
    };
  }

  const store = createStore(join(baseDir, 'dados'), {
    timezone: () => lastGoodConfig?.settings?.timezone || 'America/Sao_Paulo',
  });
  const saveSettings = async settings => {
    const cfg = await loadConfig();
    cfg.settings = settings;
    await writeFile(configPath, JSON.stringify(cfg, null, 2), 'utf8');
  };
  const updater = createUpdater({
    baseDir,
    getSettings: async () => (await loadConfig().catch(() => lastGoodConfig)).settings || {},
    saveSettings,
    log: (level, text) => pushLog({ level, text }),
    onState: () => scheduleBroadcast(),
  });
  let restartTimer = null;
  function restartSoon() {
    if (restartTimer) return;
    restartTimer = setTimeout(async () => {
      pushLog({ level: 'INFO', text: 'Reiniciando o bot para carregar a atualização...' });
      for (const client of eventClients) { try { client.end(); } catch {} }
      await store.flush().catch(() => {});
      await controller.disconnect().catch(() => {});
      server.close();
      process.exit(RESTART_EXIT_CODE);
    }, 900);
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
    getConfig: () => loadConfig().catch(() => initialConfig),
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
      const isLocalOrigin = () => {
        const origin = req.headers.origin;
        return !origin || new URL(origin).host === `127.0.0.1:${port}` || new URL(origin).host === `localhost:${port}`;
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
      if (req.method === 'GET' && url.pathname === '/panel-update.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(existsSync(panelUpdatePath) ? await readFile(panelUpdatePath, 'utf8') : '');
        return;
      }
      const sendJson = (status, payload) => {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(payload));
      };
      if (req.method === 'GET' && url.pathname === '/api/update') { sendJson(200, updater.getState()); return; }
      if (req.method === 'POST' && url.pathname.startsWith('/api/update/')) {
        if (!isLocalOrigin()) { res.writeHead(403); res.end(); return; }
        const action = url.pathname.slice('/api/update/'.length);
        const body = await readJsonBody();
        if (action === 'check') { sendJson(200, await updater.check()); return; }
        if (action === 'settings') { sendJson(200, await updater.configure(body)); return; }
        if (action === 'apply') {
          const result = await updater.apply();
          sendJson(200, result);
          if (result.restarting) restartSoon();
          else if (result.applied?.length) scheduleBroadcast();
          return;
        }
        if (action === 'rollback') {
          const result = await updater.rollback();
          sendJson(200, result);
          if (result.restarting) restartSoon();
          return;
        }
        if (action === 'restart') {
          if (process.env.BMAX_LAUNCHER !== '1') throw new Error('Abra o bot pelo INICIAR-WINDOWS.bat / iniciar.sh (npm start) para reiniciar pelo painel.');
          sendJson(200, { restarting: true });
          restartSoon();
          return;
        }
        throw new Error('Ação de atualização inválida.');
      }
      if (req.method === 'GET' && url.pathname === '/api/rank') {
        const group = url.searchParams.get('group') || undefined;
        sendJson(200, { ...store.ranking({ group, limit: 50 }), ai: store.aiStats() });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/rank/reset') {
        if (!isLocalOrigin()) { res.writeHead(403); res.end(); return; }
        store.resetRanking();
        pushLog({ level: 'WARN', text: 'Ranking zerado pelo painel.' });
        sendJson(200, { ok: true });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/settings-extra') {
        if (!isLocalOrigin()) { res.writeHead(403); res.end(); return; }
        const body = await readJsonBody();
        const cfg = await loadConfig();
        const s = { ...cfg.settings };
        const key = (v, max = 240) => typeof v === 'string' ? (v.trim().slice(0, max) || undefined) : undefined;
        if ('geminiKey' in body) s.geminiKey = key(body.geminiKey);
        if ('groqKey' in body) s.groqKey = key(body.groqKey);
        if ('openaiKey' in body) s.openaiKey = key(body.openaiKey);
        if ('pollinationsEnabled' in body) s.pollinationsEnabled = body.pollinationsEnabled !== false;
        if ('aiDailyLimit' in body) {
          const n = Math.round(Number(body.aiDailyLimit));
          if (!Number.isFinite(n) || n < 0 || n > 1000) throw new Error('Limite diário deve ser de 0 (ilimitado) a 1000.');
          s.aiDailyLimit = n;
        }
        if ('ownerUnlimited' in body) s.ownerUnlimited = body.ownerUnlimited !== false;
        if ('commandsOnly' in body) s.commandsOnly = body.commandsOnly !== false;
        if (body.cooldowns && typeof body.cooldowns === 'object') {
          const next = {};
          for (const [k, v] of Object.entries(body.cooldowns)) {
            if (!['f', 'fs', 'fst', 'a', 'b', 'p', 'ia', 'game'].includes(k)) continue;
            const n = Math.round(Number(v));
            if (Number.isFinite(n) && n >= 0 && n <= 600) next[k] = n;
          }
          s.cooldowns = next;
        }
        cfg.settings = s;
        await writeFile(configPath, JSON.stringify(cfg, null, 2), 'utf8');
        pushLog({ level: 'OK', text: 'IA gratuita, limites e intervalos atualizados sem reiniciar.' });
        sendJson(200, { settings: s, providers: describeProviders(s) });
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
        const voicePreset = ['natural', 'warm', 'bright', 'calm'].includes(body.voicePreset)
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
        res.end(JSON.stringify({ settings: cfg.settings }));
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
        res.end(JSON.stringify({ config: cfg }));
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
        res.end(JSON.stringify({ config: cfg }));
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
        res.end(JSON.stringify({ config: cfg }));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/test') {
        if (!isLocalOrigin()) { res.writeHead(403); res.end(); return; }
        const body = await readJsonBody();
        const cfg = await loadConfig().catch(() => initialConfig);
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
        const preset = ['natural', 'warm', 'bright', 'calm'].includes(body.preset)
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
    updater.start();
    void controller.connect().catch(err => {
      console.error('Falha ao iniciar conexão com WhatsApp Web:', String(err?.message || err));
    });
  });

  const shutdown = () => {
    unwatchFile(configPath);
    updater.stop();
    void store.flush();
    if (broadcastTimer) clearTimeout(broadcastTimer);
    for (const client of eventClients) { try { client.end(); } catch {} }
    eventClients.clear();
    void controller.disconnect().finally(() => server.close(() => process.exit(0)));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
