@echo off
rem GB launcher. Double-click this file to start the browser.
rem If the packaged build exists it starts that, otherwise it starts the app
rem with the local Electron and installs it first if it is not there yet.
setlocal
cd /d "%~dp0"

if exist "dist\GB-win32-x64\GB.exe" (
  start "" "%~dp0dist\GB-win32-x64\GB.exe"
  exit /b 0
)

if not exist "node_modules\electron\dist\electron.exe" (
  echo Preparing GB for the first time. This needs internet and takes a few minutes...
  call npm install
  if errorlevel 1 (
    echo.
    echo Setup failed. Install Node.js from https://nodejs.org then run this file again.
    pause
    exit /b 1
  )
)

start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0"
exit /b 0
