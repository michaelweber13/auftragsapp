@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Claude Code - Auftragsapp
where claude >nul 2>nul
if errorlevel 1 (
  echo Claude Code ist auf diesem PC noch nicht installiert.
  echo.
  echo Installieren: PowerShell oeffnen und eingeben:
  echo     irm https://claude.ai/install.ps1 ^| iex
  echo Danach diese Datei nochmals doppelklicken.
  echo.
  cmd /k
) else (
  claude
  cmd /k
)
