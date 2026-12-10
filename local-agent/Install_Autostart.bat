@echo off
REM Starts the Local Agent automatically (minimised) every time you log in to Windows.
set "TARGET=%~dp0Start_Agent.bat"
set "LNK=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Trade Automation Agent.lnk"
powershell -NoProfile -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:LNK); $s.TargetPath=$env:TARGET; $s.WorkingDirectory=(Split-Path $env:TARGET); $s.WindowStyle=7; $s.Save()"
if errorlevel 1 (echo Failed to create startup shortcut. & pause & exit /b 1)
echo Done. The agent will start automatically at every Windows login.
echo Shortcut: %LNK%
echo To undo, delete that shortcut.
pause
