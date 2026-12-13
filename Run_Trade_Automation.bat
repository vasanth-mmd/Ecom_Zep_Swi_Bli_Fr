@echo off
rem =====================================================================
rem  Run_Trade_Automation.bat - MASTER launcher for Zepto + Swiggy
rem
rem  Double-click            -> runs Zepto, then Swiggy, output on screen
rem  Run_Trade_Automation.bat zepto    -> Zepto only
rem  Run_Trade_Automation.bat swiggy   -> Swiggy only
rem
rem  For Windows Task Scheduler add "auto" (e.g.  auto   or  auto zepto):
rem  no key press at the end, all output goes to
rem  Zep_Automation_Script_File\Direct-Trade-Automation\logs\scheduled_run.log
rem =====================================================================
setlocal
title Trade Automation - Zepto + Swiggy

set "ROOT=%~dp0"
set "ZEPTO_DIR=%ROOT%Zep_Automation_Script_File\Direct-Trade-Automation"
set "SWIGGY_DIR=%ROOT%Swiggy_Automation_Script_File\Swiggy-Trade-Automation"

rem ---- Scheduler mode: hand over to the logging launcher -------------
if /i not "%~1"=="auto" goto :interactive
set "WHICH=%~2"
if "%WHICH%"=="" set "WHICH=both"
call "%ZEPTO_DIR%\scheduled_run.bat" %WHICH%
exit /b %ERRORLEVEL%

:interactive

rem ---- Interactive mode ------------------------------------------------
set "WHICH=%~1"
if "%WHICH%"=="" set "WHICH=both"

rem Microsoft Store Python 3.12 (has Playwright). Falls back to python on PATH.
set "PYTHON=%LOCALAPPDATA%\Microsoft\WindowsApps\python.exe"
if not exist "%PYTHON%" set "PYTHON=python"
set PYTHONIOENCODING=utf-8
set PYTHONUTF8=1

echo =====================================================================
echo              TRADE AUTOMATION - MASTER RUN (%WHICH%)
echo              %DATE% %TIME%
echo =====================================================================
echo.

set RC=0
if /i "%WHICH%"=="swiggy" goto :swiggy
if /i not "%WHICH%"=="zepto" if /i not "%WHICH%"=="both" (
    echo Unknown option "%WHICH%" - use zepto, swiggy or both.
    set RC=2
    goto :end
)

echo [Zepto] Running main.py --force ...
echo ---------------------------------------------------------------------
cd /d "%ZEPTO_DIR%"
"%PYTHON%" -u main.py --force
if errorlevel 1 set RC=1
echo.
echo [Zepto] finished.
echo.
if /i "%WHICH%"=="zepto" goto :end

:swiggy
echo [Swiggy] Running main.py --force ...
echo ---------------------------------------------------------------------
if not exist "%SWIGGY_DIR%\main.py" (
    echo Swiggy folder not found: %SWIGGY_DIR%
    set RC=1
    goto :end
)
cd /d "%SWIGGY_DIR%"
"%PYTHON%" -u main.py --force
if errorlevel 1 set RC=1
echo.
echo [Swiggy] finished.

:end
echo.
echo =====================================================================
if "%RC%"=="0" (echo  All done.) else (echo  Finished with errors - check the output above.)
echo =====================================================================
pause
exit /b %RC%
