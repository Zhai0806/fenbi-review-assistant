@echo off
chcp 65001 >nul
echo ========================================
echo   粉笔复盘助手 - 电脑版启动
echo ========================================
echo.
cd /d "%~dp0"

if not exist "frontend\dist\index.html" (
  echo [1/2] 首次运行：正在构建前端页面...
  cd frontend
  call npm install --no-audit --no-fund
  call npm run build
  cd ..
)

if not exist "desktop\node_modules\electron\dist\electron.exe" (
  echo [2/2] 首次运行：正在安装桌面运行环境（Electron，约 100MB，需联网）...
  cd desktop
  set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
  call npm install --no-audit --no-fund
  cd ..
)

if not exist "desktop\node_modules\electron\dist\electron.exe" (
  echo 桌面运行环境安装失败，请直接使用打包好的 粉笔复盘助手-电脑版-*.exe
  pause
  exit /b 1
)

set ELECTRON_RUN_AS_NODE=
start "" "%~dp0desktop\node_modules\electron\dist\electron.exe" "%~dp0desktop"
exit /b 0
