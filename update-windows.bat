@echo off
REM Nexus7: update to the newest version from GitHub. Your bookings, payments, photos and settings stay as they are.
REM A backup is made first. First time only: install Git from https://git-scm.com (default options).
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get the LTS version from https://nodejs.org and run this again. & pause & exit /b 1)
where git >nul 2>nul || (echo Git is not installed. Get it from https://git-scm.com ^(default options^), then run this again. & pause & exit /b 1)
call npm run update
pause
