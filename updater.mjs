// Bmax 2.0 — atualização ao vivo pelo painel http://127.0.0.1:3001
// Fontes aceitas:
//   • Painel Studio (Next.js): https://SEU-PAINEL/api/update
//   • GitHub: https://github.com/usuario/repositorio  (lê a pasta src/bot)
// Os arquivos são comparados por hash (git blob SHA-1), baixados, verificados e gravados com backup.
// Depois o lançador (main.mjs) reinicia só o processo do bot — a janela continua aberta e a
// sessão do WhatsApp é mantida (pasta sessao-whatsapp).
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, copyFile, rm, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export const UPDATABLE_FILES = [
  'main.mjs', 'app.mjs', 'wa-client.mjs', 'sound-sticker.mjs', 'ai.mjs', 'llm.mjs', 'store.mjs', 'games.mjs',
  'updater.mjs', 'channel.mjs', 'engine.mjs', 'media.mjs', 'search.mjs', 'download.mjs',
  'panel.html', 'panel-extra.js', 'panel-extra.css', 'panel-update.js',
];
const EXTRA_STUDIO_FILES = ['package.json'];
export const DEFAULT_UPDATE_SOURCE = 'https://github.com/andreiby1245-del/meurepositoriob';
export const RESTART_EXIT_CODE = 75;

export function gitBlobSha(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(String(buffer), 'utf8');
  return createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
}

function parseGithub(url) {
  const m = String(url || '').trim().match(/^https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/tree\/([\w./-]+))?\/?$/i);
  return m ? { owner: m[1], repo: m[2], branch: m[3] || null } : null;
}

async function fetchJson(url, timeout = 15_000) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Bmax-2.0-Updater', Accept: 'application/json' },
    signal: AbortSignal.timeout(timeout),
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`Fonte respondeu HTTP ${res.status}.`);
  return res.json();
}

async function fetchBuffer(url, timeout = 25_000) {
  const res = await fetch(url, { headers: { 'User-Agent': 'Bmax-2.0-Updater' }, signal: AbortSignal.timeout(timeout), cache: 'no-store' });
  if (!res.ok) throw new Error(`Falha ao baixar ${url.split('/').pop()} (HTTP ${res.status}).`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 3 * 1024 * 1024) throw new Error('Arquivo de atualização grande demais.');
  return buf;
}

async function remoteManifest(source) {
  const gh = parseGithub(source);
  if (gh) {
    const branches = gh.branch ? [gh.branch] : ['main', 'master'];
    let lastErr;
    for (const branch of branches) {
      try {
        const tree = await fetchJson(`https://api.github.com/repos/${gh.owner}/${gh.repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
        const files = (tree.tree || [])
          .filter(item => item.type === 'blob' && item.path.startsWith('src/bot/') && UPDATABLE_FILES.includes(item.path.slice(8)))
          .map(item => ({
            path: item.path.slice(8),
            sha: item.sha,
            url: `https://raw.githubusercontent.com/${gh.owner}/${gh.repo}/${encodeURIComponent(branch)}/${item.path}`,
          }));
        if (!files.length) throw new Error('Não encontrei a pasta src/bot nesse repositório.');
        if (!files.some(f => f.path === 'updater.mjs') || !files.some(f => f.path === 'app.mjs')) {
          throw new Error('O repositório ainda está na versão antiga (sem atualização ao vivo). Envie o projeto novo para o GitHub ou use o link /api/update do Painel Studio.');
        }
        return { kind: 'github', version: String(tree.sha || '').slice(0, 10), notes: `GitHub ${gh.owner}/${gh.repo} (${branch})`, files };
      } catch (error) { lastErr = error; }
    }
    throw lastErr || new Error('Repositório GitHub indisponível.');
  }
  const base = String(source || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(base)) throw new Error('Informe uma URL http(s) válida para atualizações.');
  const manifest = await fetchJson(base);
  if (!manifest || !Array.isArray(manifest.files)) throw new Error('A URL não devolveu um manifesto de atualização do Bmax.');
  const allowed = [...UPDATABLE_FILES, ...EXTRA_STUDIO_FILES];
  return {
    kind: 'studio',
    version: String(manifest.version || '').slice(0, 24),
    notes: String(manifest.notes || '').slice(0, 2000),
    builtAt: manifest.builtAt || null,
    files: manifest.files
      .filter(f => f && allowed.includes(f.path) && /^[a-f0-9]{40}$/.test(f.sha))
      .map(f => ({ path: f.path, sha: f.sha, url: `${base}${base.includes('?') ? '&' : '?'}file=${encodeURIComponent(f.path)}` })),
  };
}

function depsSignature(pkgText) {
  try {
    const pkg = JSON.parse(pkgText);
    return JSON.stringify(Object.entries(pkg.dependencies || {}).sort());
  } catch { return ''; }
}

export function createUpdater({ baseDir, getSettings, saveSettings, log = () => {}, onState = () => {} }) {
  const state = {
    source: '',
    autoCheck: true,
    autoApply: false,
    checking: false,
    applying: false,
    lastCheck: null,
    remoteVersion: null,
    notes: '',
    changed: [],
    error: null,
    lastApplied: null,
    canRestart: process.env.BMAX_LAUNCHER === '1',
  };
  let timer = null;

  function emit() { try { onState(getState()); } catch {} }
  function getState() { const { _manifest, ...rest } = state; return { ...rest, changed: [...state.changed] }; }

  async function resolveSource() {
    const s = await getSettings();
    state.source = String(s.updateUrl || DEFAULT_UPDATE_SOURCE);
    state.autoCheck = s.updateAutoCheck !== false;
    state.autoApply = s.updateAutoApply === true;
    return state.source;
  }

  async function localSha(path) {
    const file = join(baseDir, path);
    if (!existsSync(file)) return null;
    return gitBlobSha(await readFile(file));
  }

  async function check({ silent = false } = {}) {
    if (state.checking || state.applying) return getState();
    state.checking = true; state.error = null; emit();
    try {
      const source = await resolveSource();
      const manifest = await remoteManifest(source);
      const changed = [];
      for (const f of manifest.files) {
        if ((await localSha(f.path)) !== f.sha) changed.push(f.path);
      }
      state.remoteVersion = manifest.version;
      state.notes = manifest.notes;
      state.changed = changed;
      state.lastCheck = new Date().toISOString();
      state._manifest = manifest;
      if (!silent || changed.length) log(changed.length ? 'INFO' : 'OK', changed.length
        ? `Atualização disponível (${changed.length} arquivo(s)): ${changed.slice(0, 5).join(', ')}${changed.length > 5 ? '…' : ''}`
        : 'Bot já está na versão mais recente.');
    } catch (error) {
      state.error = String(error?.message || error).slice(0, 240);
      state.lastCheck = new Date().toISOString();
      if (!silent) log('WARN', `Atualização: ${state.error}`);
    } finally {
      state.checking = false;
      emit();
    }
    if (state.autoApply && state.changed.length && !state.applying) await apply().catch(() => {});
    return getState();
  }

  async function apply() {
    if (state.applying) throw new Error('Uma atualização já está sendo aplicada.');
    if (!state._manifest) await check();
    const manifest = state._manifest;
    if (!manifest) throw new Error(state.error || 'Não consegui ler a fonte de atualização.');
    const targets = manifest.files.filter(f => state.changed.includes(f.path));
    if (!targets.length) return { applied: [], restarting: false, message: 'Nada para atualizar — você já está na última versão.' };

    state.applying = true; state.error = null; emit();
    try {
      // 1) baixa e valida tudo antes de mexer em qualquer arquivo
      const downloaded = [];
      for (const f of targets) {
        const buf = await fetchBuffer(f.url);
        if (gitBlobSha(buf) !== f.sha) throw new Error(`Hash inválido em ${f.path}; atualização cancelada por segurança.`);
        downloaded.push({ ...f, buf });
      }
      // 2) backup
      const backupDir = join(baseDir, '.backup', 'ultimo');
      await rm(backupDir, { recursive: true, force: true });
      await mkdir(backupDir, { recursive: true });
      const backedUp = [];
      for (const f of downloaded) {
        const file = join(baseDir, f.path);
        if (existsSync(file)) { await copyFile(file, join(backupDir, f.path)); backedUp.push(f.path); }
      }
      await writeFile(join(backupDir, 'arquivos.json'), JSON.stringify({ at: new Date().toISOString(), files: backedUp, created: downloaded.filter(f => !backedUp.includes(f.path)).map(f => f.path) }), 'utf8');
      // 3) grava (atômico por arquivo)
      let needsInstall = false;
      for (const f of downloaded) {
        const file = join(baseDir, f.path);
        if (f.path === 'package.json') {
          const before = existsSync(file) ? await readFile(file, 'utf8') : '';
          needsInstall = depsSignature(before) !== depsSignature(f.buf.toString('utf8'));
        }
        await writeFile(file + '.novo', f.buf);
        await rename(file + '.novo', file);
      }
      if (needsInstall) await writeFile(join(baseDir, '.precisa-npm-install'), new Date().toISOString(), 'utf8');
      const codeChanged = downloaded.some(f => /\.mjs$/.test(f.path) || f.path === 'package.json');
      if (codeChanged) await writeFile(join(baseDir, '.update-pending'), new Date().toISOString(), 'utf8');

      const s = await getSettings();
      await saveSettings({ ...s, updateVersion: manifest.version, updateAppliedAt: new Date().toISOString() });
      state.lastApplied = { at: new Date().toISOString(), version: manifest.version, files: downloaded.map(f => f.path) };
      state.changed = [];
      log('OK', `Atualização ${manifest.version} importada: ${downloaded.map(f => f.path).join(', ')}.`);
      const restarting = codeChanged && state.canRestart;
      return {
        applied: downloaded.map(f => f.path),
        restarting,
        needsInstall,
        panelOnly: !codeChanged,
        message: !codeChanged
          ? 'Painel atualizado! A página vai recarregar sozinha.'
          : restarting
            ? 'Atualização importada! O bot reinicia em segundos mantendo a sessão do WhatsApp.'
            : 'Arquivos atualizados. Abra o bot pelo INICIAR-WINDOWS.bat / iniciar.sh para reinício automático.',
      };
    } finally {
      state.applying = false;
      emit();
    }
  }

  async function rollback() {
    const backupDir = join(baseDir, '.backup', 'ultimo');
    const listFile = join(backupDir, 'arquivos.json');
    if (!existsSync(listFile)) throw new Error('Nenhum backup de atualização encontrado.');
    const info = JSON.parse(await readFile(listFile, 'utf8'));
    for (const name of info.files || []) await copyFile(join(backupDir, name), join(baseDir, name));
    log('WARN', `Atualização desfeita: ${(info.files || []).length} arquivo(s) restaurados do backup.`);
    return { restored: info.files || [], restarting: state.canRestart };
  }

  async function configure({ source, autoCheck, autoApply }) {
    const s = await getSettings();
    const next = { ...s };
    if (typeof source === 'string') {
      const value = source.trim().slice(0, 300);
      if (value && !/^https?:\/\//i.test(value)) throw new Error('A fonte precisa começar com http:// ou https://');
      next.updateUrl = value || undefined;
    }
    if (typeof autoCheck === 'boolean') next.updateAutoCheck = autoCheck;
    if (typeof autoApply === 'boolean') next.updateAutoApply = autoApply;
    await saveSettings(next);
    state._manifest = null; state.changed = []; state.remoteVersion = null;
    await resolveSource();
    emit();
    return getState();
  }

  function start() {
    void resolveSource().then(() => { if (state.autoCheck) setTimeout(() => void check({ silent: true }), 8_000); });
    timer = setInterval(async () => {
      await resolveSource().catch(() => {});
      if (state.autoCheck) void check({ silent: true });
    }, 3 * 60_000);
    // marca a atualização como estável depois de 25s rodando
    setTimeout(() => { void rm(join(baseDir, '.update-pending'), { force: true }); }, 25_000);
  }

  function stop() { if (timer) clearInterval(timer); }

  return { getState, check, apply, rollback, configure, start, stop };
}
