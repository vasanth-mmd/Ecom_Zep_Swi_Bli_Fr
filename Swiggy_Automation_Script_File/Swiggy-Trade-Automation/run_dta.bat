@echo off
setlocal

set PYTHON="C:\Users\Vasanth\AppData\Local\Programs\Python\Python313\python.exe"
set PROJECT="%~dp0"

cd /d %PROJECT%

echo Running Direct-Trade-Automation (manual, --force)...
echo.

%PYTHON% main.py --force

echo.
echo ----------------------------------------
echo Run finished. Press any key to close.
pause >nul