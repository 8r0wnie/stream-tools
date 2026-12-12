@echo off
rem Double-click to install, update, change settings or uninstall Stream Tools.
start "" powershell.exe -NoProfile -ExecutionPolicy Bypass -STA -WindowStyle Hidden -File "%~dp0files\setup.ps1"
