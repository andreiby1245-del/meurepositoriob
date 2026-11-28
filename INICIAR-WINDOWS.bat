@echo off
chcp 65001 >nul
title Bmax 2.0 - WhatsApp QR Code (PC)
cd /d "%~dp0"
echo ==========================================================
echo   Bmax 2.0 - Conexao WhatsApp Web via QR Code
echo   Autoria: Andrey
echo ==========================================================
echo.
where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [!] Node.js nao foi encontrado no seu PC.
  echo Baixe e instale o Node.js LTS em: https://nodejs.org/pt/download
  echo Depois feche e clique duas vezes neste arquivo novamente.
  pause
  exit /b 1
)
if not exist "node_modules" (
  echo [1/2] Primeira execucao: instalando pacotes do bot automaticamente...
  call npm install
  if %errorlevel% neq 0 (
    echo [!] Falha ao instalar pacotes com npm install. Verifique sua internet.
    pause
    exit /b 1
  )
)
echo Verificando yt-dlp (download Instagram/TikTok/YouTube)...
where yt-dlp >nul 2>nul
if %errorlevel% neq 0 (
  echo [i] yt-dlp nao encontrado. Para !b funcionar: winget install yt-dlp.yt-dlp
  echo     Depois feche e abra este arquivo de novo.
)
echo [2/2] Iniciando o bot e abrindo o painel do QR Code no navegador...
start "" cmd /c "timeout /t 2 /nobreak >nul & start http://127.0.0.1:3001"
node --env-file-if-exists=.env main.mjs
echo.
pause
