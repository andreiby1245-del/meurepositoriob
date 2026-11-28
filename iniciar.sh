#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "[!] Node.js 20+ não encontrado. Instale em: https://nodejs.org/pt/download"
  exit 1
fi
if [ ! -d "node_modules" ]; then
  echo "[1/2] Primeira execução: instalando bibliotecas (baileys, sharp, node-webpmux, qrcode)..."
  npm install
fi
if ! command -v yt-dlp >/dev/null 2>&1; then
  echo "[i] yt-dlp nao encontrado. Para !b: pip install -U yt-dlp  ou  brew install yt-dlp"
fi
echo "[2/2] Abrindo página HTML local (http://127.0.0.1:3001) e gerando QR Code no Bash..."
if command -v xdg-open >/dev/null 2>&1; then (sleep 2 && xdg-open http://127.0.0.1:3001 >/dev/null 2>&1 || true) &
elif command -v open >/dev/null 2>&1; then (sleep 2 && open http://127.0.0.1:3001 >/dev/null 2>&1 || true) &
elif command -v cmd.exe >/dev/null 2>&1; then (sleep 2 && cmd.exe /c start http://127.0.0.1:3001 >/dev/null 2>&1 || true) &
fi
node --env-file-if-exists=.env main.mjs
