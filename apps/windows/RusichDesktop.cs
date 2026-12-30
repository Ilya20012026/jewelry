using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class RusichDesktop : Form
{
    private static readonly Uri AppAddress = new Uri("https://ilya20012026.github.io/jewelry/");
    private readonly WebView2 web = new WebView2 { Dock = DockStyle.Fill };
    private readonly NotifyIcon tray;
    private readonly Icon icon;
    private readonly bool smoke;
    private readonly bool localSmoke;
    private bool exiting;
    private string lastChat;
    private DateTime lastAlertUtc;
    private static int smokeExitCode = 1;

    [STAThread]
    private static int Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        bool localSmoke = args.Length == 1 && args[0] == "--smoke-local";
        bool smoke = localSmoke || (args.Length == 1 && args[0] == "--smoke");
        Application.Run(new RusichDesktop(smoke, localSmoke));
        return smoke ? smokeExitCode : 0;
    }

    private RusichDesktop(bool smoke, bool localSmoke)
    {
        this.smoke = smoke;
        this.localSmoke = localSmoke;
        Text = "РУСИЧЪ";
        MinimumSize = new Size(420, 540);
        Size = new Size(1250, 850);
        StartPosition = FormStartPosition.CenterScreen;
        if (smoke)
        {
            ShowInTaskbar = false;
            WindowState = FormWindowState.Minimized;
        }
        icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath) ?? SystemIcons.Application;
        Icon = icon;
        var menu = new ContextMenuStrip();
        menu.Items.Add("Открыть РУСИЧЪ", null, (sender, args) => RestoreWindow());
        menu.Items.Add("Завершить работу", null, (sender, args) => { exiting = true; Close(); });
        tray = new NotifyIcon { Text = "РУСИЧЪ", Icon = icon, ContextMenuStrip = menu, Visible = !smoke };
        tray.DoubleClick += (sender, args) => RestoreWindow();
        tray.BalloonTipClicked += (sender, args) => OpenLastChat();
        Controls.Add(web);
        Shown += InitializeBrowser;
    }

    private async void InitializeBrowser(object sender, EventArgs args)
    {
        try
        {
            string root = smoke ? Path.Combine(Path.GetTempPath(), "RusichDesktopSmoke") :
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "RusichDesktop");
            var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(root, "WebView"));
            await web.EnsureCoreWebView2Async(environment);
            var core = web.CoreWebView2;
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsWebMessageEnabled = true;
            core.Settings.IsStatusBarEnabled = false;
            core.NavigationStarting += (view, navigation) =>
            {
                if (InScope(navigation.Uri)) return;
                navigation.Cancel = true;
                if (!smoke && navigation.IsUserInitiated) LaunchExternal(navigation.Uri);
            };
            core.NewWindowRequested += (view, popup) =>
            {
                popup.Handled = true;
                if (!smoke && popup.IsUserInitiated) LaunchExternal(popup.Uri);
            };
            core.WebMessageReceived += OnWebMessage;
            if (localSmoke)
            {
                core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All,
                    CoreWebView2WebResourceRequestSourceKinds.All);
                core.WebResourceRequested += (view, request) =>
                {
                    bool document = request.Request.Uri == AppAddress.AbsoluteUri;
                    var body = document ? new MemoryStream(System.Text.Encoding.UTF8.GetBytes(
                        "<!doctype html><script>window.chrome.webview.postMessage('chat:local-smoke')</script>")) : null;
                    request.Response = environment.CreateWebResourceResponse(body, document ? 200 : 404,
                        document ? "OK" : "Not Found", "Content-Type: text/html; charset=utf-8");
                };
                var timer = new Timer { Interval = 10000 };
                timer.Tick += (senderTimer, timerArgs) => { exiting = true; Close(); };
                FormClosed += (closedSender, closedArgs) => timer.Dispose();
                timer.Start();
            }
            else if (smoke)
            {
                core.NavigationCompleted += (view, navigation) =>
                {
                    if (navigation.IsSuccess && InScope(core.Source))
                    {
                        smokeExitCode = 0;
                        Console.WriteLine("WebView2 runtime loaded the Rusich origin");
                    }
                    exiting = true;
                    Close();
                };
            }
            core.Navigate(AppAddress.AbsoluteUri);
        }
        catch (Exception error)
        {
            if (smoke)
            {
                Console.Error.WriteLine(error.GetType().Name + ": " + error.Message);
                exiting = true;
                Close();
                return;
            }
            MessageBox.Show(this, "Не удалось запустить РУСИЧЪ. Проверьте, установлен ли Microsoft Edge WebView2 Runtime.",
                "РУСИЧЪ", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    private static bool InScope(string url)
    {
        Uri target;
        return Uri.TryCreate(url, UriKind.Absolute, out target) && target.Scheme == "https" &&
            target.Host == AppAddress.Host && target.Port == AppAddress.Port &&
            target.AbsolutePath.StartsWith(AppAddress.AbsolutePath, StringComparison.Ordinal) &&
            string.IsNullOrEmpty(target.UserInfo);
    }

    private static void LaunchExternal(string url)
    {
        Uri target;
        if (!Uri.TryCreate(url, UriKind.Absolute, out target) || target.Scheme != "https" || !string.IsNullOrEmpty(target.UserInfo)) return;
        try { Process.Start(new ProcessStartInfo(target.AbsoluteUri) { UseShellExecute = true }); }
        catch (Exception) { MessageBox.Show("Не удалось открыть ссылку в браузере.", "РУСИЧЪ"); }
    }

    private void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs message)
    {
        if ((smoke && !localSmoke) || !InScope(message.Source) || !InScope(web.CoreWebView2.Source) ||
            (Visible && WindowState != FormWindowState.Minimized && ActiveForm == this)) return;
        string payload;
        try { payload = message.TryGetWebMessageAsString(); }
        catch (ArgumentException) { return; }
        if (payload == null || payload.Length > 108 || !Regex.IsMatch(payload, @"\Achat:[A-Za-z0-9_:\-]{1,100}\z")) return;
        if (localSmoke)
        {
            smokeExitCode = payload == "chat:local-smoke" ? 0 : 1;
            exiting = true;
            Close();
            return;
        }
        lastChat = payload;
        if (DateTime.UtcNow - lastAlertUtc < TimeSpan.FromSeconds(4)) return;
        lastAlertUtc = DateTime.UtcNow;
        tray.ShowBalloonTip(5000, "РУСИЧЪ", "Новое сообщение в рабочем чате", ToolTipIcon.Info);
    }

    private void OpenLastChat()
    {
        RestoreWindow();
        if (lastChat != null && InScope(web.CoreWebView2.Source)) web.CoreWebView2.PostWebMessageAsString(lastChat);
    }

    private void RestoreWindow()
    {
        Show();
        WindowState = FormWindowState.Normal;
        Activate();
    }

    protected override void OnFormClosing(FormClosingEventArgs args)
    {
        if (!exiting && args.CloseReason == CloseReason.UserClosing)
        {
            args.Cancel = true;
            Hide();
            return;
        }
        tray.Visible = false;
        tray.Dispose();
        icon.Dispose();
        base.OnFormClosing(args);
    }
}
