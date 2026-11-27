@echo off
echo ============================================
echo  Building Restaurant POS C++ Server...
echo ============================================

REM Setup Visual Studio environment
call "C:\Program Files (x86)\Microsoft Visual Studio\18\BuildTools\VC\Auxiliary\Build\vcvars64.bat" >NUL 2>&1

REM Set PATH for cmake
set PATH=%PATH%;C:\Program Files\CMake\bin

cd /d "%~dp0"

REM Configure
echo [1/3] Configuring CMake...
cmake -S . -B build -G "NMake Makefiles" -DCMAKE_BUILD_TYPE=Release 2>&1
if errorlevel 1 (
    echo ERROR: CMake configuration failed!
    pause
    exit /b 1
)

REM Build
echo [2/3] Building...
cmake --build build --config Release 2>&1
if errorlevel 1 (
    echo ERROR: Build failed!
    pause
    exit /b 1
)

REM Copy exe to parent
echo [3/3] Copying executable...
copy /Y "build\RestaurantPOS_Server.exe" "..\RestaurantPOS_Server.exe"

echo.
echo ============================================
echo  BUILD SUCCESSFUL!
echo  Output: e:\restorant1\RestaurantPOS_Server.exe
echo ============================================
pause
