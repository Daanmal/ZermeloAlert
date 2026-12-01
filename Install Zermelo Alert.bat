@echo off
setlocal
title Zermelo Alert
cd /d "%~dp0"

set "HIDDEN="
if /i "%~1"=="--hidden" set "HIDDEN=1"

rem After the first install, start in the background without a console window.
rem The Desktop shortcut uses Start Zermelo Alert.vbs directly, so it never
rem opens a window at all.
if not defined HIDDEN if exist "node_modules\.zermelo-alert-installed" (
  cscript.exe //nologo //B "%~dp0Start Zermelo Alert.vbs"
  if not errorlevel 1 exit /b 0
)

rem A hidden start keeps its output for troubleshooting.
if not defined HIDDEN goto run
if defined ZERMELO_ALERT_LOG goto run
if not exist "data" mkdir "data"
set "ZERMELO_ALERT_LOG=1"
echo [%date% %time%] Starting Zermelo Alert >"data\launcher.log"
call "%~f0" --hidden >>"data\launcher.log" 2>&1
exit /b

:run
where node >nul 2>nul
if errorlevel 1 goto need_node

node -e "var v=process.versions.node.split('.').map(Number);process.exit((v[0]>20)||(v[0]===20&&v[1]>=11)?0:2)" >nul 2>nul
rem Only exit code 2 means the version is too old. A broken node shim must
rem fall through to the installer, which reports the real problem.
if errorlevel 2 if not errorlevel 3 goto need_node

node "installer\install.mjs" %*
set "STATUS=%ERRORLEVEL%"
if "%STATUS%"=="130" exit /b 0
if "%STATUS%"=="2" goto app_stopped
if not "%STATUS%"=="0" goto install_failed
exit /b 0

:need_node
echo.
echo Zermelo Alert needs Node.js 20.11 or newer.
echo Node.js is missing or too old on this computer.
echo.
for /f "delims=" %%v in ('node --version 2^>nul') do echo Detected: Node.js %%v
echo If "node --version" works in Command Prompt, this window may have an old PATH.
echo Close this window and start the installer again.
echo.
echo   1. This will open the Node.js download page in your browser.
echo   2. Download the LTS Windows Installer and open it.
echo   3. Click Next through the installer, then double-click this file again.
echo.
if not defined HIDDEN start "" "https://nodejs.org/en/download"
echo If the download page did not open, go to https://nodejs.org/en/download
echo.
if defined HIDDEN call :show_log
if not defined HIDDEN pause
exit /b 1

:app_stopped
echo.
echo Zermelo Alert stopped. Open the Zermelo Alert shortcut to start it again.
echo Help: open README.md and read the Troubleshooting section.
echo.
if not defined HIDDEN pause
exit /b 1

:install_failed
echo.
echo The installation did not finish. Read the message above and try again.
echo Help: open README.md and read the Troubleshooting section.
echo.
if defined HIDDEN call :show_log
if not defined HIDDEN pause
exit /b 1

:show_log
if not exist "%~dp0data\launcher.log" exit /b 0
start "" notepad.exe "%~dp0data\launcher.log"
exit /b 0
