@echo off
setlocal
set "SERVER=%~dp0RestaurantPOS_Server.exe"
if not exist "%SERVER%" (
    echo RestaurantPOS_Server.exe was not found beside this launcher.
    pause
    exit /b 1
)
start "" "%SERVER%" --bind 0.0.0.0 --port 3001 --no-browser
for /d %%D in ("%~dp0branches\*") do call :start_branch "%%~fD" "%%~nxD"
echo RestaurantPOS and branch instances are starting.
exit /b 0

:start_branch
set "BRANCH_ID=%~2"
set /a "BRANCH_PORT=3100+%~2"
start "" "%SERVER%" --bind 0.0.0.0 --port %BRANCH_PORT% --db-path "%~1\pos_database.db" --branch-id %BRANCH_ID% --no-browser
exit /b
