using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

namespace Milori;

// The film with which the window opens; what it shows is in Film.cs. While the application starts, the thread of the window is busy, and a
// film on it would stand still again and again. So it has a thread and a window of its own, exactly over this one, and what is behind it
// loads and draws itself meanwhile. It lasts no longer when that is slow or quick; a click or any key ends it at once.
sealed partial class Intro
{
    [StructLayout(LayoutKind.Sequential)] public struct Edges { public int Left, Top, Right, Bottom; }
    const int Popup = unchecked((int)0x8000_0000), Topmost = 0x8, Tool = 0x80, Aloof = 0x0800_0000; // a tool window, or the pages behind it would believe that nobody sees them
    const double Pace = 1.6, Rest = .4; // the film is shown slower than it is written, and its last picture stands still for a moment
    const double Still = Film.Hold * Pace + Rest;
    const double Latest = 5; // seconds after which it opens, whatever is behind it
    readonly nint under;
    readonly bool alone; // a test: nobody sees the window, and it is never in front
    readonly Action over;
    readonly Lock latch = new();
    readonly Stopwatch clock = new();
    readonly List<double> frames = [];
    Scene? scene;
    HwndSource? window;
    Dispatcher? thread;
    (int X, int Y, int W, int H, int Round) place;
    double? opened;
    double now, seen, asked, speed = 1, told = -1;
    Task<BitmapSource?>? behind;
    TimeSpan last = TimeSpan.MinValue;
    volatile bool ready, skipped, ended;
    bool placed, gone;

    public Intro(nint under, bool alone, Action over)
    {
        (this.under, this.alone, this.over) = (under, alone, over);
        var t = new Thread(Play) { IsBackground = true, Name = "film", Priority = ThreadPriority.AboveNormal };
        t.SetApartmentState(ApartmentState.STA);
        t.Start();
    }
    public void Ready() => ready = true;
    public void Skip() => skipped = true;
    // Gone at once: the window is closed, or another program is in front of it
    public void Stop()
    {
        ended = true;
        lock (latch)
            thread?.BeginInvoke(End, DispatcherPriority.Send);
    }
    public void At(int x, int y, int w, int h, int round)
    {
        lock (latch)
        {
            place = (x, y, w, h, round);
            thread?.BeginInvoke(Put, DispatcherPriority.Send);
        }
    }
    // For tests: when what was behind it was ready, when the black began to open and was gone, and how evenly it ran
    public object Said
    {
        get
        {
            double[] at;
            lock (frames)
                at = [.. frames];
            return new { on = !ended, ready, trouble = Trouble, tries = Tries, opened, skipped, frames = at.Length, longest = at.Zip(at.Skip(1), (a, b) => b - a).DefaultIfEmpty(0).Max(), late = at.Zip(at.Skip(1)).Where(p => p.Second - p.First > .03).Select(p => new[] { Math.Round(p.First, 3), Math.Round(p.Second - p.First, 3) }), last = at.LastOrDefault() };
        }
    }

    // Whatever may go wrong with the film, it is only the film: it is gone, and the window is there
    void Play()
    {
        // What loads behind it are programs of their own. While the film is seen it goes before them, or it would stutter.
        using var self = Process.GetCurrentProcess();
        try
        {
            self.PriorityClass = ProcessPriorityClass.AboveNormal;
            Run();
        }
        catch (Exception x)
        {
            Trouble = x.ToString();
            try
            {
                End();
            }
            catch (Exception) when (!ended) { }
        }
        try
        {
            self.PriorityClass = ProcessPriorityClass.Normal;
        }
        catch (Exception x) when (x is System.ComponentModel.Win32Exception or InvalidOperationException) { }
        if (!known)
            over();
    }
    public string? Trouble { get; private set; }
    bool known;
    void Run()
    {
        window = new HwndSource(new HwndSourceParameters("Milori: opening") { WindowStyle = Popup, ExtendedWindowStyle = Topmost | Tool | Aloof, PositionX = -20000, PositionY = -20000, Width = 800, Height = 600 });
        window.CompositionTarget!.BackgroundColor = Colors.Black;
        window.AddHook(Hook);
        window.RootVisual = scene = new();
        lock (latch)
        {
            thread = Dispatcher.CurrentDispatcher;
            if (place.W > 0)
                Put();
        }
        if (ended)
        {
            End();
            return;
        }
        // All that it needs is made ready before anything of it is seen
        for (double t = 0; t < Film.Hold; t += .2)
            using (var g = new DrawingVisual().RenderOpen())
                Film.Draw(g, new(800, 600), t, 0, 0);
        CompositionTarget.Rendering += Frame;
        Dispatcher.Run();
    }
    void Put()
    {
        if (window is null or { IsDisposed: true })
            return;
        int round = place.Round > 0 ? 2 : 1;
        DwmSetWindowAttribute(window.Handle, 33, ref round, 4);
        SetWindowPos(window.Handle, -1, place.X, place.Y, place.W, place.H, 0x0010 | (placed ? 0 : 0x0040u)); // it never takes the keyboard
        placed = true;
    }
    void Frame(object? sender, EventArgs e)
    {
        if (!placed || window is null or { IsDisposed: true } || e is RenderingEventArgs tick && tick.RenderingTime == last)
            return;
        last = ((RenderingEventArgs)e).RenderingTime;
        // Where the computer is late with a frame, the film waits for it: it goes slower for a moment, and nothing of it is left out
        double was = seen;
        seen = clock.Elapsed.TotalSeconds;
        clock.Start();
        now += Math.Min(seen - was, 1 / 24.0);
        if (alone)
            lock (frames)
                frames.Add(seen);
        if (now - told > .25)
        {
            told = now;
            if (!alone && now > .5 && GetForegroundWindow() != under)
            {
                End();
                return;
            }
            // Brought to a screen with other dots, Windows may have given it another size
            if (GetWindowRect(window.Handle, out var r) && (r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top) != (place.X, place.Y, place.W, place.H))
                Put();
        }
        // A picture of what is behind is taken as late as can be, and not on this thread
        if (behind is null && (skipped || now >= Still - .13 && (ready || now >= Latest)))
        {
            asked = now;
            var at = place;
            behind = Task.Run(() => Behind(at.X, at.Y, at.W, at.H));
        }
        if (opened is null && behind is { IsCompleted: true } && (skipped || now >= Still))
        {
            if (behind.Result is null)
            {
                End();
                return;
            }
            opened = now;
            speed = now < Still ? 1.8 * Pace : 1; // ended by the person, it is gone in a moment
        }
        else if (opened is null && behind is not null && now - asked > 2)
        {
            End(); // the window does not let itself be pictured
            return;
        }
        if (gone)
        {
            End(); // all of the picture was seen, and what is behind it looks the same
            return;
        }
        double open = opened is { } began ? Film.Opening(Math.Min(1, (now - began) * speed / (Film.Doors * Pace))) : 0;
        gone = open >= 1;
        var to = window.CompositionTarget!.TransformToDevice;
        double until = opened ?? now, w = place.W / to.M11, h = place.H / to.M22;
        using var g = scene!.Open();
        if (open > 0)
        {
            // The black opens along the middle, and what is behind it is there
            double half = w / 2, left = half * (1 - open);
            g.DrawImage(behind!.Result, new(0, 0, w, h));
            g.PushClip(new GeometryGroup { Children = { new RectangleGeometry(new(0, 0, left, h)), new RectangleGeometry(new(w - left, 0, left, h)) } });
        }
        Film.Draw(g, new(w, h), Math.Min(until / Pace, Film.Hold), Math.Max(0, until - Film.Hold * Pace), open);
        if (open > 0)
            g.Pop();
    }
    int Tries;
    static bool Shows(nint dc, int h)
    {
        int first = GetPixel(dc, 60, 3), seen = 0;
        for (int y = 14; y < Math.Min(h, 48); y += 2)
            for (int x = 14; x < 110; x++)
                if (Far(GetPixel(dc, x, y), first) && ++seen > 12)
                    return true;
        return false;
        static bool Far(int a, int b) => Math.Abs((a & 255) - (b & 255)) + Math.Abs((a >> 8 & 255) - (b >> 8 & 255)) > 90;
    }
    // The window under the film as Windows has it, with the pages in it
    BitmapSource? Behind(int x, int y, int w, int h)
    {
        nint screen = GetDC(0), into = CreateCompatibleDC(screen), whole = 0, was = 0;
        try
        {
            if (!GetWindowRect(under, out var r) || (whole = CreateCompatibleBitmap(screen, r.Right - r.Left, r.Bottom - r.Top)) == 0)
                return null;
            was = SelectObject(into, whole);
            // The first time Windows leaves out what WPF has drawn, which is the bar with the tabs, and after a cold start it is late itself.
            // So it is asked until the first button in that bar can be seen.
            var time = Stopwatch.StartNew();
            for (int tries = 1; ; tries++)
            {
                if (ended || !PrintWindow(under, into, 2))
                    return null;
                if (tries > 1 && Shows(into, r.Bottom - r.Top) || time.ElapsedMilliseconds > 1500)
                    break;
                Thread.Sleep(40);
            }
            Tries = (int)time.ElapsedMilliseconds;
            SelectObject(into, was);
            int left = Math.Clamp(x - r.Left, 0, r.Right - r.Left - 1), top = Math.Clamp(y - r.Top, 0, r.Bottom - r.Top - 1); // the edges of a maximized window are off the screen
            var b = Imaging.CreateBitmapSourceFromHBitmap(whole, 0, new(left, top, Math.Min(w, r.Right - r.Left - left), Math.Min(h, r.Bottom - r.Top - top)), BitmapSizeOptions.FromEmptyOptions());
            b.Freeze();
            return b;
        }
        catch (Exception x2) when (x2 is ExternalException or ArgumentException or OutOfMemoryException) { return null; }
        finally
        {
            if (whole != 0)
                DeleteObject(whole);
            DeleteDC(into);
            ReleaseDC(0, screen);
        }
    }
    void End()
    {
        if (window is null or { IsDisposed: true })
            return;
        CompositionTarget.Rendering -= Frame;
        ended = true;
        window.Dispose();
        known = true;
        over();
        Dispatcher.CurrentDispatcher.BeginInvokeShutdown(DispatcherPriority.Normal);
    }
    nint Hook(nint h, int message, nint w, nint l, ref bool handled)
    {
        const int Activate = 0x21, Left = 0x201, Right = 0x204, Middle = 0x207, Pointer = 0x246;
        if (message == Activate)
        {
            handled = true;
            return 3; // MA_NOACTIVATE
        }
        if (message is Left or Right or Middle or Pointer)
            Skip();
        return 0;
    }

    sealed class Scene : FrameworkElement
    {
        readonly DrawingVisual picture = new();
        public Scene()
        {
            RenderOptions.SetBitmapScalingMode(picture, BitmapScalingMode.NearestNeighbor); // dot for dot
            AddVisualChild(picture);
        }
        public DrawingContext Open() => picture.RenderOpen();
        protected override int VisualChildrenCount => 1;
        protected override Visual GetVisualChild(int index) => picture;
    }

    [LibraryImport("user32.dll")][return: MarshalAs(UnmanagedType.Bool)] private static partial bool SetWindowPos(nint window, nint after, int x, int y, int w, int h, uint how);
    [LibraryImport("user32.dll")] private static partial nint GetForegroundWindow();
    [LibraryImport("user32.dll")] private static partial nint GetDC(nint window);
    [LibraryImport("user32.dll")] private static partial int ReleaseDC(nint window, nint dc);
    [LibraryImport("user32.dll")][return: MarshalAs(UnmanagedType.Bool)] private static partial bool GetWindowRect(nint window, out Edges r);
    [LibraryImport("user32.dll")][return: MarshalAs(UnmanagedType.Bool)] private static partial bool PrintWindow(nint window, nint into, uint how);
    [LibraryImport("gdi32.dll")] private static partial nint CreateCompatibleDC(nint dc);
    [LibraryImport("gdi32.dll")] private static partial nint CreateCompatibleBitmap(nint dc, int w, int h);
    [LibraryImport("gdi32.dll")] private static partial nint SelectObject(nint dc, nint what);
    [LibraryImport("gdi32.dll")] private static partial int GetPixel(nint dc, int x, int y);
    [LibraryImport("gdi32.dll")] private static partial int DeleteDC(nint dc);
    [LibraryImport("gdi32.dll")] private static partial int DeleteObject(nint what);
    [LibraryImport("dwmapi.dll")] private static partial int DwmSetWindowAttribute(nint window, int what, ref int value, int size);
}

public partial class MainWindow
{
    Intro? film;
    object? filmed; // for tests: the last one

    // Before the window is shown. Not when a file was asked for, which is wanted now, and not where Windows is to show no animations.
    void Roll()
    {
        if (film is not null || !memory.Film || start.Hidden && Environment.GetEnvironmentVariable("MILORI_FILM") is null || !SystemParameters.ClientAreaAnimation || RenderCapability.Tier >> 16 == 0 || shown.View is not null)
            return;
        Intro? one = null;
        one = film = new Intro(new WindowInteropHelper(this).EnsureHandle(), start.Hidden, () => Dispatcher.BeginInvoke(() =>
        {
            filmed = one!.Said;
            if (film != one)
                return;
            film = null;
            if (IsActive)
                Give(shown.View); // the keyboard was kept here, so that any key ends the film
        }));
        Follow();
    }
    // Exactly over this window, on the part of it that is on the screen
    void Follow()
    {
        if (film is null || !GetWindowRect(new WindowInteropHelper(this).Handle, out var r))
            return;
        bool large = WindowState == WindowState.Maximized;
        if (large)
        {
            var m = new Screen { Size = Marshal.SizeOf<Screen>() };
            if (GetMonitorInfoW(MonitorFromWindow(new WindowInteropHelper(this).Handle, 2), ref m))
                r = m.Free;
        }
        film.At(r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top, large ? 0 : (int)(8 * VisualTreeHelper.GetDpi(this).DpiScaleX));
    }
    [StructLayout(LayoutKind.Sequential)] struct Screen { public int Size; public Intro.Edges All, Free; public uint Kind; }
    [LibraryImport("user32.dll")][return: MarshalAs(UnmanagedType.Bool)] private static partial bool GetWindowRect(nint window, out Intro.Edges r);
    [LibraryImport("user32.dll")] private static partial nint MonitorFromWindow(nint window, int or);
    [LibraryImport("user32.dll")][return: MarshalAs(UnmanagedType.Bool)] private static partial bool GetMonitorInfoW(nint monitor, ref Screen m);
}
