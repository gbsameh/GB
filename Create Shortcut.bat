@echo off
rem Puts a GB icon on the desktop that starts the browser with one double-click.
setlocal
cd /d "%~dp0"

set "TARGET=%~dp0dist\GB-win32-x64\GB.exe"
if not exist "%TARGET%" set "TARGET=%~dp0GB.bat"

powershell -NoProfile -ExecutionPolicy Bypass -Command "$d=[Environment]::GetFolderPath('Desktop'); $s=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $d 'GB.lnk')); $s.TargetPath='%TARGET%'; $s.WorkingDirectory='%~dp0'; $s.IconLocation='%~dp0assets\icon.ico'; $s.Description='GB browser'; $s.Save(); Write-Host ('Shortcut created on your desktop: ' + (Join-Path $d 'GB.lnk'))"
echo.
pause
