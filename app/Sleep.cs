using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace Milori;

// A page that nobody has looked at for some minutes is put to sleep: it does nothing, Windows can use the memory it stood in, and it
// wakes as it was as soon as it is in sight again. Never one that still has something to do, such as ink that is not on the disk.
// When the computer itself runs short of memory this happens sooner, and at the end hidden pages are given up one by one.
public partial class MainWindow
{
    const int Tight = 88, Scarce = 95; // percent of the memory of the computer in use
    readonly Dictionary<WebView2, long> away = [];

    void Naps()
    {
        int after = start.Hidden && int.TryParse(Environment.GetEnvironmentVariable("MILORI_SLEEP"), out int ms) ? ms : 60_000; // tests do not wait that long
        var clock = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(Math.Min(after, 15_000)) };
        clock.Tick += (_, _) =>
        {
            Rest(after);
            int load = Load(), patience = load >= Tight ? Math.Min(after, 30_000) : after;
            // A page waits for the next PDF only where one is chosen
            if (load >= Tight || Leaf(library) is null)
                Cool();
            var pages = sheets.Append(library).Where(s => s.View is not null).Select(s => s.View!).ToList();
            foreach (var gone in away.Keys.Except(pages).ToList())
                away.Remove(gone);
            foreach (var v in pages)
                if (InSight(v))
                    away.Remove(v);
                else if (!away.TryGetValue(v, out long since))
                    away[v] = Environment.TickCount64;
                else if (Environment.TickCount64 - since >= patience)
                    _ = Doze(v);
            if (load >= Scarce && sheets.Where(s => s.View is { } v && away.ContainsKey(v) && Asleep(s)).MinBy(s => away[s.View!]) is { } longest)
                _ = GiveUp(longest);
        };
        clock.Start();
    }
    // The window is closed and the program waits beside the clock. After a moment, in case it is called back, everything that shows pages
    // ends, and the program itself gives back what it can.
    async Task Lighten()
    {
        await Task.Delay(start.Hidden ? 1500 : 10_000);
        if (IsVisible || leaving)
            return;
        overlay.Free();
        scholar.Pause();
        GC.Collect(GC.MaxGeneration, GCCollectionMode.Aggressive, true, true);
        SetProcessWorkingSetSize(-1, -1, -1);
    }
    [LibraryImport("kernel32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool SetProcessWorkingSetSize(nint process, nint least, nint most);
    // It is made anew, where it was left, when its tab is looked at.
    async Task GiveUp(Sheet s)
    {
        var v = s.View!;
        Wake(v);
        if (await Unwritten(s.Bridge, 2500) > 0 || s.View != v || InSight(v))
            return;
        unsaved.Forget(s.Bridge);
        s.View = null;
        s.Bridge = null;
        Stage.Children.Remove(v);
        v.Dispose();
    }
    int Load()
    {
        if (start.Hidden) // a test says it itself, or it would depend on what else is running
            return int.TryParse(Environment.GetEnvironmentVariable("MILORI_MEMORY"), out int said) ? said : 50;
        var m = new Memories { Size = (uint)Marshal.SizeOf<Memories>() };
        return GlobalMemoryStatusEx(ref m) ? (int)m.Load : 0;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Memories
    {
        public uint Size, Load;
        public ulong Whole, Free, Pages, FreePages, Space, FreeSpace, More;
    }
    [LibraryImport("kernel32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool GlobalMemoryStatusEx(ref Memories m);
    async Task Doze(WebView2 v)
    {
        try
        {
            if (v.CoreWebView2 is not { IsSuspended: false } web)
                return;
            // It may be the one that makes the copy
            if (backup.Busy)
            {
                away[v] = Environment.TickCount64;
                return;
            }
            // The page says when it has nothing left to do
            if (await web.ExecuteScriptAsync("window.rests?.() === true") != "true")
            {
                away[v] = Environment.TickCount64;
                return;
            }
            if (InSight(v))
                return;
            await web.ExecuteScriptAsync("window.slim?.()"); // the pictures of its pages go; they are drawn anew when it is looked at
            if (InSight(v))
                return;
            web.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Low;
            await web.TrySuspendAsync();
            if (InSight(v))
                Wake(v);
        }
        catch (Exception x) when (x is COMException or InvalidOperationException) { } // it was closed meanwhile, or came into sight
    }
    // In any pane, even one that another covers in full screen.
    bool InSight(WebView2 v) => v.Visibility == Visibility.Visible || sheets.Append(library).Any(s => s.View == v && Leaf(s) is not null);
    // Asked for something, such as a copy of the notes, a page that sleeps would never answer
    static bool Asleep(Sheet s)
    {
        try
        {
            return s.View?.CoreWebView2?.IsSuspended == true;
        }
        catch (Exception x) when (x is COMException or InvalidOperationException) { return true; }
    }
    static void Wake(WebView2 v)
    {
        try
        {
            if (v.CoreWebView2 is not { } web)
                return;
            if (web.IsSuspended)
                web.Resume();
            if (web.MemoryUsageTargetLevel != CoreWebView2MemoryUsageTargetLevel.Normal)
                web.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Normal;
        }
        catch (Exception x) when (x is COMException or InvalidOperationException) { }
    }
    // For tests: what is asleep, and whether a page is waiting
    object Napping() => new { warm = spare?.Loaded == true, pages = sheets.Append(library).Where(s => s.View?.CoreWebView2 is not null).Select(s => new { title = s.Title, asleep = s.View!.CoreWebView2.IsSuspended }).ToList() };
}
