@echo off
setlocal EnableExtensions
chcp 65001 >nul
title Adventure Time Guide
cd /d "%~dp0"

set "PORT=%~1"
if "%PORT%"=="" set "PORT=5173"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [ERROR] Node.js not found. Install it from https://nodejs.org and run this file again.
  echo.
  pause
  exit /b 1
)

if not exist "data\episodes.json" (
  echo Building data...
  node scripts\build-data.mjs
  if errorlevel 1 (
    echo [ERROR] Failed to build data.
    pause
    exit /b 1
  )
)

call :pick_port
set "URL=http://localhost:%PORT%/"

echo.
echo  Adventure Time Guide
echo  Server: %URL%
echo  Stop: Ctrl+C or just close this window.
echo.

start "" /min cmd /c "ping -n 2 127.0.0.1 >nul & start "" %URL%"

node serve.mjs %PORT%
if errorlevel 1 (
  echo.
  echo [ERROR] Server failed to start. See details above.
  pause
)
exit /b 0

:pick_port
set /a TRIES=0
:pick_loop
netstat -an | findstr /R /C:":%PORT% .*LISTENING" >nul 2>nul
if not errorlevel 1 (
  set /a TRIES+=1
  if %TRIES% LSS 10 (
    set /a PORT+=1
    goto pick_loop
  )
)
exit /b 0
