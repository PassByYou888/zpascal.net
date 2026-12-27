// ZForumHost.exe —— zforum 的 Windows 服务包装器（.NET Framework 4.x，csc 编译）
// 编译（在仓库根目录执行）：C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /target:winexe /out:zforum\ZForumHost.exe /r:System.ServiceProcess.dll zforum\service\ZForumHost.cs
// 安装（示例，需填绝对路径）：sc.exe create ZForum binPath= "<repo>\zforum\ZForumHost.exe" start= auto DisplayName= "Z-Studio Forum (zforum)"
// 作用：以 Windows 服务方式常驻，启动 runtime\node.exe --openssl-legacy-provider server.js，
//       stdout/stderr 追加到 logs\server.log（启动时若 >5MB 轮转到 server.log.1），进程退出后 3 秒自动拉起。
using System;
using System.Diagnostics;
using System.IO;
using System.ServiceProcess;
using System.Text;
using System.Threading;

namespace ZForumHost
{
    public class ZForumService : ServiceBase
    {
        private readonly object _logLock = new object();
        private Process _proc;
        private string _baseDir;
        private string _logFile;
        private volatile bool _stopping = false;

        public ZForumService()
        {
            this.ServiceName = "ZForum";
            this.CanStop = true;
            this.CanShutdown = true;
            this.AutoLog = false;
        }

        private void Log(string line)
        {
            try
            {
                lock (_logLock)
                {
                    string msg = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss ") + line + "\r\n";
                    File.AppendAllText(_logFile, msg, new UTF8Encoding(false));
                }
            }
            catch (Exception)
            {
                // 日志写失败不影响服务
            }
        }

        private void RotateLogIfNeeded()
        {
            try
            {
                FileInfo fi = new FileInfo(_logFile);
                if (fi.Exists && fi.Length > 5 * 1024 * 1024)
                {
                    string old = _logFile + ".1";
                    if (File.Exists(old)) File.Delete(old);
                    File.Move(_logFile, old);
                }
            }
            catch (Exception)
            {
            }
        }

        protected override void OnStart(string[] args)
        {
            _baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string logDir = Path.Combine(_baseDir, "logs");
            Directory.CreateDirectory(logDir);
            _logFile = Path.Combine(logDir, "server.log");
            RotateLogIfNeeded();
            Log("=== ZForum service starting (baseDir=" + _baseDir + ") ===");
            Thread t = new Thread(RunLoop);
            t.IsBackground = true;
            t.Start();
        }

        private void RunLoop()
        {
            string node = Path.Combine(_baseDir, "runtime\\node.exe");
            string script = Path.Combine(_baseDir, "server.js");
            while (!_stopping)
            {
                try
                {
                    if (!File.Exists(node))
                    {
                        Log("node.exe not found: " + node);
                        Thread.Sleep(10000);
                        continue;
                    }
                    ProcessStartInfo psi = new ProcessStartInfo();
                    psi.FileName = node;
                    psi.Arguments = "--openssl-legacy-provider \"" + script + "\"";
                    psi.WorkingDirectory = _baseDir;
                    psi.UseShellExecute = false;
                    psi.CreateNoWindow = true;
                    psi.RedirectStandardOutput = true;
                    psi.RedirectStandardError = true;
                    psi.EnvironmentVariables["ZF_ENV"] = "prod";

                    Process p = new Process();
                    p.StartInfo = psi;
                    p.OutputDataReceived += delegate(object s, DataReceivedEventArgs e)
                    {
                        if (e.Data != null) Log(e.Data);
                    };
                    p.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e)
                    {
                        if (e.Data != null) Log("[stderr] " + e.Data);
                    };
                    _proc = p;
                    p.Start();
                    p.BeginOutputReadLine();
                    p.BeginErrorReadLine();
                    Log("=== node started, pid=" + p.Id + " ===");
                    p.WaitForExit();
                    int code = -1;
                    try { code = p.ExitCode; } catch (Exception) { }
                    Log("=== node exited, code=" + code + " ===");
                }
                catch (Exception ex)
                {
                    Log("spawn error: " + ex.Message);
                }
                if (!_stopping) Thread.Sleep(3000);
            }
        }

        protected override void OnStop()
        {
            _stopping = true;
            Log("=== ZForum service stopping ===");
            try
            {
                if (_proc != null && !_proc.HasExited)
                {
                    _proc.Kill();
                    _proc.WaitForExit(5000);
                }
            }
            catch (Exception ex)
            {
                Log("stop error: " + ex.Message);
            }
        }

        public static void Main(string[] args)
        {
            // 支持控制台调试：ZForumHost.exe --console
            if (args.Length > 0 && args[0] == "--console")
            {
                ZForumService svc = new ZForumService();
                svc._baseDir = AppDomain.CurrentDomain.BaseDirectory;
                string logDir = Path.Combine(svc._baseDir, "logs");
                Directory.CreateDirectory(logDir);
                svc._logFile = Path.Combine(logDir, "server.log");
                svc.RunLoop();
                return;
            }
            ServiceBase.Run(new ZForumService());
        }
    }
}