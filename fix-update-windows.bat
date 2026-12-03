@echo off
REM One-click fix + update: undoes the package-lock.json change that npm makes by itself (it blocked updates before
REM v8.4.1), then installs the newest version. Your bookings, payments, photos, settings and .env are not touched.
cd /d "%~dp0"
where git >NUL 2>NUL || (echo Git is not installed. Get it from https://git-scm.com and run this again. & pause & exit /b 1)
git checkout -- package-lock.json 2>NUL
call npm run update
echo.
echo If Nexus7 was started with start-windows.bat, close that window and start it again now.
pause
