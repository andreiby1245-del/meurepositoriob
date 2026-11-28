@echo off
chcp 65001 >nul
title Bmax 2.0 - Modo Console Offline
cd /d "%~dp0"
node main.mjs --console
pause
