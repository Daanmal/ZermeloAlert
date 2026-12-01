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
if not exist "package.json" goto missing_app
if not exist "installer\install.mjs" goto missing_app
rem Find Node.js. Explorer can keep an old PATH after Node.js is installed
rem or updated, so fall back to the folders the installers use.
set "NODE_EXE="
if exist "%~dp0node\node.exe" set "NODE_EXE=%~dp0node\node.exe"
if not defined NODE_EXE for /f "delims=" %%n in ('where node 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%n"
call :node_works
if not errorlevel 1 goto start_installer

set "STD_NODE="
if exist "%ProgramFiles%\nodejs\node.exe" set "STD_NODE=%ProgramFiles%\nodejs\node.exe"
if not defined STD_NODE if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "STD_NODE=%ProgramFiles(x86)%\nodejs\node.exe"
if not defined STD_NODE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "STD_NODE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined STD_NODE if exist "%LOCALAPPDATA%\Volta\bin\node.exe" set "STD_NODE=%LOCALAPPDATA%\Volta\bin\node.exe"
if not defined STD_NODE if exist "%USERPROFILE%\scoop\shims\node.exe" set "STD_NODE=%USERPROFILE%\scoop\shims\node.exe"
if defined STD_NODE set "NODE_EXE=%STD_NODE%"
call :node_works
if not errorlevel 1 goto start_installer
goto need_node

:start_installer
rem Make node and npm reachable for the installer and for npm's own scripts.
for %%d in ("%NODE_EXE%") do set "PATH=%%~dpd;%PATH%"
"%NODE_EXE%" "installer\install.mjs" %*
set "STATUS=%ERRORLEVEL%"
if "%STATUS%"=="130" exit /b 0
if "%STATUS%"=="2" goto app_stopped
if not "%STATUS%"=="0" goto install_failed
exit /b 0

:node_works
if not defined NODE_EXE exit /b 1
"%NODE_EXE%" -e "var v=process.versions.node.split('.').map(Number);process.exit((v[0]>20)||(v[0]===20&&v[1]>=11)?0:2)" >nul 2>nul
if errorlevel 1 exit /b 1
exit /b 0

:need_node
echo.
echo Zermelo Alert needs Node.js 20.11 or newer.
set "NODE_VERSION="
if defined NODE_EXE for /f "delims=" %%v in ('"%NODE_EXE%" --version 2^>nul') do set "NODE_VERSION=%%v"
if defined NODE_VERSION echo Detected: Node.js %NODE_VERSION% from "%NODE_EXE%"
if not defined NODE_VERSION if defined NODE_EXE echo Node.js was found at "%NODE_EXE%" but it did not report a version.
if not defined NODE_EXE echo Node.js was not found on PATH or in the usual install folders.
if not defined NODE_EXE echo.
if not defined NODE_EXE echo Checked: %ProgramFiles%\nodejs
if not defined NODE_EXE echo Checked: %LOCALAPPDATA%\Programs\nodejs
echo.
if not defined NODE_EXE echo If "node --version" works in Command Prompt, this window has an old PATH.
if not defined NODE_EXE echo Restart your computer, then double-click this installer again.
if defined NODE_EXE echo Update Node.js from the page that opens, then run this installer again.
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

:missing_app
echo.
echo The Zermelo Alert app files are missing from this folder.
echo This usually means the ZIP was not extracted, or only this installer was downloaded.
echo.
echo Download the whole app, extract the ZIP, and run this installer from the extracted folder:
echo https://github.com/Daanmal/ZermeloAlert/archive/refs/heads/main.zip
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
