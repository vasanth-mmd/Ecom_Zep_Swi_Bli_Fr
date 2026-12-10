@echo off
setlocal

set PYTHON="C:\Users\Vasanth\AppData\Local\Programs\Python\Python313\python.exe"
set PROJECT="C:\Users\Vasanth\Downloads\DTA-live\Direct-Trade-Automation-final\Direct-Trade-Automation"

cd /d %PROJECT%

echo Running Direct-Trade-Automation (manual, --force)...
echo.

%PYTHON% main.py --force

echo.
echo ----------------------------------------
echo Run finished. Press any key to close.
pause >nul