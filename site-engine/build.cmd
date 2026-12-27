@echo off
setlocal
set "ROOT=%~dp0"
if not exist "%ROOT%build" mkdir "%ROOT%build"
fpc -Mdelphi -O2 -Fu"%ROOT%vendor\zcore" -Fu"%ROOT%vendor\zcore\Learn" -FU"%ROOT%build" -o"%ROOT%zsite_engine.exe" "%ROOT%src\zsite_engine.pas"
if errorlevel 1 (
  echo [build] zsite_engine build failed.
  exit /b 1
)
echo [build] built %ROOT%zsite_engine.exe
endlocal