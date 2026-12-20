@echo off
cd /d "%~dp0"
if /i "%~1"=="--auto" (
  node check_alerts.ts
  exit /b %errorlevel%
)
powershell -NoProfile -WindowStyle Hidden -Command "Start-Process -FilePath 'node' -ArgumentList 'gui.ts','--open' -WindowStyle Hidden"
