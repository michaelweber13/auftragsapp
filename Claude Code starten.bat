@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Claude Code - Auftragsapp
rem Claude Code suchen: zuerst im PATH, sonst am Standard-Installationsort
set "CLAUDE_EXE=claude"
where claude >nul 2>nul
if errorlevel 1 set "CLAUDE_EXE=%USERPROFILE%\.local\bin\claude.exe"
if not "%CLAUDE_EXE%"=="claude" if not exist "%CLAUDE_EXE%" (
  echo Claude Code ist auf diesem PC noch nicht installiert.
  echo.
  echo Installieren: PowerShell oeffnen und eingeben:
  echo     irm https://claude.ai/install.ps1 ^| iex
  echo Danach diese Datei nochmals doppelklicken.
  echo.
  cmd /k
  exit /b
)
"%CLAUDE_EXE%"
cmd /k
