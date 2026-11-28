@echo off
REM Double-click once: Nexus7 will start by itself every time this PC starts, and restart if it stops.
cd /d "%~dp0"
where node >NUL 2>NUL || (echo Node.js is not installed. Get the LTS version from https://nodejs.org & pause & exit /b 1)
if not exist node_modules call npm install
call npm run autostart:on
echo.
echo To turn it off later: double-click autostart-off-windows.bat
pause
