@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在构建并发布到 GitHub Pages...
echo.
node build.mjs deploy %*
echo.
pause
