@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Install Node.js 22 or newer to run MaxDirect OS.
  pause
  exit /b 1
)
echo Open http://127.0.0.1:8766/ in your browser while this window is running.
node "server/manifest-server.mjs"
pause
