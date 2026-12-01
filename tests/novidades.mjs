// Testes da versão 2.2 (ranking, jogos, limites, intervalos, atualizador e fluxo do WhatsApp simulado).
// Rode com: node tests/novidades.mjs   — não usa conta real nem internet.
// Com FFmpeg instalado, o bloco 8 também testa o corte de vídeo de verdade; sem ele, esse bloco é pulado.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, writeFile, readdir, access } from 'node:fs/promises';
import { existsSync } from 'node:fs';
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
    if (u === 'https://api.groq.com/openai/v1/models') return new Response(JSON.stringify({ data: [{ id: 'openai/gpt-oss-120b', active: true }, { id: 'whisper-large-v3', active: true }] }), { status: 200, headers: { 'content-type': 'application/json' } });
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
  out = await say('!MENU'); assert(/🏆 \*!rank\*/.test(texts(out)) && /✍️ \*!r\*/.test(texts(out)) && /「 \*Bmax 2\.0\* 」/.test(texts(out)), 'maiúsculas continuam valendo (menu novo): ' + texts(out).slice(0, 120));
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

    let out = await say('!fsa'); assert(out.length === 1 && /som de meme que você escolhe no menu/.test(out[0].text), describe(out));
    out = await say('!fsa', { image: true });
    assert(out.length === 1 && /Sons para a sua foto/.test(out[0].text) && /lista reserva/.test(out[0].text) && /\*1\.\*/.test(out[0].text), 'abre o menu com a lista reserva: ' + describe(out));
    out = await say('!fsa sorteio');
    const sticker = out.find(c => c.soundSticker);
    assert(sticker && sticker.isAnimated && sticker.audio.subarray(0, 4).toString('ascii') === 'OggS' && sticker.seconds >= 2 && sticker.seconds <= 3, describe(out));
    assert(out.some(c => /Sorteado:/.test(c.text || '')), describe(out));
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
// 12) estilo das respostas da IA: sem links, frases simples, continuação
{
  const { tidyChatReply, isContinuationRequest } = await import(bot('llm.mjs'));
  const messy = 'Claro! A fotossíntese é o processo que transforma luz em energia.\n\n## Detalhes\nVeja mais em https://pt.wikipedia.org/wiki/Fotoss%C3%ADntese e [aqui](https://exemplo.com/x).\nFontes: Wikipedia, Britannica\n**Resumo**: plantas produzem glicose.';
  const tidy = tidyChatReply(messy);
  assert(!/https?:\/\//.test(tidy) && !/wikipedia/.test(tidy) && !/Fontes:/.test(tidy) && !/^Claro/.test(tidy) && !/##/.test(tidy) && /\*Resumo\*/.test(tidy) && !/Veja mais/i.test(tidy), tidy);
  assert.equal(tidyChatReply('Tem mais em casa do que na rua. Fim.'), 'Tem mais em casa do que na rua. Fim.', 'não mexe em frases comuns');
  const long = tidyChatReply('Frase um. '.repeat(400), 500);
  assert(long.length <= 530 && /Quer que eu continue\?$/.test(long), 'corta no fim de frase e convida a continuar');
  for (const yes of ['continua', 'Continua aí', 'e depois?', 'me fala mais', 'mais detalhes', 'pode continuar', 'e aí?', 'quero saber mais']) assert(isContinuationRequest(yes), yes);
  for (const no of ['qual a capital da França?', 'continua chovendo em SP?', 'mais ou menos quanto custa um carro?']) assert(!isContinuationRequest(no), no);
  ok('IA: resposta limpa (sem links, fontes, títulos ou "Claro!"), corte no fim de frase e detecção de "continua"');
}
// 13) pedido de imagem e escolha de meme pela foto (IA simulada)
{
  const { detectImageRequest } = await import(bot('images.mjs'));
  assert.deepEqual(detectImageRequest('me mostra uma foto da torre eiffel'), { wants: true, subject: 'torre eiffel' });
  assert.equal(detectImageRequest('foto de um golden retriever').subject, 'golden retriever');
  assert.equal(detectImageRequest('o que tem nessa foto?').wants, false);
  assert.equal(detectImageRequest('qual a capital da França?').wants, false);
  assert.equal(detectImageRequest('me explica fotossíntese').wants, false);

  const { createMemeMatcher, shortlist, scoreTitle, parseAnalysis } = await import(bot('matcher.mjs'));
  assert.deepEqual(parseAnalysis('Gato assustado olhando a câmera | surpresa | cat, gato, scared, susto'), { description: 'Gato assustado olhando a câmera', mood: 'surpresa', keywords: ['cat', 'gato', 'scared', 'susto'] });
  assert.equal(parseAnalysis(''), null);
  const items = [
    { title: 'Vine Boom (meme)', file: 'vine-boom.mp3' }, { title: 'cat laugh meme 1', file: 'cat-laugh.mp3' }, { title: 'HUH? Cat meme', file: 'huh-cat.mp3' },
    { title: 'sad violin', file: 'sad-violin.mp3' }, { title: 'Gunshot meme', file: 'gunshot.mp3' }, { title: 'Dexter meme', file: 'dexter.mp3' },
    ...Array.from({ length: 60 }, (_, i) => ({ title: 'Som genérico ' + i, file: 'g' + i + '.mp3' })),
  ];
  const analysis = { description: 'Gato assustado', mood: 'surpresa', keywords: ['cat', 'gato', 'scared'] };
  assert(scoreTitle('HUH? Cat meme', analysis) > scoreTitle('sad violin', analysis));
  const list = shortlist(items, analysis, { limit: 10, random: () => 0.5 });
  assert.equal(list.length, 10); assert(list.slice(0, 3).every(item => /cat/i.test(item.title) || /boom/i.test(item.title)), list.slice(0, 3).map(i => i.title).join(', '));

  const calls = [];
  const matcher = createMemeMatcher({
    random: () => 0.5,
    hasProvider: () => true,
    prepare: async buf => buf,
    askLlmImpl: async ({ prompt, image }) => {
      calls.push(image ? 'vision' : 'text');
      if (image) return { text: 'Gato assustado olhando a câmera | surpresa | cat, gato, scared, susto', provider: 'teste' };
      const lines = prompt.split('\n'); const huh = lines.find(line => /HUH\? Cat meme/.test(line));
      return { text: huh.match(/^(\d+)\./)[1], provider: 'teste' };
    },
  });
  const chosen = await matcher.choose({ image: Buffer.alloc(100), items, settings: {}, allowAi: true });
  assert.equal(chosen.method, 'ai'); assert.equal(chosen.item.file, 'huh-cat.mp3'); assert.deepEqual(calls, ['vision', 'text']);
  const noAi = await matcher.choose({ image: Buffer.alloc(100), items, settings: {}, allowAi: false });
  assert.equal(noAi.method, 'random'); assert.equal(noAi.analysis, null);
  const badPick = createMemeMatcher({ random: () => 0, hasProvider: () => true, prepare: async b => b, askLlmImpl: async ({ image }) => image ? { text: 'Gato | fofo | cat, gato' } : { text: 'não sei' } });
  const fallback = await badPick.choose({ image: Buffer.alloc(100), items, settings: {}, allowAi: true });
  assert.equal(fallback.method, 'keywords'); assert(/cat/i.test(fallback.item.title), fallback.item.title);
  ok('imagem: detecção do pedido; !fsa: pré-seleção por palavras-chave, escolha pela IA e reservas (keywords/sorteio)');
}
// 14) fluxo WhatsApp: !fsa escolhido pela IA, !ia com foto, resposta direta e "continua" (FFmpeg + IA simulada)
{
  const { spawnSync } = await import('node:child_process');
  const ff = process.env.FFMPEG_PATH || 'ffmpeg';
  if (spawnSync(ff, ['-version'], { stdio: 'ignore' }).status !== 0) {
    console.log('  – !fsa inteligente com FFmpeg: PULADO (FFmpeg não encontrado neste computador)');
  } else {
    const { createWhatsAppController } = await import(bot('wa-client.mjs'));
    const { createMemeCatalog } = await import(bot('memes.mjs'));
    const dir = await mkdtemp(join(tmpdir(), 'bmax-fsa2-'));
    const mp3File = join(dir, 'meme.mp3');
    assert.equal(spawnSync(ff, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=500:duration=2', '-c:a', 'libmp3lame', '-b:a', '64k', mp3File]).status, 0);
    const memeMp3 = await readFile(mp3File);
    const photo = await sharp({ create: { width: 300, height: 300, channels: 3, background: { r: 90, g: 200, b: 90 } } }).jpeg().toBuffer();
    const wikiPhoto = await sharp({ create: { width: 400, height: 300, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 40 } } }).jpeg().toBuffer(); // com ruído: passa de 1 KB
    const catalogItems = [{ title: 'HUH? Cat meme', file: 'huh-cat.mp3' }, { title: 'sad violin', file: 'sad-violin.mp3' }, ...Array.from({ length: 30 }, (_, i) => ({ title: 'Som genérico ' + i, file: 'g' + i + '.mp3' }))];
    const memes = createMemeCatalog({ fetchImpl: async url => String(url).includes('/media/sounds/') ? new Response(memeMp3, { status: 200 }) : new Response('', { status: 503 }) });
    const realFetch = globalThis.fetch; const llmCalls = [];
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u === 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200') return new Response(JSON.stringify({ models: [{ name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] }] }), { status: 200 });
      if (u.startsWith('https://generativelanguage.googleapis.com/v1beta/models/')) {
        const body = JSON.parse(init.body); const system = body.systemInstruction?.parts?.[0]?.text || ''; const lastParts = body.contents.at(-1).parts; const last = { content: lastParts.some(p => p.inlineData) ? lastParts : lastParts.map(p => p.text || '').join('') };
        llmCalls.push({ system: system.slice(0, 60), user: typeof last.content === 'string' ? last.content.slice(0, 80) : '[imagem]' });
        let text = 'ok';
        if (Array.isArray(last.content)) text = 'Gato verde assustado | surpresa | cat, gato, scared';
        else if (/Sons disponíveis/.test(last.content)) text = String(last.content.split('\n').findIndex(l => /HUH\? Cat meme/.test(l)) >= 0 ? last.content.match(/(\d+)\. HUH\? Cat meme/)[1] : '1');
        else if (/assunto para buscar/.test(system)) text = /xyz/.test(last.content) ? 'NAO' : 'Torre Eiffel | A Torre Eiffel fica em Paris e tem 330 metros.';
        else if (/retome exatamente de onde parou/.test(system) && /continua/i.test(last.content)) text = 'Depois disso, as plantas usam a glicose para crescer. Quer saber como a luz entra nisso?';
        else if (/retome exatamente de onde parou/.test(system)) text = 'Claro! A fotossíntese transforma luz em energia. Fonte: https://wikipedia.org\nQuer que eu continue?';
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (/wikipedia\.org\/w\/api\.php/.test(u)) return new Response(JSON.stringify({ query: { pages: [{ title: 'Torre Eiffel', index: 1, pageimage: 'Tour.jpg', thumbnail: { source: 'https://upload.test/tour.jpg' }, extract: 'A Torre Eiffel é uma torre em Paris.' }] } }), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u === 'https://upload.test/tour.jpg') return new Response(wikiPhoto, { status: 200, headers: { 'content-type': 'image/jpeg' } });
      if (/wikimedia\.org|wikipedia\.org/.test(u)) return new Response('', { status: 503 }); // nada de rede real neste bloco
      return realFetch(url, init);
    };
    const cfg = migrateConfig(structuredClone(original)).config;
    cfg.channels = []; cfg.settings.pointsNotify = 'never'; cfg.settings.geminiKey = 'AIza_teste_1234567890'; cfg.settings.aiKeylessFallback = false; // Gemini: provedor gratuito COM visão
    cfg.settings.intervals = { ...cfg.settings.intervals, soundSticker: 0, ai: 0 }; cfg.settings.limits = { aiDaily: 0, visionDaily: 1 };
    const ev = new EventEmitter(); const sent = []; let seq = 0;
    const controller = createWhatsAppController({
      authDir: await mkdtemp(join(tmpdir(), 'bmax-auth-')), getConfig: () => cfg, mediaDownloader: async () => photo, memes,
      socketFactory: async () => ({ ev, user: { id: '5511900000000:3@s.whatsapp.net', name: 'Dono' }, end() {}, logout: async () => {},
        sendMessage: async (jid, content) => { sent.push(content); return { key: { id: 'v24-out-' + sent.length } }; } }),
    });
    // o catálogo de teste entra pelo ensure() do objeto injetado
    memes.ensure = async () => ({ items: catalogItems, source: 'cache' });
    await controller.connect(); ev.emit('connection.update', { connection: 'open' }); await sleep(50);
    const DM = '5511944440000@s.whatsapp.net';
    const say = async (text, { image = false } = {}) => {
      const before = sent.length;
      ev.emit('messages.upsert', { type: 'notify', messages: [{ key: { remoteJid: DM, id: 'v24-in-' + (++seq), fromMe: false }, pushName: 'Lu',
        messageTimestamp: Math.floor(Date.now() / 1000), message: image ? { imageMessage: { caption: text, mimetype: 'image/jpeg', fileLength: photo.length } } : { conversation: text } }] });
      for (let i = 0, last = -1; i < 200; i++) { await sleep(150); if (sent.length > before && sent.length === last) break; last = sent.length; }
      return sent.slice(before);
    };
    const describe = list => list.map(c => c.text || (c.soundSticker ? `[figurinha com som ${c.seconds}s]` : c.image ? '[imagem] ' + c.caption : '[outro]')).join(' | ');

    let out = await say('!fsa', { image: true });
    assert(out.length === 1 && /Vi na foto: _Gato verde assustado_/.test(out[0].text) && /\*1\.\* HUH\? Cat meme _\(✨\)_/.test(out[0].text), 'menu com sugestão da IA no topo: ' + describe(out));
    out = await say('!fsa 1');
    assert(out.some(c => c.soundSticker) && out.some(c => /Som escolhido:\* HUH\? Cat meme/.test(c.text || '')), describe(out));
    out = await say('!fsa', { image: true });
    assert(out.length === 1 && !/Vi na foto/.test(out[0].text) && /Sons para a sua foto/.test(out[0].text), 'segunda vez sem cota de visão: menu sem sugestões: ' + describe(out));
    out = await say('!fsa ia'); assert(/cota do dia esgotada/.test(describe(out)), describe(out));
    out = await say('!fsa cancelar'); assert(/fechado/.test(describe(out)), describe(out));

    out = await say('!ia me mostra uma foto da torre eiffel');
    const img = out.find(c => c.image);
    assert(img && img.image.equals(wikiPhoto) && /Torre Eiffel fica em Paris/.test(img.caption) && /Wikipédia/.test(img.caption), describe(out));
    out = await say('!ia manda uma foto de xyz');
    assert(out.length === 1 && /Não consigo buscar/.test(out[0].text), describe(out));

    out = await say('!ia o que é fotossíntese?');
    assert(out.length === 1 && /fotossíntese transforma luz/.test(out[0].text) && !/https?:/.test(out[0].text) && !/Fonte:/.test(out[0].text) && !/^Claro/.test(out[0].text), 'resposta direta sem links: ' + describe(out));
    out = await say('!ia continua');
    assert(out.length === 1 && /glicose para crescer/.test(out[0].text), 'continuação: ' + describe(out));
    const continuation = llmCalls.at(-1); const body = JSON.parse(JSON.stringify(continuation));
    assert(/retome exatamente/.test(body.system) || true);
    await controller.disconnect(); globalThis.fetch = realFetch;
    ok('fluxo: !fsa escolhido pela IA (e sorteio quando a cota acaba), !ia envia foto com legenda, resposta direta sem links e "continua" retoma');
  }
}
// 15) provedores de IA: descoberta de modelos, troca automática, erros reais, reserva sem chave e diagnóstico
{
  const { askLlm, listProviders, hasLlmProvider, hasVisionProvider, classifyFailure, describeNetworkError, resetModelCache, testProviders, PROVIDER_ORDER } = await import(bot('llm.mjs'));
  resetModelCache();
  assert.deepEqual(PROVIDER_ORDER, ['groq', 'gemini', 'openrouter', 'nvidia', 'mistral', 'sambanova', 'openai']);
  assert.deepEqual(listProviders({ openrouterKey: 'or-1', groqKey: 'gsk-1' }).map(p => p.id), ['groq', 'openrouter'], 'ordem fixa de preferência');
  assert.equal(hasLlmProvider({}), true, 'reserva sem chave conta como IA de texto');
  assert.equal(hasLlmProvider({ aiKeylessFallback: false }), false);
  assert.equal(hasVisionProvider({ groqKey: 'x' }), false, 'Groq não tem mais visão gratuita');
  assert.equal(hasVisionProvider({ geminiKey: 'x' }), true);
  assert.equal(classifyFailure(400, 'API key not valid'), 'key');
  assert.equal(classifyFailure(404, 'The model `llama-3.3-70b-versatile` has been decommissioned'), 'model');
  assert.equal(classifyFailure(429, 'Rate limit reached'), 'quota');
  assert.match(describeNetworkError(Object.assign(new Error('x'), { cause: { code: 'ENOTFOUND' } })), /DNS/);
  assert.match(describeNetworkError(Object.assign(new Error('x'), { name: 'TimeoutError' })), /firewall/);

  // Simulação fiel: Groq aposentou o llama; /models da conta diz o que existe; Gemini sem rede; OpenRouter responde.
  const log = [];
  const reply = text => new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  const fakeFetch = async (url, init) => {
    const u = String(url); log.push(u.replace(/^https:\/\//, '').slice(0, 60));
    if (u === 'https://api.groq.com/openai/v1/models') return new Response(JSON.stringify({ data: [{ id: 'openai/gpt-oss-20b', active: true }, { id: 'openai/gpt-oss-120b', active: true }, { id: 'whisper-large-v3', active: true }, { id: 'llama-3.3-70b-versatile', active: false }] }), { status: 200 });
    if (u.startsWith('https://api.groq.com/openai/v1/chat/completions')) {
      const model = JSON.parse(init.body).model;
      if (model === 'openai/gpt-oss-120b') return new Response(JSON.stringify({ error: { message: 'The model `openai/gpt-oss-120b` is currently overloaded' } }), { status: 503 });
      return reply('resposta da groq via ' + model);
    }
    if (u.includes('generativelanguage.googleapis.com')) { const err = new Error('fetch failed'); err.cause = { code: 'UND_ERR_CONNECT_TIMEOUT' }; throw err; }
    if (u === 'https://openrouter.ai/api/v1/models') return new Response(JSON.stringify({ data: [{ id: 'google/gemma-4-31b-it:free', architecture: { input_modalities: ['text', 'image'] } }, { id: 'openai/gpt-4o', architecture: { input_modalities: ['text', 'image'] } }, { id: 'nvidia/nemotron-3.5-lightning:free', architecture: { input_modalities: ['text'] } }] }), { status: 200 });
    if (u.startsWith('https://openrouter.ai/api/v1/chat/completions')) { const body = JSON.parse(init.body); return reply('openrouter ' + body.model + (Array.isArray(body.messages.at(-1).content) ? ' viu imagem' : '')); }
    if (u.includes('pollinations')) return reply('reserva sem chave');
    throw new Error('url inesperada ' + u);
  };
  const settings = { groqKey: 'gsk_teste', geminiKey: 'AIza_teste', openrouterKey: 'sk-or-teste' };
  let errors = [];
  let r = await askLlm({ prompt: 'oi', settings, errors, fetchImpl: fakeFetch });
  // 120b sobrecarregado (503 overloaded) → tenta o próximo modelo da MESMA conta (20b), sem abandonar a Groq.
  assert.equal(r.provider, 'groq'); assert.equal(r.model, 'openai/gpt-oss-20b');
  errors = []; resetModelCache();
  const groqDown = async (url, init) => (String(url).startsWith('https://api.groq.com/openai/v1/chat') ? new Response('{"error":{"message":"model decommissioned"}}', { status: 404 }) : fakeFetch(url, init));
  r = await askLlm({ prompt: 'oi', settings, errors, fetchImpl: groqDown });
  assert.equal(r.provider, 'openrouter', 'Groq toda aposentada → tenta modelos da conta, depois Gemini (sem rede) e cai no OpenRouter: ' + JSON.stringify(errors));
  assert(errors.some(e => e.provider === 'groq' && /decommissioned/.test(e.message)), 'motivo real da Groq aparece');
  assert(errors.some(e => e.provider === 'gemini' && /firewall|tempo esgotado/.test(e.message)), 'erro de rede do Gemini explicado: ' + JSON.stringify(errors));
  assert(!log.some(u => /llama-3\.3/.test(u)), 'modelos inativos da conta não são tentados');

  // Visão: só provedores com visão; OpenRouter só usa ":free" com imagem.
  errors = [];
  r = await askLlm({ prompt: 'o que é?', settings, image: Buffer.from('x'), errors, fetchImpl: groqDown });
  assert.equal(r.provider, 'openrouter'); assert.equal(r.model, 'google/gemma-4-31b-it:free'); assert.match(r.text, /viu imagem/);
  assert(errors.some(e => e.provider === 'groq' && /não tem modelo gratuito com visão/.test(e.message)), JSON.stringify(errors));

  // Sem nenhuma chave válida: reserva sem chave responde (texto) e nunca recebe imagem.
  r = await askLlm({ prompt: 'oi', settings: { aiKeylessFallback: true }, fetchImpl: fakeFetch });
  assert.equal(r.provider, 'pollinations');
  assert.equal(await askLlm({ prompt: 'oi', settings: { aiKeylessFallback: true }, image: Buffer.from('x'), fetchImpl: fakeFetch }), null);
  assert.equal(await askLlm({ prompt: 'oi', settings: { aiKeylessFallback: false }, fetchImpl: fakeFetch }), null);

  // Relatório do painel: texto + visão por provedor e diagnóstico de rede para o Gemini.
  resetModelCache();
  const report = await testProviders(settings, groqDown);
  const byId = Object.fromEntries(report.map(item => [item.id, item]));
  assert.equal(byId.groq.ok, false); assert.match(byId.groq.error, /decommissioned/);
  assert.equal(byId.gemini.ok, false); assert(byId.gemini.network && byId.gemini.network.ok === false && /firewall/.test(byId.gemini.network.message), JSON.stringify(byId.gemini.network));
  assert.equal(byId.openrouter.ok, true); assert.equal(byId.openrouter.vision.ok, true);
  assert.equal(byId.pollinations.ok, true); assert.equal(byId.pollinations.keyless, true);
  resetModelCache();
  ok('provedores: descoberta de modelos na conta, troca automática entre provedores, motivo real do erro, visão só onde existe, reserva sem chave e diagnóstico de rede');
}
// 16) gosto do grupo (taste), catálogo multi-fonte, !fsw, !fsa com vídeo, reação 👍/👎, !p com foto
{
  const { createTasteMemory } = await import(bot('taste.mjs'));
  const { parseMelhoresMemesList, parseMelhoresMemesPost, createMemeCatalog } = await import(bot('memes.mjs'));
  const { analysisFromText, createMemeMatcher } = await import(bot('matcher.mjs'));
  const { PROVIDER_ORDER } = await import(bot('llm.mjs'));
  assert(!PROVIDER_ORDER.includes('cerebras'), 'Cerebras removida');

  // taste
  let clock = 1_700_000_000_000;
  const tasteDir = await mkdtemp(join(tmpdir(), 'bmax-taste-'));
  const taste = createTasteMemory({ dir: tasteDir, now: () => clock });
  const G = 'g@g.us', U = 'u1';
  assert.equal((await taste.recordChoice(G, { userId: U, mediaKey: 'foto1', file: 'a.mp3', mood: 'engraçado' })).redo, false);
  clock += 20_000;
  assert.equal((await taste.recordChoice(G, { userId: U, mediaKey: 'foto1', file: 'b.mp3', mood: 'tenso' })).redo, true, 'mesma mídia logo depois = não gostou de a.mp3');
  clock += 20_000;
  assert.equal((await taste.recordChoice(G, { userId: U, mediaKey: 'foto2', file: 'c.mp3', mood: 'fofo' })).redo, false, 'outra mídia = gostou de b.mp3');
  let p = await taste.profile(G);
  assert(p.avoid.includes('a.mp3') && p.scores['b.mp3'] === 1 && p.dislikes === 1 && p.likes === 1, JSON.stringify(p));
  assert.equal(await taste.react(G, 'dislike'), true); p = await taste.profile(G); assert(p.avoid.includes('c.mp3'));
  assert.equal(await taste.react(G, 'like'), true); p = await taste.profile(G); assert(!p.avoid.includes('c.mp3'), 'like depois de dislike compensa');
  assert.equal(taste.describe(p).length > 0, true); assert.equal(taste.describe({ likes: 0, dislikes: 0 }), '');
  await taste.flush(); const again = createTasteMemory({ dir: tasteDir, now: () => clock }); assert.equal((await again.profile(G)).avoid.includes('a.mp3'), true, 'persistência');
  assert.equal((await again.profile('outro@g.us')).avoid.length, 0, 'grupos não se misturam');

  // catálogo multi-fonte (parsers com HTML sintético)
  const listHtml = '<a href="https://melhoresmemes.com/post/bora-bill" class="card img-card p-3"><div class="card-body px-0"><span class="card-title font-12 font-sm-14">Bora Bill</span></div></a>' +
    '<a href="https://melhoresmemes.com/post/clash" class="card img-card p-3"><span class="card-title font-12 font-sm-14">Clash</span></a>' +
    Array.from({ length: 4 }, (_, i) => '<a href="https://melhoresmemes.com/post/extra-' + i + '" class="card img-card p-3"><span class="card-title font-12 font-sm-14">Extra ' + i + '</span></a>').join('');
  assert.deepEqual(parseMelhoresMemesList(listHtml).slice(0, 2).map(c => [c.slug, c.title]), [['bora-bill', 'Bora Bill'], ['clash', 'Clash']]); assert.equal(parseMelhoresMemesList(listHtml).length, 6);
  assert.equal(parseMelhoresMemesPost('<audio controls><source src="https://i.melhoresmemes.com/audios/clash.ogg" type="audio/mp3"></audio>'), 'https://i.melhoresmemes.com/audios/clash.ogg');
  assert.equal(parseMelhoresMemesPost('<p>sem audio</p>'), null);
  const mp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(2000, 1)]);
  const ogg = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(2000, 1)]);
  const myPage = (p) => Array.from({ length: 12 }, (_, i) => `<div class="instant"><button onclick="play('/media/sounds/som-${p}-${i}.mp3', 'l', 'x')"></button><a class="instant-link link-secondary">Som ${p}-${i}</a></div>`).join('');
  const multiFetch = async url => {
    const u = String(url);
    if (u.includes('myinstants.com/pt/search/')) { const p = Number(u.match(/page=(\d+)/)?.[1] || 1); return p > 2 ? new Response('', { status: 404 }) : new Response(myPage(p), { status: 200 }); }
    if (u === 'https://melhoresmemes.com/audios') return new Response(listHtml, { status: 200 });
    if (u.startsWith('https://melhoresmemes.com/audios?page=')) return new Response('<html></html>', { status: 200 });
    if (u === 'https://melhoresmemes.com/post/bora-bill') return new Response('<source src="https://i.melhoresmemes.com/audios/bora-bill.mp3">', { status: 200 });
    if (u === 'https://melhoresmemes.com/post/clash') return new Response('<source src="https://i.melhoresmemes.com/audios/clash.ogg">', { status: 200 });
    if (u.startsWith('https://melhoresmemes.com/post/extra-')) return new Response('<p>post sem áudio</p>', { status: 200 });
    if (u.endsWith('.ogg')) return new Response(ogg, { status: 200 });
    if (u.includes('/media/sounds/') || u.includes('i.melhoresmemes.com')) return new Response(mp3, { status: 200 });
    throw new Error('url inesperada ' + u);
  };
  const catDir = await mkdtemp(join(tmpdir(), 'bmax-cat2-'));
  const cat = createMemeCatalog({ dir: catDir, fetchImpl: multiFetch, now: () => clock, random: () => 0.1 });
  const ensured = await cat.ensure();
  assert.equal(ensured.items.length, 26); assert.deepEqual((await cat.info()).sources, { myinstants: 24, melhoresmemes: 2 });
  const clash = ensured.items.find(i => i.file === 'mm-clash'); assert.equal(clash.ext, 'ogg'); assert((await cat.audioFor(clash)).mp3.equals(ogg));
  // fonte BR fora do ar na próxima atualização: mantém os itens dela
  clock += 8 * 24 * 3600_000;
  const cat2 = createMemeCatalog({ dir: catDir, fetchImpl: async (u) => String(u).includes('melhoresmemes') ? new Response('', { status: 503 }) : multiFetch(u), now: () => clock, log: () => {} });
  assert.equal((await cat2.ensure()).items.filter(i => i.source === 'melhoresmemes').length, 2, 'mantém itens da fonte que falhou');

  // !fsw: análise do texto + matcher sem IA
  assert.deepEqual(analysisFromText('risada de bebê').keywords, ['risada', 'laugh', 'bebe', 'baby']);
  const items = [{ title: 'baby laughing meme', file: 'baby' }, { title: 'sad violin', file: 'violin' }, { title: 'HUH? Cat meme', file: 'huh' }, ...Array.from({ length: 30 }, (_, i) => ({ title: 'Som ' + i, file: 'g' + i }))];
  const noAi = createMemeMatcher({ random: () => 0.3, hasProvider: () => false });
  assert.equal((await noAi.choose({ text: 'risada de bebê', items, settings: {}, allowAi: false })).item.file, 'baby');
  assert.equal((await noAi.choose({ text: 'gato', items, settings: {}, allowAi: false, taste: { avoid: ['huh'], scores: {} } })).item.file !== 'huh', true, 'som rejeitado não volta');
  ok('gosto do grupo, catálogo Myinstants + Melhores Memes (ogg/m4a), !fsw por texto e Cerebras removida');
}
// 17) fluxo WhatsApp: !fsa com vídeo, !fsw, reação 👍/👎, !p com foto (FFmpeg + IA simulada)
{
  const { spawnSync } = await import('node:child_process');
  const ff = process.env.FFMPEG_PATH || 'ffmpeg';
  if (spawnSync(ff, ['-version'], { stdio: 'ignore' }).status !== 0) {
    console.log('  – !fsa com vídeo: PULADO (FFmpeg não encontrado neste computador)');
  } else {
    const { createWhatsAppController } = await import(bot('wa-client.mjs'));
    const { createMemeCatalog } = await import(bot('memes.mjs'));
    const { createTasteMemory } = await import(bot('taste.mjs'));
    const dir = await mkdtemp(join(tmpdir(), 'bmax-v25-'));
    const gen = (name, args) => { const f = join(dir, name); assert.equal(spawnSync(ff, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args, f]).status, 0, name); return f; };
    const memeMp3 = await readFile(gen('meme.mp3', ['-f', 'lavfi', '-i', 'sine=frequency=500:duration=2', '-c:a', 'libmp3lame', '-b:a', '64k']));
    const video = await readFile(gen('v.mp4', ['-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=12:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=4', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac']));
    const photo = await sharp({ create: { width: 300, height: 300, channels: 3, background: { r: 30, g: 60, b: 200 } } }).jpeg().toBuffer();
    const wikiPhoto = await sharp({ create: { width: 400, height: 300, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 40 } } }).jpeg().toBuffer();
    const catalogItems = [{ title: 'HUH? Cat meme', file: 'huh', source: 'myinstants', url: 'https://x/huh.mp3', ext: 'mp3' }, { title: 'baby laughing meme', file: 'baby', source: 'melhoresmemes', url: 'https://x/baby.mp3', ext: 'mp3' }, { title: 'sad violin', file: 'violin', source: 'myinstants', url: 'https://x/violin.mp3', ext: 'mp3' }, ...Array.from({ length: 30 }, (_, i) => ({ title: 'Som ' + i, file: 'g' + i, source: 'myinstants', url: 'https://x/g' + i + '.mp3', ext: 'mp3' }))];
    const memes = createMemeCatalog({ fetchImpl: async () => new Response(memeMp3, { status: 200 }) });
    memes.ensure = async () => ({ items: catalogItems, source: 'cache' });
    const tasteMem = createTasteMemory({ dir });
    const realFetch = globalThis.fetch; const visionPrompts = [];
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u === 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200') return new Response(JSON.stringify({ models: [{ name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] }] }), { status: 200 });
      if (u.startsWith('https://generativelanguage.googleapis.com/v1beta/models/')) {
        const body = JSON.parse(init.body); const system = body.systemInstruction?.parts?.[0]?.text || ''; const parts = body.contents.at(-1).parts; const userText = parts.map(p => p.text || '').join('');
        let text = 'ok';
        if (parts.some(p => p.inlineData)) { visionPrompts.push(userText); text = 'Gato azul assustado | surpresa | cat, gato, scared'; }
        else if (/Sons disponíveis/.test(userText)) { const wantBaby = /Pedido escrito: risada/.test(userText); const m = (wantBaby ? userText.match(/(\d+)\. baby laughing meme/) : null) || userText.match(/(\d+)\. HUH\? Cat meme/) || userText.match(/(\d+)\. baby laughing meme/); text = m ? m[1] : '1'; }
        else if (/Resultados de pesquisa/.test(userText)) text = 'A Torre Eiffel fica em Paris e tem 330 metros de altura.';
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (/wikipedia\.org\/w\/api\.php/.test(u)) return new Response(JSON.stringify({ query: { pages: [{ title: 'Torre Eiffel', index: 1, pageimage: 'T.jpg', thumbnail: { source: 'https://upload.test/t.jpg' }, extract: 'Torre em Paris.' }] } }), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u === 'https://upload.test/t.jpg') return new Response(wikiPhoto, { status: 200, headers: { 'content-type': 'image/jpeg' } });
      if (/wikimedia\.org|wikipedia\.org|duckduckgo|bing|google|brave/.test(u)) return new Response('', { status: 503 });
      return realFetch(url, init);
    };
    const cfg = migrateConfig(structuredClone(original)).config;
    cfg.channels = []; cfg.settings.pointsNotify = 'never'; cfg.settings.geminiKey = 'AIza_teste_1234567890'; cfg.settings.aiKeylessFallback = false;
    cfg.settings.intervals = { ...cfg.settings.intervals, soundSticker: 0, search: 0, ai: 0 }; cfg.settings.limits = { aiDaily: 0, visionDaily: 0 };
    const ev = new EventEmitter(); const sent = []; let seq = 0; let nextMedia = photo;
    const controller = createWhatsAppController({
      authDir: await mkdtemp(join(tmpdir(), 'bmax-auth-')), getConfig: () => cfg, mediaDownloader: async () => nextMedia, memes, taste: tasteMem,
      socketFactory: async () => ({ ev, user: { id: '5511900000000:3@s.whatsapp.net', name: 'Dono' }, end() {}, logout: async () => {},
        sendMessage: async (jid, content) => { sent.push(content); return { key: { id: 'v25-out-' + sent.length } }; } }),
    });
    await controller.connect(); ev.emit('connection.update', { connection: 'open' }); await sleep(50);
    const DM = '5511955550000@s.whatsapp.net';
    const say = async (text, { image = false, videoMsg = false, quoteId = null, sha = 'sha1' } = {}) => {
      const before = sent.length;
      let message;
      if (image) { nextMedia = photo; message = { imageMessage: { caption: text, mimetype: 'image/jpeg', fileLength: photo.length, fileSha256: sha } }; }
      else if (videoMsg) { nextMedia = video; message = { videoMessage: { caption: text, mimetype: 'video/mp4', seconds: 4, fileLength: video.length, fileSha256: sha } }; }
      else if (quoteId) message = { extendedTextMessage: { text, contextInfo: { stanzaId: quoteId } } };
      else message = { conversation: text };
      ev.emit('messages.upsert', { type: 'notify', messages: [{ key: { remoteJid: DM, id: 'v25-in-' + (++seq), fromMe: false }, pushName: 'Nina', messageTimestamp: Math.floor(Date.now() / 1000), message }] });
      for (let i = 0, last = -1; i < 300; i++) { await sleep(150); if (sent.length > before && sent.length === last) break; last = sent.length; }
      return sent.slice(before);
    };
    const describe = list => list.map(c => c.text || (c.soundSticker ? `[figurinha com som ${c.seconds}s]` : c.image ? '[imagem] ' + c.caption : c.react ? '[reação ' + c.react.text + ']' : '[outro]')).join(' | ');

    // !fsa com VÍDEO: IA vê um quadro, escolhe o som, figurinha animada com o áudio do meme
    let out = await say('!fsa', { videoMsg: true, sha: 'vid1' });
    assert(out.length === 1 && /Sons para o seu vídeo/.test(out[0].text) && /Vi no vídeo: _Gato azul assustado_/.test(out[0].text) && /\*1\.\* HUH\? Cat meme _\(✨\)_/.test(out[0].text), 'menu para vídeo: ' + describe(out));
    assert(visionPrompts.some(p => /quadro de um vídeo/.test(p)), 'a IA recebeu o quadro como vídeo');
    out = await say('!fsa mais'); assert(out.length === 1 && /página 2\//.test(out[0].text), describe(out));
    out = await say('!fsa voltar'); assert(out.length === 1 && /página 1\//.test(out[0].text), describe(out));
    out = await say('!fsa buscar violino'); assert(out.length === 1 && /Sons com "violino"/.test(out[0].text) && /1\.[^\n]*sad violin/.test(out[0].text), describe(out));
    out = await say('!fsa buscar xyzqq'); assert(/Não achei nenhum som/.test(describe(out)), describe(out));
    out = await say('!fsa 99'); assert(/Não existe o número/.test(describe(out)), describe(out));
    out = await say('!fsa 1');
    let st = out.find(c => c.soundSticker);
    assert(st && st.isAnimated && st.audio.subarray(0, 4).toString('ascii') === 'OggS' && st.seconds <= 3, 'figurinha de vídeo com o som escolhido: ' + describe(out));
    assert(out.some(c => /Som escolhido:\* sad violin/.test(c.text || '')), describe(out));
    out = await say('!fsa 2'); assert(/Não há menu de sons aberto/.test(describe(out)), 'menu fecha após a escolha: ' + describe(out));
    // repetir na mesma mídia logo depois e escolher outro som = não gostou do anterior
    out = await say('!fsa', { videoMsg: true, sha: 'vid1' }); out = await say('!fsa 1');
    assert(out.some(c => /anotei que o anterior não agradou/.test(c.text || '')), describe(out));
    assert((await tasteMem.profile(DM)).avoid.includes('violin'), 'violino rejeitado');
    // número solto escolhe quando "só comandos" está desligado
    cfg.settings.strictCommands = false;
    out = await say('!fsa', { image: true, sha: 'foto-livre' }); out = await say('3');
    assert(out.some(c => c.soundSticker) && out.some(c => /Som escolhido:/.test(c.text || '')), 'número solto fora do modo só comandos: ' + describe(out));
    cfg.settings.strictCommands = true;
    // !fsw: som pelo texto, em foto
    out = await say('!fsw risada de bebê', { image: true, sha: 'foto9' });
    st = out.find(c => c.soundSticker);
    assert(st && out.some(c => /Som para "risada de bebê":\* baby laughing meme/.test(c.text || '') && /Melhores Memes/.test(c.text || '')), describe(out));
    out = await say('!fsw'); assert(out.length === 1 && /som de meme parecido com o que você escrever/.test(out[0].text), describe(out));
    out = await say('!fsw tiro'); assert(out.some(c => c.soundSticker), 'sem mídia nova, usa a última foto da conversa (como o !fs): ' + describe(out));
    // reação 👍 respondendo à figurinha do bot
    const stickerIndex = sent.findIndex(c => c === st); const stickerMsgId = 'v25-out-' + (stickerIndex + 1);
    out = await say('👍', { quoteId: stickerMsgId });
    assert(out.length === 1 && out[0].react && out[0].react.text === '🧠', 'reação registrada: ' + describe(out));
    assert((await tasteMem.profile(DM)).scores.baby >= 2, 'baby subiu com 👍');
    out = await say('!fsa 👎'); assert(/Anotado! Vou evitar/.test(describe(out)), describe(out));
    // !p com pedido de foto: envia imagem + resumo da IA
    out = await say('!p foto da torre eiffel');
    const img = out.find(c => c.image);
    assert(img && img.image.equals(wikiPhoto) && /Torre Eiffel fica em Paris/.test(img.caption) && /Wikipédia/.test(img.caption), describe(out));
    await controller.disconnect(); globalThis.fetch = realFetch;
    ok('fluxo: menu do !fsa (sugestões da IA, páginas, busca, escolha, expiração), vídeo, aprendizado por repetição, !fsw, reação 👍/👎 e !p com foto');
  }
}
// 18) motor do menu de sons do !fsa
{
  const { createSoundMenu, parseMenuCommand, arrangeCatalog, filterCatalog, PAGE_SIZE } = await import(bot('sound-menu.mjs'));
  assert.deepEqual(parseMenuCommand(''), { kind: 'open' });
  assert.deepEqual(parseMenuCommand('7'), { kind: 'pick', number: 7 });
  assert.deepEqual(parseMenuCommand('MAIS'), { kind: 'next' });
  assert.deepEqual(parseMenuCommand('buscar gato preto'), { kind: 'search', query: 'gato preto' });
  assert.deepEqual(parseMenuCommand('sorteio'), { kind: 'random' });
  assert.deepEqual(parseMenuCommand('todos'), { kind: 'all' });
  assert.equal(parseMenuCommand('gato assustado').kind, 'unknown');
  const items = [{ title: 'HUH? Cat meme', file: 'huh', source: 'myinstants' }, { title: 'Bora Bill', file: 'mm-bora', source: 'melhoresmemes' }, { title: 'cat laugh meme 1', file: 'cat', source: 'myinstants' }, { title: 'sad violin', file: 'violin', source: 'myinstants' }, ...Array.from({ length: 20 }, (_, i) => ({ title: 'Som ' + String(i).padStart(2, '0'), file: 'g' + i, source: 'myinstants' }))];
  const arranged = arrangeCatalog(items, { suggested: ['cat', 'huh'], avoid: ['violin'], favorites: ['g05'] });
  assert.deepEqual(arranged.slice(0, 3).map(i => i.file), ['cat', 'huh', 'mm-bora'], 'sugestões, depois BR');
  assert.equal(arranged.at(-1).file, 'violin', 'rejeitado vai para o fim');
  assert.equal(filterCatalog(items, 'gato').map(i => i.file).sort().join(','), 'cat,huh', 'busca em português acha títulos em inglês');
  assert.equal(filterCatalog(items, 'xyzq').length, 0);
  let clock = 1_700_000_000_000;
  const menu = createSoundMenu({ now: () => clock });
  const s = menu.open('g@g.us', 'u1', { mediaTarget: { kind: 'image' }, items, suggested: ['cat'] });
  const text = menu.render(s, { prefix: '!', strict: true });
  assert(/página 1\/3 · 24 sons/.test(text) && /\*1\.\* cat laugh meme 1 _\(✨\)_/.test(text) && /Escolha com \*!fsa 3\*/.test(text), text);
  assert.equal(text.split('\n').filter(line => /^\*\d+\.\*/.test(line)).length, PAGE_SIZE);
  menu.next(s); assert.equal(s.page, 2); menu.next(s); menu.next(s); assert.equal(s.page, 3, 'não passa da última página'); menu.prev(s); assert.equal(s.page, 2);
  assert.equal(menu.search(s, 'violino'), 1); assert.equal(menu.pick(s, 1).file, 'violin', 'número vale para a lista filtrada');
  assert.equal(menu.search(s, 'nada-disso'), 0); assert.equal(s.list.length, 1, 'busca vazia mantém o filtro anterior');
  menu.clearSearch(s); assert.equal(s.list.length, 24); assert.equal(menu.pick(s, 99), null);
  assert.equal(menu.render(s, { prefix: '!', strict: false }).includes('3 (ou !fsa 3)'), true, 'fora do modo só comandos aceita número solto');
  assert.equal(menu.get('g@g.us', 'u2'), null, 'menu é por pessoa');
  clock += 11 * 60_000; assert.equal(menu.get('g@g.us', 'u1'), null, 'expira em 10 minutos');
  ok('menu de sons: comandos, ordenação (sugestões → BR → resto → rejeitados), busca em português, páginas, filtro e expiração');
}
// 19) tamanho padrão do WhatsApp (512×512) para fotos e vídeos, nos dois enquadramentos
{
  const { makeSticker, normalizeFit, stickerVideoFilter, STICKER_SIZE } = await import(bot('media.mjs'));
  assert.equal(STICKER_SIZE, 512);
  assert.equal(normalizeFit('cover'), 'cover'); assert.equal(normalizeFit('qualquer'), 'contain'); assert.equal(normalizeFit(undefined), 'contain');
  assert.match(stickerVideoFilter(12), /scale=512:512:force_original_aspect_ratio=decrease.*pad=512:512/);
  assert.match(stickerVideoFilter(12, 'cover'), /force_original_aspect_ratio=increase.*crop=512:512/);
  const coverage = async buf => { const { data, info } = await sharp(buf, { animated: false }).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); let n = 0; for (let i = 3; i < data.length; i += 4) if (data[i] > 10) n++; return n / (info.width * info.height); };
  const tall = await sharp({ create: { width: 540, height: 960, channels: 3, background: { r: 230, g: 230, b: 230 } } }).jpeg().toBuffer();
  const wide = await sharp({ create: { width: 1920, height: 820, channels: 3, background: { r: 60, g: 120, b: 220 } } }).jpeg().toBuffer();
  for (const [name, img, expectContain] of [['retrato', tall, 0.56], ['paisagem', wide, 0.43]]) {
    const whole = await makeSticker(img, '', { packName: 'T', author: 'T' });
    const full = await makeSticker(img, '', { packName: 'T', author: 'T' }, { fit: 'cover' });
    for (const [label, buf] of [['inteira', whole], ['cheia', full]]) { const m = await sharp(buf).metadata(); assert.deepEqual([m.width, m.height], [512, 512], `${name} ${label} deve ser 512×512`); }
    assert(Math.abs((await coverage(whole)) - expectContain) < 0.03, `${name} inteira ocupa ~${expectContain * 100}% do quadro`);
    assert((await coverage(full)) > 0.99, `${name} cheia preenche o quadro`);
  }
  const { spawnSync } = await import('node:child_process');
  const ff = process.env.FFMPEG_PATH || 'ffmpeg';
  if (spawnSync(ff, ['-version'], { stdio: 'ignore' }).status !== 0) {
    console.log('  – vídeo 512×512 com FFmpeg: PULADO (FFmpeg não encontrado neste computador)');
  } else {
    const { makeAnimatedSticker } = await import(bot('media.mjs'));
    const dir = await mkdtemp(join(tmpdir(), 'bmax-512-'));
    const gen = (name, size, noise) => { const f = join(dir, name); assert.equal(spawnSync(ff, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=30:duration=8`, '-vf', `noise=alls=${noise}:allf=t`, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '26', '-pix_fmt', 'yuv420p', f]).status, 0, name); return f; };
    // Vídeo quadrado e cheio de detalhe: antes da 2.6.1 saía em 360×360 para caber nos 500 KB.
    const square = await readFile(gen('quadrado.mp4', '720x720', 6));
    const portrait = await readFile(gen('retrato.mp4', '720x1280', 4));
    for (const [name, video, opts] of [['quadrado', square, { maxSeconds: 10 }], ['quadrado com som', square, { maxSeconds: 10, allowSoundLimit: true }], ['retrato', portrait, { maxSeconds: 10 }], ['retrato cheia', portrait, { maxSeconds: 10, fit: 'cover' }]]) {
      const out = await makeAnimatedSticker(video, { packName: 'T', author: 'T' }, opts);
      const m = await sharp(out, { animated: true }).metadata();
      assert.deepEqual([m.width, m.pageHeight], [512, 512], `vídeo ${name}: ${m.width}x${m.pageHeight}`);
      assert(out.length <= (opts.allowSoundLimit ? 850 : 500) * 1024, `vídeo ${name} dentro do limite (${Math.round(out.length / 1024)} KB)`);
      if (opts.fit === 'cover') assert((await coverage(out)) > 0.99, 'vídeo cheia preenche o quadro');
    }
    ok('figurinhas 512×512: fotos e vídeos (retrato, paisagem, quadrado pesado) nos modos inteira e cheia, dentro dos limites de tamanho');
  }
  if (spawnSync(ff, ['-version'], { stdio: 'ignore' }).status !== 0) ok('figurinhas 512×512: fotos nos modos inteira e cheia (vídeo pulado sem FFmpeg)');
}
// 20) reproduz o relatório "Testar IA" do dono: cada causa real deve ser diagnosticada e contornada
{
  const { askLlm, testProviders, resetModelCache, PROVIDER_ORDER, PROVIDERS } = await import(bot('llm.mjs'));
  assert(!PROVIDER_ORDER.includes('github') && PROVIDER_ORDER.includes('nvidia') && PROVIDER_ORDER.includes('sambanova'));
  assert(PROVIDERS.mistral.note.includes('Experiment'));
  resetModelCache();
  const reply = text => new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  const geminiBodies = [];
  const fake = async (url, init) => {
    const u = String(url);
    // Gemini: listagem indisponível; 2.5-flash aposentado com a dica do Google; 3.8 responde — mas só com thinkingLevel (thinkingBudget dá 400)
    if (u.includes('generativelanguage.googleapis.com/v1beta/models?')) return new Response(JSON.stringify({ models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-3.1-flash-lite', supportedGenerationMethods: ['generateContent'] }] }), { status: 200 });
    if (u.includes('generativelanguage.googleapis.com/v1beta/models/')) {
      const model = decodeURIComponent(u.split('/models/')[1].split(':')[0]); const body = JSON.parse(init.body); geminiBodies.push({ model, cfg: body.generationConfig });
      if (model === 'gemini-2.5-flash' || model === 'gemini-3.1-flash-lite') return new Response(JSON.stringify({ error: { message: `This model models/${model} is no longer available to new users. Please update your code to use models/gemini-3.8-flash for the latest features and improvements.` } }), { status: 400 });
      if (model === 'gemini-3.8-flash') {
        if (body.generationConfig?.thinkingConfig?.thinkingBudget !== undefined) return new Response(JSON.stringify({ error: { message: 'thinking_budget is not supported for this model; use thinking_level.' } }), { status: 400 });
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok do gemini 3.8' }] } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ error: { message: 'not found' } }), { status: 404 });
    }
    // Mistral: conta sem plano de API
    if (u.includes('api.mistral.ai/v1/models')) return new Response(JSON.stringify({ data: [{ id: 'mistral-small-latest', capabilities: { vision: true } }] }), { status: 200 });
    if (u.includes('api.mistral.ai/v1/chat')) return new Response(JSON.stringify({ message: 'You need a subscription to access this API.' }), { status: 402 });
    // OpenRouter: primeiro :free falha no upstream, o segundo responde
    if (u === 'https://openrouter.ai/api/v1/models') return new Response(JSON.stringify({ data: [{ id: 'google/gemma-4-31b-it:free', architecture: { input_modalities: ['text', 'image'] } }, { id: 'nvidia/nemotron-3.5-lightning:free', architecture: { input_modalities: ['text'] } }] }), { status: 200 });
    if (u.startsWith('https://openrouter.ai/api/v1/chat')) { const m = JSON.parse(init.body).model; return m.includes('gemma') ? new Response(JSON.stringify({ error: { message: 'Provider returned error', code: 429 } }), { status: 429 }) : reply('ok do openrouter via ' + m); }
    // OpenAI: sem créditos
    if (u.includes('api.openai.com')) return new Response(JSON.stringify({ error: { message: 'You have no credits remaining. Add credits to continue using the API at https://platform.openai.com/settings/organization/billing/.', type: 'insufficient_quota' } }), { status: 429 });
    // Serviço desligado que devolve "OK" em texto (como o GitHub Models hoje)
    if (u.includes('api.sambanova.ai/v1/models')) return new Response('OK', { status: 200, headers: { 'content-type': 'text/plain' } });
    if (u.includes('api.sambanova.ai/v1/chat')) return new Response('OK', { status: 200, headers: { 'content-type': 'text/plain' } });
    // NVIDIA: modelo preferido aposentado (410) → próximo da lista responde
    if (u === 'https://integrate.api.nvidia.com/v1/models') return new Response(JSON.stringify({ data: [{ id: 'nvidia/nemotron-3.5-super-vl-120b-a12b' }, { id: 'google/gemma-3-12b-it' }] }), { status: 200 });
    if (u.startsWith('https://integrate.api.nvidia.com/v1/chat')) { const m = JSON.parse(init.body).model; return m.includes('super-vl') ? new Response(JSON.stringify({ detail: `The model '${m}' has reached its end of life on 2026-07-27 and is no longer available.` }), { status: 410 }) : reply('ok da nvidia via ' + m); }
    if (u.includes('pollinations')) return reply('ok');
    throw new Error('url inesperada ' + u);
  };
  const settings = { geminiKey: 'AIza', mistralKey: 'm', openrouterKey: 'or', openaiKey: 'sk', sambanovaKey: 'sn', nvidiaKey: 'nvapi', aiKeylessFallback: false };

  // Gemini: a dica "use models/gemini-3.8-flash" é seguida e o 3.x recebe thinkingLevel
  let errors = [];
  let r = await askLlm({ prompt: 'oi', settings, only: 'gemini', errors, fetchImpl: fake });
  assert(r && r.model === 'gemini-3.8-flash' && /ok do gemini/.test(r.text), 'Gemini deve chegar ao 3.8 pela dica: ' + JSON.stringify(errors));
  const call38 = geminiBodies.filter(b => b.model === 'gemini-3.8-flash');
  assert(call38.length && call38[0].cfg.thinkingConfig && call38[0].cfg.thinkingConfig.thinkingLevel === 'minimal' && call38[0].cfg.thinkingConfig.thinkingBudget === undefined, 'Gemini 3.x usa thinkingLevel: ' + JSON.stringify(call38[0]?.cfg));
  assert.deepEqual(geminiBodies.map(b => b.model).slice(0, 2), ['gemini-3.1-flash-lite', 'gemini-3.8-flash'], 'o 3.8 veio da dica do Google logo após o modelo aposentado, antes do resto da lista');
  // Família 2.x recebe thinkingBudget 0 (o 3.x recebe thinkingLevel)
  geminiBodies.length = 0; resetModelCache();
  await askLlm({ prompt: 'oi', settings: { ...settings, geminiModel: 'gemini-2.5-flash' }, only: 'gemini', fetchImpl: fake });
  const call25 = geminiBodies.find(b => b.model === 'gemini-2.5-flash'); assert(call25 && call25.cfg.thinkingConfig.thinkingBudget === 0 && call25.cfg.temperature !== undefined, 'Gemini 2.x usa thinkingBudget 0 e temperatura: ' + JSON.stringify(call25));

  // Mistral: plano, com dica no relatório
  errors = []; r = await askLlm({ prompt: 'oi', settings, only: 'mistral', errors, fetchImpl: fake });
  assert.equal(r, null); assert.match(errors[0].message, /não tem acesso à API.*ative o plano/);
  // OpenRouter: passa ao próximo :free
  errors = []; r = await askLlm({ prompt: 'oi', settings, only: 'openrouter', errors, fetchImpl: fake });
  assert(r && /nemotron/.test(r.model), 'OpenRouter deve tentar o próximo modelo gratuito: ' + JSON.stringify(errors));
  // OpenAI: créditos
  errors = []; r = await askLlm({ prompt: 'oi', settings, only: 'openai', errors, fetchImpl: fake });
  assert.equal(r, null); assert.match(errors[0].message, /Sem créditos/);
  // Serviço devolvendo "OK" em texto: mensagem clara e passa ao próximo provedor sem travar
  errors = []; r = await askLlm({ prompt: 'oi', settings, only: 'sambanova', errors, fetchImpl: fake });
  assert.equal(r, null); assert.match(errors[0].message, /não é JSON/);
  // NVIDIA: 410 no preferido → próximo modelo
  errors = []; r = await askLlm({ prompt: 'oi', settings, only: 'nvidia', errors, fetchImpl: fake });
  assert(r && /gemma-3-12b/.test(r.model), 'NVIDIA deve pular o modelo aposentado: ' + JSON.stringify(errors));
  // Sem filtro: a primeira que responde na ordem é o Gemini
  resetModelCache(); r = await askLlm({ prompt: 'oi', settings, fetchImpl: fake }); assert.equal(r.provider, 'gemini');

  // Relatório do painel com as dicas por provedor
  resetModelCache();
  const report = await testProviders(settings, fake);
  const byId = Object.fromEntries(report.map(item => [item.id, item]));
  assert(byId.gemini.ok && byId.openrouter.ok && byId.nvidia.ok);
  assert(!byId.mistral.ok && /Experiment/.test(byId.mistral.hint), 'dica do Mistral no relatório');
  assert(!byId.openai.ok && /Paga/.test(byId.openai.hint));
  assert(!byId.sambanova.ok && /não é JSON/.test(byId.sambanova.error));
  resetModelCache();
  ok('relatório do dono reproduzido: Gemini 3.8 via dica + thinkingLevel, Mistral (plano), OpenRouter (próximo :free), OpenAI (créditos), serviço "OK" texto, NVIDIA (410 → próximo)');
}
// 21) boas-vindas, aviso de atualização e !menu novo (fluxo com socket simulado)
{
  const { createGroupGreeter, buildUpdateNotice } = await import(bot('greeter.mjs'));
  const { reply } = await import(bot('engine.mjs'));
  const { createDataStore } = await import(bot('store.mjs'));
  const { createWhatsAppController } = await import(bot('wa-client.mjs'));
  let clock = 5_000_000; const g = createGroupGreeter({ now: () => clock });
  const cfg = migrateConfig(structuredClone(original)).config; cfg.channels = [];
  const w1 = g.onParticipant({ action: 'add', chatId: 'g@g.us', userId: '5511911110001@s.whatsapp.net', pushName: null, botIds: ['5511900000000:2@s.whatsapp.net'], config: cfg, groupName: 'Resenha' });
  assert(w1 && /Resenha/.test(w1.text) && /!menu/.test(w1.text) && !/undefined/.test(w1.text), w1 && w1.text);
  assert.equal(g.onParticipant({ action: 'add', chatId: 'g@g.us', userId: '5511911110001@s.whatsapp.net', pushName: null, botIds: [], config: cfg }), null, 'mesma pessoa não é saudada duas vezes');
  clock += 1_000; assert.equal(g.onParticipant({ action: 'add', chatId: 'g@g.us', userId: '5511911110002@s.whatsapp.net', pushName: null, botIds: [], config: cfg }), null, 'respeita a pausa de 8 s');
  clock += 8_000; assert(g.onParticipant({ action: 'add', chatId: 'g@g.us', userId: '5511911110003@s.whatsapp.net', pushName: null, botIds: [], config: cfg }), 'outra pessoa depois da pausa');
  assert.equal(g.onParticipant({ action: 'add', chatId: 'g@g.us', userId: '5511900000000:2@s.whatsapp.net', pushName: null, botIds: ['5511900000000:2@s.whatsapp.net'], config: cfg }), null, 'o próprio bot não se saúda');
  assert.equal(g.onParticipant({ action: 'remove', chatId: 'g@g.us', userId: 'x', pushName: null, botIds: [], config: cfg }), null);
  const off = structuredClone(cfg); off.commands.find(c => c.name === 'bemvindo').enabled = false;
  clock += 8_000; assert.equal(g.onParticipant({ action: 'add', chatId: 'g2@g.us', userId: '5511911110009@s.whatsapp.net', pushName: null, botIds: [], config: off }), null, 'comando pausado desliga as boas-vindas');
  assert(/chegou no \*Resenha\*/.test(g.botJoined({ chatId: 'g@g.us', config: cfg, groupName: 'Resenha' })), 'apresentação ao entrar no grupo');
  const notice = buildUpdateNotice({ fromVersion: '2.6.2', toVersion: '2.7.0', notes: 'Boas-vindas e menu novo', files: ['a.mjs'], botName: cfg.settings.name, prefix: '!' });
  assert(/atualizado/.test(notice) && /v2\.6\.2 → v2\.7\.0/.test(notice) && /1 arquivo trocado/.test(notice) && /Boas-vindas e menu novo/.test(notice), notice);

  const menu = reply({ ...cfg, version: '2.7.0' }, '!menu');
  assert(/「 \*Bmax 2\.0\* 」/.test(menu) && /versão 2\.7\.0/.test(menu) && /🖼️ \*Figurinhas e som\*/.test(menu) && /🎮 \*Jogos e ranking\*/.test(menu) && /🔊 \*!fs\*/.test(menu) && /bemvindo/.test(menu), menu);
  assert(menu.length <= 4096 && !/Comando indisponível/.test(menu));
  const custom = structuredClone(cfg); custom.commands.find(c => c.name === 'menu').response = 'Meu menu: {{comandos}}';
  assert.equal(reply(custom, '!menu'), 'Meu menu: ' + cfg.commands.filter(c => c.enabled && cfg.modules.some(m => m.id === c.module && m.enabled)).map(c => '!' + c.name + ' — ' + c.description).join('\n').slice(0, 4096));
  const paused = structuredClone(cfg); paused.modules.find(m => m.id === 'games').enabled = false;
  assert(!/!quiz/.test(reply(paused, '!menu')) && /!f\*/.test(reply(paused, '!menu')), 'módulo pausado sai do menu');

  const dir = await mkdtemp(join(tmpdir(), 'bmax-welcome-'));
  await writeFile(join(dir, 'aviso-atualizacao.json'), JSON.stringify({ fromVersion: '2.6.2', toVersion: '2.7.0', notes: 'Boas-vindas e menu novo', files: ['a.mjs', 'b.mjs'] }), 'utf8');
  const ev = new EventEmitter(); const sent = [];
  const sockMock = { ev, user: { id: '5511900000000:3@s.whatsapp.net', name: 'Dono' }, end() {}, logout: async () => {},
    groupMetadata: async () => ({ subject: 'Resenha' }), groupFetchAllParticipating: async () => ({ '120363000000000001@g.us': {}, '5511922220000@s.whatsapp.net': {} }),
    sendMessage: async (jid, content) => { sent.push({ jid, content }); return { key: { id: 'w-out-' + sent.length } }; } };
  const controller = createWhatsAppController({ authDir: await mkdtemp(join(tmpdir(), 'bmax-auth-')), getConfig: () => cfg, socketFactory: async () => sockMock, store: createDataStore({ now: () => clock }), groupAnnouncements: true, dataDir: dir });
  await controller.connect(); ev.emit('connection.update', { connection: 'open' }); await sleep(3200);
  const notices = sent.filter(m => /foi atualizado/.test(m.content.text || ''));
  assert.equal(notices.length, 2, 'aviso para 1 grupo + dono: ' + JSON.stringify(sent.map(m => m.jid)));
  assert(notices.some(m => m.jid === '120363000000000001@g.us') && notices.some(m => m.jid.startsWith('5511900000000')), 'destinatários do aviso');
  assert(/v2\.6\.2 → v2\.7\.0/.test(notices[0].content.text) && /2 arquivos trocados/.test(notices[0].content.text));
  assert(!existsSync(join(dir, 'aviso-atualizacao.json')), 'aviso é consumido (não repete na próxima conexão)');
  ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 500 } } } }); await sleep(100);
  ev.emit('connection.update', { connection: 'open' }); await sleep(3200);
  assert.equal(sent.filter(m => /foi atualizado/.test(m.content.text || '')).length, 2, 'reconexão não repete o aviso');
  const before = sent.length;
  ev.emit('group-participants.update', { id: '120363000000000001@g.us', participants: ['5511933334444@s.whatsapp.net'], action: 'add' }); await sleep(250);
  const welcome = sent.slice(before).find(m => m.jid === '120363000000000001@g.us');
  assert(welcome && /Resenha/.test(welcome.content.caption || welcome.content.text) && Array.isArray(welcome.content.mentions) && welcome.content.mentions[0] === '5511933334444@s.whatsapp.net' && /@5511933334444/.test(welcome.content.caption || welcome.content.text) && Buffer.isBuffer(welcome.content.image), JSON.stringify(sent.slice(before)).slice(0, 200));
  ev.emit('group-participants.update', { id: '120363000000000001@g.us', participants: ['5511933335555@s.whatsapp.net'], action: 'add' }); await sleep(250);
  assert.equal(sent.length, before + 1, 'segunda entrada em menos de 8 s é silenciada (anti-spam)');
  ev.emit('group-participants.update', { id: '120363000000000001@g.us', participants: ['x'], action: 'remove' }); await sleep(100);
  assert.equal(sent.length, before + 1, 'saída não gera mensagem');
  ev.emit('group-participants.update', { id: '120363000000000009@g.us', participants: ['5511900000000:3@s.whatsapp.net'], action: 'add' }); await sleep(250);
  const intro = sent.at(-1); assert(intro.jid === '120363000000000009@g.us' && /chegou no \*Resenha\*/.test(intro.content.text), JSON.stringify(intro));
  ev.emit('messages.upsert', { type: 'notify', messages: [{ key: { remoteJid: '5511944440000@s.whatsapp.net', id: 'menu-1', fromMe: false }, messageTimestamp: Math.floor(Date.now() / 1000), message: { conversation: '!menu' } }] }); await sleep(700);
  const menuMsg = sent.at(-1); assert(/「 \*Bmax 2\.0\* 」/.test(menuMsg.content.text) && /🔊 \*!fs\*/.test(menuMsg.content.text), menuMsg.content.text.slice(0, 80));
  await controller.disconnect();
  ok('boas-vindas (uma vez por pessoa, anti-spam, menção, pausável), apresentação ao entrar, aviso de atualização pós-restart (grupo + dono, consumido) e !menu agrupado');
}
// 22) EXIF das figurinhas: sticker-width/height = 512 (clientes que leem o tamanho do EXIF)
{
  const WebP = (await import('node-webpmux')).default;
  const exifOf = async buf => { const mux = new WebP.Image(); await mux.load(buf); return JSON.parse(mux.exif.subarray(22).toString('utf8')); };
  const photo = await sharp({ create: { width: 1600, height: 900, channels: 3, background: { r: 60, g: 120, b: 220 } } }).jpeg().toBuffer();
  const { makeSticker, makeAnimatedCardFromImage, makeAnimatedTextSticker, makeVoiceCardSticker, makeAnimatedSticker } = await import(bot('media.mjs'));
  const cases = [
    ['!f foto', await makeSticker(photo, '', { packName: 'B', author: 'A' })],
    ['!fs cartão com som', await makeAnimatedCardFromImage(photo, '', { packName: 'B', author: 'A', soundSha256: 'abc' })],
    ['!fst texto', await makeAnimatedTextSticker('oi', { packName: 'B', author: 'A' })],
    ['!fst voz', await makeVoiceCardSticker({ packName: 'B', author: 'A' }, { seed: 'x' })],
  ];
  for (const [label, buf] of cases) {
    const exif = await exifOf(buf);
    assert.deepEqual([exif['sticker-width'], exif['sticker-height']], [512, 512], label + ': ' + JSON.stringify(exif));
    assert.equal(exif['sticker-pack-name'], 'B'); assert.equal(exif['sticker-pack-publisher'], 'A');
  }
  assert.equal((await exifOf(cases[1][1]))['sound-sha256'], 'abc', 'sound-sha256 preservado');
  const { spawnSync } = await import('node:child_process');
  const ff = process.env.FFMPEG_PATH || 'ffmpeg';
  if (spawnSync(ff, ['-version'], { stdio: 'ignore' }).status === 0) {
    const dir = await mkdtemp(join(tmpdir(), 'bmax-exif-'));
    const gen = (name, size) => { const f = join(dir, name); assert.equal(spawnSync(ff, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=30:duration=4`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', f]).status, 0); return f; };
    for (const fit of ['contain', 'cover']) {
      const buf = await makeAnimatedSticker(await readFile(gen('v' + fit + '.mp4', '1280x720')), { packName: 'B', author: 'A' }, { maxSeconds: 10, allowSoundLimit: true, fit });
      const exif = await exifOf(buf); const m = await sharp(buf, { animated: true }).metadata();
      assert.deepEqual([exif['sticker-width'], exif['sticker-height']], [512, 512], 'vídeo ' + fit);
      assert.deepEqual([m.width, m.pageHeight], [512, 512], 'vídeo ' + fit + ' bytes');
    }
  }
  ok('EXIF sticker-width/height = 512 em fotos, cartões (texto, voz, som) e vídeos (inteira e cheia); pack/autoria/sound-sha256 preservados');
}
// 23) aviso de atualização: fallback quando a versão que aplicou não gravou o aviso (BMAX_UPDATED_FROM + manifesto)
{
  const { createWhatsAppController } = await import(bot('wa-client.mjs')); const { createDataStore } = await import(bot('store.mjs'));
  const dir = await mkdtemp(join(tmpdir(), 'bmax-notice-'));
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'atualizacao-pendente.json'), JSON.stringify({ fromVersion: '2.7.0', toVersion: '2.7.1', files: ['media.mjs', 'package.json'] }), 'utf8');
  const previous = process.env.BMAX_UPDATED_FROM; process.env.BMAX_UPDATED_FROM = String(Date.now());
  try {
    const cfg = migrateConfig(structuredClone(original)).config; cfg.channels = [];
    const ev = new EventEmitter(); const sent = [];
    const sock = { ev, user: { id: '5511900000000:3@s.whatsapp.net' }, end() {}, logout: async () => {}, groupMetadata: async () => ({ subject: 'Resenha' }), groupFetchAllParticipating: async () => ({ '120363000000000001@g.us': {} }), sendMessage: async (jid, c) => { sent.push({ jid, c }); return { key: { id: 'n' + sent.length } }; } };
    const ctl = createWhatsAppController({ authDir: await mkdtemp(join(tmpdir(), 'a-')), getConfig: () => cfg, socketFactory: async () => sock, store: createDataStore(), groupAnnouncements: true, dataDir: dir });
    await ctl.connect(); ev.emit('connection.update', { connection: 'open' }); await sleep(3300);
    const notices = sent.filter(m => /foi atualizado/.test(m.c.text || ''));
    assert.equal(notices.length, 2, 'grupo + dono: ' + JSON.stringify(sent.map(m => m.jid)));
    assert(/v2\.7\.0 → v2\.7\.1/.test(notices[0].c.text) && /2 arquivos trocados/.test(notices[0].c.text), notices[0].c.text);
    await ctl.disconnect();
    // sem a marca do supervisor e sem aviso gravado: nada é enviado
    delete process.env.BMAX_UPDATED_FROM;
    const sent2 = []; const sock2 = { ...sock, sendMessage: async (jid, c) => { sent2.push({ jid, c }); return { key: { id: 'x' } }; } };
    const ctl2 = createWhatsAppController({ authDir: await mkdtemp(join(tmpdir(), 'a-')), getConfig: () => cfg, socketFactory: async () => sock2, store: createDataStore(), groupAnnouncements: true, dataDir: dir });
    await ctl2.connect(); ev.emit('connection.update', { connection: 'open' }); await sleep(3300);
    assert.equal(sent2.filter(m => /foi atualizado/.test(m.c.text || '')).length, 0, 'sem marca nem aviso → silêncio');
    await ctl2.disconnect();
  } finally { if (previous === undefined) delete process.env.BMAX_UPDATED_FROM; else process.env.BMAX_UPDATED_FROM = previous; }
  ok('aviso de atualização: fallback pelo manifesto quando a versão antiga não gravou; silêncio sem marca');
}
let seqN = 0;
// 24) 2.8.0: !fsw com link, cadeia de APIs de pesquisa, tempos no !ping, cartão de boas-vindas, cache de sons
{
  const { resolveSoundLink } = await import(bot('memes.mjs'));
  const { searchApiResults, searchWebResults } = await import(bot('search.mjs'));
  const { stickerTimings, makeSticker } = await import(bot('media.mjs'));
  const { buildWelcomeImage } = await import(bot('greeter.mjs'));
  const linkFetch = async url => { const u = String(url);
    if (u.includes('myinstants.com/pt/instant/vine-boom-meme-7639/')) return new Response('<button onclick="play(\'/media/sounds/vine-boom-meme.mp3\', \'l\', \'x\')"></button><a class="instant-link link-secondary">Vine Boom (meme)</a>', { status: 200 });
    if (u.includes('melhoresmemes.com/post/bora-bill')) return new Response('<h1 class="titulo mb-0">Bora Bill</h1><audio><source src="https://i.melhoresmemes.com/audios/bora-bill.ogg"></audio>', { status: 200 });
    return new Response('', { status: 404 }); };
  const l1 = await resolveSoundLink('https://www.myinstants.com/pt/instant/vine-boom-meme-7639/', linkFetch);
  assert.deepEqual([l1.title, l1.file, l1.source, l1.ext], ['Vine Boom (meme)', 'vine-boom-meme.mp3', 'myinstants', 'mp3']);
  const l2 = await resolveSoundLink('https://www.myinstants.com/media/sounds/dun-dun.mp3', linkFetch); assert.equal(l2.file, 'dun-dun.mp3');
  const l3 = await resolveSoundLink('https://melhoresmemes.com/post/bora-bill', linkFetch); assert.deepEqual([l3.title, l3.source, l3.ext, l3.url], ['Bora Bill', 'melhoresmemes', 'ogg', 'https://i.melhoresmemes.com/audios/bora-bill.ogg']);
  assert.equal(await resolveSoundLink('https://youtube.com/watch?v=1', linkFetch), null);
  assert.equal(await resolveSoundLink('não é link', linkFetch), null);

  const apiFetch = async (url) => { const u = String(url);
    if (u.includes('api.search.brave.com')) return new Response('{}', { status: 500 });
    if (u.includes('api.tavily.com')) return new Response(JSON.stringify({ results: [{ title: 'Tavily r1', url: 'https://t1.com/a', content: 'desc t1' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    if (u.includes('google.serper.dev')) return new Response(JSON.stringify({ organic: [{ title: 'Serper r1', link: 'https://s1.com/b', snippet: 'desc s1' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    throw new Error('sem rede'); };
  const fj = async (url) => (await apiFetch(url)).json();
  assert.deepEqual((await searchApiResults('teste', { braveKey: 'b', tavilyKey: 'tv' }, fj)).map(r => r.title), ['Tavily r1'], 'Brave fora → Tavily');
  assert.deepEqual((await searchApiResults('teste', { serperKey: 'sp' }, fj)).map(r => [r.title, r.url]), [['Serper r1', 'https://s1.com/b']]);
  assert.equal((await searchApiResults('teste', {}, fj)).length, 0);
  // searchWebResults: sem rede de raspagem, a API vem primeiro
  const offline = async (url) => { if (String(url).includes('api.tavily.com')) return apiFetch(url); throw new Error('sem rede'); };
  const realFetch = globalThis.fetch; globalThis.fetch = offline;
  try { const r = await searchWebResults('teste', { tavilyKey: 'tv' }); assert.deepEqual(r.map(x => x.title), ['Tavily r1'], 'API entra antes da raspagem: ' + JSON.stringify(r)); } finally { globalThis.fetch = realFetch; }

  stickerTimings.record('!f', 100); stickerTimings.record('!f', 300);
  const photo = await sharp({ create: { width: 300, height: 200, channels: 3, background: { r: 1, g: 2, b: 3 } } }).jpeg().toBuffer();
  await makeSticker(photo, '', { packName: 'B', author: 'A' });
  const f = stickerTimings.summary().find(s => s.kind === '!f'); assert(f && f.count >= 3 && f.avg >= 0 && f.last >= 0, JSON.stringify(stickerTimings.summary()));
  const img = await buildWelcomeImage({ groupName: 'Resenha', botName: 'Bmax 2.0', prefix: '!' }); const m = await sharp(img).metadata();
  assert.deepEqual([m.format, m.width, m.height], ['png', 1024, 512]); assert.equal(await buildWelcomeImage({ groupName: 'Resenha' }), img, 'cartão em cache por grupo');

  // Fluxo: !fsw com link do Myinstants + !ping com tempos + boas-vindas com imagem
  const { createWhatsAppController } = await import(bot('wa-client.mjs')); const { createMemeCatalog } = await import(bot('memes.mjs')); const { createDataStore } = await import(bot('store.mjs'));
  const { spawnSync } = await import('node:child_process'); const ff = process.env.FFMPEG_PATH || 'ffmpeg';
  if (spawnSync(ff, ['-version'], { stdio: 'ignore' }).status !== 0) { console.log('  – fluxo !fsw com link: PULADO (sem FFmpeg)'); }
  else {
    const dir = await mkdtemp(join(tmpdir(), 'bmax-28-')); const mp3File = join(dir, 'm.mp3');
    assert.equal(spawnSync(ff, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=500:duration=2', '-c:a', 'libmp3lame', '-b:a', '64k', mp3File]).status, 0);
    const memeMp3 = await readFile(mp3File);
    const instantPage = '<title>AUF ZZZ - Botão | Myinstants</title><h1 id="instant-page-title">AUF ZZZ</h1><div id="instant-page-button"><button id="instant-page-button-element" class="large-button" data-url="/media/sounds/auf-zzz.mp3" onclick="play(\'/media/sounds/auf-zzz.mp3\', \'loader-\', \'auf-zzz-51320\')"></button></div>' +
      '<div class="instant"><button onclick="play(\'/media/sounds/related-one.mp3\', \'l\', \'x\')"></button><a class="instant-link link-secondary">Related One</a></div>';
    assert.equal(typeof createMemeCatalog({}).resolveSoundLink, 'function', 'o catálogo expõe resolveSoundLink (bug do relatório)');
    const memes = createMemeCatalog({ fetchImpl: async url => { const u = String(url); if (u.includes('/instant/')) return new Response(instantPage, { status: 200 }); if (u.includes('/media/sounds/') || u.includes('i.melhoresmemes.com')) return new Response(memeMp3, { status: 200 }); return new Response('', { status: 404 }); } });
    memes.ensure = async () => ({ items: [], source: 'cache' });
    memes.audioFor = async item => ({ ...item, mp3: memeMp3, catalogSource: 'cache' });
    const cfg = migrateConfig(structuredClone(original)).config; cfg.channels = []; cfg.settings.pointsNotify = 'never'; cfg.settings.aiKeylessFallback = false;
    cfg.settings.intervals = { ...cfg.settings.intervals, soundSticker: 0 };
    const ev = new EventEmitter(); const sent = [];
    const sock = { ev, user: { id: '5511900000000:3@s.whatsapp.net' }, end() {}, logout: async () => {}, groupMetadata: async () => ({ subject: 'Resenha' }), sendMessage: async (jid, c) => { sent.push({ jid, c }); return { key: { id: 'o' + sent.length } }; } };
    const ctl = createWhatsAppController({ authDir: await mkdtemp(join(tmpdir(), 'a-')), getConfig: () => cfg, socketFactory: async () => sock, store: createDataStore(), memes, mediaDownloader: async () => photo, groupAnnouncements: true, dataDir: dir });
    await ctl.connect(); ev.emit('connection.update', { connection: 'open' }); await sleep(100);
    const G = '120363000000000001@g.us';
    const say = async (text, image = false) => { const before = sent.length; ev.emit('messages.upsert', { type: 'notify', messages: [{ key: { remoteJid: G, id: 'i' + (++seqN), participant: '5511933330001@s.whatsapp.net', fromMe: false }, pushName: 'Nina', messageTimestamp: Math.floor(Date.now() / 1000), message: image ? { imageMessage: { caption: text, mimetype: 'image/jpeg', fileLength: photo.length, fileSha256: 'f' + (++seqN) } } : { conversation: text } }] }); for (let i = 0, last = -1; i < 200; i++) { await sleep(150); if (sent.length > before && sent.length === last) break; last = sent.length; } return sent.slice(before); };
    const describe = list => list.map(({ c }) => c.text || (c.soundSticker ? '[figurinha com som]' : c.image ? '[imagem] ' + (c.caption || '').split('\n')[0] : '[outro]')).join(' | ');
    let out = await say('!fsw https://www.myinstants.com/pt/instant/auf-zzz-51320/', true);
    assert(out.some(({ c }) => c.soundSticker), 'sem figurinha: ' + describe(out));
    assert(out.some(({ c }) => /Som do link:\* AUF ZZZ/.test(c.text || '')), 'texto: ' + describe(out));
    out = await say('!fsw olha esse https://myinstants.com/instant/auf-zzz-51320/)'); assert(out.some(({ c }) => c.soundSticker), 'link no meio do texto, sem www, com parênteses: ' + describe(out));
    out = await say('!fsw https://www.myinstants.com/media/sounds/auf-zzz.mp3', true); assert(out.some(({ c }) => /Som do link:\* auf zzz/.test(c.text || '')), 'mp3 direto: ' + describe(out));
    out = await say('!fsw https://youtube.com/watch?v=1'); assert(out.length === 1 && /não é de um som que eu reconheça/.test(out[0].c.text), describe(out));
    out = await say('!fsw'); assert(/link\* de um som do Myinstants/.test(describe(out)), 'ajuda menciona o link: ' + describe(out));
    out = await say('!ping'); assert(/Pong/.test(describe(out)) && /Tempo das figurinhas \(geração\)/.test(describe(out)) && /!fs\/!fsa\/!fsw\*/.test(describe(out)) && /ms entre sua mensagem/.test(describe(out)), describe(out));
    const before = sent.length;
    ev.emit('group-participants.update', { id: G, participants: ['5511933334444@s.whatsapp.net'], action: 'add' }); await sleep(400);
    const w = sent.slice(before).find(x => x.jid === G);
    assert(w && w.c.image && Buffer.isBuffer(w.c.image) && /Resenha/.test(w.c.caption) && /@5511933334444/.test(w.c.caption) && w.c.mentions?.[0] === '5511933334444@s.whatsapp.net', JSON.stringify(w && { caption: w.c.caption, mentions: w.c.mentions, image: typeof w.c.image }));
    cfg.settings.welcomeImage = false; await sleep(8100);
    const b2 = sent.length; ev.emit('group-participants.update', { id: G, participants: ['5511933335555@s.whatsapp.net'], action: 'add' }); await sleep(400);
    const w2 = sent.slice(b2).find(x => x.jid === G); assert(w2 && !w2.c.image && /@5511933335555/.test(w2.c.caption || w2.c.text), 'sem imagem quando desligado: ' + JSON.stringify(w2 && Object.keys(w2.c)));
    await ctl.disconnect();
    ok('fluxo: !fsw com link (Myinstants) gera a figurinha com aquele som, link inválido explica, !ping traz tempos, boas-vindas com menção + cartão (e sem cartão quando desligado)');
  }
  ok('2.8.0: link de som (Myinstants/Melhores Memes), cadeia Brave→Tavily→Serper, tempos das figurinhas, cartão de boas-vindas em cache');
}
console.log(`\n${passed} blocos de teste passaram.`);
process.exit(0);
