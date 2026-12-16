@echo off
chcp 65001 >nul
cd /d "%~dp0"

where node >nul 2>nul
if %errorlevel%==0 (
  set "NODE_EXE=node"
) else if exist "C:\Program Files\nodejs\node.exe" (
  set "NODE_EXE=C:\Program Files\nodejs\node.exe"
) else (
  echo Node.js не найден. Установите Node.js v20+ с https://nodejs.org/
  pause
  exit /b 1
)

echo Запуск Twitch Tamagotchi...
"%NODE_EXE%" src\server.js --open
pause
