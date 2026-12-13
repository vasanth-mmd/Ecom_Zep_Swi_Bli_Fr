@echo off
rem =====================================================================
rem  scheduled_run.bat - launcher for Windows Task Scheduler
rem
rem  Usage (the "Add arguments" box in Task Scheduler):
rem     (empty) or zepto   -> Zepto automation only   (main.py --force)
rem     swiggy             -> Swiggy automation only
rem     both               -> Zepto, then Swiggy
rem
rem  Unlike run_both_automations.bat / Launch_Dashboard.bat this file:
rem   - never waits for a key press (no "pause"), so the task can finish
rem   - finds its own folder, so it works wherever the project is copied
rem   - appends all output to logs\scheduled_run.log
rem =====================================================================
setlocal

set "ZEPTO_DIR=%~dp0"
set "SWIGGY_DIR=%~dp0..\..\Swiggy_Automation_Script_File\Swiggy-Trade-Automation"
set "LOG=%~dp0logs\scheduled_run.log"
if not exist "%~dp0logs" mkdir "%~dp0logs"

rem Microsoft Store Python 3.12 (has Playwright). Falls back to python on PATH.
set "PYTHON=%LOCALAPPDATA%\Microsoft\WindowsApps\python.exe"
if not exist "%PYTHON%" set "PYTHON=python"

rem Logs contain characters like the check mark; keep Python from crashing on them.
set PYTHONIOENCODING=utf-8
set PYTHONUTF8=1

set "WHICH=%~1"
if "%WHICH%"=="" set "WHICH=zepto"

echo.>> "%LOG%"
echo ===== %DATE% %TIME%  scheduled run: %WHICH% =====>> "%LOG%"

set RC=0

if /i "%WHICH%"=="zepto" goto :zepto
if /i "%WHICH%"=="both"  goto :zepto
if /i "%WHICH%"=="swiggy" goto :swiggy
echo Unknown argument "%WHICH%" - use zepto, swiggy or both.>> "%LOG%"
exit /b 2

:zepto
echo --- Zepto --->> "%LOG%"
cd /d "%ZEPTO_DIR%"
"%PYTHON%" -u main.py --force >> "%LOG%" 2>&1
if errorlevel 1 set RC=1
echo Zepto finished (exit %ERRORLEVEL%) at %TIME%>> "%LOG%"
if /i not "%WHICH%"=="both" goto :done

:swiggy
echo --- Swiggy --->> "%LOG%"
if not exist "%SWIGGY_DIR%\main.py" (
    echo Swiggy folder not found: %SWIGGY_DIR%>> "%LOG%"
    set RC=1
    goto :done
)
cd /d "%SWIGGY_DIR%"
"%PYTHON%" -u main.py --force >> "%LOG%" 2>&1
if errorlevel 1 set RC=1
echo Swiggy finished (exit %ERRORLEVEL%) at %TIME%>> "%LOG%"

:done
echo ===== done %DATE% %TIME% (exit %RC%) =====>> "%LOG%"
exit /b %RC%
