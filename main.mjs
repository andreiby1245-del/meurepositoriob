/**
 * Bmax 2.0 — supervisor.
 *
 * Este arquivo é o que o INICIAR-WINDOWS.bat / iniciar.sh executam. Ele é
 * pequeno de propósito: só mantém o núcleo do bot (nucleo.mjs) rodando.
 *
 *  • Atualização importada pelo painel → o núcleo sai com um código especial
 *    e o supervisor o religa na hora. A janela do bot continua aberta.
 *  • Se a versão nova não conseguir iniciar → restaura o backup sozinho.
 *  • Queda inesperada → religa (com limite, para não ficar em loop).
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const baseDir = dirname(fileURLToPath(import.meta.url));
const corePath = join(baseDir, 'nucleo.mjs');
const backupsDir = join(baseDir, 'backups');
const pendingPath = join(baseDir, 'dados', 'atualizacao-pendente.json');
const rejectedPath = join(baseDir, 'dados', 'atualizacao-rejeitada.json');
const RESTART_CODE = 75;
const RESTART_INSTALL_CODE = 76;
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}\.(mjs|js|css|html|json|md)$/;

let child = null;
let stopping = false;
let startedAt = 0;
let lastUpdateRestartAt = 0;
const crashes = [];

function log(text) {
  console.log(`[supervisor] ${text}`);
}

function runNpmInstall() {
  return new Promise(done => {
    log('A atualização trouxe bibliotecas novas. Rodando npm install...');
    const windows = process.platform === 'win32';
    const proc = spawn('npm', ['install', '--no-audit', '--no-fund'], { cwd: baseDir, stdio: 'inherit', shell: windows });
    proc.on('error', () => done(false));
    proc.on('exit', code => done(code === 0));
  });
}

/** Desfaz a última atualização usando o backup — só com módulos nativos do Node. */
async function restorePendingUpdate() {
  let pending;
  try { pending = JSON.parse(await readFile(pendingPath, 'utf8')); } catch { return false; }
  const backupDir = resolve(String(pending?.backupDir || ''));
  if (!Array.isArray(pending?.files) || !backupDir.startsWith(resolve(backupsDir) + sep)) {
    await rm(pendingPath, { force: true }).catch(() => {});
    return false;
  }
  log('A versão nova não conseguiu iniciar. Restaurando a versão anterior automaticamente...');
  for (const file of pending.files) {
    const name = String(file?.name || '');
    if (!SAFE_NAME.test(name)) continue;
    try {
      if (file.existed) await copyFile(join(backupDir, name), join(baseDir, name));
      else await rm(join(baseDir, name), { force: true });
    } catch (error) {
      log(`Não consegui restaurar ${name}: ${error.message}`);
    }
  }
  await rm(pendingPath, { force: true }).catch(() => {});
  // Anota qual atualização falhou, para a importação automática não tentar a mesma de novo.
  await writeFile(rejectedPath, JSON.stringify({ signature: pending.signature || null, toVersion: pending.toVersion || null, at: new Date().toISOString() }), 'utf8').catch(() => {});
  log(`Versão ${pending.fromVersion || 'anterior'} restaurada. Religando o bot...`);
  return true;
}

function start() {
  if (!existsSync(corePath)) {
    console.error('[supervisor] Arquivo nucleo.mjs não encontrado nesta pasta. Extraia o pacote completo do Bmax 2.0 e tente de novo.');
    process.exit(1);
  }
  startedAt = Date.now();
  child = spawn(process.execPath, [...process.execArgv, corePath, ...process.argv.slice(2)], {
    cwd: baseDir,
    stdio: 'inherit',
    env: { ...process.env, BMAX_SUPERVISED: '1', ...(lastUpdateRestartAt ? { BMAX_UPDATED_FROM: String(lastUpdateRestartAt) } : {}) },
  });
  child.on('error', error => {
    console.error('[supervisor] Não foi possível iniciar o núcleo do bot:', error.message);
    process.exit(1);
  });
  child.on('exit', (code, signal) => {
    child = null;
    void onExit(code, signal);
  });
}

async function onExit(code, signal) {
  if (stopping) return process.exit(code ?? 0);

  if (code === RESTART_CODE || code === RESTART_INSTALL_CODE) {
    if (code === RESTART_INSTALL_CODE && !(await runNpmInstall())) {
      log('npm install não concluiu. Vou tentar iniciar mesmo assim; se falhar, a versão anterior volta sozinha.');
    }
    log('Carregando a nova versão...');
    lastUpdateRestartAt = Date.now();
    // A marca vale só para o núcleo que sobe agora; expira sozinha (um restart de queda não é atualização).
    setTimeout(() => { lastUpdateRestartAt = 0; }, 60_000).unref?.();
    return start();
  }
  if (code === 0) return process.exit(0);

  // Saída inesperada logo depois de uma atualização: desfaz e religa.
  if (existsSync(pendingPath) && (await restorePendingUpdate())) return start();

  // Falhou logo ao abrir (porta ocupada, configuração inválida): religar não resolveria.
  if (Date.now() - startedAt < 4000) return process.exit(code ?? 1);

  const now = Date.now();
  crashes.push(now);
  while (crashes.length && now - crashes[0] > 120_000) crashes.shift();
  if (crashes.length > 4) {
    console.error('[supervisor] O bot caiu várias vezes seguidas. Confira a mensagem de erro acima e abra de novo.');
    return process.exit(code ?? 1);
  }
  const wait = Math.min(15_000, 1500 * 2 ** (crashes.length - 1));
  log(`O núcleo parou inesperadamente (${code ?? signal}). Religando em ${Math.round(wait / 1000)}s...`);
  setTimeout(start, wait);
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    stopping = true;
    if (!child) return process.exit(0);
    // No Windows o Ctrl+C já chega ao núcleo pelo console; em outros sistemas repassamos o sinal.
    if (process.platform !== 'win32') { try { child.kill(sig); } catch {} }
    const force = setTimeout(() => { try { child?.kill(); } catch {} process.exit(0); }, 7000);
    if (force.unref) force.unref();
  });
}

start();
