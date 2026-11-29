@echo off
REM Lets phones and tablets on the SAME Wi-Fi open Nexus7 (Windows Firewall rule for the app's port).
REM Only devices on your local network are allowed (remoteip=localsubnet), not the internet.
setlocal
cd /d "%~dp0"
set PORT=3000
for /f "tokens=2 delims==" %%a in ('findstr /b /i "PORT=" .env 2^>NUL') do set PORT=%%a
net session >NUL 2>&1
if %errorlevel% neq 0 (
  echo Asking Windows for permission to add a firewall rule...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
netsh advfirewall firewall delete rule name="Nexus7 Arena (phones on Wi-Fi)" >NUL 2>&1
netsh advfirewall firewall add rule name="Nexus7 Arena (phones on Wi-Fi)" dir=in action=allow protocol=TCP localport=%PORT% remoteip=localsubnet profile=any
if %errorlevel% neq 0 ( echo Could not add the rule. & pause & exit /b 1 )
echo.
echo Done. Phones on the same Wi-Fi can now open Nexus7 on port %PORT%.
echo If it still does not load: make sure the phone is on the same Wi-Fi (not mobile data, not a guest network).
pause
