@echo off
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start_mobile_link.ps1"
echo.
echo Press any key to close this window after stopping the mobile link.
pause >nul
