@echo off
title Quicky Backend & Frontend (Auto-Restart)
cd /d "%~dp0"
echo Starting Quicky with automatic crash recovery...
npm run dev
pause
