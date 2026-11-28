@echo off
chcp 65001 >nul
cd /d "%~dp0"
node build.mjs new %*
echo.
pause
