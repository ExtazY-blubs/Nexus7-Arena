@echo off
REM Nexus7: make this Windows laptop the 24/7 server (run once). Asks for administrator permission.
net session >nul 2>&1 || (powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs" & exit /b)
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get the LTS version from https://nodejs.org first. & pause & exit /b 1)
node scripts\laptop-server.js on
pause
