/**
 * Bmax 2.0 — atualizador embutido no painel local.
 *
 * Compara os arquivos do PC com a origem (pasta do GitHub ou painel online),
 * baixa só o que mudou, confere a integridade, valida a sintaxe, guarda backup
 * e troca os arquivos. Quem reinicia o núcleo é o supervisor (main.mjs), então
 * a janela do bot não precisa ser fechada.
 *
 * Nunca toca em: config.json, .env, sessao-whatsapp/, dados/, node_modules/.
 * Arquivos .bat/.sh ficam de fora porque não é seguro trocá-los em execução.
 */
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { access, copyFile, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const RESTART_CODE = 75;
export const RESTART_INSTALL_CODE = 76;
export const PENDING_FILE = 'atualizacao-pendente.json';
export const REJECTED_FILE = 'atualizacao-rejeitada.json';

const FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}\.(mjs|js|css|html|json|md)$/;
const PROTECTED = new Set(['config.json', 'package-lock.json']);
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_FILES = 60;
const KEEP_BACKUPS = 5;

/** Mesmo hash que o Git usa para um arquivo — permite comparar com o GitHub sem manifesto. */
export function gitBlobSha(buffer) {
  return createHash('sha1').update(`blob ${buffer.length}\0`).update(buffer).digest('hex');
}

export function isUpdatableName(name) {
  return typeof name === 'string' && FILE_RE.test(name) && !PROTECTED.has(name.toLowerCase());
}

/** Valida a origem configurada e monta as URLs. Lança erro com mensagem amigável. */
export function describeSource(update) {
  if (update.source === 'url') {
    let parsed;
    try { parsed = new URL(update.url); } catch { throw new Error('Informe o endereço do painel online (ex.: https://meu-painel.com/api/update).'); }
    const local = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && local)) {
      throw new Error('A origem das atualizações precisa usar https://.');
    }
    if (parsed.username || parsed.password) throw new Error('Não coloque usuário/senha no endereço de atualização.');
    parsed.search = '';
    parsed.hash = '';
    const base = parsed.toString();
    return {
      kind: 'url',
      label: `Painel online · ${parsed.host}`,
      listUrl: base,
      fileUrl: entry => `${base}?file=${encodeURIComponent(entry.name)}`,
      commitUrl: null,
    };
  }
  const repo = String(update.repo || '');
  const branch = String(update.branch || 'main');
  const path = String(update.path || '');
  // Dono e repositório no formato do GitHub; "." e ".." não são nomes válidos (evita desvio de caminho na URL).
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/.test(repo)) throw new Error('Repositório inválido. Use o formato usuario/repositorio.');
  if (!/^[A-Za-z0-9._/-]{1,80}$/.test(branch) || branch.includes('..')) throw new Error('Nome de branch inválido.');
  if (!/^[A-Za-z0-9._/-]{0,120}$/.test(path) || path.includes('..')) throw new Error('Pasta do repositório inválida.');
  const encodedPath = path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  return {
    kind: 'github',
    label: `GitHub · ${repo} (${branch}${path ? ' /' + path : ''})`,
    listUrl: `https://api.github.com/repos/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`,
    // Baixar pelo hash do blob evita o cache de alguns minutos do raw.githubusercontent.com.
    fileUrl: entry => `https://api.github.com/repos/${repo}/git/blobs/${entry.sha}`,
    rawUrl: entry => `https://raw.githubusercontent.com/${repo}/${encodeURIComponent(branch)}/${encodedPath ? encodedPath + '/' : ''}${encodeURIComponent(entry.name)}`,
    commitUrl: `https://api.github.com/repos/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=1${path ? '&path=' + encodeURIComponent(path) : ''}`,
  };
}

function checkSyntax(file) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, ['--check', file], { timeout: 20_000, windowsHide: true }, (error, _stdout, stderr) => {
      if (!error) return resolve();
      const detail = String(stderr || error.message || '').split(/\r?\n/).find(line => /Error/.test(line)) || 'erro de sintaxe';
      reject(new Error(detail.trim().slice(0, 160)));
    });
  });
}

/** Identifica um conjunto de arquivos a importar (nome + hash), para reconhecer uma atualização que já falhou. */
export function signatureOf(files) {
  return createHash('sha1').update(files.map(file => `${file.name}:${file.sha}`).sort().join('|')).digest('hex');
}

/** Compara versões no formato 1.2.3. Devolve -1, 0 ou 1. */
export function compareVersions(a, b) {
  const parse = value => String(value || '').split(/[.+-]/).slice(0, 3).map(part => Number.parseInt(part, 10) || 0);
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0) ? -1 : 1;
  }
  return 0;
}

function stamp(date = new Date()) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

export function createUpdater({
  baseDir,
  dataDir = join(baseDir, 'dados'),
  getUpdateSettings,
  onChange = () => {},
  onLog = () => {},
  fetchImpl = globalThis.fetch,
}) {
  const backupsDir = join(baseDir, 'backups');
  const pendingPath = join(dataDir, PENDING_FILE);
  const rejectedPath = join(dataDir, REJECTED_FILE);
  const state = {
    phase: 'idle', // idle | checking | downloading | validating | installing
    progress: null,
    lastCheckAt: null,
    lastError: null,
    available: false,
    rejected: false,
    changed: [],
    remoteVersion: null,
    notes: null,
    notesAt: null,
    sourceLabel: null,
    lastAppliedAt: null,
    lastAppliedFiles: 0,
    canRollback: false,
  };
  let etag = null;
  let etagFor = null;
  let cachedEntries = null;
  let busy = null;

  const setState = patch => { Object.assign(state, patch); try { onChange(status()); } catch {} };

  async function localVersion() {
    try { return String(JSON.parse(await readFile(join(baseDir, 'package.json'), 'utf8')).version || '') || null; }
    catch { return null; }
  }

  async function latestBackup() {
    try {
      const names = (await readdir(backupsDir)).sort().reverse();
      for (const name of names) {
        try {
          const manifest = JSON.parse(await readFile(join(backupsDir, name, 'manifesto.json'), 'utf8'));
          if (Array.isArray(manifest.files)) return { dir: join(backupsDir, name), name, manifest };
        } catch {}
      }
    } catch {}
    return null;
  }

  async function init() {
    setState({ canRollback: Boolean(await latestBackup()) });
  }

  function status() {
    return { ...state, changed: state.changed.map(file => ({ name: file.name, size: file.size, status: file.status })), busy: state.phase !== 'idle' };
  }

  async function fetchJson(url, headers = {}) {
    const res = await fetchImpl(url, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'bmax-updater', ...headers },
      signal: AbortSignal.timeout(15_000),
      redirect: 'follow',
    });
    return res;
  }

  async function listRemote(source) {
    const headers = etag && etagFor === source.listUrl && cachedEntries ? { 'If-None-Match': etag } : {};
    const res = await fetchJson(source.listUrl, headers);
    if (res.status === 304 && cachedEntries) return cachedEntries;
    if (source.kind === 'github' && (res.status === 403 || res.status === 429)) {
      throw new Error('O GitHub limitou as consultas por enquanto (limite de acessos por hora). Tente de novo em alguns minutos.');
    }
    if (res.status === 401 || res.status === 403) {
      // Ex.: endereço de pré-visualização protegido por token — o bot do PC não consegue entrar.
      throw new Error(`A origem recusou o acesso (HTTP ${res.status}). Endereços de pré-visualização costumam ser protegidos: use o endereço do painel publicado ou o GitHub como origem.`);
    }
    if (res.status === 429) throw new Error('A origem limitou as consultas por enquanto. Tente de novo em alguns minutos.');
    if (res.status === 404) throw new Error('Origem não encontrada. Confira repositório, branch e pasta (ou o endereço do painel).');
    if (!res.ok) throw new Error(`A origem respondeu com erro HTTP ${res.status}.`);
    const json = await res.json();
    const list = Array.isArray(json) ? json : json?.files;
    if (!Array.isArray(list)) throw new Error('A origem não devolveu uma lista de arquivos válida.');
    const files = list
      .filter(entry => entry && (entry.type ?? 'file') === 'file' && isUpdatableName(entry.name))
      .filter(entry => /^[0-9a-f]{40}$/.test(String(entry.sha || '')) && Number(entry.size) >= 0 && Number(entry.size) <= MAX_FILE_BYTES)
      .slice(0, MAX_FILES)
      .map(entry => ({ name: entry.name, sha: entry.sha, size: Number(entry.size) }));
    const result = {
      files,
      version: !Array.isArray(json) && typeof json?.version === 'string' ? json.version : null,
      notes: !Array.isArray(json) && typeof json?.notes === 'string' ? json.notes.slice(0, 300) : null,
    };
    etag = res.headers.get('etag');
    etagFor = source.listUrl;
    cachedEntries = result;
    return result;
  }

  async function downloadEntry(source, entry) {
    const attempt = async (url, accept) => {
      const res = await fetchImpl(url, {
        headers: { Accept: accept, 'User-Agent': 'bmax-updater' },
        signal: AbortSignal.timeout(30_000),
        redirect: 'follow',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const type = String(res.headers.get('content-type') || '');
      let buffer;
      if (source.kind === 'github' && /json/i.test(type) && url.includes('/git/blobs/')) {
        const json = await res.json();
        if (json?.encoding !== 'base64' || typeof json.content !== 'string') throw new Error('blob inesperado');
        buffer = Buffer.from(json.content, 'base64');
      } else {
        buffer = Buffer.from(await res.arrayBuffer());
      }
      if (buffer.length > MAX_FILE_BYTES) throw new Error('arquivo grande demais');
      if (gitBlobSha(buffer) !== entry.sha) throw new Error('conteúdo diferente do anunciado');
      return buffer;
    };
    try {
      return await attempt(source.fileUrl(entry), source.kind === 'github' ? 'application/vnd.github.raw+json' : '*/*');
    } catch (firstError) {
      if (source.rawUrl) {
        try { return await attempt(source.rawUrl(entry), '*/*'); } catch {}
      }
      throw new Error(`Não consegui baixar ${entry.name} com integridade (${firstError.message}). Tente novamente em alguns minutos.`);
    }
  }

  async function doCheck() {
    setState({ phase: 'checking', lastError: null });
    try {
      const source = describeSource(await getUpdateSettings());
      const remote = await listRemote(source);
      const changed = [];
      for (const entry of remote.files) {
        const local = await readFile(join(baseDir, entry.name)).catch(() => null);
        if (!local || gitBlobSha(local) !== entry.sha) {
          changed.push({ ...entry, status: local ? 'alterado' : 'novo' });
        }
      }

      // A versão que vale é a do package.json que seria instalado, não um rótulo da listagem.
      let remoteVersion = null;
      let notes = changed.length ? remote.notes || null : null;
      let notesAt = null;
      if (changed.length) {
        const pkg = changed.find(file => file.name === 'package.json');
        if (pkg) {
          try { remoteVersion = String(JSON.parse((await downloadEntry(source, pkg)).toString('utf8')).version || '') || null; } catch {}
        }
        if (source.commitUrl) {
          try {
            const res = await fetchJson(source.commitUrl);
            if (res.ok) {
              const [commit] = await res.json();
              notes = String(commit?.commit?.message || '').split(/\r?\n/)[0].slice(0, 160) || null;
              notesAt = commit?.commit?.committer?.date || commit?.commit?.author?.date || null;
            }
          } catch {}
        }
      }
      const installed = await localVersion();
      const versionUnknown = !remoteVersion && changed.some(file => file.name === 'package.json');
      if (!remoteVersion) remoteVersion = installed;

      // Nunca "atualiza para trás": se a origem estiver mais antiga que este PC, nada é oferecido.
      const older = changed.length > 0 && installed && compareVersions(remoteVersion, installed) < 0;
      if (older || versionUnknown) {
        setState({
          phase: 'idle',
          lastCheckAt: new Date().toISOString(),
          available: false,
          rejected: false,
          changed: [],
          remoteVersion: versionUnknown ? null : remoteVersion,
          notes: null,
          notesAt: null,
          sourceLabel: source.label,
          lastError: versionUnknown
            ? 'Não consegui ler a versão publicada na origem agora. Tente verificar de novo em alguns minutos.'
            : `A origem está na versão ${remoteVersion}, mais antiga que a deste PC (${installed}). Publique lá os arquivos novos da pasta do bot; por segurança, nada será importado.`,
        });
        return status();
      }

      // O supervisor anota a atualização que não conseguiu iniciar; ela não é reimportada sozinha.
      let rejected = false;
      if (changed.length) {
        try { rejected = JSON.parse(await readFile(rejectedPath, 'utf8')).signature === signatureOf(changed); } catch {}
      }

      setState({
        phase: 'idle',
        lastCheckAt: new Date().toISOString(),
        available: changed.length > 0,
        rejected,
        changed,
        remoteVersion,
        notes,
        notesAt,
        sourceLabel: source.label,
      });
      return status();
    } catch (error) {
      setState({
        phase: 'idle',
        lastCheckAt: new Date().toISOString(),
        lastError: String(error?.message || 'Falha ao verificar atualizações.').slice(0, 220),
      });
      throw error;
    }
  }

  async function doApply() {
    const source = describeSource(await getUpdateSettings());
    await doCheck();
    const changed = [...state.changed];
    // Origem mais antiga ou versão ilegível: devolve o motivo em vez de "nada para importar".
    if (!changed.length && state.lastError) throw new Error(state.lastError);
    if (!changed.length) return { applied: 0, files: [], restart: false, needsInstall: false, version: await localVersion() };

    const staging = join(dataDir, 'atualizacao-temp');
    try {
      await rm(staging, { recursive: true, force: true });
      await mkdir(staging, { recursive: true });

      // 1) Baixa tudo para uma pasta temporária, conferindo o hash de cada arquivo.
      for (let i = 0; i < changed.length; i++) {
        setState({ phase: 'downloading', progress: `${i + 1}/${changed.length} · ${changed[i].name}` });
        await writeFile(join(staging, changed[i].name), await downloadEntry(source, changed[i]));
      }

      // 2) Só instala se nada estiver quebrado.
      setState({ phase: 'validating', progress: null });
      for (const file of changed) {
        const staged = join(staging, file.name);
        if (file.name.endsWith('.mjs')) {
          try { await checkSyntax(staged); }
          catch (error) { throw new Error(`A atualização foi recusada: ${file.name} tem erro (${error.message}). Nada foi alterado no seu PC.`); }
        } else if (file.name.endsWith('.json')) {
          try { JSON.parse(await readFile(staged, 'utf8')); }
          catch { throw new Error(`A atualização foi recusada: ${file.name} não é um JSON válido. Nada foi alterado no seu PC.`); }
        }
      }

      // 3) Backup dos arquivos atuais.
      setState({ phase: 'installing' });
      const fromVersion = await localVersion();
      const oldPkg = await readFile(join(baseDir, 'package.json'), 'utf8').catch(() => null);
      const backupName = stamp();
      const backupDir = join(backupsDir, backupName);
      await mkdir(backupDir, { recursive: true });
      const manifestFiles = [];
      for (const file of changed) {
        const existed = file.status !== 'novo';
        if (existed) await copyFile(join(baseDir, file.name), join(backupDir, file.name));
        manifestFiles.push({ name: file.name, existed });
      }

      // 4) Troca os arquivos (grava ao lado e renomeia: nunca fica arquivo pela metade).
      for (const file of changed) {
        const target = join(baseDir, file.name);
        const temp = `${target}.novo`;
        await copyFile(join(staging, file.name), temp);
        await rename(temp, target);
      }

      const version = await localVersion();
      const restart = changed.some(file => file.name.endsWith('.mjs') || file.name === 'package.json');
      let needsInstall = false;
      if (changed.some(file => file.name === 'package.json')) {
        try {
          const before = JSON.stringify(JSON.parse(oldPkg || '{}').dependencies || {});
          const after = JSON.stringify(JSON.parse(await readFile(join(baseDir, 'package.json'), 'utf8')).dependencies || {});
          needsInstall = before !== after;
        } catch { needsInstall = true; }
      }

      const manifest = { at: new Date().toISOString(), fromVersion, toVersion: version, files: manifestFiles };
      await writeFile(join(backupDir, 'manifesto.json'), JSON.stringify(manifest, null, 2), 'utf8');
      if (restart) {
        // O supervisor usa este marcador para desfazer sozinho se a nova versão não iniciar.
        await mkdir(dataDir, { recursive: true });
        await writeFile(pendingPath, JSON.stringify({ backupDir, signature: signatureOf(changed), ...manifest }, null, 2), 'utf8');
      }

      try {
        const names = (await readdir(backupsDir)).sort().reverse();
        for (const old of names.slice(KEEP_BACKUPS)) await rm(join(backupsDir, old), { recursive: true, force: true });
      } catch {}

      setState({
        phase: 'idle',
        progress: null,
        available: false,
        rejected: false,
        changed: [],
        lastAppliedAt: manifest.at,
        lastAppliedFiles: changed.length,
        canRollback: true,
        lastError: null,
      });
      onLog({ level: 'OK', text: `Atualização instalada: ${changed.map(file => file.name).join(', ').slice(0, 180)}.` });
      return { applied: changed.length, files: changed.map(file => file.name), restart, needsInstall, version, fromVersion };
    } catch (error) {
      setState({ phase: 'idle', progress: null, lastError: String(error?.message || 'Falha ao importar a atualização.').slice(0, 260) });
      throw error;
    } finally {
      await rm(staging, { recursive: true, force: true }).catch(() => {});
    }
  }

  async function doRollback() {
    const backup = await latestBackup();
    if (!backup) throw new Error('Não há backup de atualização para restaurar.');
    setState({ phase: 'installing', lastError: null });
    try {
      for (const file of backup.manifest.files) {
        if (!isUpdatableName(file.name)) continue;
        const target = join(baseDir, file.name);
        if (file.existed) await copyFile(join(backup.dir, file.name), target);
        else await rm(target, { force: true });
      }
      await rm(backup.dir, { recursive: true, force: true });
      await rm(pendingPath, { force: true });
      etag = null;
      setState({ phase: 'idle', available: false, changed: [], canRollback: Boolean(await latestBackup()), lastAppliedAt: null });
      onLog({ level: 'INFO', text: `Atualização desfeita: voltei para a versão ${backup.manifest.fromVersion || 'anterior'}.` });
      return {
        restored: backup.manifest.files.length,
        restart: backup.manifest.files.some(file => file.name.endsWith('.mjs') || file.name === 'package.json'),
        version: await localVersion(),
      };
    } catch (error) {
      setState({ phase: 'idle', lastError: String(error?.message || 'Falha ao restaurar o backup.').slice(0, 220) });
      throw error;
    }
  }

  /** Uma operação por vez: cliques repetidos reaproveitam a mesma execução. */
  function exclusive(task) {
    if (busy) return busy;
    busy = task().finally(() => { busy = null; });
    return busy;
  }

  return {
    init,
    status,
    localVersion,
    check: () => exclusive(doCheck),
    apply: () => exclusive(doApply),
    rollback: () => exclusive(doRollback),
    /** O núcleo chama isto depois de alguns segundos estável: a atualização "pegou". */
    confirmHealthy: async () => {
      // Só limpa a marca de "rejeitada" quando uma atualização realmente iniciou e ficou estável.
      const hadPending = await access(pendingPath).then(() => true, () => false);
      await rm(pendingPath, { force: true }).catch(() => {});
      if (hadPending) await rm(rejectedPath, { force: true }).catch(() => {});
    },
    resetCache: () => { etag = null; cachedEntries = null; },
  };
}
