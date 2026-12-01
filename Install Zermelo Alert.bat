@echo off
setlocal
title Zermelo Alert
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto need_node

node -e "var v=process.versions.node.split('.').map(Number);process.exit((v[0]>20)||(v[0]===20&&v[1]>=11)?0:2)" >nul 2>nul
if errorlevel 1 goto need_node

node "installer\install.mjs"
if errorlevel 130 exit /b 0
if errorlevel 2 goto app_stopped
if errorlevel 1 goto install_failed
exit /b 0

:need_node
echo.
echo Zermelo Alert needs Node.js 20.11 or newer.
echo Node.js is missing or too old on this computer.
echo.
echo   1. This will open the Node.js download page in your browser.
echo   2. Download the LTS Windows Installer and open it.
echo   3. Click Next through the installer, then double-click this file again.
echo.
start "" "https://nodejs.org/en/download"
echo If the download page did not open, go to https://nodejs.org/en/download
echo.
pause
exit /b 1

:app_stopped
echo.
echo Zermelo Alert stopped. Read the message above, then run the installer again.
echo Help: open README.md and read the Troubleshooting section.
echo.
pause
exit /b 1

:install_failed
echo.
echo The installation did not finish. Read the message above and try again.
echo Help: open README.md and read the Troubleshooting section.
echo.
pause
exit /b 1
