using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Interop;
using Microsoft.Web.WebView2.Core;

namespace Milori;

// Reads the words out of the PDFs of the library, one PDF after another, in a page of its own that nobody sees. It runs only while
// there is something to read, as the least important thing on the computer: whoever is writing must never notice it. PDFs that are
// only pictures come after all others, a page at a time, read by Windows, and only while the computer is plugged in.
public sealed partial class Scholar(Start start, Task<CoreWebView2Environment> engine, Words words, Action told) : IDisposable
{
    const long Largest = 250_000_000;
    HwndSource? window;
    CoreWebView2Controller? page;
    List<Found> queue = [];
    Found? now;
    List<string> plain = [], text = [];
    bool working, ended;
    int all, blank, shut, cloud;
    string? broken;
    List<Found> shelf = [];
    readonly HashSet<string> done = [];
    static string Key(Found f) => $"{f.Path}|{f.Changed}|{f.Size}"; // done: since the start, whatever came of it
    long last, heard; int stuck;
    List<Found> scans = [];
    bool scanning;
    int behind;
    readonly HashSet<string> unreadable = [];
    Reader? eyes;
    readonly Lazy<bool> sees = new(() => Reader.Languages().Count > 0); // asked when it is first needed, and never by the window itself
    public object State
    {
        get
        {
            int read = all - queue.Count - (now is null || scanning ? 0 : 1), pictured = scans.Count + (scanning ? 1 : 0);
            bool waits = !working && queue.Count > 0 && Saving();
            return pictured == 0 || !Plugged() ? new
            {
                read,
                of = all,
                broken,
                blank,
                shut,
                cloud,
                waits
            } : new
            {
                read,
                of = all,
                broken,
                blank,
                shut,
                cloud,
                waits,
                scanning = pictured
            };
        }
    }
    bool Due => queue.Count > 0 || scans.Count > 0 && Plugged();

    // While the window is closed nothing is read, so that what shows the pages can end too. It goes on when the library is looked at again.
    bool away;
    public void Pause()
    {
        away = true;
        Close();
        now = null;
    }
    public async void Feed(List<Found> files)
    {
        if (ended)
            return;
        away = false;
        try
        {
            var (wanted, had, no, closed, pictures) = await Task.Run(() => { _ = sees.Value; return words.Compare(files); });
            shelf = files;
            Pictures(pictures);
            queue = [.. wanted.Where(f => f.Path != now?.Path && !done.Contains(Key(f)))];
            all = had + wanted.Count;
            broken = null;
            blank = no;
            shut = closed;
            cloud = files.Count(f => f.Cloud);
            told();
        }
        catch (Exception x) when (x is IOException or UnauthorizedAccessException) { return; }
        if (scans.Count > 0 && !Plugged())
            Later();
        if (working || !Due)
            return;
        working = true;
        await Task.Delay(start.Hidden ? 300 : 5000);
        // First the window, then this
        if (ended || away || Saving())
        {
            working = false;
            if (!ended && !away)
            {
                told();
                Later();
            }
            return;
        }
        try
        {
            await Begin();
        }
        catch (Exception x) when (x is COMException or InvalidOperationException or IOException) { Close(); }
    }
    async Task Begin()
    {
        window = new HwndSource(new HwndSourceParameters("ReadPDF.words") { WindowStyle = unchecked((int)0x8000_0000), ExtendedWindowStyle = 0x80, PositionX = -20000, PositionY = -20000, Width = 100, Height = 100 });
        var e = await engine;
        page = await e.CreateCoreWebView2ControllerAsync(window.Handle);
        if (ended || away)
        {
            Close();
            return;
        }
        page.IsVisible = false;
        var web = page.CoreWebView2;
        Pages.Prepare(web, start);
        // A PDF that broke the reader is not tried again
        web.ProcessFailed += (_, x) =>
        {
            if (x.ProcessFailedKind is not (CoreWebView2ProcessFailedKind.RenderProcessExited or CoreWebView2ProcessFailedKind.BrowserProcessExited))
                return;
            if (now is { } f && x.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
                Skip(f, "bad");
            now = null;
            if (++stuck >= 20)
                queue = [];
            Finish();
        };
        var b = new Bridge(web, Pages.Origin);
        b.On("ocr-read", async a => { heard = Environment.TickCount64; return await Reader.Send(eyes ??= new(ProcessPriorityClass.Idle), a); });
        b.On("scanned", async a =>
        {
            heard = Environment.TickCount64;
            if (now is not { } f || !scanning)
                return false;
            plain.Add(a.GetProperty("plain").GetString()!);
            text.Add(a.GetProperty("raw").GetString()!);
            int count = a.GetProperty("count").GetInt32();
            bool done = plain.Count >= count, on = !done && queue.Count == 0 && !ended && Plugged() && !Saving(); // new PDFs with words of their own go first
            if (!on || plain.Count % 8 == 0)
                try
                {
                    var (p, t) = (plain.ToList(), text.ToList());
                    while (p.Count < count)
                        p.Add("");
                    while (t.Count < count)
                        t.Add("");
                    int read = plain.Count;
                    await Task.Run(() => words.Keep(f, p, t, done && p.Any(x => x.Length > 0) ? "" : "blank", read, true));
                    if (read - behind >= 8 || done)
                    {
                        behind = read;
                        told();
                    }
                }
                catch (Exception x) when (x is IOException or UnauthorizedAccessException)
                {
                    broken = x.Message;
                    unreadable.Add(Key(f));
                    return false;
                }
            if (!on && !done)
                scans.Insert(0, f);
            return on;
        });
        b.On("next", async _ => await Next());
        b.On("part", a =>
        {
            heard = Environment.TickCount64;
            if (now is null)
                return;
            foreach (var p in a.GetProperty("plain").EnumerateArray())
                plain.Add(p.GetString()!);
            foreach (var p in a.GetProperty("raw").EnumerateArray())
                text.Add(p.GetString()!);
        });
        b.On("end", async a =>
        {
            if (now is not { } f)
                return null;
            if (scanning)
            {
                if (a.GetProperty("why").GetString() != "")
                    unreadable.Add(Key(f));
                scanning = false;
                await Count();
                now = null;
                (plain, text) = ([], []);
                told();
                return null;
            }
            var (p, t) = (plain, text);
            string why = a.GetProperty("why").GetString()!;
            (plain, text) = ([], []);
            int none = a.GetProperty("still").GetBoolean() ? p.Count : 0;
            if (why != "away")
                try
                {
                    await Task.Run(() => words.Keep(f, p, t, why, none));
                }
                // Tried again when the library is next looked at
                catch (Exception x) when (x is IOException or UnauthorizedAccessException)
                {
                    broken = x.Message;
                    queue = [];
                }
            done.Add(Key(f));
            if (queue.Count == 0)
                await Count();
            now = null;
            Tell();
            return null; // only now is the page told to go on
        });
        web.DOMContentLoaded += async (_, _) =>
        {
            try
            {
                foreach (var i in await e.GetProcessExtendedInfosAsync())
                    if (i.ProcessInfo.Kind == CoreWebView2ProcessKind.Renderer && i.AssociatedFrameInfos.Any(f => f.Source.Contains("words.html")))
                        Quietly(i.ProcessInfo.ProcessId);
            }
            catch (Exception x) when (x is COMException or InvalidOperationException or ArgumentException or System.ComponentModel.Win32Exception) { }
        };
        web.Navigate(Pages.Origin + "words.html");
    }
    async Task<object?> Next()
    {
        while (queue.Count > 0)
        {
            if (Saving())
            {
                Later();
                break;
            }
            var f = queue[0];
            queue.RemoveAt(0);
            if (!File.Exists(f.Path))
                continue;
            if (f.Size > Largest)
            {
                Skip(f, "large");
                if (queue.Count == 0)
                    await Count();
                continue;
            }
            now = f;
            plain = [];
            text = [];
            heard = Environment.TickCount64;
            Watch(f);
            return new
            {
                url = Pages.Reach(f.Path)
            };
        }
        while (queue.Count == 0 && scans.Count > 0 && Plugged() && !Saving())
        {
            var f = scans[0];
            scans.RemoveAt(0);
            if (!File.Exists(f.Path) || f.Size > Largest)
                continue;
            (plain, text) = await Task.Run(() => words.Before(f.Path));
            now = f;
            scanning = true;
            behind = plain.Count;
            heard = Environment.TickCount64;
            Watch(f);
            told();
            return new
            {
                url = Pages.Reach(f.Path),
                scan = true,
                from = plain.Count
            };
        }
        _ = System.Windows.Application.Current.Dispatcher.BeginInvoke(Finish);
        return null;
    }
    // A PDF can keep the reader busy for ever. It is left out until the next start.
    async void Watch(Found f)
    {
        while (now == f && !ended)
        {
            await Task.Delay(15_000);
            if (now == f && Environment.TickCount64 - heard > 90_000)
            {
                (scanning ? unreadable : done).Add(Key(f));
                now = null;
                scanning = false;
                Finish();
                return;
            }
        }
    }
    // More may have come in the last moment
    void Finish()
    {
        Close();
        if (scans.Count > 0 && !Plugged())
            Later();
        if (Due && !ended && !away && !Saving())
            Again();
    }
    // Looks now and then whether there is power again
    bool later; async void Later()
    {
        if (later)
            return;
        later = true;
        while (!ended && (Saving() || scans.Count > 0 && !Plugged()))
            await Task.Delay(60_000);
        later = false;
        if (!ended && !away && !working && Due)
            Again();
    }
    void Skip(Found f, string why)
    {
        done.Add(Key(f));
        try
        {
            words.Keep(f, [], [], why);
        }
        catch (Exception x) when (x is IOException or UnauthorizedAccessException) { }
    }
    void Pictures(List<Found> found) => scans = sees.Value ? [.. found.Where(f => (!scanning || f.Path != now?.Path) && !unreadable.Contains(Key(f)))] : [];
    async Task Count()
    {
        var all = shelf;
        try
        {
            (_, _, blank, shut, var pictures) = await Task.Run(() => words.Compare(all));
            if (queue.Count == 0)
                Pictures(pictures);
        }
        catch (Exception x) when (x is IOException or UnauthorizedAccessException) { }
    }
    async void Again()
    {
        if (working)
            return;
        working = true;
        await Task.Delay(1000);
        if (ended || away)
        {
            working = false;
            return;
        }
        try
        {
            await Begin();
        }
        catch (Exception x) when (x is COMException or InvalidOperationException or IOException) { Close(); }
    }
    void Tell()
    {
        if (Environment.TickCount64 - last < 400 && queue.Count > 0)
            return;
        last = Environment.TickCount64;
        told();
    }
    void Close()
    {
        working = false;
        if (scanning)
        {
            scanning = false;
            if (now is { } f)
                scans.Insert(0, f);
            now = null;
        }
        eyes?.Dispose();
        eyes = null;
        page?.Close();
        window?.Dispose();
        page = null;
        window = null;
        if (!ended)
            told();
    }
    public void Dispose()
    {
        ended = true;
        Close();
    }

    // A test says itself whether it is on the battery, or it would behave differently on a laptop that is not plugged in.
    bool Plugged() => start.Hidden ? Environment.GetEnvironmentVariable("MILORI_BATTERY") is null : !GetSystemPowerStatus(out var p) || p.Line != 0;
    static bool Saving() => GetSystemPowerStatus(out var p) && p.Saver == 1 && p.Line != 1; // the battery is low, or the person wants it to last
    // Everything else goes first. Not Windows' power saving mode as well: with that it could stand still for a minute while others worked.
    static void Quietly(int id)
    {
        using var p = Process.GetProcessById(id);
        p.PriorityClass = ProcessPriorityClass.Idle;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Power
    {
        public byte Line, Flag, Percent, Saver; public int Left, Whole;
    }
    [LibraryImport("kernel32.dll")][return: MarshalAs(UnmanagedType.Bool)] private static partial bool GetSystemPowerStatus(out Power p);
}
