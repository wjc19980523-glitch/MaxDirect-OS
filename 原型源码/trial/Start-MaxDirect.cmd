@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Install Node.js 22 or newer to run MaxDirect OS.
  pause
  exit /b 1
)
if not defined MANIFEST_PORT set "MANIFEST_PORT=8766"
echo Open http://127.0.0.1:%MANIFEST_PORT%/ in your browser while this window is running.
if exist "shopify.env" (
  node --env-file="shopify.env" "server/manifest-server.mjs"
) else (
  node "server/manifest-server.mjs"
)
pause
