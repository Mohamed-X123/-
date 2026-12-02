@echo off
setlocal
set "SERVER=%~dp0RestaurantPOS_Server.exe"

if not exist "%SERVER%" (
    echo RestaurantPOS_Server.exe was not found beside this launcher.
    pause
    exit /b 1
)

start "RestaurantPOS Server" "%SERVER%" --bind 127.0.0.1 --port 3001 --no-browser
start "" "http://localhost:3001/login.html"
exit /b 0
