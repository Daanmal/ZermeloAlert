@echo off
setlocal EnableExtensions
set "HIDDEN="
if /i "%~1"=="/hidden" set "HIDDEN=1"
set "STOP_CODE=0"
title Zermelo Alert setup

rem One-file Windows setup for Zermelo Alert.
rem
rem Download this file, double-click it, and it:
rem   1. downloads the latest app ZIP from GitHub,
rem   2. extracts it to a temporary folder,
rem   3. copies the app to %LOCALAPPDATA%\Programs\ZermeloAlert,
rem   4. runs the app's own installer there.
rem
rem Existing data and node_modules are kept, so running this again updates the
rem app without losing the Zermelo link or the warning history. Node.js must
rem already be installed; the app's installer explains how if it is missing.

set "ZIP_URL=https://github.com/Daanmal/ZermeloAlert/archive/refs/heads/main.zip"
set "INSTALL_DIR=%LOCALAPPDATA%\Programs\ZermeloAlert"
set "TEMP_ROOT=%TEMP%\ZermeloAlert-Setup"
set "ZIP_FILE=%TEMP_ROOT%\ZermeloAlert.zip"
set "EXTRACT_DIR=%TEMP_ROOT%\files"

set "ZA_PORT=3000"
if defined PORT set "ZA_PORT=%PORT%"

echo.
echo Zermelo Alert setup
echo ===================
echo.

if not defined LOCALAPPDATA goto no_localappdata

rem Do not copy new files over a copy that is still running. The app would keep
rem the old code in memory, and a running copy in another folder would answer
rem the health check as well.
set "ZA_HEALTH_URL=http://127.0.0.1:%ZA_PORT%/api/health"
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri $env:ZA_HEALTH_URL -TimeoutSec 2; if ($r.StatusCode -eq 200 -and $r.Content -match 'zermelo-alert') { exit 10 } } catch { }; exit 0"
if "%ERRORLEVEL%"=="10" goto app_running

if exist "%TEMP_ROOT%" rd /s /q "%TEMP_ROOT%" >nul 2>&1
if exist "%TEMP_ROOT%" goto temp_failed
mkdir "%TEMP_ROOT%" >nul 2>&1
if not exist "%TEMP_ROOT%" goto temp_failed

echo Downloading the latest app...
set "ZA_ZIP_URL=%ZIP_URL%"
set "ZA_ZIP_FILE=%ZIP_FILE%"
set "ZA_EXTRACT_DIR=%EXTRACT_DIR%"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference = 'Stop'; [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; $ProgressPreference = 'SilentlyContinue'; Invoke-WebRequest -UseBasicParsing -Uri $env:ZA_ZIP_URL -OutFile $env:ZA_ZIP_FILE; Unblock-File -LiteralPath $env:ZA_ZIP_FILE -ErrorAction SilentlyContinue"
if errorlevel 1 goto download_failed

echo Extracting the app...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'; Expand-Archive -LiteralPath $env:ZA_ZIP_FILE -DestinationPath $env:ZA_EXTRACT_DIR -Force"
if errorlevel 1 goto extract_failed

set "SRC=%EXTRACT_DIR%"
if exist "%SRC%\package.json" goto have_source
set "SRC="
for /d %%D in ("%EXTRACT_DIR%\*") do if not defined SRC set "SRC=%%~fD"
:have_source
if not defined SRC goto extract_failed
if not exist "%SRC%\package.json" goto extract_failed
if not exist "%SRC%\Install Zermelo Alert.bat" goto extract_failed

echo Installing to "%INSTALL_DIR%"...
if not exist "%LOCALAPPDATA%\Programs" mkdir "%LOCALAPPDATA%\Programs" >nul 2>&1
if not exist "%INSTALL_DIR%" mkdir "%INSTALL_DIR%" >nul 2>&1
if not exist "%INSTALL_DIR%" goto install_failed

rem Keep the user's data and the downloaded libraries. Everything else comes
rem from the ZIP, so this is also how an update is applied.
robocopy "%SRC%" "%INSTALL_DIR%" /E /XD data node_modules /XF ZermeloAlert-Setup.bat /R:1 /W:1 /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 goto copy_failed

if not exist "%INSTALL_DIR%\Install Zermelo Alert.bat" goto copy_failed

rd /s /q "%TEMP_ROOT%" >nul 2>&1

rem The dashboard updater passes /hidden so the app comes back in the
rem background, without leaving a console window behind. Every hidden exit
rem closes the whole command process: the updater called this script from a
rem temporary update.cmd, and letting that call return would make it delete
rem itself and cmd.exe report "The batch file cannot be found.".
if defined HIDDEN (
  if exist "%INSTALL_DIR%\Start Zermelo Alert.vbs" (
    start "" "%INSTALL_DIR%\Start Zermelo Alert.vbs"
    set "STOP_CODE=0"
    goto :stop
  )
)

echo.
echo Starting the Zermelo Alert installer...
echo.
cd /d "%INSTALL_DIR%"
call "%INSTALL_DIR%\Install Zermelo Alert.bat"
set "STATUS=%ERRORLEVEL%"
set "STOP_CODE=%STATUS%"
goto :stop

:app_running
echo.
echo Zermelo Alert is already running.
echo Stop it with "Stop app" in the dashboard, then run this setup again.
echo.
pause
set "STOP_CODE=1"
goto :stop

:no_localappdata
echo.
echo Windows did not report the LOCALAPPDATA folder, so the app cannot be installed.
echo Run this setup while signed in to Windows as yourself.
echo.
pause
set "STOP_CODE=1"
goto :stop

:temp_failed
echo.
echo A temporary folder could not be created or emptied:
echo   %TEMP_ROOT%
echo Close any program using it, or empty your temporary files, then try again.
echo.
pause
set "STOP_CODE=1"
goto :stop

:download_failed
if exist "%TEMP_ROOT%" rd /s /q "%TEMP_ROOT%" >nul 2>&1
echo.
echo The app could not be downloaded.
echo Check the internet connection and try again.
echo If a school or company network blocks GitHub, try another network.
echo.
pause
set "STOP_CODE=1"
goto :stop

:extract_failed
if exist "%TEMP_ROOT%" rd /s /q "%TEMP_ROOT%" >nul 2>&1
echo.
echo The downloaded ZIP could not be used. It may be incomplete or damaged.
echo Check the internet connection and run this setup again.
echo.
pause
set "STOP_CODE=1"
goto :stop

:install_failed
if exist "%TEMP_ROOT%" rd /s /q "%TEMP_ROOT%" >nul 2>&1
echo.
echo The app folder could not be created:
echo   %INSTALL_DIR%
echo Check that you can write to that folder, then try again.
echo.
pause
set "STOP_CODE=1"
goto :stop

:copy_failed
if exist "%TEMP_ROOT%" rd /s /q "%TEMP_ROOT%" >nul 2>&1
echo.
echo The app files could not be copied to:
echo   %INSTALL_DIR%
echo Close Zermelo Alert and any program using that folder, then try again.
echo.
pause
set "STOP_CODE=1"
goto :stop

:stop
rem In hidden mode, close the updater's command process instead of returning
rem to its temporary batch file.
if defined HIDDEN exit
exit /b %STOP_CODE%
