@echo off
setlocal
set "ROOT=%~dp0..\.."
set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" set "CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
if not exist "%CSC%" (
  echo [build] csc.exe not found. Install .NET Framework 4.x or build ZForumHost.cs with a compatible C# compiler.
  exit /b 1
)
if not exist "%ROOT%\zforum\bin" mkdir "%ROOT%\zforum\bin"
"%CSC%" /nologo /target:winexe /out:"%ROOT%\zforum\bin\ZForumHost.exe" /r:System.ServiceProcess.dll "%ROOT%\zforum\service\ZForumHost.cs"
if errorlevel 1 (
  echo [build] ZForumHost build failed.
  exit /b 1
)
echo [build] built %ROOT%\zforum\bin\ZForumHost.exe
endlocal