// Testes da versão 2.2 (ranking, jogos, limites, intervalos, atualizador e fluxo do WhatsApp simulado).
// Rode com: node tests/novidades.mjs   — não usa conta real nem internet.
// Com FFmpeg instalado, o bloco 8 também testa o corte de vídeo de verdade; sem ele, esse bloco é pulado.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, writeFile, readdir, access } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';

const bot = name => new URL('../src/bot/' + name, import.meta.url).href;
const { migrateConfig } = await import(bot('defaults.mjs'));
const { createDataStore } = await import(bot('store.mjs'));
const { createGameEngine, parseDifficulty } = await import(bot('games.mjs'));
const { createUpdater, gitBlobSha, describeSource, compareVersions } = await import(bot('updater.mjs'));
const { renderVoiceCardFrames } = await import(bot('media.mjs'));
const { localFunLine, sanitizeSpokenLine } = await import(bot('llm.mjs'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Simula um config.json da versão 2.1 (sem jogos, ranking e ajustes novos) a partir do atual.
const current = JSON.parse(await readFile(new URL('../bmax-2.0/config.json', import.meta.url), 'utf8'));
const NEW_KEYS = ['intervals', 'points', 'limits', 'update', 'smartVoice', 'smartVoicePreset', 'stickerTextOverlay', 'pointsNotify'];
const original = {
  settings: Object.fromEntries(Object.entries(current.settings).filter(([key]) => !NEW_KEYS.includes(key))),
  commands: current.commands.filter(command => command.module !== 'games'),
  modules: current.modules.filter(module => module.id !== 'games'),
  channels: [],
};
let passed = 0; const ok = name => { passed++; console.log('  ✓', name); };

// 1) migração
{
  const m1 = migrateConfig(structuredClone(original));
  assert(m1.changed && m1.config.commands.some(c => c.name === 'rank') && m1.config.modules.some(m => m.id === 'games'));
  assert.equal(m1.config.commands.filter(c => c.name === 'menu').length, 1);
  assert.equal(migrateConfig(structuredClone(m1.config)).changed, false);
  const removed = structuredClone(m1.config); removed.commands = removed.commands.filter(c => c.name !== 'quiz');
  assert(!migrateConfig(removed).config.commands.some(c => c.name === 'quiz'));
  assert.equal(m1.config.settings.stickerTextOverlay, false);
  assert.equal(m1.config.settings.strictCommands, true);
  assert(m1.config.commands.some(c => c.name === 'r') && m1.config.commands.some(c => c.name === 'fsa'));
  assert.equal(m1.config.settings.aiGroupLearning, true);
  ok('migração acrescenta comandos/módulo, é idempotente e respeita exclusões');
}
// 2) store
{
  const dir = await mkdtemp(join(tmpdir(), 'bmax-store-'));
  let clock = Date.parse('2026-03-10T15:00:00Z');
  const store = createDataStore({ dir, now: () => clock }); await store.ready();
  const A = 'a@s.whatsapp.net';
  const add = (p, extra = {}) => store.addPoints(A, { name: 'Ana', points: p, kind: 'media', stat: 'stickers', dailyCap: 12, groupId: 'g@g.us', ...extra });
  let r = add(5); assert.deepEqual([r.awarded, r.total, r.firstToday], [5, 5, true]);
  r = add(5); assert.deepEqual([r.awarded, r.firstToday], [5, false]);
  r = add(5); assert.deepEqual([r.awarded, r.capped, r.capNotice], [2, true, true]);
  r = add(5); assert.deepEqual([r.awarded, r.capNotice], [0, false]);
  r = store.addPoints(A, { name: 'Ana', points: 60, kind: 'game', stat: 'gamesWon' }); assert(r.leveledUp && r.total === 72 && r.level === 2);
  assert.equal(store.consume(A, 'ai'), 1); assert.equal(store.usage(A, 'ai'), 1);
  assert.equal(store.flagOnce(A, 'x'), true); assert.equal(store.flagOnce(A, 'x'), false);
  clock += 24 * 3600_000;
  assert.equal(store.usage(A, 'ai'), 0); assert.equal(add(5).awarded, 5); assert.equal(store.flagOnce(A, 'x'), true);
  store.addPoints('b@s.whatsapp.net', { name: 'Bia', points: 500, kind: 'game' });
  assert.deepEqual(store.leaderboard({}).map(x => x.name), ['Bia', 'Ana']);
  assert.deepEqual(store.leaderboard({ groupId: 'g@g.us' }).map(x => [x.name, x.points]), [['Ana', 17]]);
  await store.flush();
  const again = createDataStore({ dir, now: () => clock }); await again.ready();
  assert.equal(again.profile(A).points, 77); assert.equal(again.profile(A).position, 2);
  ok('store: pontos, teto diário, níveis, contadores por dia e persistência');
}
// 3) jogos
{
  const seeded = seed => { let s = seed; return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; }; };
  const G = 'g@g.us', DM = 'dm@s.whatsapp.net', X = { id: 'x', name: 'X' };
  for (const difficulty of ['easy', 'medium', 'hard']) {
    let eng = createGameEngine({ random: seeded(7) });
    const q = eng.start(G, 'quiz', difficulty, { id: 'p0', name: 'P0' }); assert(/Quiz/.test(q.text));
    let won = null;
    for (const [i, letter] of ['a', 'b', 'c', 'd'].entries()) { const out = eng.answer(G, { id: 'p' + i, name: 'P' + i }, letter); assert(out); if (out.award) { won = out; break; } }
    assert(won && won.finished && won.award.points > 0 && eng.active(G) === null);
    eng = createGameEngine({ random: seeded(11) });
    const c = eng.start(DM, 'conta', difficulty);
    const value = Function('return ' + c.text.match(/Quanto é \*(.+?)\*\?/)[1].replace(/×/g, '*').replace(/−/g, '-'))();
    assert.equal(eng.answer(DM, X, 'banana'), null);
    assert.equal(eng.answer(DM, X, String(value + 1)).finished, false);
    assert(eng.answer(DM, X, String(value)).award);
    eng = createGameEngine({ random: seeded(5) });
    const n = eng.start(DM, 'numero', difficulty); let lo = 1, hi = Number(n.text.match(/1 a (\d+)/)[1]), res;
    for (let i = 0; i < 12; i++) { const g = Math.floor((lo + hi) / 2); res = eng.answer(DM, X, String(g)); if (res.finished) break; if (/maior/.test(res.text)) lo = g + 1; else hi = g - 1; }
    assert(res.finished && res.award, 'busca binária deve vencer em ' + difficulty);
    for (const game of ['anagrama', 'forca']) {
      const e1 = createGameEngine({ random: seeded(21) }); e1.start(DM, game, difficulty);
      const word = e1.stop(DM).text.match(/era \*(.+?)\*/)[1];
      const e2 = createGameEngine({ random: seeded(21) }); e2.start(DM, game, difficulty);
      let out;
      if (game === 'forca') { for (const ch of new Set(word.split(''))) out = e2.answer(DM, X, ch.toLowerCase()); }
      else { assert.equal(e2.answer(DM, X, 'oi tudo bem'), null); out = e2.answer(DM, X, word.toLowerCase()); }
      assert(out.finished && out.award, game + ' ' + difficulty);
    }
  }
  let t = 1000; const eng = createGameEngine({ now: () => t, random: seeded(3) });
  const s = eng.start(G, 'quiz', 'easy'); assert.equal(eng.expire(G, s.token + 1), null);
  t += s.timeoutMs + 1; assert(/Tempo esgotado/.test(eng.expire(G, s.token).text));
  assert.deepEqual(['difícil', 'MEDIO', '', 'facil'].map(parseDifficulty), ['hard', 'medium', 'easy', 'easy']);
  const byCommand = createGameEngine({ random: seeded(9) });
  assert.match(byCommand.start(G, 'quiz', 'easy', null, { answerCommand: '!r' }).text, /Responda com \*!r b\*/);
  assert.match(byCommand.active(G).answerHelp, /!r b/);
  assert.match(createGameEngine({ random: seeded(9) }).start(G, 'forca', 'easy').text, /Mande uma letra por vez/);
  ok('jogos: 5 jogos × 3 dificuldades com vitória, erro, tempo esgotado e dificuldade');
}
// 4) atualizador
{
  const feed = await mkdtemp(join(tmpdir(), 'bmax-feed-')); const inst = await mkdtemp(join(tmpdir(), 'bmax-inst-'));
  const put = (dir, name, text) => writeFile(join(dir, name), text);
  await put(inst, 'a.mjs', 'export const v = 1;\n'); await put(inst, 'package.json', '{"version":"1.0.0","dependencies":{}}'); await put(inst, 'config.json', '{"meu":"config"}');
  await put(feed, 'a.mjs', 'export const v = 2;\n'); await put(feed, 'b.mjs', 'export const b = 1;\n'); await put(feed, 'package.json', '{"version":"1.1.0","dependencies":{}}');
  await put(feed, 'config.json', '{"outro":"config"}'); await put(feed, 'INICIAR.bat', 'echo x');
  let tamper = false; let deny = false;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x'); const file = url.searchParams.get('file');
    if (deny) { res.statusCode = 403; res.end('{}'); return; }
    if (file) { const buf = await readFile(join(feed, file)); res.end(tamper && file !== 'package.json' ? Buffer.concat([buf, Buffer.from('//x')]) : buf); return; }
    const files = []; for (const name of await readdir(feed)) { const buf = await readFile(join(feed, name)); files.push({ name, sha: gitBlobSha(buf), size: buf.length }); }
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ version: '1.1.0', files }));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const up = createUpdater({ baseDir: inst, getUpdateSettings: async () => ({ source: 'url', url: `http://127.0.0.1:${server.address().port}/api/update` }) });
  await up.init();
  let st = await up.check(); assert.deepEqual(st.changed.map(f => f.name).sort(), ['a.mjs', 'b.mjs', 'package.json']);
  tamper = true; await assert.rejects(up.apply(), /integridade/); assert.equal(await readFile(join(inst, 'a.mjs'), 'utf8'), 'export const v = 1;\n'); tamper = false;
  const res = await up.apply(); assert.deepEqual([res.applied, res.restart, res.needsInstall, res.version], [3, true, false, '1.1.0']);
  assert.equal(await readFile(join(inst, 'a.mjs'), 'utf8'), 'export const v = 2;\n');
  assert.equal(await readFile(join(inst, 'config.json'), 'utf8'), '{"meu":"config"}');
  await access(join(inst, 'dados', 'atualizacao-pendente.json'));
  assert.equal((await up.check()).available, false);
  await put(feed, 'a.mjs', 'export const = ;\n'); await assert.rejects(up.apply(), /recusada/);
  assert.equal(await readFile(join(inst, 'a.mjs'), 'utf8'), 'export const v = 2;\n');
  const back = await up.rollback(); assert.equal(back.version, '1.0.0');
  assert.equal(await readFile(join(inst, 'a.mjs'), 'utf8'), 'export const v = 1;\n'); await assert.rejects(access(join(inst, 'b.mjs')));
  // origem protegida (ex.: pré-visualização com token): mensagem clara, não "limite de acessos"
  deny = true; up.resetCache(); await assert.rejects(up.check(), /recusou o acesso/); deny = false;
  // origem mais antiga que o PC: nunca rebaixa
  await put(feed, 'a.mjs', 'export const v = 0;\n'); await put(feed, 'package.json', '{"version":"0.9.0","dependencies":{}}');
  st = await up.check(); assert.equal(st.available, false); assert.match(st.lastError, /mais antiga/);
  await assert.rejects(up.apply(), /mais antiga/); assert.equal(await readFile(join(inst, 'a.mjs'), 'utf8'), 'export const v = 1;\n');
  assert.deepEqual([compareVersions('2.2.0', '2.10.0'), compareVersions('2.2.0', '2.2.0'), compareVersions('3.0.0', '2.9.9')], [-1, 0, 1]);
  server.close();
  assert(describeSource({ source: 'github', repo: 'andreiby1245-del/meurepositoriob', branch: 'main', path: 'bmax-2.0' }).listUrl.includes('/contents/bmax-2.0?ref=main'));
  assert.throws(() => describeSource({ source: 'github', repo: '../x', branch: 'main', path: '' }));
  assert.throws(() => describeSource({ source: 'url', url: 'http://exemplo.com/api/update' }), /https/);
  ok('atualizador: detecta, valida hash/sintaxe, instala, protege config.json, desfaz e nunca rebaixa versão');
}
// 5) mídia local
{
  const frames = await renderVoiceCardFrames('bom dia galera'); assert.equal(frames.length, 8);
  const meta = await sharp(frames[0]).metadata(); assert.deepEqual([meta.width, meta.height], [512, 512]);
  const photo = await sharp({ create: { width: 200, height: 200, channels: 3, background: { r: 30, g: 180, b: 60 } } }).jpeg().toBuffer();
  assert((await localFunLine(photo)).length > 10); assert.equal(await localFunLine(photo, 'olha o gato'), 'olha o gato');
  assert.equal(sanitizeSpokenLine('"Olha *esse* gato 😹 #meme"\nsegunda linha'), 'Olha esse gato meme');
  ok('cartão de voz sem texto (8 quadros 512px) e frases locais');
}
// 6) fluxo WhatsApp com socket simulado
{
  const { createWhatsAppController } = await import(bot('wa-client.mjs'));
  const realFetch = globalThis.fetch; let groqCalls = 0;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith('https://api.groq.com/')) { groqCalls++; return new Response(JSON.stringify({ choices: [{ message: { content: 'Paris é a capital da França.' } }] }), { status: 200, headers: { 'content-type': 'application/json' } }); }
    if (u.startsWith('http://127.0.0.1')) return realFetch(url, init);
    throw new Error('rede bloqueada no teste');
  };
  const cfg = migrateConfig(structuredClone(original)).config;
  cfg.channels = []; cfg.settings.groqKey = 'gsk_teste_1234567890';
  cfg.settings.intervals = { ...cfg.settings.intervals, sticker: 30, soundSticker: 0, ai: 0, game: 0 };
  cfg.settings.limits = { aiDaily: 2, visionDaily: 1 };
  const photo = await sharp({ create: { width: 320, height: 320, channels: 3, background: { r: 65, g: 130, b: 85 } } }).jpeg().toBuffer();
  const ev = new EventEmitter(); const sent = []; let seq = 0; let visionCalls = 0;
  const sockMock = { ev, user: { id: '5511900000000:3@s.whatsapp.net', name: 'Dono' }, end() {}, logout: async () => {}, groupMetadata: async () => ({ subject: 'Grupo Teste' }),
    sendMessage: async (jid, content) => { sent.push({ jid, content }); return { key: { id: 'out-' + sent.length } }; } };
  const controller = createWhatsAppController({ authDir: await mkdtemp(join(tmpdir(), 'bmax-auth-')), getConfig: () => cfg, socketFactory: async () => sockMock,
    mediaDownloader: async () => photo, ttsGenerator: async () => Buffer.alloc(2000, 1),
    visionDescriber: async () => { visionCalls++; return { line: 'Olha esse quadrado verde cheio de estilo', provider: 'teste' }; } });
  await controller.connect(); ev.emit('connection.update', { connection: 'open' }); await sleep(50);
  const GROUP = '120363000000000001@g.us'; const user = n => `55119111100${String(n).padStart(2, '0')}@s.whatsapp.net`;
  const say = async (text, { from = user(1), name = 'Ana', jid = GROUP, image = false } = {}) => {
    const before = sent.length;
    ev.emit('messages.upsert', { type: 'notify', messages: [{ key: { remoteJid: jid, id: 'in-' + (++seq), participant: jid.endsWith('@g.us') ? from : undefined, fromMe: false }, pushName: name,
      messageTimestamp: Math.floor(Date.now() / 1000), message: image ? { imageMessage: { caption: text, mimetype: 'image/jpeg', fileLength: photo.length } } : { conversation: text } }] });
    await sleep(image ? 900 : 150);
    for (let last = -1, i = 0; i < 40 && last !== sent.length; i++) { last = sent.length; await sleep(120); }
    return sent.slice(before).map(m => m.content);
  };
  const texts = list => list.map(c => c.text || (c.sticker ? '[figurinha]' : '[outro]')).join('\n---\n');

  let out = await say('!rank'); assert(/Ninguém pontuou/.test(texts(out)), texts(out));
  out = await say('!f texto que nao deve aparecer', { image: true });
  assert(out[0].sticker && /\+5 pts/.test(texts(out)), texts(out));
  out = await say('!f', { image: true }); assert(/Aguarde \*\d+s\*/.test(texts(out)) && !out.some(c => c.sticker), texts(out));
  out = await say('!f', { image: true }); assert.equal(out.length, 0);
  out = await say('!Rank'); assert(/Ranking — Grupo Teste/.test(texts(out)) && /🥇 \*Ana\* — 5 pts/.test(texts(out)), texts(out));
  out = await say('!pontos'); assert(/IA hoje: 0\/2/.test(texts(out)) && /5 pts/.test(texts(out)), texts(out));
  out = await say('!jogos'); assert(/!quiz/.test(texts(out)) && /dificil/.test(texts(out)));
  out = await say('!quiz medio'); assert(/Quiz — Médio/.test(texts(out)) && /Responda com \*!r b\*/.test(texts(out)), texts(out));
  out = await say('!forca'); assert(/Já tem um jogo/.test(texts(out)));
  out = await say('b', { from: user(9), name: 'Curioso' }); assert.equal(out.length, 0, 'só comandos: letra solta não é resposta de jogo');
  out = await say('!r', { from: user(9), name: 'Curioso' }); assert(/Responda com \*!r b\*/.test(texts(out)), texts(out));
  let winner = null;
  for (const [i, letter] of ['A', 'b', 'C', 'd'].entries()) { out = await say('!r ' + letter, { from: user(10 + i), name: 'Jogador' + i }); if (/acertou/.test(texts(out))) { winner = 'Jogador' + i; break; } }
  assert(winner && /\+\d+ pts/.test(texts(out)), texts(out));
  out = await say('!rank geral'); assert(new RegExp(`🥇 \\*${winner}\\*`).test(texts(out)), texts(out));
  out = await say('!parar'); assert(/Não há jogo/.test(texts(out)));
  out = await say('!r b'); assert(/Não há jogo/.test(texts(out)));
  for (const [i, expected] of [[1, /Paris[\s\S]*IA 1\/2 hoje/], [2, /IA 2\/2 hoje[\s\S]*última pergunta/], [3, /Limite diário de IA atingido\* \(2\/2\)[\s\S]*!p assunto/]]) {
    out = await say('!ia qual a capital da França', { from: user(20), name: 'Caio' }); assert(expected.test(texts(out)), `ia #${i}: ` + texts(out));
  }
  assert.equal(groqCalls, 2);
  out = await say('!fs', { image: true, from: user(30), name: 'Dani' }); assert(out.some(c => c.sticker) && visionCalls === 1, texts(out));
  out = await say('!fs', { image: true, from: user(30), name: 'Dani' }); assert(out.some(c => c.sticker) && visionCalls === 1, 'limite de narração deve impedir 2ª chamada de visão');
  // Modo "só comandos" (padrão): nada fora do padrão recebe resposta.
  for (const [text, where] of [['!constructor', {}], ['!!!', {}], ['! menu', {}], ['!naoexiste', {}], ['bom dia pessoal', {}], ['faz figurinha dessa foto', { image: true }],
    ['olá', { jid: user(40), name: 'Eva' }], ['o que é energia solar?', { jid: user(40), name: 'Eva' }], ['figurinha', { jid: user(40), name: 'Eva', image: true }]]) {
    out = await say(text, where); assert.equal(out.length, 0, 'deveria ignorar "' + text + '" → ' + texts(out));
  }
  cfg.commands.find(c => c.name === 'ping').enabled = false;
  out = await say('!ping'); assert.equal(out.length, 0, 'comando pausado é ignorado em silêncio');
  cfg.commands.find(c => c.name === 'ping').enabled = true;
  out = await say('!ping'); assert(/Pong/.test(texts(out)), texts(out));
  out = await say('!MENU'); assert(/!rank —/.test(texts(out)) && /!r —/.test(texts(out)), 'maiúsculas continuam valendo: ' + texts(out));
  // Respostas de jogo sem prefixo: só quando o dono liga a opção.
  cfg.settings.gameAnswersWithoutPrefix = true;
  out = await say('!quiz', { from: user(50), name: 'Gil' }); assert(/Responda só com a letra/.test(texts(out)), texts(out));
  let solved = false;
  for (const [i, letter] of ['a', 'b', 'c', 'd'].entries()) { out = await say(letter, { from: user(51 + i), name: 'Livre' + i }); if (/acertou/.test(texts(out))) { solved = true; break; } }
  assert(solved, 'resposta sem prefixo com a opção ligada');
  cfg.settings.gameAnswersWithoutPrefix = false;
  // Com "só comandos" desligado, a linguagem natural e o aviso de comando desconhecido voltam.
  cfg.settings.strictCommands = false;
  out = await say('olá', { jid: user(40), name: 'Eva' }); assert(out.length === 1 && out[0].text, 'saudação natural no privado');
  out = await say('!constructor'); assert(/indispon/i.test(texts(out)), texts(out));
  cfg.settings.strictCommands = true;
  assert(controller.getStore().leaderboard({}).length >= 3);
  await controller.disconnect(); globalThis.fetch = realFetch;
  ok('WhatsApp: !rank/!Rank, pontos por figurinha, intervalo com aviso único, jogos em grupo, limite diário de IA com aviso, narração com limite, modo só comandos');
}
// 7) corte automático do !fs — parte que não depende de FFmpeg
{
  const { parseClipRange, formatClock } = await import(bot('media.mjs'));
  assert.deepEqual(parseClipRange('20'), { start: 20, seconds: 10 });
  assert.deepEqual(parseClipRange('12s'), { start: 12, seconds: 10 });
  assert.deepEqual(parseClipRange('0:20'), { start: 20, seconds: 10 });
  assert.deepEqual(parseClipRange('1:05'), { start: 65, seconds: 10 });
  assert.deepEqual(parseClipRange('5-12'), { start: 5, seconds: 7 });
  assert.deepEqual(parseClipRange('0:05 - 0:30'), { start: 5, seconds: 10 });
  for (const bad of ['', 'kkk', 'olha o gato', '12-5', '1:75', '5-6-7', '99999']) assert.equal(parseClipRange(bad), null, bad);
  assert.equal(formatClock(75), '1:15');
  const upgraded = migrateConfig(structuredClone(original)).config.commands.find(c => c.id === 'fs');
  assert.match(upgraded.description, /qualquer duração/);
  assert(upgraded.description.length <= 120);
  const custom = structuredClone(original); custom.commands.find(c => c.id === 'fs').description = 'Meu texto';
  assert.equal(migrateConfig(custom).config.commands.find(c => c.id === 'fs').description, 'Meu texto');
  ok('corte: leitura do trecho (!fs 0:20, !fs 5-12) e texto do menu atualizado sem mexer no que foi personalizado');
}
// 8) corte de verdade — só roda com FFmpeg instalado (FFMPEG_PATH ou ffmpeg no PATH)
{
  const { spawnSync } = await import('node:child_process');
  const ff = process.env.FFMPEG_PATH || 'ffmpeg';
  if (spawnSync(ff, ['-version'], { stdio: 'ignore' }).status !== 0) {
    console.log('  – corte com FFmpeg: PULADO (FFmpeg não encontrado neste computador)');
  } else {
    const { trimVideoClip, makeVoiceCardSticker } = await import(bot('media.mjs'));
    const { createWhatsAppController } = await import(bot('wa-client.mjs'));
    const dir = await mkdtemp(join(tmpdir(), 'bmax-corte-'));
    const gen = (name, args) => {
      const file = join(dir, name);
      const res = spawnSync(ff, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args, '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', file]);
      assert.equal(res.status, 0, 'gerar ' + name + ': ' + String(res.stderr).slice(0, 200));
      return file;
    };
    // 30 s, mudo até os 12 s e com tom depois: dá para conferir em que segundo o corte começou.
    const long = await readFile(gen('longo.mp4', ['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=30', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=30',
      '-af', "volume=enable='lt(t,12)':volume=0", '-c:v', 'libx264', '-preset', 'ultrafast']));
    // 12 s em ~14 Mbps: passa de 15 MB e obriga o corte prévio.
    const heavy = await readFile(gen('pesado.mp4', ['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=12', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12',
      '-vf', 'noise=alls=20:allf=t', '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '14M', '-maxrate', '14M', '-bufsize', '28M']));
    assert(heavy.length > 15 * 1024 * 1024 && heavy.length < 64 * 1024 * 1024, 'vídeo pesado de teste: ' + heavy.length);

    // Perfil de som por segundo do clipe: 0 = mudo, 1 = com tom.
    const profile = async clip => {
      const file = join(dir, 'clipe.mp4'); await writeFile(file, clip);
      const pcm = spawnSync(ff, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-i', file, '-vn', '-f', 's16le', '-ac', '1', '-ar', '8000', '-'], { maxBuffer: 1e8 }).stdout;
      let out = '';
      for (let s = 0; s + 1 <= pcm.length / 16000; s++) {
        let sum = 0;
        for (let i = 0; i < 8000; i++) sum += Math.abs(pcm.readInt16LE((s * 8000 + i) * 2));
        out += sum / 8000 > 200 ? '1' : '0';
      }
      return out;
    };
    assert.equal(await profile(await trimVideoClip(long, { start: 0, seconds: 10 })), '0000000000');
    assert.equal(await profile(await trimVideoClip(long, { start: 12, seconds: 10 })), '1111111111');
    assert.equal(await profile(await trimVideoClip(long, { start: 8, seconds: 8 })), '00001111');
    await assert.rejects(trimVideoClip(long, { start: 45 }), /passa do fim/);
    const trimmedHeavy = await trimVideoClip(heavy, { start: 0, seconds: 10 });
    assert(trimmedHeavy.length < 15 * 1024 * 1024 && trimmedHeavy.toString('ascii', 4, 8) === 'ftyp');
    const card = await makeVoiceCardSticker({ packName: 'T', author: 'T' }, { seed: 'bom dia' });
    assert(card.includes(Buffer.from('ANIM')) && card.length < 500 * 1024, 'cartão de voz animado do !fst');

    // Fluxo completo pelo WhatsApp simulado.
    const cfg = migrateConfig(structuredClone(original)).config;
    cfg.channels = []; cfg.settings.pointsNotify = 'never';
    cfg.settings.intervals = { ...cfg.settings.intervals, soundSticker: 0 };
    const ev = new EventEmitter(); const sent = []; let seq = 0; let nextVideo = long;
    const controller = createWhatsAppController({
      authDir: await mkdtemp(join(tmpdir(), 'bmax-auth-')), getConfig: () => cfg, mediaDownloader: async () => nextVideo,
      socketFactory: async () => ({ ev, user: { id: '5511900000000:3@s.whatsapp.net', name: 'Dono' }, end() {}, logout: async () => {},
        sendMessage: async (jid, content) => { sent.push(content); return { key: { id: 'corte-out-' + sent.length } }; } }),
    });
    await controller.connect(); ev.emit('connection.update', { connection: 'open' }); await sleep(50);
    const sendVideo = async (caption, seconds, video = long) => {
      nextVideo = video; const before = sent.length;
      ev.emit('messages.upsert', { type: 'notify', messages: [{ key: { remoteJid: '5511922220000@s.whatsapp.net', id: 'corte-in-' + (++seq), fromMe: false }, pushName: 'Lia',
        messageTimestamp: Math.floor(Date.now() / 1000), message: { videoMessage: { caption, mimetype: 'video/mp4', seconds, fileLength: video.length } } }] });
      for (let i = 0, last = -1; i < 300; i++) { await sleep(200); if (sent.length > before && sent.length === last) break; last = sent.length; }
      return sent.slice(before);
    };
    const describe = list => list.map(c => c.text || (c.soundSticker ? `[figurinha com som ${c.seconds}s]` : '[outro]')).join(' | ');

    let out = await sendVideo('!fs', 30);
    let sticker = out.find(c => c.soundSticker);
    assert(sticker && sticker.isAnimated && sticker.seconds >= 9 && sticker.seconds <= 10 && sticker.audio.subarray(0, 4).toString('ascii') === 'OggS', describe(out));
    assert(out.some(c => /primeiros 10s/.test(c.text || '') && /0:30/.test(c.text || '')), 'explica o corte: ' + describe(out));
    out = await sendVideo('!fs', 30);
    assert(out.some(c => c.soundSticker) && !out.some(c => /primeiros 10s/.test(c.text || '')), 'a explicação não se repete no mesmo dia: ' + describe(out));
    out = await sendVideo('!fs 12-16', 30); sticker = out.find(c => c.soundSticker);
    assert(sticker && sticker.seconds >= 3 && sticker.seconds <= 5 && out.length === 1, 'trecho escolhido: ' + describe(out));
    out = await sendVideo('!fs 0:40', 30);
    assert(out.length === 1 && /Esse vídeo tem 0:30/.test(out[0].text || ''), 'início além do fim: ' + describe(out));
    out = await sendVideo('!fs', 12, heavy);
    assert(out.some(c => c.soundSticker), 'vídeo pesado: ' + describe(out));
    await controller.disconnect();
    ok('corte com FFmpeg: início exato do trecho, vídeo de 30 s e vídeo pesado viram figurinha com som, aviso único do corte');
  }
}
// 9) catálogo de memes (parser e lógica, sem internet)
{
  const { parseSearchPage, createMemeCatalog, decodeHtml, FALLBACK_MEMES } = await import(bot('memes.mjs'));
  const page = (items) => items.map(([file, title]) => `<div class="instant"><button class="small-button" onclick="play('/media/sounds/${file}', 'loader-1', 'x')"></button><a href="/pt/instant/x/" class="instant-link link-secondary">${title}</a></div>`).join('\n');
  const parsed = parseSearchPage(page([['faaah.mp3', 'FAAAH'], ['bark-fart.mp3', 'bark&amp;fart'], ['what.mp3', '&#x27;What&#x27;meme'], ['faaah.mp3', 'repetido'], ['../../etc/passwd.mp3', 'ruim']]));
  assert.deepEqual(parsed.map(item => [item.file, item.title]), [['faaah.mp3', 'FAAAH'], ['bark-fart.mp3', 'bark&fart'], ['what.mp3', "'What'meme"]]);
  assert.equal(parseSearchPage('<html>mudou tudo</html>').length, 0);
  assert.equal(decodeHtml('a &amp; b &quot;c&quot;'), 'a & b "c"');
  const mp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(2000, 1)]);
  const dir = await mkdtemp(join(tmpdir(), 'bmax-memes-'));
  let pages = 0, downloads = 0;
  const fetchOk = async url => {
    const u = String(url);
    if (u.includes('/pt/search/')) { pages++; const p = Number(u.match(/page=(\d+)/)?.[1] || 1); if (p > 2) return new Response('', { status: 404 }); return new Response(page(Array.from({ length: 36 }, (_, i) => [`som-${p}-${i}.mp3`, `Som ${p}-${i}`])), { status: 200 }); }
    if (u.includes('/media/sounds/')) { downloads++; if (u.includes('som-1-5.mp3')) return new Response('', { status: 404 }); return new Response(mp3, { status: 200, headers: { 'content-length': String(mp3.length) } }); }
    throw new Error('url inesperada ' + u);
  };
  let clock = 1_700_000_000_000;
  const cat = createMemeCatalog({ dir, fetchImpl: fetchOk, now: () => clock, random: () => 0.15 });
  const first = await cat.ensure(); assert.equal(first.source, 'site'); assert.equal(first.items.length, 72); assert.equal(pages, 3);
  const again = await cat.ensure(); assert.equal(again.source, 'cache'); assert.equal(pages, 3);
  const audio = await cat.randomAudio('g'); assert(audio.mp3.equals(mp3) && audio.title.startsWith('Som ') && audio.total === 72 && audio.url.startsWith('https://www.myinstants.com/media/sounds/'));
  const picks = new Set(); for (let i = 0; i < 20; i++) picks.add(cat.pick(first.items, 'chat-x').file); assert.equal(picks.size, 20, 'não repete os últimos sons');
  const reloaded = createMemeCatalog({ dir, fetchImpl: async () => { throw new Error('offline'); }, now: () => clock });
  assert.equal((await reloaded.ensure()).source, 'cache', 'cache em disco sobrevive a reinício');
  clock += 8 * 24 * 3600_000;
  const stale = createMemeCatalog({ dir, fetchImpl: async () => { throw new Error('offline'); }, now: () => clock });
  assert.equal((await stale.ensure()).source, 'stale', 'cache vencido ainda é usado se o site falhar');
  const nothing = createMemeCatalog({ fetchImpl: async () => { throw new Error('offline'); } });
  assert.equal((await nothing.ensure()).source, 'fallback'); assert(FALLBACK_MEMES.length >= 20);
  const broken = createMemeCatalog({ fetchImpl: async url => String(url).includes('/pt/search/') ? new Response(page([['x.mp3', 'X']]), { status: 200 }) : new Response('<html>não é áudio</html>', { status: 200 }) });
  await assert.rejects(broken.randomAudio('g'), /Não consegui baixar/);
  ok('memes: leitura das páginas do Myinstants, cache de 7 dias, sorteio sem repetir, reserva offline e validação do MP3');
}
// 10) memória da IA (fatos, resumo do grupo, contexto, privacidade)
{
  const { createAiMemory, parseMemoryCommand, looksSensitive } = await import(bot('memory.mjs'));
  assert.deepEqual(parseMemoryCommand('lembre que o churrasco é sábado'), { kind: 'teach', text: 'o churrasco é sábado' });
  assert.deepEqual(parseMemoryCommand('Lembra: o João é o tesoureiro'), { kind: 'teach', text: 'o João é o tesoureiro' });
  assert.deepEqual(parseMemoryCommand('esqueça tudo'), { kind: 'forget' });
  assert.deepEqual(parseMemoryCommand('o que você sabe do grupo?'), { kind: 'list' });
  assert.equal(parseMemoryCommand('qual a capital da França?'), null);
  assert(looksSensitive('meu pix é 11999998888') && looksSensitive('fulano@gmail.com') && !looksSensitive('o churrasco é sábado'));
  const dir = await mkdtemp(join(tmpdir(), 'bmax-mem-'));
  let clock = 1_700_000_000_000; let summarizeCalls = 0; let lastPrompt = null;
  const mem = createAiMemory({ dir, now: () => clock, summarize: async input => { summarizeCalls++; lastPrompt = input; return 'Grupo zoeiro que fala de futebol e chama o Pedro de "Pedrão".'; } });
  const G = 'g@g.us';
  assert.equal((await mem.teach(G, 'o churrasco é sábado', { by: 'Ana' })).ok, true);
  assert.equal((await mem.teach(G, 'o churrasco é sábado')).duplicate, true);
  assert.equal((await mem.teach(G, 'telefone do zé é 11999998888')).ok, false, 'não guarda telefone');
  for (let i = 0; i < 24; i++) mem.observe(G, { name: 'P' + (i % 4), text: 'Mensagem sobre futebol número ' + i });
  assert.equal(mem.dueForProfile(G), false, 'precisa de 25 mensagens');
  mem.observe(G, { name: 'P1', text: 'e o Pedrão hein, que golaço ontem' });
  assert.equal(mem.dueForProfile(G), true);
  assert.match(await mem.maybeSummarize(G, { chatName: 'Resenha' }), /Pedrão/);
  assert.equal(summarizeCalls, 1); assert.equal(lastPrompt.chatName, 'Resenha'); assert.equal(lastPrompt.messages.length, 25);
  assert.equal(mem.dueForProfile(G), false, 'zera o contador depois do resumo');
  for (let i = 0; i < 30; i++) mem.observe(G, { name: 'P2', text: 'mais conversa comum número ' + i });
  assert.equal(mem.dueForProfile(G), false, 'respeita o intervalo mínimo de 6h');
  clock += 7 * 3600_000; assert.equal(mem.dueForProfile(G), true);
  const context = await mem.contextFor(G);
  assert(context.includes('Pedrão') && context.includes('churrasco é sábado') && context.includes('Últimas mensagens'), context);
  assert.equal(await mem.contextFor('outro@g.us'), '', 'grupos não se misturam');
  await mem.flush();
  const reloaded = createAiMemory({ dir, now: () => clock });
  assert.equal((await reloaded.snapshot(G)).facts, 1); assert.match((await reloaded.snapshot(G)).profile, /Pedrão/);
  assert.equal(await reloaded.forget(G), true); assert.equal((await reloaded.snapshot(G)).facts, 0);
  const noAi = createAiMemory({ dir: await mkdtemp(join(tmpdir(), 'bmax-mem2-')) });
  for (let i = 0; i < 30; i++) noAi.observe(G, { name: 'x', text: 'mensagem comum número ' + i });
  assert.equal(await noAi.maybeSummarize(G), null, 'sem IA não resume');
  ok('memória da IA: fatos ensinados, resumo do grupo a cada 25 mensagens/6h, contexto por grupo, privacidade e persistência');
}
// 11) !fsa e !ia com memória no fluxo do WhatsApp simulado (precisa de FFmpeg para o áudio)
{
  const { spawnSync } = await import('node:child_process');
  const ff = process.env.FFMPEG_PATH || 'ffmpeg';
  if (spawnSync(ff, ['-version'], { stdio: 'ignore' }).status !== 0) {
    console.log('  – !fsa com FFmpeg: PULADO (FFmpeg não encontrado neste computador)');
  } else {
    const { createWhatsAppController } = await import(bot('wa-client.mjs'));
    const { createMemeCatalog } = await import(bot('memes.mjs'));
    const { createAiMemory } = await import(bot('memory.mjs'));
    const dir = await mkdtemp(join(tmpdir(), 'bmax-fsa-'));
    const mp3File = join(dir, 'meme.mp3');
    assert.equal(spawnSync(ff, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=660:duration=2.5', '-c:a', 'libmp3lame', '-b:a', '64k', mp3File]).status, 0);
    const memeMp3 = await readFile(mp3File);
    const photo = await sharp({ create: { width: 300, height: 300, channels: 3, background: { r: 200, g: 90, b: 40 } } }).jpeg().toBuffer();
    const memes = createMemeCatalog({ fetchImpl: async url => String(url).includes('/media/sounds/') ? new Response(memeMp3, { status: 200 }) : new Response('', { status: 503 }) });
    const cfg = migrateConfig(structuredClone(original)).config;
    cfg.channels = []; cfg.settings.pointsNotify = 'never'; cfg.settings.groqKey = 'gsk_teste_1234567890';
    cfg.settings.intervals = { ...cfg.settings.intervals, soundSticker: 0, ai: 0 };
    cfg.settings.limits = { aiDaily: 0, visionDaily: 0 };
    const realFetch = globalThis.fetch; const prompts = [];
    globalThis.fetch = async (url, init) => {
      if (String(url).startsWith('https://api.groq.com/')) {
        const body = JSON.parse(init.body); prompts.push(body.messages);
        const system = body.messages.find(m => m.role === 'system')?.content || '';
        const user = body.messages.at(-1).content;
        const text = typeof user === 'string' && /Mensagens recentes/.test(user) ? 'Grupo que ama futebol e chama o Pedro de Pedrão.'
          : /churrasco é sábado/.test(system) ? 'O churrasco é sábado, como vocês combinaram!' : 'Não sei.';
        return new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return realFetch(url, init);
    };
    const aiMemory = createAiMemory({ dir, summarize: async ({ messages }) => {
      const res = await globalThis.fetch('https://api.groq.com/openai/v1/chat/completions', { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: 'Mensagens recentes:\n' + messages.join('\n') }] }) });
      return (await res.json()).choices[0].message.content;
    } });
    const ev = new EventEmitter(); const sent = []; let seq = 0;
    const controller = createWhatsAppController({
      authDir: await mkdtemp(join(tmpdir(), 'bmax-auth-')), getConfig: () => cfg, mediaDownloader: async () => photo, memes, aiMemory,
      socketFactory: async () => ({ ev, user: { id: '5511900000000:3@s.whatsapp.net', name: 'Dono' }, end() {}, logout: async () => {},
        groupMetadata: async () => ({ subject: 'Resenha', participants: [{ id: '5511933330001@s.whatsapp.net', admin: 'admin' }] }),
        sendMessage: async (jid, content) => { sent.push(content); return { key: { id: 'fsa-out-' + sent.length } }; } }),
    });
    await controller.connect(); ev.emit('connection.update', { connection: 'open' }); await sleep(50);
    const G = '120363000000000002@g.us';
    const say = async (text, { from = '5511933330001@s.whatsapp.net', name = 'Bia', image = false, quiet = false } = {}) => {
      const before = sent.length;
      ev.emit('messages.upsert', { type: 'notify', messages: [{ key: { remoteJid: G, id: 'fsa-in-' + (++seq), participant: from, fromMe: false }, pushName: name,
        messageTimestamp: Math.floor(Date.now() / 1000), message: image ? { imageMessage: { caption: text, mimetype: 'image/jpeg', fileLength: photo.length } } : { conversation: text } }] });
      if (quiet) { await sleep(30); return []; }
      for (let i = 0, last = -1; i < 200; i++) { await sleep(150); if (sent.length > before && sent.length === last) break; last = sent.length; }
      return sent.slice(before);
    };
    const describe = list => list.map(c => c.text || (c.soundSticker ? `[figurinha com som ${c.seconds}s]` : '[outro]')).join(' | ');

    let out = await say('!fsa'); assert(out.length === 1 && /áudio de meme aleatório/.test(out[0].text), describe(out));
    out = await say('!fsa', { image: true });
    const sticker = out.find(c => c.soundSticker);
    assert(sticker && sticker.isAnimated && sticker.audio.subarray(0, 4).toString('ascii') === 'OggS' && sticker.seconds >= 2 && sticker.seconds <= 3, describe(out));
    const notice = out.find(c => /Áudio aleatório/.test(c.text || ''));
    assert(notice && /lista reserva/.test(notice.text) && /fsa de novo/.test(notice.text), 'aviso de áudio aleatório: ' + describe(out));
    assert.equal(controller.getStore().profile('5511933330001@s.whatsapp.net').stickers, 1, 'pontua como figurinha com som');

    out = await say('!ia lembre que o churrasco é sábado'); assert(/Anotado/.test(describe(out)), describe(out));
    out = await say('!ia lembre que o pix do zé é 11999998888'); assert(/Não guardo/.test(describe(out)), describe(out));
    out = await say('!ia o que você sabe do grupo'); assert(/churrasco é sábado/.test(describe(out)), describe(out));
    out = await say('!ia quando é o churrasco?'); assert(/churrasco é sábado, como vocês combinaram/.test(describe(out)), describe(out));
    assert(prompts.at(-1).find(m => m.role === 'system').content.includes('Fatos que o grupo pediu'), 'contexto do grupo entrou no prompt');
    for (let i = 0; i < 26; i++) await say('conversa comum do grupo sobre futebol número ' + i, { from: '551193333000' + (i % 3) + '@s.whatsapp.net', name: 'P' + (i % 3), quiet: true });
    for (let i = 0; i < 40 && !(await aiMemory.snapshot(G)).profile; i++) await sleep(100);
    assert.match(String((await aiMemory.snapshot(G)).profile), /Pedrão/, 'resumo automático do grupo');
    out = await say('!ia esqueça', { from: '5511933330009@s.whatsapp.net', name: 'Zé' }); assert(/Só administradores/.test(describe(out)), describe(out));
    out = await say('!ia esqueça'); assert(/esqueci tudo/.test(describe(out)), describe(out));
    assert.equal((await aiMemory.snapshot(G)).facts, 0);
    cfg.settings.aiGroupLearning = false;
    out = await say('!ia lembre que x é y'); assert(/desligada/.test(describe(out)), describe(out));
    await controller.disconnect(); globalThis.fetch = realFetch;
    ok('!fsa: figurinha com som do meme + aviso de áudio aleatório; !ia lembre/esqueça/o que sabe, contexto do grupo no prompt e resumo automático');
  }
}
console.log(`\n${passed} blocos de teste passaram.`);
process.exit(0);
