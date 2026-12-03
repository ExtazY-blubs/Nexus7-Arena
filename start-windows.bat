@echo off
REM Nexus7 one-click start for Windows. Double-click this file.
REM First run: installs packages, creates .env with a random secret, sets up the database.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get the LTS version from https://nodejs.org and run this again. & pause & exit /b 1)
if not exist node_modules (
  echo Installing packages ^(first run only^)...
  call npm install || (echo npm install failed. & pause & exit /b 1)
)
if not exist .env (
  echo Creating .env ...
  copy .env.example .env >nul
  for /f %%s in ('node -e "process.stdout.write(require('crypto').randomBytes(48).toString('hex'))"') do powershell -NoProfile -Command "(Get-Content .env) -replace '^SESSION_SECRET=.*','SESSION_SECRET=%%s' | Set-Content .env"
)
call npm run migrate || (pause & exit /b 1)
node -e "const D=require('better-sqlite3');const d=new D('data/nexus7.db');process.exit(d.prepare('select count(*) c from staff').get().c?0:1)" || (
  echo.
  echo No staff account yet. Create the first Super Admin now:
  call npm run create-admin
)
start "" http://localhost:3000
echo Starting Nexus7. Keep this window open. Press Ctrl+C (then Y) to stop.
REM v8.4.1: run under a restart loop so the hourly automatic update can install a new version and restart the site.
set NX7_SUPERVISED=1
:loop
node server.js
echo Nexus7 stopped. Restarting in 5 seconds (an update restarts it this way). Close this window to stop.
timeout /t 5 /nobreak >nul
goto loop
