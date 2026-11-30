@echo off
REM Nexus7: put the site online from this PC for free (Cloudflare Tunnel, HTTPS). Double-click this file.
REM First time only: install cloudflared  ->  open PowerShell and run:  winget install --id Cloudflare.cloudflared
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get the LTS version from https://nodejs.org and run this again. & pause & exit /b 1)
if not exist node_modules (echo First run: double-click start-windows.bat once to set everything up, then run this again. & pause & exit /b 1)
call npm run online
pause
