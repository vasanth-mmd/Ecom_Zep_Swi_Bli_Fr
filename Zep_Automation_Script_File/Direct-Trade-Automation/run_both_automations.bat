@echo off
title Run Both Automations (Zepto + Swiggy)
setlocal

set PYTHON="C:\Users\Vasanth\AppData\Local\Programs\Python\Python313\python.exe"
if not exist %PYTHON% (
    set PYTHON=py
)

set ZEPTO_DIR="d:\Zep_Swi_Automation_Script_File\Direct-Trade-Automation"
set SWIGGY_DIR="d:\Zep_Swi_Automation_Script_File\Swiggy-Trade-Automation\Direct-Trade-Automation"

echo =====================================================================
echo                TRADE AUTOMATION - 1-CLICK MASTER RUN
echo =====================================================================
echo.

echo [1/2] Running Zepto Direct-Trade-Automation (--force)...
cd /d %ZEPTO_DIR%
%PYTHON% main.py --force
echo.
echo Zepto process finished.
echo ---------------------------------------------------------------------
echo.

echo [2/2] Running Swiggy Trade-Automation (--force)...
cd /d %SWIGGY_DIR%
%PYTHON% main.py --force
echo.
echo Swiggy process finished.
echo.
echo =====================================================================
echo Both Zepto and Swiggy automations have completed!
echo =====================================================================
pause
