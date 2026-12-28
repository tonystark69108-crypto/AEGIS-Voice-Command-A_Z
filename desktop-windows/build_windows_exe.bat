@echo off
setlocal EnableExtensions
title AEGIS Voice Command - Windows EXE Builder

echo ========================================================
echo   AEGIS Voice Command - Windows .EXE Installer Builder
echo ========================================================
echo.

where node >nul 2>&1
if errorlevel 1 goto err_no_node

where npm >nul 2>&1
if errorlevel 1 goto err_no_npm

set "WORK_DIR=%~dp0"
pushd "%WORK_DIR%"

powershell -NoProfile -Command "$valid = $false; if (Test-Path 'icon.png') { $b = [IO.File]::ReadAllBytes('icon.png'); if ($b.Length -gt 64 -and $b[0] -eq 0x89 -and $b[1] -eq 0x50 -and $b[2] -eq 0x4E -and $b[3] -eq 0x47) { $valid = $true } else { Remove-Item 'icon.png' -Force -ErrorAction SilentlyContinue } }; if (-not $valid -and (Test-Path '%~dp0..\public\pwa-512x512.png')) { Copy-Item '%~dp0..\public\pwa-512x512.png' 'icon.png' -Force; $valid = $true }; if (-not $valid) { try { Add-Type -AssemblyName System.Drawing; $bmp = New-Object System.Drawing.Bitmap(256, 256); $g = [System.Drawing.Graphics]::FromImage($bmp); $g.Clear([System.Drawing.Color]::FromArgb(255, 11, 18, 34)); $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 56, 189, 248), 14); $g.DrawEllipse($pen, 28, 28, 200, 200); $g.Dispose(); $pen.Dispose(); $bmp.Save((Join-Path (Get-Location) 'icon.png'), [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose() } catch { Remove-Item 'icon.png' -Force -ErrorAction SilentlyContinue } }"

if not exist "main.cjs" goto err_no_main

if exist "preload.cjs" goto after_preload
powershell -NoProfile -Command "$pre = @('const { contextBridge, ipcRenderer } = require(''electron'');', 'contextBridge.exposeInMainWorld(''aegisDesktop'', { isElectron: true, platform: process.platform, executeCommand: (cmd) => ipcRenderer.invoke(''aegis:execute-command'', cmd) });') -join \"`r`n\"; [IO.File]::WriteAllText((Join-Path (Get-Location) 'preload.cjs'), $pre, (New-Object Text.UTF8Encoding $false))"
:after_preload

if exist "package.json" goto after_pkg
echo Creating package.json...
powershell -NoProfile -Command "$hasIcon = (Test-Path 'icon.png') -and ((Get-Item 'icon.png').Length -gt 0); $winCfg = @{ target = @(@{ target = 'nsis'; arch = @('x64') }, @{ target = 'portable'; arch = @('x64') }) }; if ($hasIcon) { $winCfg.icon = 'icon.png' }; $pkg = @{ name = 'aegis-voice-command'; productName = 'AEGIS Voice Command'; version = '1.0.0'; description = 'Cross-platform AI voice command and Windows desktop automation assistant.'; main = 'main.cjs'; scripts = @{ start = 'electron .'; 'build-exe' = 'electron-builder --win nsis portable --x64' }; dependencies = @{ ws = '^8.18.0' }; devDependencies = @{ electron = '^35.0.0'; 'electron-builder' = '^25.1.8' }; build = @{ appId = 'com.aegis.voicecommand'; productName = 'AEGIS Voice Command'; forceCodeSigning = $false; npmRebuild = $false; directories = @{ output = 'dist-exe' }; files = @('main.cjs', 'preload.cjs', 'package.json') + $(if (Test-Path 'desktop-ui.html') { @('desktop-ui.html') } else { @() }) + $(if ($hasIcon) { @('icon.png') } else { @() }); win = $winCfg; nsis = @{ oneClick = $false; allowToChangeInstallationDirectory = $true } } }; [IO.File]::WriteAllText((Join-Path (Get-Location) 'package.json'), ($pkg | ConvertTo-Json -Depth 10), (New-Object Text.UTF8Encoding $false))"
:after_pkg

echo.
echo [1/3] Installing Electron and Windows EXE packager...
call npm install --foreground-scripts
if errorlevel 1 goto err_npm

if not exist "node_modules\electron\dist\electron.exe" (
  echo Completing Electron runtime download...
  call node "node_modules\electron\install.js"
)

echo.
echo [2/3] Preparing Windows packaging cache (bypassing macOS symlink errors)...
set "WINCODESIGN_CACHE=%LOCALAPPDATA%\electron-builder\Cache\winCodeSign\winCodeSign-2.6.0"
if exist "%WINCODESIGN_CACHE%\windows-10\x64\signtool.exe" goto after_cache
powershell -NoProfile -Command "$sevenZip = Join-Path (Get-Location) 'node_modules\7zip-bin\win\x64\7za.exe'; if (Test-Path $sevenZip) { $cacheRoot = Join-Path $env:LOCALAPPDATA 'electron-builder\Cache\winCodeSign'; New-Item -ItemType Directory -Force -Path $cacheRoot | Out-Null; Get-ChildItem -Path $cacheRoot -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^\d+$' } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue; $tmpZip = Join-Path $env:TEMP 'winCodeSign-2.6.0.7z'; try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/electron-userland/electron-builder-binaries/releases/download/winCodeSign-2.6.0/winCodeSign-2.6.0.7z' -OutFile $tmpZip; $dest = Join-Path $cacheRoot 'winCodeSign-2.6.0'; New-Item -ItemType Directory -Force -Path $dest | Out-Null; & $sevenZip x -y -bd $tmpZip ('-o' + $dest) '-xr!darwin*' | Out-Null } catch {} finally { Remove-Item $tmpZip -Force -ErrorAction SilentlyContinue } }"
:after_cache

echo.
echo [3/3] Building Windows Setup .exe and Portable .exe...
set "CSC_IDENTITY_AUTO_DISCOVERY=false"
set "WIN_CSC_LINK="
call npm run build-exe
if not errorlevel 1 goto build_ok

echo.
echo [INFO] Retrying build without executable resource signing or custom icon...
if exist "icon.png" del /f /q "icon.png"
powershell -NoProfile -Command "$pkg = Get-Content 'package.json' -Raw | ConvertFrom-Json; $pkg.build.win | Add-Member -NotePropertyName 'signAndEditExecutable' -NotePropertyValue $false -Force; if ($pkg.build.win.PSObject.Properties['icon']) { $pkg.build.win.PSObject.Properties.Remove('icon') }; $pkg.build.files = @($pkg.build.files | Where-Object { $_ -ne 'icon.png' }); [IO.File]::WriteAllText((Join-Path (Get-Location) 'package.json'), ($pkg | ConvertTo-Json -Depth 10), (New-Object Text.UTF8Encoding $false))"
call npm run build-exe -- -c.win.signAndEditExecutable=false
if errorlevel 1 goto err_build

:build_ok
echo.
echo ========================================================
echo   BUILD COMPLETE!
echo   Your .exe files are inside: %WORK_DIR%dist-exe\
echo ========================================================
explorer "%WORK_DIR%dist-exe"
popd
pause
exit /b 0

:err_no_node
echo [ERROR] Node.js is not installed on this PC.
echo Please install Node.js LTS from https://nodejs.org and run this file again.
pause
exit /b 1

:err_no_npm
echo [ERROR] npm was not found in PATH.
pause
exit /b 1

:err_no_main
echo [ERROR] main.cjs not found in %WORK_DIR%.
echo Download the self-contained build_windows_exe.bat from Devices ^& Automation inside the app, or run this from the desktop-windows folder.
popd
pause
exit /b 1

:err_npm
echo [ERROR] npm install failed. Check your internet connection and try again.
popd
pause
exit /b 1

:err_build
echo [ERROR] Build failed. Try right-clicking this .bat file and choosing "Run as administrator", or turn ON Developer Mode in Windows Settings.
popd
pause
exit /b 1
