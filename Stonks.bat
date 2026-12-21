@echo off
cd /d "%~dp0"
where node >nul 2>&1
if %errorlevel% NEQ 0 (
  echo Node.js was not found on PATH. Please run Install.bat or install Node.js 22+.
  pause
  exit /b 1
)
if /i "%~1"=="--auto" (
  node check_alerts.ts
  exit /b %errorlevel%
)
powershell -NoProfile -WindowStyle Hidden -Command "Start-Process -FilePath 'node' -ArgumentList 'gui.ts','--open' -WindowStyle Hidden -RedirectStandardError 'stonks.log'"
