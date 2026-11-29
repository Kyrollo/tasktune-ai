@echo off
title TaskTune AI Local Launcher
echo ========================================================
echo       TaskTune AI - Multi-Tenant Agentic SaaS Platform
echo ========================================================
echo.
echo [1/4] Checking SQL Server connection...
sqlcmd -S .\SQLEXPRESS -E -C -Q "SELECT name FROM sys.databases WHERE name='TaskTuneAIDatabase'" >nul 2>&1
if %errorlevel% neq 0 (
    echo [WARNING] Could not verify TaskTuneAIDatabase in .\SQLEXPRESS.
) else (
    echo [OK] TaskTuneAIDatabase active on .\SQLEXPRESS.
)

echo.
echo [2/4] Starting 5 Python AI Agents (Ports 8001, 5050, 8003, 8004, 8005)...
start "TaskTune Agents" cmd /k "cd /d %~dp0tasktune-agents && python start_all_agents.py"

echo [3/4] Starting .NET Web API (Port 5000)...
start "TaskTune API (Port 5000)" cmd /k "cd /d %~dp0tasktune-backend\TaskTuneAPI\TaskTune.API && set "DOTNET_ROLL_FORWARD=LatestMajor" && set "DOTNET_ROLL_FORWARD_PRE_RELEASE=1" && set "ASPNETCORE_ENVIRONMENT=Development" && dotnet run --launch-profile "http""

echo [4/4] Starting React UI (Port 5173)...
start "TaskTune UI (Port 5173)" cmd /k "cd /d %~dp0tasktune-frontend && cmd /c npm.cmd run dev -- --host"

timeout /t 5 /nobreak >nul
start http://localhost:5173
echo.
echo ========================================================
echo  TaskTune AI local development services started:
echo    UI Frontend       : http://localhost:5173
echo    Backend API       : http://localhost:5000/api
echo    Agent 1 (Chatbot) : http://localhost:8001/health
echo    Agent 2 (Guidance): http://localhost:5050/health
echo    Agent 3 (Tracking): http://localhost:8003/health
echo    Agent 4 (Report)  : http://localhost:8004/health
echo    Agent 5 (Email)   : http://localhost:8005/health
echo ========================================================
echo.
echo Press any key to stop all TaskTune local servers...
pause >nul
taskkill /fi "WINDOWTITLE eq TaskTune Agents*" /f >nul 2>&1
taskkill /fi "WINDOWTITLE eq TaskTune API*" /f >nul 2>&1
taskkill /fi "WINDOWTITLE eq TaskTune UI*" /f >nul 2>&1
echo Done.
