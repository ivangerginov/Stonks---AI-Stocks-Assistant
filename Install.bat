@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"
title Stonks Installer

echo.
echo  ============================================================
echo    STONKS - Automatic Setup ^& Dependency Installer
echo  ============================================================
echo.
echo  Install folder: "%~dp0"
echo.

:: ------------------------------------------------------------
:: 1. Check / Install Node.js (v22+ required for native .ts)
:: ------------------------------------------------------------
echo [1/5] Checking Node.js runtime...
call :CheckNode
if !NODE_OK! EQU 1 goto :NodeReady

echo.
echo  Node.js v22+ was not found on this PC.
where winget >nul 2>&1
if %errorlevel% NEQ 0 (
    echo  [!] winget is not available on this Windows installation.
    echo      Please install Node.js LTS from https://nodejs.org/ and run Install.bat again.
    start "" "https://nodejs.org/"
    echo.
    pause
    exit /b 1
)

echo  Installing Node.js LTS automatically via winget...
winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
if %errorlevel% NEQ 0 (
    echo.
    echo  [!] Automatic Node.js install failed or was cancelled.
    echo      Please install Node.js LTS from https://nodejs.org/ and run Install.bat again.
    pause
    exit /b 1
)

:: Refresh PATH in the current session from registry + standard install path
for /f "usebackq delims=" %%P in (`powershell -NoProfile -Command "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"`) do set "PATH=%%P"
if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"

call :CheckNode
if !NODE_OK! NEQ 1 (
    echo.
    echo  [!] Node.js was installed, but Windows needs a fresh terminal to detect it.
    echo      Please close this window and double-click Install.bat once more.
    pause
    exit /b 1
)

:NodeReady
echo       OK - Node.js !NODE_VER! detected.
echo.

:: ------------------------------------------------------------
:: 2. Install npm packages (yahoo-finance2 & dependencies)
:: ------------------------------------------------------------
echo [2/5] Installing vendor packages (npm)...
if exist "package-lock.json" (
    call npm ci --no-audit --no-fund
    if !errorlevel! NEQ 0 (
        echo       Falling back to npm install...
        call npm install --no-audit --no-fund
    )
) else (
    call npm install --no-audit --no-fund
)

if %errorlevel% NEQ 0 (
    echo.
    echo  [!] Failed to install npm packages. Check your internet connection and try again.
    pause
    exit /b 1
)

node -e "import('yahoo-finance2').then(() => process.exit(0)).catch((e) => { console.error(e.message); process.exit(1); })"
if %errorlevel% NEQ 0 (
    echo.
    echo  [!] Verification failed: yahoo-finance2 could not be loaded.
    pause
    exit /b 1
)
echo       OK - All packages installed and verified.
echo.

:: ------------------------------------------------------------
:: 3. Initialize local data files (never overwrites existing)
:: ------------------------------------------------------------
echo [3/5] Checking local data files ^& shortcuts...
if not exist "alerts.json" (
    echo []> "alerts.json"
    echo       Created blank alerts.json.
)

if not exist ".git" (
    if not exist ".stonks-version.json" (
        node -e "import('./src/updater.ts').then(m => m.checkForUpdates({ force: true })).catch(() => {})" >nul 2>&1
    )
)

set "APP_DIR=%~dp0"
if "%APP_DIR:~-1%"=="\" set "APP_DIR=%APP_DIR:~0,-1%"

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ws = New-Object -ComObject WScript.Shell; " ^
  "$dir = $env:APP_DIR; " ^
  "$ico = Join-Path $dir 'stonks.ico'; " ^
  "$bat = Join-Path $dir 'Stonks.bat'; " ^
  "foreach ($dest in @((Join-Path $dir 'Stonks.lnk'), (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Stonks.lnk'))) { " ^
  "  $sc = $ws.CreateShortcut($dest); " ^
  "  $sc.TargetPath = $bat; " ^
  "  $sc.WorkingDirectory = $dir; " ^
  "  if (Test-Path $ico) { $sc.IconLocation = $ico }; " ^
  "  $sc.WindowStyle = 7; " ^
  "  $sc.Save(); " ^
  "}"
if %errorlevel% EQU 0 (
    echo       OK - Created Stonks shortcuts ^(folder + Desktop^).
) else (
    echo       Warning - Could not create shortcuts automatically.
)
echo.

:: ------------------------------------------------------------
:: 4. Optional: Configure Discord webhook URL in settings.json
:: ------------------------------------------------------------
echo [4/5] Discord alerts webhook ^(optional^):
set "HAS_WEBHOOK=0"
for /f "delims=" %%H in ('node -e "const fs=require('fs');let v='';try{v=String(JSON.parse(fs.readFileSync('settings.json','utf8'))?.notifications?.discordWebhookUrl||'').trim()}catch{};console.log(v?'1':'0')" 2^>nul') do set "HAS_WEBHOOK=%%H"

set "WEBHOOK_INPUT="
if "!HAS_WEBHOOK!"=="1" (
    echo       A Discord webhook is already saved in settings.json.
    set /p "WEBHOOK_INPUT=      Press Enter to keep it, type CLEAR to remove, or paste a new URL: "
) else (
    echo       Receive S^&P 500, Fear ^& Greed, and price target alerts in Discord.
    set /p "WEBHOOK_INPUT=      Paste Discord webhook URL ^(or press Enter to skip^): "
)

if defined WEBHOOK_INPUT (
    node -e "const fs=require('fs');let cfg={};try{cfg=JSON.parse(fs.readFileSync('settings.json','utf8'))}catch{};cfg.notifications=cfg.notifications||{soundOnScanComplete:true,windowsNotifyOnScanComplete:true};const inp=String(process.env.WEBHOOK_INPUT||'').trim();if(inp.length===0){console.log(cfg.notifications.discordWebhookUrl?'      OK - Keeping existing Discord webhook.':'      Skipped - you can add a Discord webhook anytime in Settings.');process.exit(0);}if(inp.toUpperCase()==='CLEAR'){cfg.notifications.discordWebhookUrl='';console.log('      OK - Cleared Discord webhook.');}else{cfg.notifications.discordWebhookUrl=inp;console.log('      OK - Saved Discord webhook to settings.json.');}fs.writeFileSync('settings.json',JSON.stringify(cfg,null,2)+'\n','utf8');"
) else (
    if "!HAS_WEBHOOK!"=="1" (
        echo       OK - Keeping existing Discord webhook.
    ) else (
        echo       Skipped - you can add a Discord webhook anytime in Settings.
    )
)
echo.

:: ------------------------------------------------------------
:: 5. Optional: Register Windows Task Scheduler background check
:: ------------------------------------------------------------
echo [5/5] Background daily alert check ^(Mon-Fri at 23:15^):
set "SETUP_TASK=Y"
set /p "SETUP_TASK=      Set up automatic background alerts on this PC? [Y/n]: "
if /i "!SETUP_TASK:~0,1!"=="n" goto :SkipTask

schtasks /Create /SC WEEKLY /D MON,TUE,WED,THU,FRI /TN "Stock Alert Bot" /TR "\"%APP_DIR%\Stonks.bat\" --auto" /ST 23:15 /F >nul 2>&1
if %errorlevel% EQU 0 (
    echo       OK - Scheduled task 'Stock Alert Bot' registered ^(Mon-Fri 23:15^).
) else (
    echo       Note - Could not register 'Stock Alert Bot' ^(right-click Install.bat and choose
    echo              'Run as administrator' if you want to update an existing elevated task^).
)
goto :Done

:SkipTask
echo       Skipped scheduled task setup.

:Done
echo.
echo  ============================================================
echo    Installation complete.
echo  ============================================================
echo.
echo  You can launch Stonks anytime using the Desktop shortcut
echo  or by double-clicking Stonks.bat.
echo.
set "LAUNCH_NOW=Y"
set /p "LAUNCH_NOW=  Launch Stonks now? [Y/n]: "
if /i not "!LAUNCH_NOW:~0,1!"=="n" (
    call "%~dp0Stonks.bat"
)
exit /b 0

:: ============================================================
:: Helper: Check Node.js exists and is v22+
:: ============================================================
:CheckNode
set "NODE_OK=0"
set "NODE_VER="
if exist "%ProgramFiles%\nodejs\node.exe" (
    where node >nul 2>&1 || set "PATH=%ProgramFiles%\nodejs;%PATH%"
)
where node >nul 2>&1
if %errorlevel% NEQ 0 exit /b 0
for /f "tokens=1 delims=." %%M in ('node -p "process.versions.node" 2^>nul') do set "NODE_MAJOR=%%M"
for /f "delims=" %%V in ('node -v 2^>nul') do set "NODE_VER=%%V"
if defined NODE_MAJOR (
    if !NODE_MAJOR! GEQ 22 set "NODE_OK=1"
)
exit /b 0
