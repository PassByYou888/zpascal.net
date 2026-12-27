@echo off
setlocal
set "ROOT=%~dp0.."
call "%ROOT%\site-engine\build.cmd"
if errorlevel 1 exit /b 1
call "%ROOT%\zforum\service\build.cmd"
if errorlevel 1 exit /b 1
echo [build] all binaries built.
endlocal