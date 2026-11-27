@echo off
setlocal

set "POS_URL=http://100.119.191.54:3001/login.html"
set "POS_PROFILE=%LocalAppData%\RestaurantPOSChromeApp"
set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%LocalAppData%\Google\Chrome\Application\chrome.exe"

if not exist "%CHROME%" (
    echo Google Chrome was not found.
    pause
    exit /b 1
)

curl.exe --fail --silent --output NUL "http://100.119.191.54:3001/api/health"
if errorlevel 1 (
    echo RestaurantPOS is not reachable. Check Tailscale and start the RestaurantPOS server.
    pause
    exit /b 1
)

start "" "%CHROME%" --user-data-dir="%POS_PROFILE%" --no-first-run --disable-default-apps --force-device-scale-factor=0.89 --app="%POS_URL%" --start-maximized
exit /b 0
