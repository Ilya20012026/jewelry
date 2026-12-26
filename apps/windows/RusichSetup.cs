using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

internal static class RusichSetup
{
    private static readonly string[] Files = {
        "RusichDesktop.exe", "Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll",
        "WebView2Loader.dll", "WebView2-LICENSE.txt"
    };

    [STAThread]
    private static int Main(string[] args)
    {
        bool smoke = args.Length == 1 && args[0] == "--smoke";
        if (!smoke && MessageBox.Show("Установить РУСИЧЪ для текущего пользователя Windows?", "РУСИЧЪ",
            MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return 0;
        try
        {
            string root = smoke ? Path.Combine(Path.GetTempPath(), "RusichSetupSmoke")
                : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "RusichDesktop", "Programs");
            string version = Assembly.GetExecutingAssembly().ManifestModule.ModuleVersionId.ToString("N");
            string destination = Path.Combine(root, version);
            if (!Directory.Exists(destination))
            {
                string staging = Path.Combine(root, Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(staging);
                foreach (string file in Files)
                {
                    using (var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream(file))
                    using (var target = File.Create(Path.Combine(staging, file)))
                    {
                        if (resource == null) throw new InvalidDataException("Пакет установки повреждён.");
                        resource.CopyTo(target);
                    }
                }
                Directory.Move(staging, destination);
            }
            string launcher = Path.Combine(destination, Files[0]);
            if (smoke)
            {
                using (var process = Process.Start(new ProcessStartInfo(launcher, "--smoke") { WindowStyle = ProcessWindowStyle.Hidden }))
                {
                    if (!process.WaitForExit(30000)) { process.Kill(); return 2; }
                    return process.ExitCode;
                }
            }

            var shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null) throw new InvalidOperationException("Не удалось создать ярлык в меню «Пуск».");
            dynamic shell = Activator.CreateInstance(shellType);
            dynamic shortcut = shell.CreateShortcut(Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.Programs), "РУСИЧЪ.lnk"));
            shortcut.TargetPath = launcher;
            shortcut.WorkingDirectory = destination;
            shortcut.Save();
            Process.Start(launcher);
            return 0;
        }
        catch (Exception error)
        {
            if (!smoke) MessageBox.Show(error.Message, "Не удалось установить РУСИЧЪ",
                MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
