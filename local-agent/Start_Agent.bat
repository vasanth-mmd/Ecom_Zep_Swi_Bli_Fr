@echo off
title Trade Automation Local Agent
cd /d "%~dp0"

set "PY=C:\Users\Vasanth\AppData\Local\Programs\Python\Python313\python.exe"
if not exist "%PY%" set "PY=py"

if not exist agent_config.json (
  echo agent_config.json not found. Copy agent_config.example.json to agent_config.json and fill it in.
  pause
  exit /b 1
)

:loop
"%PY%" agent.py
echo.
echo Agent exited with code %ERRORLEVEL%. Restarting in 15 seconds - close this window to stop it.
timeout /t 15 /nobreak >nul
goto loop
