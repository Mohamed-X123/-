@echo off
cd /d "%~dp0"

REM 1. Start Node.js with Nodemon for live reloading
start "" cmd /k "nodemon server.js"

REM 2. Launch browser in App Window mode with the POS URL
set URL=http://localhost:3001/login.html?build=20261102-routing-save-1

if exist "C:\Program Files\Google\Chrome\Application\chrome.exe" (
    start "" "C:\Program Files\Google\Chrome\Application\chrome.exe" --user-data-dir="%~dp0chrome_profile" --app="%URL%" --start-maximized --no-first-run --disable-default-apps --disable-cache --kiosk-printing
    goto END_SESSION
)

REM 2. Launch browser in App Window mode with the login/home screen URL
set URL=http://localhost:3001/login.html?build=20261102-routing-save-1

if exist "C:\Program Files\Google\Chrome\Application\chrome.exe" (
    start "" /wait "C:\Program Files\Google\Chrome\Application\chrome.exe" --user-data-dir="%~dp0chrome_profile" --app="%URL%" --start-maximized --no-first-run --disable-default-apps --disable-cache --kiosk-printing
    goto END_SESSION
)
if exist "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe" (
    start "" /wait "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe" --user-data-dir="%~dp0chrome_profile" --app="%URL%" --start-maximized --no-first-run --disable-default-apps --disable-cache --kiosk-printing
    goto END_SESSION
)
if exist "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" (
    start "" /wait "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --user-data-dir="%~dp0edge_profile" --app="%URL%" --start-maximized --no-first-run --disable-default-apps --disable-cache --kiosk-printing
    goto END_SESSION
)
if exist "C:\Program Files\Microsoft\Edge\Application\msedge.exe" (
    start "" /wait "C:\Program Files\Microsoft\Edge\Application\msedge.exe" --user-data-dir="%~dp0edge_profile" --app="%URL%" --start-maximized --no-first-run --disable-default-apps --disable-cache --kiosk-printing
    goto END_SESSION
)

:END_SESSION
REM 3. Force kill server and background processes instantly
taskkill /f /im "RestaurantPOS_Server.exe" >NUL 2>&1
taskkill /f /im "chrome.exe" >NUL 2>&1
taskkill /f /im "msedge.exe" >NUL 2>&1
exit /B