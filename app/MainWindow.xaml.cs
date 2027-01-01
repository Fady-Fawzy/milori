using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace Milori;

public partial class MainWindow : Window
{
    // A PDF in the window, or the library when it has no path. The page itself is made when it is first looked at.
    // Go: the page to show first, and the words that are looked for on it
    sealed class Sheet : IPane
    {
        public string? Path; public TabHead? Head; public WebView2? View { get; set; }
        UIElement? IPane.View => View; public Bridge? Bridge; public string Title => Head?.Title ?? "Library"; public object? Go; public Hand? Now; public bool Shares;
    }

    readonly Start start;
    readonly Memory memory;
    readonly Task<CoreWebView2Environment> engine;
    readonly List<Sheet> sheets = [];
    readonly Stack<string> closed = [];
    readonly Sheet library = new();
    readonly Overlay overlay;
    readonly Presence presence;
    readonly Words words;
    readonly Scholar scholar;
    readonly Backup backup;
    readonly Unsaved unsaved;
    Sheet shown;
    bool leaving, full, quit, begun, taken, starts;

    public MainWindow(Start start, Task<CoreWebView2Environment> engine)
    {
        this.start = start;
        this.engine = engine;
        memory = Memory.Read(start.Data);
        shown = library;
        backup = new(start);
        unsaved = new(start.Data);
        overlay = new(start, engine, () => { if (IsVisible && Leaf(library) is not null) library.Bridge?.Send("shown"); });
        presence = new(start.Hidden);
        words = new(System.IO.Path.Combine(start.Data, "words"));
        scholar = new(start, engine, words, () => { if (IsVisible) library.Bridge?.Send("words", scholar!.State); });
        Look.Use(Look.SystemIsDark(), this);
        InitializeComponent();
        overlay.Made = Guard;
        overlay.Began = () => { memory.Screen = DateTime.Now; memory.Write(); };
        // Only pages that listen: what is asked of one that is still being loaded gets no answer, and waiting for it holds up the copy
        backup.Open = () => sheets.Append(library).Where(s => s.Bridge is { } b && listening.Contains(b) && !Asleep(s)).OrderBy(s => s != shown).Select(s => s.Bridge).Append(overlay.Page);
        if (start.Hidden)
        {
            WindowStartupLocation = WindowStartupLocation.Manual;
            Left = Top = -20000;
            ShowActivated = false;
            ShowInTaskbar = false;
        }
        else if (memory.Place is [var x, var y, var w, var h] && x + w > SystemParameters.VirtualScreenLeft + 80 && x < SystemParameters.VirtualScreenLeft + SystemParameters.VirtualScreenWidth - 80 && y >= SystemParameters.VirtualScreenTop - 10 && y < SystemParameters.VirtualScreenTop + SystemParameters.VirtualScreenHeight - 80)
        {
            WindowStartupLocation = WindowStartupLocation.Manual;
            Left = x;
            Top = y;
            Width = w;
            Height = h;
        }
        if (memory.Large && !start.Hidden)
            WindowState = WindowState.Maximized;
        foreach (string path in memory.Tabs.Where(There))
            Add(path, false);
        Recall();
        Stage.Settled += Remember;
        Aside();
        SizeChanged += (_, _) => Names();
        SourceInitialized += (_, _) => { if (Shy) Aloof(new WindowInteropHelper(this).Handle); Look.Use(Look.Dark, this); HwndSource.FromHwnd(new WindowInteropHelper(this).Handle)!.AddHook(Hook); };
        presence.Asked += () => { piece?.Cancel(); _ = overlay.Toggle(); };
        presence.Opened += () => Receive([]);
        Ways();
        presence.Show(memory.Stay || start.Quiet);
        starts = !start.Hidden && Presence.Starts;
        _ = Prepare();
        // So that the keys are answered at once, for whoever uses them. The page for it takes memory all the time.
        async Task Prepare()
        {
            await Task.Delay(4000);
            while (film is not null)
                await Task.Delay(500);
            if (!leaving && IsVisible && DateTime.Now - memory.Screen < TimeSpan.FromDays(7))
                try
                {
                    await overlay.Ready();
                }
                catch (Exception x) when (x is COMException or InvalidOperationException or System.IO.FileNotFoundException) { }
        }
        Application.Current.SessionEnding += (_, _) => wanted = true;
        ComponentDispatcher.ThreadFilterMessage += Outer;
        IsVisibleChanged += (_, _) => Return();
        Naps();
        Loaded += (_, _) => { begun = true; if (start.Files.Length > 0) Receive(start.Files, false); else Select(shown); };
        StateChanged += (_, _) => Fit();
        LocationChanged += (_, _) => Follow();
        SizeChanged += (_, _) => Follow();
        Deactivated += (_, _) => film?.Stop();
        PreviewKeyDown += (_, e) => Heard(e);
        PreviewKeyUp += (_, _) => held = Key.None;
        DragOver += (_, e) =>
        {
            e.Effects = e.Data.GetDataPresent(DataFormats.FileDrop) ? DragDropEffects.Copy : DragDropEffects.None;
            e.Handled = true;
        };
        Drop += (_, e) => { if (e.Data.GetData(DataFormats.FileDrop) is string[] files) Receive(files); };
    }

    /* Tabs */
    // The whiteboard by itself, without a file. It stands among the paths under a name that no file can have.
    const string Own = "board:";
    static bool IsOwn(string? path) => path?.StartsWith(Own) == true;
    static bool There(string path) => IsOwn(path) || File.Exists(path);
    Sheet Board(string path)
    {
        var s = sheets.Find(s => s.Path == path) ?? Add(path);
        Select(s);
        return s;
    }
    Sheet Add(string path, bool glide = true)
    {
        var s = new Sheet { Path = path, Head = new TabHead(Named(path)) };
        if (!IsOwn(path))
            s.Head.ToolTip = path;
        s.Head.Asked += () => TabMenu(s);
        sheets.Add(s);
        Tabs.Children.Add(s.Head);
        Dragging(s, s.Head);
        s.Head.Closed += () => _ = Close(s);
        s.Head.Dragged += middle =>
        {
            // Held at an end of the bar, the others come along
            if (middle < 24 || middle > Tabs.ActualWidth - 24)
            {
                along += middle < 24 ? -14 : 14;
                Arrange(false, false);
            }
            int to = Math.Clamp((int)((middle + along) / Step), 0, sheets.Count - 1), at = sheets.IndexOf(s);
            if (to != at)
            {
                sheets.RemoveAt(at);
                sheets.Insert(to, s);
                Arrange(true, false);
            }
        };
        s.Head.Dropped += () => { Arrange(true); Remember(); };
        Arrange(glide);
        return s;
    }
    // A tab is never so narrow that its name cannot be read. When they do not all fit, the wheel moves them along the bar, and the one
    // in use is always in sight. `along`: how far they were moved.
    double along;
    double Step => Math.Clamp(Tabs.ActualWidth / Math.Max(1, sheets.Count), Math.Clamp(Tabs.ActualWidth, 40, 120), 224);
    void Arrange(bool glide, bool follow = true)
    {
        double step = Step, room = Tabs.ActualWidth, over = Math.Max(0, sheets.Count * step - room);
        int at = sheets.IndexOf(shown);
        if (follow && at >= 0)
            along = Math.Min(Math.Max(along, (at + 1) * step - room), at * step);
        along = Math.Clamp(along, 0, over);
        for (int i = 0; i < sheets.Count; i++)
            sheets[i].Head!.MoveTo(i * step - along, step - 4, glide);
        // Where there are more of them, the bar fades out
        if (over < 1 || room < 1)
        {
            Tabs.OpacityMask = null;
            return;
        }
        double soft = Math.Min(28, room / 4);
        Color Edge(bool more) => more ? Color.FromArgb(40, 0, 0, 0) : Colors.Black;
        Tabs.OpacityMask = new LinearGradientBrush([new(Edge(along > 1), 0), new(Colors.Black, soft / room), new(Colors.Black, 1 - soft / room), new(Edge(along < over - 1), 1)], new Point(0, 0), new Point(room, 0)) { MappingMode = BrushMappingMode.Absolute };
    }
    void Roll(double by)
    {
        along += by;
        Arrange(true, false);
    }
    void OnStripSized(object sender, SizeChangedEventArgs e) => Arrange(false);
    void OnStripWheel(object sender, MouseWheelEventArgs e)
    {
        Roll(-e.Delta);
        e.Handled = true;
    }

    public bool Works => begun && !engine.IsFaulted;
    public void Receive(string[] files, bool come = true, object? go = null)
    {
        if (leaving)
        {
            if (!files.Contains("--quit") && !files.Contains("--quiet"))
                App.Later(files);
            return;
        }
        if (files.Contains("--quit"))
        {
            Quit();
            return;
        }
        if (files.Contains("--quiet"))
            return;
        origin = null;
        var asks = files.Where(Orders.Contains).ToArray();
        Sheet? last = null;
        foreach (string f in files.Where(f => Pages.Opens(f) && File.Exists(f)).Select(Path.GetFullPath))
            last = sheets.Find(s => string.Equals(s.Path, f, StringComparison.OrdinalIgnoreCase)) ?? Add(f);
        if (asks.Length > 0 && last is null)
        {
            foreach (string word in asks)
                Ask(word);
            return;
        }
        bool away = !IsVisible && come;
        if (last is not null)
            film?.Stop();
        else if (away && files.Length == 0)
            Roll();
        if (away)
            Show();
        if (last is not null)
        {
            last.Go = go;
            Select(last);
            if (go is not null)
                last.Bridge?.Send("go");
        }
        else if (away && begun && shown.View is null)
            Select(shown);
        if (come)
            Front();
        // Dropped or chosen, and of a kind that is not opened here: that is said, or it looks as if nothing had happened
        if (last is null && files.FirstOrDefault(f => !Pages.Opens(f) && File.Exists(f)) is { } strange)
            shown.Bridge?.Send("strange", new { name = System.IO.Path.GetFileName(strange) });
    }
    // Shows it in the pane in use; when another pane has it already, that one is in use from now on.
    async void Select(Sheet s)
    {
        if (s != shown)
            Unfill();
        if (Leaf(s) is null)
            Leaf(shown)!.It = s;
        shown = s;
        var made = s.View is null ? Begin(s) : Task.CompletedTask;
        Apply();
        await made;
        if (shown == s)
        {
            Give(s.View);
            s.Bridge?.Send("shown");
        }
        Spare();
    }
    // The keyboard. A page that was only pressed with the mouse has it without this window knowing, so what it believes is forgotten first.
    void Give(WebView2? v)
    {
        if (v is null || Shy || film is not null)
            return;
        if (v.IsKeyboardFocused)
            Keyboard.ClearFocus();
        v.Focus();
    }
    // A page that has the whole screen gives it back when another is wanted, or there would be no bar with the tabs any more.
    void Unfill()
    {
        if (!full)
            return;
        try
        {
            _ = shown.View?.CoreWebView2?.ExecuteScriptAsync("document.fullscreenElement && document.exitFullscreen()");
        }
        catch (InvalidOperationException) { }
        Full(false);
    }
    // For tests: a window that Windows never brings to the front, or it would take the keyboard from the person who works beside it, and from
    // the other tests. Full screen is only given to a window that has the keyboard, so the one test of that asks for it.
    bool Shy => start.Hidden && Environment.GetEnvironmentVariable("MILORI_KEYBOARD") is null;
    static void Aloof(nint window) => SetWindowLongPtrW(window, -20, GetWindowLongPtrW(window, -20) | 0x0800_0080);
    [LibraryImport("user32.dll")] private static partial nint GetWindowLongPtrW(nint window, int what);
    [LibraryImport("user32.dll")] private static partial nint SetWindowLongPtrW(nint window, int what, nint now);
    // The two that see to the notes of a page: copies of them, and what the database would not take
    void Guard(CoreWebView2 web, Bridge b)
    {
        backup.Attach(web, b);
        unsaved.Attach(b);
        b.On("not-lasting", _ => App.Fault(new InvalidOperationException("The engine does not promise to keep the notes when the disk is nearly full"), "storage"));
    }
    // Has the page put everything on the disk, and says how many changes would be lost if it ended now.
    static async Task<int> Unwritten(Bridge? b, int ms) => b is not null && await b.Ask("leave", ms) is { ValueKind: JsonValueKind.Number } n ? n.GetInt32() : 0;
    const string LoseWhy = "The disk takes nothing at the moment. It may be full. Milori goes on trying for as long as it stays open.";
    bool Lose(int n) => !Question.Ask(IsVisible ? this : null, n == 1 ? "1 change is not saved" : $"{n} changes are not saved", LoseWhy, "Keep it open", "Close and lose them", start.Hidden);
    readonly HashSet<Sheet> closing = [];
    async Task Close(Sheet s)
    {
        if (!sheets.Contains(s) || !closing.Add(s))
            return;
        // Its last line is on the disk before it goes
        if (s.View is { } page)
            Wake(page);
        int lost = await Unwritten(s.Bridge, 2500);
        closing.Remove(s);
        if (lost > 0)
        {
            Select(s);
            if (!Lose(lost))
                return;
        }
        int at = sheets.IndexOf(s);
        if (at < 0)
            return;
        unsaved.Forget(s.Bridge);
        sheets.RemoveAt(at);
        Tabs.Children.Remove(s.Head!);
        closed.Push(s.Path!);
        Arrange(true);
        if (shown == s)
            Unfill();
        if (Many && Leaf(s) is not null)
            Select(Gone(s));
        else if (shown == s)
            Select(sheets.Count == 0 ? library : sheets[Math.Min(at, sheets.Count - 1)]);
        else
            Apply();
        if (s.View is { } v)
        {
            s.View = null;
            s.Bridge = null;
            Stage.Children.Remove(v);
            v.Dispose();
        }
    }
    void Remember()
    {
        if (leaving)
            return;
        memory.Tabs = [.. sheets.Select(s => s.Path!)];
        memory.Shown = shown.Path;
        memory.Split = Many ? tree.Kept(shown, p => ((Sheet)p).Path) : null;
        Used();
        memory.Write();
    }

    /* A page */
    async Task Begin(Sheet s)
    {
        if (Adopt(s))
            return;
        var v = s.View = NewView();
        Stage.Children.Add(v);
        bool Lost() => s.View != v || !Stage.Children.Contains(v);
        try
        {
            await Wire(v);
        }
        catch (Exception) when (Lost()) { return; }
        if (Lost())
            return;
        var web = v.CoreWebView2; // closed while it was being made
        web.DOMContentLoaded += (_, _) => App.Step("page");
        Teach(s, s.Bridge = new Bridge(web, Pages.Origin));
        Guard(web, s.Bridge);
        v.Source = new Uri(Pages.Origin + "index.html" + (s.Path is null ? "" : IsOwn(s.Path) ? "?board" + (s.Path.Length > Own.Length ? "=" + s.Path[Own.Length..] : "") : $"?src={new Uri(s.Path).AbsoluteUri}"));
    }
    static WebView2 NewView() => new() { DefaultBackgroundColor = Look.Desk, AllowExternalDrop = true };
    // What every page in the window has
    async Task Wire(WebView2 v)
    {
        v.IsVisibleChanged += (_, _) => { if (v.IsVisible) Wake(v); };
        var e0 = await engine;
        App.Step("engine");
        await v.EnsureCoreWebView2Async(e0);
        App.Step("view");
        var web = v.CoreWebView2;
        Pages.Prepare(web, start);
        Sheet? Whose() => sheets.Append(library).FirstOrDefault(o => o.View == v);
        web.ContainsFullScreenElementChanged += (_, _) =>
        {
            if (Whose() is not { } s || Leaf(s) is null)
                return;
            if (web.ContainsFullScreenElement)
            {
                shown = s;
                Full(true);
            }
            else if (s == shown)
                Full(false);
        };
        Pages.Mend(web, web.Reload, () => { if (Whose() is { Path: not null } s) Hopeless(s); }, Again);
    }
    void Hopeless(Sheet s)
    {
        string name = s.Title;
        _ = Close(s);
        if (!start.Hidden)
            Dispatcher.BeginInvoke(() => Question.Ask(this, $"“{name}” was closed", "It stopped the reader several times. What you wrote on it is kept.", "OK", null, false));
    }
    // What shows the pages has ended, and all pages with it. Every line was on the disk when it was written, so they are simply made anew.
    bool reviving;
    void Again()
    {
        if (leaving || reviving)
            return;
        reviving = true;
        Dispatcher.BeginInvoke(() =>
        {
            reviving = false;
            if (leaving)
                return;
            if (full)
                Full(false);
            Cool();
            foreach (var s in sheets.Append(library))
                if (s.View is { } v)
                {
                    s.View = null;
                    s.Bridge = null;
                    Stage.Children.Remove(v);
                    v.Dispose();
                }
            if (IsVisible)
                Select(shown);
        });
    }
    void Teach(Sheet s, Bridge b)
    {
        Reader.Teach(b);
        TeachAssistant(s, b);
        TeachSets(b);
        TeachKit(s, b);
        b.On("shelf", async _ =>
        {
            var folders = start.Folders ?? memory.Folders ?? Shelf.Usual();
            var (files, whole) = await Task.Run(() => Shelf.Look([.. folders, overlay.Folder, Brought]));
            if (whole)
                scholar.Feed([.. files.Where(f => !f.Path.StartsWith(overlay.Folder + '\\', StringComparison.OrdinalIgnoreCase))]);
            return new
            {
                folders,
                screens = overlay.Folder,
                files,
                whole
            };
        });
        b.On("words-find", async a =>
        {
            string wanted = a.GetProperty("wanted").GetString()!;
            var r = await Task.Run(() => words.Find(wanted));
            return r is { } f ? new
            {
                f.Books,
                f.Pages,
                scholar.State
            } : null;
        });
        b.On("words-warm", a => { Task.Run(words.Warm); });
        b.On("going", _ => { var go = s.Go; s.Go = null; return Task.FromResult(go); });
        b.On("search-all", a => { library.Go = new { words = a.GetProperty("words").GetString() }; Select(library); library.Bridge?.Send("go"); });
        b.On("here", _ => { origin = null; if (settingsAt is { } at && at != s) { at.Bridge?.Send("tool", new { name = "close" }); settingsAt = null; } Here(s); });
        b.On("open", a =>
        {
            Here(s);
            Receive([.. a.GetProperty("paths").EnumerateArray().Select(p => p.GetString()!)], true, a.TryGetProperty("go", out var go) ? go : null);
        });
        Ways(s, b);
        b.On("own-board", a => { Here(s); Came(Board(Own + (a.TryGetProperty("part", out var part) ? part.GetString() : ""))); });
        b.On("title", a =>
        {
            if (!IsOwn(s.Path))
                return;
            s.Head!.Title = a.GetProperty("name").GetString()!;
            memory.Names[s.Path!] = s.Title;
            if (shown == s)
                Title = $"{s.Title} - Milori";
            memory.Write();
        });
        b.On("seen", _ => { if (Leaf(s) is not null) film?.Ready(); });
        b.On("dropped", _ => { Here(s); Receive(b.Dropped); });
        b.On("pick", _ => { Here(s); OnOpen(this, new()); });
        b.On("key", a =>
        {
            Here(s);
            if (Enum.TryParse<Key>(a.GetProperty("key").GetString(), out var k))
                Press(k, (a.GetProperty("ctrl").GetBoolean() ? ModifierKeys.Control : 0) | (a.GetProperty("shift").GetBoolean() ? ModifierKeys.Shift : 0) | (a.TryGetProperty("alt", out var alt) && alt.GetBoolean() ? ModifierKeys.Alt : 0));
        });
        b.On("look", a =>
        {
            Look.Glass = a.TryGetProperty("glass", out var g) && g.GetBoolean();
            foreach (var round in Pressable)
                round.Tag = new CornerRadius(Look.Glass ? 18 : 8);
            Rounded();
            Look.Use(a.GetProperty("dark").GetBoolean(), this);
            ShadeSites();
            foreach (UIElement e in Stage.Children)
                if (e is WebView2 v)
                    v.DefaultBackgroundColor = Look.Desk;
            Marks();
        });
        b.On("reach", a => Task.FromResult<object?>(Pages.Reach(a.GetProperty("path").GetString()!)));
        b.On("reveal", a => Reveal(a.GetProperty("path").GetString()!));
        if (start.Hidden) // for tests only
        {
            b.On("naps", _ => Task.FromResult<object?>(Napping()));
            b.On("film", a => { if (a.TryGetProperty("skip", out _)) film?.Skip(); return Task.FromResult<object?>(film?.Said ?? filmed); });
            b.On("shot", a => Shot(a.GetProperty("file").GetString()!));
            b.On("quit", _ => Quit());
            b.On("shut", _ => Leave());
            b.On("panes", a => Task.FromResult<object?>(PanesForTest(a)));
            b.On("bar", a => Task.FromResult<object?>(KitForTest(a)));
        }
        b.On("presence", a => Task.FromResult<object?>(Being(a)));
        b.On("maker", a =>
        {
            const string Maker = "Fady Fawzy", Mail = "fady.fawzy2006@gmail.com";
            string version = typeof(MainWindow).Assembly.GetName().Version!.ToString(3);
            if (a.TryGetProperty("write", out _) && !start.Hidden) // the address stands here, and never comes from a page
                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo($"mailto:{Mail}?subject=Milori%20{version}") { UseShellExecute = true });
            return Task.FromResult<object?>(new { name = Maker, mail = Mail, version });
        });
        b.On("remove", async a =>
        {
            string p = a.GetProperty("path").GetString()!;
            if (sheets.Find(o => string.Equals(o.Path, p, StringComparison.OrdinalIgnoreCase)) is { } o)
                await Close(o);
            overlay.Remove(p, start.Hidden);
            return null;
        });
        string coming = $"coming-{Guid.NewGuid():N}.part";
        b.On("write-screen", async _ =>
        {
            if (!start.Hidden)
            {
                WindowState = WindowState.Minimized;
                await Task.Delay(350);
            }
            await overlay.Toggle();
            return null;
        });
        b.On("bring-file", a => Task.FromResult<object?>(Bring(a.GetProperty("name").GetString()!, coming, Convert.FromBase64String(a.GetProperty("part").GetString()!), a.GetProperty("first").GetBoolean(), a.GetProperty("last").GetBoolean())));
        b.On("usual", _ =>
        {
            if (!start.Hidden)
                Usual.Named();
            return Task.FromResult<object?>(new { mine = Usual.Is });
        });
        b.On("become", _ => Usual.Offer());
        b.On("folders", a => { memory.Folders = [.. a.GetProperty("folders").EnumerateArray().Select(p => p.GetString()!)]; memory.Write(); });
        b.On("folder", _ =>
        {
            var d = new Microsoft.Win32.OpenFolderDialog { Title = "Add a folder to the library" };
            return Task.FromResult<object?>(d.ShowDialog(this) == true ? d.FolderName : null);
        });
    }
    // For tests: the title bar as a picture, since nobody sees the window.
    void Shot(string file)
    {
        double k = System.Windows.Media.VisualTreeHelper.GetDpi(this).DpiScaleX;
        var r = new System.Windows.Media.Imaging.RenderTargetBitmap((int)(ActualWidth * k), (int)(ActualHeight * k), 96 * k, 96 * k, System.Windows.Media.PixelFormats.Pbgra32);
        r.Render(Root);
        var p = new System.Windows.Media.Imaging.PngBitmapEncoder();
        p.Frames.Add(System.Windows.Media.Imaging.BitmapFrame.Create(r));
        using var o = File.Create(file);
        p.Save(o);
    }

    /* The window */
    // Keys that were pressed in a page come here too, before the page has them. `There`: in the assistant's page. `Held`: this is the key
    // being held down, which must not open and close something many times a second.
    bool Press(Key k, ModifierKeys m, bool there = false, bool held = false)
    {
        if (!m.HasFlag(ModifierKeys.Control))
            return false;
        bool shift = m.HasFlag(ModifierKeys.Shift);
        int at = sheets.IndexOf(shown);
        if (m.HasFlag(ModifierKeys.Alt))
        {
            if (k is not (Key.Left or Key.Right))
                return false; // on some keyboards Ctrl+Alt writes letters
            Along(k == Key.Left ? -1 : 1);
            return true;
        }
        switch (k)
        {
            case Key.J when !shift:
                if (!held)
                    Assist(!memory.Asking);
                return true;
            case Key.Oem5 or Key.Oem102:
                if (!held)
                    Divide();
                return true;
            case Key.W:
                if (there)
                    Assist(false);
                else if (at >= 0)
                    _ = Close(shown);
                else if (Many)
                    Select(Gone(shown));
                return true;
            case Key.O when !shift:
                if (!held)
                    Dispatcher.BeginInvoke(() => OnOpen(this, new()));
                return true; // not from in here: the pages wait for this to return
            case Key.T when shift:
                Reopen();
                return true;
            case Key.T:
                Select(library);
                return true;
            case Key.Tab:
                int n = sheets.Count + 1, to = (at + 1 + (shift ? n - 1 : 1)) % n;
                Select(to == 0 ? library : sheets[to - 1]);
                return true;
            case Key.D9:
                if (sheets.Count > 0)
                    Select(sheets[^1]);
                return true;
            case >= Key.D1 and < Key.D9:
                if (k - Key.D1 < sheets.Count)
                    Select(sheets[k - Key.D1]);
                return true;
            default:
                return false;
        }
    }
    // The window itself has the keyboard, or one of its buttons, and none of its pages, as after coming back from another program: the page in use gets it, and
    // this key as well, or the person would press it for nothing.
    bool Pass(Key k, ModifierKeys m, bool button)
    {
        if (k is Key.LeftCtrl or Key.RightCtrl or Key.LeftShift or Key.RightShift or Key.LeftAlt or Key.RightAlt or Key.LWin or Key.RWin or Key.Tab || button && k is Key.Space or Key.Return || m.HasFlag(ModifierKeys.Alt) || shown.Bridge is not { } b)
            return false;
        Give(shown.View);
        b.Send("pressed", new { code = Code(k), ctrl = m.HasFlag(ModifierKeys.Control), shift = m.HasFlag(ModifierKeys.Shift) });
        return true;
    }
    // As the pages call it
    static string Code(Key k) => k switch
    {
        >= Key.A and <= Key.Z => $"Key{k}",
        >= Key.D0 and <= Key.D9 => $"Digit{k - Key.D0}",
        >= Key.NumPad0 and <= Key.NumPad9 => $"Numpad{k - Key.NumPad0}",
        Key.Left or Key.Right or Key.Up or Key.Down => $"Arrow{k}",
        Key.Return => "Enter",
        Key.Back => "Backspace",
        Key.Prior => "PageUp",
        Key.Next => "PageDown",
        Key.OemPlus => "Equal",
        Key.OemMinus => "Minus",
        Key.Add => "NumpadAdd",
        Key.Subtract => "NumpadSubtract",
        _ => k.ToString()
    };
    Key held; long heldAt;
    void Heard(KeyEventArgs e)
    {
        if (film is not null)
        {
            film.Skip();
            e.Handled = true;
            return;
        }
        var k = e.Key == Key.System ? e.SystemKey : e.Key;
        bool again = e.IsRepeat || k == held && Environment.TickCount64 - heldAt < 600;
        held = k;
        heldAt = Environment.TickCount64;
        e.Handled = Press(k, Keyboard.Modifiers, e.OriginalSource is Visual from && AskPane.IsAncestorOf(from), again) || e.OriginalSource is MainWindow or Button && Pass(k, Keyboard.Modifiers, e.OriginalSource is Button);
    }
    void Reopen()
    {
        while (closed.TryPop(out string? p))
            if (IsOwn(p))
            {
                Board(p);
                return;
            }
            else if (File.Exists(p))
            {
                Receive([p]);
                return;
            }
    }
    // PDFs that came along with notes from another device, a part at a time. They are real files from then on, in a folder of their own.
    string Brought => System.IO.Path.Combine(start.Data, "Brought in");
    string? Bring(string name, string coming, byte[] part, bool first, bool last)
    {
        Directory.CreateDirectory(Brought);
        string half = System.IO.Path.Combine(Brought, coming);
        using (var f = new FileStream(half, first ? FileMode.Create : FileMode.Append))
            f.Write(part);
        if (!last)
            return null;
        string plain = string.Concat(System.IO.Path.GetFileNameWithoutExtension(name).Split(System.IO.Path.GetInvalidFileNameChars())).Trim(' ', '.');
        if (plain.Length == 0)
            plain = "PDF";
        if (plain.Length > 120)
            plain = plain[..120];
        for (int i = 1; ; i++)
        {
            string to = System.IO.Path.Combine(Brought, i == 1 ? $"{plain}.pdf" : $"{plain} ({i}).pdf");
            if (File.Exists(to))
                continue;
            File.Move(half, to);
            return to;
        }
    }
    void Quit()
    {
        quit = true;
        Leave();
    }
    // Closing is only for the person and for Windows to ask for. A website that closes itself has the control it is shown in close the
    // whole window, and that is not wanted.
    bool wanted; void Leave()
    {
        wanted = true;
        Close();
    }
    // Another program asks by a message that waits in the queue, such as the Task Manager. What is asked for in here never passes through it.
    void Outer(ref MSG m, ref bool handled)
    {
        if (m.message == 0x10 && m.hwnd == new WindowInteropHelper(this).Handle)
            wanted = true;
    }
    // What the settings say of the keys for the screen, and of staying when the window is closed; with values, they are changed first.
    object Being(System.Text.Json.JsonElement a)
    {
        if (a.TryGetProperty("keys", out var k))
        {
            memory.Keys = k.GetString()!;
            Rehold();
        }
        if (a.TryGetProperty("stay", out var s))
            memory.Stay = s.GetBoolean();
        if (a.TryGetProperty("film", out var f))
            memory.Film = f.GetBoolean();
        if (a.TryGetProperty("starts", out var w))
        {
            starts = w.GetBoolean();
            if (starts)
                memory.Stay = true;
        }
        if (!memory.Stay)
            starts = false;
        if (!start.Hidden && starts != Presence.Starts)
            Presence.Start(starts);
        presence.Show(memory.Stay);
        memory.Write();
        return new
        {
            keys = memory.Keys,
            taken,
            stay = memory.Stay,
            starts,
            film = memory.Film
        };
    }
    void OnHome(object sender, RoutedEventArgs e) => Select(library);
    void OnWhite(object sender, RoutedEventArgs e) => Ask("--board");
    IEnumerable<Button> Pressable => [Home, Plus, White, Chat, Beside, AskClose, .. sites.Select(s => s.Button!)];
    static void Lit(Button b, bool on, string off = "Surface")
    {
        b.SetResourceReference(BackgroundProperty, on ? "Raised" : off);
        b.SetResourceReference(ForegroundProperty, on ? "Accent" : "Text");
    }
    // The names, as long as the tabs keep room enough: first the ones that say least go.
    void Names()
    {
        double wide = ActualWidth;
        foreach (var (name, least) in new[] { (PlusName, 1160.0), (HomeName, 1160), (WhiteName, 1040), (BesideName, 880), (ChatName, 880) })
            name.Visibility = wide >= least ? Visibility.Visible : Visibility.Collapsed;
        // In a very narrow window the tabs need the room more: both are in the library and in the menu of a page, too
        Plus.Visibility = White.Visibility = wide >= 600 ? Visibility.Visible : Visibility.Collapsed;
    }
    void OnOpen(object sender, RoutedEventArgs e)
    {
        if (start.Hidden)
            return;
        var d = new Microsoft.Win32.OpenFileDialog { Filter = Pages.Kinds, Multiselect = true, Title = "Open a file" };
        if (d.ShowDialog(this) == true)
            Receive(d.FileNames);
    }
    void OnMinimize(object sender, RoutedEventArgs e) => SystemCommands.MinimizeWindow(this);
    void OnMaximize(object sender, RoutedEventArgs e)
    {
        if (WindowState == WindowState.Maximized)
            SystemCommands.RestoreWindow(this);
        else
            SystemCommands.MaximizeWindow(this);
    }
    void OnClose(object sender, RoutedEventArgs e) => Leave();
    WindowState was; void Full(bool on)
    {
        if (full == on)
            return;
        full = on;
        Bar.Height = new GridLength(on ? 0 : 48);
        if (start.Hidden)
        {
        }
        else if (on)
        {
            was = WindowState;
            WindowStyle = WindowStyle.None;
            if (WindowState == WindowState.Maximized)
                WindowState = WindowState.Normal;
            WindowState = WindowState.Maximized;
        }
        else
        {
            WindowStyle = WindowStyle.SingleBorderWindow;
            WindowState = was;
        }
        Fit();
        Lay();
        Apply();
    }
    // A window at its largest reaches a little over the edges of the screen.
    void Fit()
    {
        double k = System.Windows.Media.VisualTreeHelper.GetDpi(this).DpiScaleX;
        uint dpi = (uint)Math.Round(96 * k);
        Root.Margin = WindowState == WindowState.Maximized && !full ? new((GetSystemMetricsForDpi(32, dpi) + GetSystemMetricsForDpi(92, dpi)) / k) : new(0);
        More.Content = WindowState == WindowState.Maximized ? "\uE923" : "\uE922";
    }

    // Asked for once more while the pages are still being waited for, as when Alt+F4 is held down, it goes on waiting: closed at once,
    // the window would take the pages away in the middle of saving.
    bool ending; protected override async void OnClosing(CancelEventArgs e)
    {
        base.OnClosing(e);
        e.Cancel = true; // the end of the program itself is not held up by this
        bool now = wanted && !ending;
        wanted = false;
        if (!now)
            return;
        ending = true;
        try
        {
            await PutAway();
        }
        finally { ending = false; }
        if (quit && !leaving)
            Leave(); // meanwhile not only the window was to be closed, but the program ended
    }
    async Task PutAway()
    {
        if (begun || shown != library)
            Remember(); // never looked at, it keeps what it remembers
        film?.Stop();
        EndSites();
        if (!start.Hidden && begun)
        {
            memory.Large = (full ? was : WindowState) == WindowState.Maximized;
            var r = RestoreBounds;
            if (!r.IsEmpty)
                memory.Place = [r.X, r.Y, r.Width, r.Height];
            memory.Write();
        }
        Hide();
        Cool();
        foreach (var s in sheets.Append(library))
            if (s.View is { } asleep)
                Wake(asleep);
        var open = sheets.Append(library).Where(s => s.View is not null).Select(s => (View: s.View!, s.Bridge)).ToList();
        leaving = !memory.Stay || quit;
        var over = leaving ? overlay.Leave() : Task.CompletedTask;
        int lost = (await Task.WhenAll(open.Select(o => Unwritten(o.Bridge, 3000)))).Sum();
        await over;
        if (lost > 0 && !Lose(lost))
        {
            leaving = quit = false;
            Receive(App.Back());
            return;
        }
        if (!leaving)
        {
            if (IsVisible)
                return; // it was called back meanwhile
            foreach (var s in sheets.Append(library))
            {
                s.View = null; // the pages are made anew when the window comes back
                s.Bridge = null;
            }
        }
        foreach (var (_, b) in open)
            unsaved.Forget(b);
        await backup.Closing(open.Select(o => o.Bridge).Append(overlay.Page));
        foreach (var (v, _) in open)
        {
            Stage.Children.Remove(v);
            v.Dispose();
        }
        if (!leaving)
            _ = Lighten();
        if (leaving)
        {
            ComponentDispatcher.ThreadFilterMessage -= Outer;
            scholar.Dispose();
            words.Dispose();
            overlay.Dispose();
            presence.Dispose();
            ((App)Application.Current).End();
        }
    }

    // Taken away without being asked. Without its window the program would stay for ever, and answer every new start with nothing.
    protected override void OnClosed(EventArgs e)
    {
        base.OnClosed(e);
        if (leaving)
            return;
        leaving = true;
        ((App)Application.Current).End();
    }

    // The largest-window button is Windows' own as far as Windows knows, so that its layouts show up over it.
    nint Hook(nint window, int message, nint w, nint l, ref bool handled)
    {
        const int Sideways = 0x20E, Command = 0x112, Test = 0x84, Down = 0xA1, Up = 0xA2, Over = 0xA0, Gone = 0x2A2, Largest = 9;
        if (message == Command && (w & 0xfff0) == 0xf060)
            wanted = true; // Alt+F4, the taskbar
        // Two fingers that go sideways over the tabs
        else if (message == Sideways && Tabs.IsMouseOver)
        {
            handled = true;
            Roll((short)(w >> 16 & 0xffff));
        }
        else if (message == Test)
        {
            var p = More.PointFromScreen(new Point((short)(l & 0xffff), (short)(l >> 16 & 0xffff)));
            bool here = !full && More.IsVisible && p.X >= 0 && p.Y >= 0 && p.X < More.ActualWidth && p.Y < More.ActualHeight;
            if (here)
            {
                handled = true;
                return Largest;
            }
        }
        else if (message == Over)
            More.SetResourceReference(BackgroundProperty, w == Largest ? "Hover" : "Surface");
        else if (message == Gone)
            More.SetResourceReference(BackgroundProperty, "Surface");
        else if (message == Down && w == Largest)
            handled = true;
        else if (message == Up && w == Largest)
        {
            handled = true;
            OnMaximize(this, new());
        }
        return 0;
    }
    [LibraryImport("user32.dll")] private static partial int GetSystemMetricsForDpi(int what, uint dpi);
}
