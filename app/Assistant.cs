using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace Milori;

// An assistant stands beside what is read: its own website, with the person's own account, at one side of the window and never over
// a PDF. It is no tab. The button and Ctrl+J bring it and put it away, and the three names over it change from one to another.
public partial class MainWindow
{
    sealed class Site(string id, string name, string address)
    {
        public readonly string Id = id, Name = name, Address = address;
        public Button? Button;
        public WebView2? View;
        public Uri? Last; public long Since; // when it went out of sight
    }
    readonly Site[] sites = [new("chatgpt", "ChatGPT", "https://chatgpt.com/"), new("claude", "Claude", "https://claude.ai/new"), new("gemini", "Gemini", "https://gemini.google.com/app")];
    Site? Asked => sites.FirstOrDefault(s => s.Id == memory.Assistant);

    /* Its place */
    const double Sash = 7, Slim = 360, Flat = 240; bool Asking => memory.Asking && !full;
    readonly DispatcherTimer sashPace = new() { Interval = TimeSpan.FromMilliseconds(33) }; Point sashAt; bool sashMoved;
    void Aside()
    {
        if (memory.Assistant?.StartsWith("ask:") == true)
            memory.Assistant = memory.Assistant[4..]; // as it was written when it was a tab
        foreach (var s in sites)
        {
            var b = s.Button = new Button { Content = s.Name, Style = (Style)FindResource("Named"), FontSize = 16, Margin = new(0, 0, 6, 0), Padding = new(16, 0, 16, 1) };
            b.Click += (_, _) => { memory.Assistant = s.Id; Assist(true); };
            AskNames.Children.Add(b);
        }
        // The pages are not laid out anew more often than they can follow
        sashPace.Tick += (_, _) =>
        {
            if (sashMoved)
            {
                sashMoved = false;
                Pulled();
            }
            else if (!AskSash.IsMouseCaptured)
                sashPace.Stop();
        };
        AskSash.MouseLeftButtonDown += (_, e) =>
        {
            e.Handled = true;
            if (e.ClickCount == 2)
            {
                memory.AssistantShare = Memory.Half;
                Lay();
                Remember();
                return;
            }
            AskSash.CaptureMouse();
        };
        AskSash.MouseMove += (_, e) => { if (!AskSash.IsMouseCaptured) return; sashAt = e.GetPosition(Room); sashMoved = true; sashPace.Start(); };
        AskSash.MouseLeftButtonUp += (_, _) => AskSash.ReleaseMouseCapture();
        AskSash.LostMouseCapture += (_, _) => { if (sashMoved) { sashMoved = false; Pulled(); } Remember(); };
        Room.SizeChanged += (_, _) => Lay();
        IsVisibleChanged += (_, _) => { if (IsVisible && memory.Asking) _ = Visit(false); };
    }
    void Pulled()
    {
        double all = Under ? Room.ActualHeight : Room.ActualWidth, at = Under ? sashAt.Y : sashAt.X;
        if (all > 0)
            memory.AssistantShare = Math.Clamp(1 - at / all, .2, .8);
        Lay();
    }
    // Where there is no room beside, it stands below, and what is read stays in sight.
    bool Under => Room.ActualWidth < 2 * Slim + Sash;
    void Lay()
    {
        bool on = Asking, under = Under;
        double all = under ? Room.ActualHeight : Room.ActualWidth, least = under ? Flat : Slim;
        var none = new GridLength(0);
        var room = new GridLength(Math.Max(0, Math.Clamp(all * memory.AssistantShare, Math.Min(least, all / 2), Math.Max(all / 2, all - least - Sash))));
        var line = new GridLength(Sash);
        AskColumn.Width = on && !under ? room : none;
        SashColumn.Width = on && !under ? line : none;
        AskRow.Height = on && under ? room : none;
        SashRow.Height = on && under ? line : none;
        Grid.SetColumn(AskPane, under ? 0 : 2);
        Grid.SetRow(AskPane, under ? 2 : 0);
        Grid.SetColumn(AskSash, under ? 0 : 1);
        Grid.SetRow(AskSash, under ? 1 : 0);
        AskSash.Cursor = under ? Cursors.SizeNS : Cursors.SizeWE;
        AskLine.Width = under ? double.NaN : 1;
        AskLine.Height = under ? 1 : double.NaN;
        AskPane.Visibility = AskSash.Visibility = on ? Visibility.Visible : Visibility.Collapsed;
        Lit(Chat, memory.Asking);
        foreach (var s in sites)
            Lit(s.Button!, s == Asked, "Hover");
    }

    /* Bringing it and putting it away */
    void OnChat(object sender, RoutedEventArgs e) => Assist(!memory.Asking);
    void OnChatClose(object sender, RoutedEventArgs e) => Assist(false);
    void Assist(bool on)
    {
        if (on)
            Unfill();
        memory.Asking = on;
        Lay();
        Remember();
        if (on)
            _ = Visit(true);
        else
        {
            CloseSignIns();
            Hidden();
            Give(shown.View);
        }
    }
    void Hidden()
    {
        foreach (var s in sites)
            if (s.View is { } v && (!memory.Asking || s != Asked))
            {
                if (v.Visibility == Visibility.Visible)
                    s.Since = Environment.TickCount64;
                v.Visibility = Visibility.Collapsed;
            }
    }
    async Task Visit(bool focus)
    {
        var s = Asked;
        Hidden();
        AskNone.Visibility = s is null ? Visibility.Visible : Visibility.Collapsed;
        if (s is null)
        {
            AskNone.Text = "Choose ChatGPT, Claude or Gemini above.\n\nIt opens its own website, with your own account. What you write there goes to that company. Milori itself sends nothing.";
            return;
        }
        if (s.View is { } there)
        {
            there.Visibility = Visibility.Visible;
            Wake(there);
        }
        else
        {
            if (!begun || !focus)
                await Task.Delay(900); /* what is read comes first */
            if (s.View is null && Asked == s && memory.Asking && IsVisible && !leaving)
                await Make(s);
        }
        if (focus && Asked == s && Asking)
            Give(s.View);
    }
    // One that nobody has looked at for some minutes has long finished its answer and sleeps. Later its whole browser ends, which is large.
    void Rest(int after)
    {
        foreach (var s in sites)
            if (s.View is { Visibility: not Visibility.Visible } v && Environment.TickCount64 - s.Since > 15 * after)
                End(s);
            else if (s.View is { Visibility: not Visibility.Visible } && Environment.TickCount64 - s.Since > 2 * after)
                try
                {
                    if (s.View.CoreWebView2 is { IsSuspended: false } web)
                        _ = web.TrySuspendAsync();
                }
                catch (Exception x) when (x is COMException or InvalidOperationException) { }
    }
    void EndSites()
    {
        CloseSignIns();
        foreach (var s in sites)
            End(s);
    }
    void End(Site s)
    {
        if (s.View is not { } v)
            return;
        // Back to the same conversation the next time. Only until the program ends; it is written down nowhere.
        try
        {
            if (v.CoreWebView2 is { } web && Uri.TryCreate(web.Source, UriKind.Absolute, out var u) && u.Host == new Uri(s.Address).Host)
                s.Last = u;
        }
        catch (Exception x) when (x is COMException or InvalidOperationException) { }
        s.View = null;
        AskSite.Children.Remove(v);
        v.Dispose();
    }

    // Only a reader page can make these calls. The words stop at the clipboard.
    void TeachAssistant(Sheet s, Bridge b)
    {
        b.On("ask-about", a =>
        {
            var words = a.GetProperty("words").GetString();
            if (string.IsNullOrWhiteSpace(words))
                return;
            if (start.Hidden)
                File.WriteAllText(Environment.GetEnvironmentVariable("MILORI_ASSISTANT_CLIPBOARD") ?? throw new IOException(), words);
            else
                Clipboard.SetText(words);
            Here(s);
            Assist(true);
        });
        if (start.Hidden)
            b.On("assistant-test", a => Task.FromResult<object?>(AssistantForTest(a)));
    }

    /* Its website, in a browser of its own: no reader setup here, even for a window opened by the site */
    Task<CoreWebView2Environment>? assistantEngine;
    readonly Dictionary<Window, Site> signIns = [];
    static Uri? TestAddress => Uri.TryCreate(Environment.GetEnvironmentVariable("MILORI_ASSISTANT"), UriKind.Absolute, out var u) && u is { Scheme: "http", Host: "127.0.0.1", UserInfo: "" } ? u : null;
    async Task Make(Site s)
    {
        var address = start.Hidden ? TestAddress : s.Last ?? new Uri(s.Address);
        if (address is null)
            return;
        var v = s.View = new WebView2 { DefaultBackgroundColor = Look.Desk, AllowExternalDrop = true, ZoomFactor = Math.Clamp(memory.AssistantZoom, .5, 3) };
        AskSite.Children.Add(v);
        bool Lost() => s.View != v || !AskSite.Children.Contains(v);
        try
        {
            assistantEngine ??= CoreWebView2Environment.CreateAsync(null, Path.Combine(start.Data, "Assistant"), new CoreWebView2EnvironmentOptions("--mute-audio"));
            var environment = await assistantEngine;
            if (Lost())
                return;
            await v.EnsureCoreWebView2Async(environment);
            if (Lost())
                return;
            QuietSite(v.CoreWebView2, s, null);
            v.ZoomFactorChanged += (_, _) => { if (v.ZoomFactor is > .3 and < 4) memory.AssistantZoom = v.ZoomFactor; };
            v.Source = address;
        }
        catch (Exception) when (Lost()) { } // put away while it was being made
        catch (Exception x) when (x is COMException or InvalidOperationException or IOException or UnauthorizedAccessException)
        {
            if (assistantEngine?.IsFaulted == true)
                assistantEngine = null;
            s.View = null;
            AskSite.Children.Remove(v);
            v.Dispose();
            AskNone.Text = $"{s.Name} could not be opened. Press its name to try again.";
            AskNone.Visibility = Visibility.Visible;
        }
    }
    static bool Website(string address, out Uri u) => Uri.TryCreate(address, UriKind.Absolute, out u!) && u.Scheme is "http" or "https" && u.UserInfo.Length == 0 && !u.IdnHost.TrimEnd('.').EndsWith(".example", StringComparison.OrdinalIgnoreCase);
    static bool SignIn(Uri u, Site s) => u.Scheme == "https" && u.IsDefaultPort && (u.IdnHost == new Uri(s.Address).IdnHost || u.IdnHost is
        "accounts.google.com" or "login.microsoftonline.com" or "login.live.com" or "appleid.apple.com" or "account.apple.com" or
        "auth.openai.com" or "auth0.openai.com" or "auth.anthropic.com" or "console.anthropic.com");
    static void Browse(Uri u)
    {
        try
        {
            Process.Start(new ProcessStartInfo(u.AbsoluteUri) { UseShellExecute = true });
        }
        catch (Win32Exception) { }
    }
    void QuietSite(CoreWebView2 web, Site s, Window? popup)
    {
        var settings = web.Settings;
        settings.IsWebMessageEnabled = false;
        settings.AreHostObjectsAllowed = false;
        settings.AreDevToolsEnabled = false;
        web.IsMuted = true;
        web.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
        web.LaunchingExternalUriScheme += (_, e) => e.Cancel = true;
        bool signing = false;
        Shade(web);
        web.ProcessFailed += (_, e) =>
        {
            if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
                web.Reload();
            else if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited && popup is null)
                Dispatcher.InvokeAsync(() =>
                {
                    EndSites();
                    AskNone.Text = "The assistant stopped. Press its name to open it again.";
                    AskNone.Visibility = Visibility.Visible;
                });
        };
        // Some websites close themselves, after a sign-in for example. Only that page is made anew (see OnClosing).
        if (popup is null)
            web.WindowCloseRequested += (_, _) => Dispatcher.BeginInvoke(() => { End(s); if (Asking && IsVisible) _ = Visit(true); });
        bool Allowed(string address, out Uri u) => Website(address, out u) && (!start.Hidden || TestAddress is { } test && u.GetLeftPart(UriPartial.Authority) == test.GetLeftPart(UriPartial.Authority));
        web.FrameNavigationStarting += (sender, e) =>
        {
            if (e.Uri is "about:blank" or "about:srcdoc" || e.Uri.StartsWith("blob:") || e.Uri.StartsWith("data:"))
                return;
            if (!Allowed(e.Uri, out _))
                e.Cancel = true;
        };
        web.NavigationStarting += (_, e) =>
        {
            if (e.Uri == "about:blank")
                return;
            if (!Allowed(e.Uri, out var u))
            {
                e.Cancel = true;
                return;
            }
            // Some sign-in windows start blank, then get their address from the opener. Once one is a sign-in it may lead on, to a school's own
            // page for example, and its title always says where it is.
            if (popup is null)
                return;
            if (signing && u.Scheme != "https")
                e.Cancel = true;
            else if (signing || SignIn(u, s))
            {
                signing = true;
                popup.Title = $"Sign in at {u.IdnHost}";
            }
            else
            {
                e.Cancel = true;
                Browse(u);
                Dispatcher.InvokeAsync(popup.Close);
            }
        };
        web.NewWindowRequested += (_, e) =>
        {
            e.Handled = true;
            if (start.Hidden)
                return;
            if (e.Uri is not ("" or "about:blank"))
            {
                if (!Website(e.Uri, out var u))
                    return;
                if (!SignIn(u, s))
                {
                    Browse(u);
                    return;
                }
            }
            OpenSignIn(s, web.Environment, e);
        };
        if (start.Hidden)
        {
            settings.AreDefaultContextMenusEnabled = false;
            settings.AreDefaultScriptDialogsEnabled = false;
            web.DownloadStarting += (_, e) => e.Cancel = true;
        }
    }
    // A site that follows the system's light or dark follows the reader's in here.
    static void Shade(CoreWebView2 web) => web.Profile.PreferredColorScheme = Look.Dark ? CoreWebView2PreferredColorScheme.Dark : CoreWebView2PreferredColorScheme.Light;
    void ShadeSites()
    {
        foreach (var s in sites)
            if (s.View is { } v)
                try
                {
                    v.DefaultBackgroundColor = Look.Desk;
                    if (v.CoreWebView2 is { } web)
                        Shade(web);
                }
                catch (Exception x) when (x is COMException or InvalidOperationException) { }
    }
    async void OpenSignIn(Site s, CoreWebView2Environment environment, CoreWebView2NewWindowRequestedEventArgs e)
    {
        using var hold = e.GetDeferral();
        var view = new WebView2 { AllowExternalDrop = false, DefaultBackgroundColor = Look.Desk };
        var window = new Window { Owner = this, Title = "Sign in", ShowInTaskbar = false, WindowStartupLocation = WindowStartupLocation.CenterOwner, Width = 540, Height = 720, Content = view };
        signIns.Add(window, s);
        window.Closed += (_, _) => { signIns.Remove(window); view.Dispose(); };
        try
        {
            window.Show();
            await view.EnsureCoreWebView2Async(environment);
            if (!signIns.ContainsKey(window))
                return;
            var web = view.CoreWebView2;
            QuietSite(web, s, window);
            web.WindowCloseRequested += (_, _) => Dispatcher.InvokeAsync(window.Close);
            e.NewWindow = web;
        }
        catch (Exception x) when (x is COMException or InvalidOperationException or IOException) { if (signIns.ContainsKey(window)) window.Close(); }
    }
    void CloseSignIns()
    {
        foreach (var window in signIns.Keys.ToArray())
            window.Close();
    }

    // For tests: nobody can press a button on a window that is not seen.
    object AssistantForTest(JsonElement a)
    {
        void Click(Button b) => b.RaiseEvent(new RoutedEventArgs(ButtonBase.ClickEvent));
        if (a.TryGetProperty("press", out _))
            Click(Chat);
        if (a.TryGetProperty("choose", out var name))
            Click(sites.Single(s => s.Name == name.GetString()).Button!);
        if (a.TryGetProperty("close", out _))
            Click(AskClose);
        if (a.TryGetProperty("pull", out var x))
        {
            sashAt = new(x.GetDouble() * Room.ActualWidth, x.GetDouble() * Room.ActualHeight);
            Pulled();
            Remember();
        }
        if (a.TryGetProperty("key", out var key) && Enum.TryParse<Key>(key.GetString(), out var k))
            Press(k, ModifierKeys.Control, there: true);
        if (a.TryGetProperty("wide", out var w))
            Width = w.GetDouble();
        UpdateLayout();
        var web = Asked?.View?.CoreWebView2;
        Rect At(FrameworkElement e) => e.IsVisible ? e.TransformToAncestor(Room).TransformBounds(new(e.RenderSize)) : default;
        Rect left = At(Stage), right = At(AskPane);
        return new
        {
            names = sites.Select(s => s.Name),
            marked = Asked?.Name,
            open = memory.Asking,
            visible = IsVisible,
            seen = AskPane.IsVisible,
            says = AskNone.IsVisible ? AskNone.Text : null,
            awake = sites.Where(s => s.View is not null).Select(s => s.Id),
            tabs = sheets.Select(o => o.Path),
            shown = shown.Path,
            stage = new
            {
                x = left.X,
                y = left.Y,
                w = left.Width,
                h = left.Height
            },
            pane = new
            {
                x = right.X,
                y = right.Y,
                w = right.Width,
                h = right.Height
            },
            title = web?.DocumentTitle,
            muted = web?.IsMuted,
            messages = web?.Settings.IsWebMessageEnabled,
            hosts = web?.Settings.AreHostObjectsAllowed,
        };
    }
}
