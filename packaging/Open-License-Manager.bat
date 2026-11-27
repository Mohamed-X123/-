@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -STA -File "%~dp0License-Manager.ps1"
if errorlevel 1 (
    echo.
    echo Could not open the license manager.
    pause
)
