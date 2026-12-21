@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"
title Stonks Updater

echo.
echo  ============================================================
echo    STONKS - Update to Latest Version
echo  ============================================================
echo.
echo  Your watchlist, settings, and reports will NOT be deleted.
echo.

where node >nul 2>&1
if %errorlevel% NEQ 0 (
    echo  [!] Node.js was not found on PATH.
    echo      Please run Install.bat or install Node.js 22+ first.
    echo.
    pause
    exit /b 1
)

node update_cli.ts %*
if %errorlevel% NEQ 0 (
    echo.
    pause
    exit /b 1
)

echo.
set "LAUNCH_NOW=Y"
set /p "LAUNCH_NOW=  Launch Stonks now? [Y/n]: "
if /i not "!LAUNCH_NOW:~0,1!"=="n" (
    call "%~dp0Stonks.bat"
)
exit /b 0
