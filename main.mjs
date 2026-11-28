// Bmax 2.0 — lançador com atualização ao vivo.
// Mantém a janela aberta e reinicia somente o processo do bot (app.mjs) quando você importa
// uma atualização pelo painel http://127.0.0.1:3001. A sessão do WhatsApp continua salva.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, copyFileSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const baseDir = dirname(fileURLToPath(import.meta.url));
const appPath = join(baseDir, 'app.mjs');
const RESTART_CODE = 75;
const args = process.argv.slice(2);

let child = null;
let stopping = false;
let quickCrashes = 0;

function runNpmInstall() {
  const flag = join(baseDir, '.precisa-npm-install');
  if (!existsSync(flag)) return;
  console.log('\n[Atualização] Novas bibliotecas detectadas — rodando npm install...');
  const res = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund'], {
    cwd: baseDir, stdio: 'inherit', shell: process.platform === 'win32',
  });
  if (res.status === 0) rmSync(flag, { force: true });
  else console.log('[Atualização] npm install falhou; tentarei de novo no próximo reinício.');
}

function rollbackIfBroken() {
  const pending = join(baseDir, '.update-pending');
  const backupDir = join(baseDir, '.backup', 'ultimo');
  const listFile = join(backupDir, 'arquivos.json');
  if (!existsSync(pending) || !existsSync(listFile)) return false;
  try {
    const info = JSON.parse(readFileSync(listFile, 'utf8'));
    for (const name of info.files || []) copyFileSync(join(backupDir, name), join(baseDir, name));
    for (const name of info.created || []) { try { unlinkSync(join(baseDir, name)); } catch {} }
    rmSync(pending, { force: true });
    console.log('\n[Atualização] A nova versão falhou ao iniciar — versão anterior restaurada automaticamente.');
    return true;
  } catch (error) {
    console.log('[Atualização] Não consegui restaurar o backup:', String(error?.message || error));
    return false;
  }
}

function start() {
  runNpmInstall();
  const startedAt = Date.now();
  child = spawn(process.execPath, [...process.execArgv, appPath, ...args], {
    cwd: baseDir,
    stdio: 'inherit',
    env: { ...process.env, BMAX_LAUNCHER: '1' },
  });
  child.on('exit', (code, signal) => {
    child = null;
    if (stopping) { process.exit(0); return; }
    if (code === RESTART_CODE) {
      quickCrashes = 0;
      console.log('\n♻️  Aplicando atualização — reiniciando o bot (a janela continua aberta)...\n');
      setTimeout(start, 600);
      return;
    }
    if (code === 0 || signal === 'SIGINT' || signal === 'SIGTERM') { process.exit(code || 0); return; }
    const quick = Date.now() - startedAt < 25_000;
    if (quick && rollbackIfBroken()) { setTimeout(start, 1000); return; }
    quickCrashes = quick ? quickCrashes + 1 : 0;
    if (quickCrashes >= 4) {
      console.log('\n[!] O bot falhou várias vezes seguidas. Confira as mensagens acima e abra novamente.');
      process.exit(1);
      return;
    }
    const wait = Math.min(15_000, 2_000 * (quickCrashes + 1));
    console.log(`\n[!] O bot parou (código ${code ?? signal}). Reiniciando em ${Math.round(wait / 1000)}s...`);
    setTimeout(start, wait);
  });
}

function shutdown(sig) {
  stopping = true;
  if (child) { try { child.kill(sig); } catch {} setTimeout(() => process.exit(0), 6000).unref(); }
  else process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

if (args.includes('--console')) {
  // modo console offline: executa direto, sem supervisor
  await import('./app.mjs');
} else {
  start();
}
