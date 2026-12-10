@echo off
title Trade Automation Control Hub (Zepto & Swiggy)
setlocal

set PYTHON="C:\Users\Vasanth\AppData\Local\Programs\Python\Python313\python.exe"
if not exist %PYTHON% (
    set PYTHON=py
)

set SCRIPT_DIR=d:\Zep_Swi_Automation_Script_File\Direct-Trade-Automation
cd /d "%SCRIPT_DIR%"

echo =====================================================================
echo           Starting Zepto & Swiggy Trade Automation Hub
echo =====================================================================
echo.
echo Launching Dashboard Web Server at http://127.0.0.1:5000 ...
echo Browser will open automatically.
echo Keep this window open while using the dashboard.
echo Press Ctrl+C in this window anytime to stop the server.
echo.

%PYTHON% dashboard_server.py

pause
