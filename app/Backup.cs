using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;

namespace Milori;

// Copies of the notes as files, made without being asked. All ink, notes and whiteboards live in the browser's database; if that
// is ever damaged, these are what is left. A page makes the file in a worker of its own, so nothing stutters, and posts it here.
// It is written beside, looked at, and only then given its name. They stay on this computer, unless the person adds a folder.
public sealed partial class Backup
{
    const string Address = "https://copies.readpdf.example/", Stamp = "yyyy-MM-dd HH.mm.ss.fff"; // the address can never be a real website
    // Copies that were made under an older name of the application count like all others
    [GeneratedRegex(@"^(?:Milori|ReadPDF) notes (\d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d\.\d{3})\.readpdf$")] private static partial Regex Named();
    public sealed record Copy(string Name, string Path, DateTime When, int Lines);

    readonly Start start; readonly string folder, marker, other, asked; readonly TimeSpan first, every, quiet; readonly int close;
    readonly ConcurrentDictionary<(string, long, DateTime), int?> seen = new();
    readonly object gate = new();
    readonly DateTime began = DateTime.Now;
    readonly DispatcherTimer timer;
    DateTime wrote, taken, tried; long writes; bool dirty, stored; Task? taking;
    // The pages that can make a copy, the best first
    public Func<IEnumerable<Bridge?>> Open = () => [];

    public Backup(Start start)
    {
        this.start = start;
        folder = Path.Combine(start.Data, "Backups");
        marker = Path.Combine(folder, "written");
        other = Path.Combine(folder, "other.txt");
        asked = Path.Combine(folder, "asked.txt");
        // Tests only: "first,every,quiet,close" in milliseconds
        var t = (start.Hidden ? Environment.GetEnvironmentVariable("MILORI_BACKUP")?.Split(',').Select(double.Parse).ToArray() : null) ?? [300_000, 3_600_000, 30_000, 1000];
        first = TimeSpan.FromMilliseconds(t[0]);
        every = TimeSpan.FromMilliseconds(t[1]);
        quiet = TimeSpan.FromMilliseconds(t[2]);
        close = (int)t[3];
        dirty = File.Exists(marker) || !Files(folder).Any(); // notes from before there were copies count as not copied
        timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(Math.Clamp(t[2] / 4, 100, 15_000)) };
        timer.Tick += (_, _) => Tick();
        timer.Start();
        _ = Task.Run(Also); // the second place may be there again
    }

    public bool Busy => taking is { IsCompleted: false };
    void Tick()
    {
        var now = DateTime.Now;
        var again = TimeSpan.FromTicks(Math.Min(every.Ticks, TimeSpan.FromMinutes(10).Ticks));
        if (!dirty || taking is { IsCompleted: false } || now - began < first || now - wrote < quiet || now - taken < every || now - tried < again)
            return;
        _ = Take(Open(), 120_000);
    }
    Task Take(IEnumerable<Bridge?> pages, int ms)
    {
        return taking = Run();
        async Task Run()
        {
            if (pages.OfType<Bridge>().FirstOrDefault() is not { } page)
                return;
            long at = writes;
            tried = DateTime.Now;
            stored = false;
            await page.Ask("keep-copy", ms);
            if (!stored)
                return;
            taken = DateTime.Now;
            if (writes == at)
            {
                dirty = false;
                try
                {
                    File.Delete(marker);
                }
                catch (Exception x) when (x is IOException or UnauthorizedAccessException) { }
            }
        }
    }
    // Closing must not be felt: what takes longer is left for the next start, which the marker remembers.
    public async Task Closing(IEnumerable<Bridge?> pages)
    {
        await Task.Delay(150); // the word of the last line is still on its way
        if (dirty)
            await Task.WhenAny(taking is { IsCompleted: false } now ? now : Take(pages, close), Task.Delay(close));
    }
    void Written()
    {
        writes++;
        wrote = DateTime.Now;
        dirty = true;
        if (File.Exists(marker))
            return;
        try
        {
            Directory.CreateDirectory(folder);
            File.WriteAllText(marker, "");
        }
        catch (Exception x) when (x is IOException or UnauthorizedAccessException) { }
    }

    public void Attach(CoreWebView2 web, Bridge b)
    {
        b.On("written", _ => Written());
        b.On("copies", async _ =>
        {
            var (list, place) = await Task.Run(() => (All(), Place()));
            return new
            {
                list = list.Select(c => new { name = c.Name, at = new DateTimeOffset(c.When).ToUnixTimeMilliseconds(), lines = c.Lines }),
                other = place,
                asked = Said(asked)
            };
        });
        b.On("copy-asked", a => Keep(asked, a.GetProperty("name").GetString()!));
        b.On("copy-folder", _ =>
        {
            if (start.Hidden)
                return;
            Directory.CreateDirectory(folder);
            Process.Start(new ProcessStartInfo(folder) { UseShellExecute = true });
        });
        b.On("copy-other", async a =>
        {
            string? to = null;
            if (!a.TryGetProperty("off", out var off) || !off.GetBoolean())
            {
                if (start.Hidden)
                    to = a.TryGetProperty("path", out var p) ? p.GetString() : null;
                else
                {
                    var d = new Microsoft.Win32.OpenFolderDialog { Title = "A second place for the copies of your notes" };
                    if (d.ShowDialog() == true)
                        to = d.FolderName;
                }
                if (to is null)
                    return Place();
            }
            Keep(other, to ?? "");
            await Task.Run(Also);
            return Place();
        });
        web.AddWebResourceRequestedFilter(Address + "*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
        web.WebResourceRequested += async (_, e) =>
        {
            if (!e.Request.Uri.StartsWith(Address, StringComparison.Ordinal))
                return;
            const string May = "Access-Control-Allow-Origin: https://readpdf.example\r\nCache-Control: no-store";
            var wait = e.GetDeferral();
            try
            {
                if (e.Request.Method == "POST")
                {
                    var file = new MemoryStream();
                    e.Request.Content?.CopyTo(file);
                    bool ok = await Task.Run(() => Store(file));
                    stored |= ok;
                    e.Response = web.Environment.CreateWebResourceResponse(null, ok ? 200 : 500, ok ? "OK" : "Not kept", May);
                }
                else
                {
                    string name = Uri.UnescapeDataString(e.Request.Uri[Address.Length..]);
                    var c = (await Task.Run(All)).Find(c => c.Name == name);
                    e.Response = c is null ? web.Environment.CreateWebResourceResponse(null, 404, "Not there", May) : web.Environment.CreateWebResourceResponse(new FileStream(c.Path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete), 200, "OK", May);
                }
            }
            // The page is gone, or the file
            catch (Exception x) when (x is IOException or UnauthorizedAccessException or System.Runtime.InteropServices.COMException or InvalidOperationException)
            {

            }
            finally { wait.Complete(); }
        };
    }

    static string Said(string file)
    {
        try
        {
            return File.ReadAllText(file);
        }
        catch (Exception x) when (x is IOException or UnauthorizedAccessException) { return ""; }
    }
    void Keep(string file, string what)
    {
        try
        {
            Directory.CreateDirectory(folder);
            File.WriteAllText(file, what);
        }
        catch (Exception x) when (x is IOException or UnauthorizedAccessException) { }
    }
    string Place() => Said(other).Trim();
    static string Sub(string place) => new[] { "ReadPDF copies" }.Select(n => Path.Combine(place, n)).FirstOrDefault(Directory.Exists) ?? Path.Combine(place, "Milori copies");

    static IEnumerable<string> Files(string dir)
    {
        try
        {
            return Directory.Exists(dir) ? Directory.GetFiles(dir, "* notes *.readpdf").Where(f => Named().IsMatch(Path.GetFileName(f))) : [];
        }
        catch (Exception x) when (x is IOException or UnauthorizedAccessException) { return []; }
    }
    // The whole copies in a folder, the newest first. A file that is cut off or damaged is not one.
    List<Copy> In(string dir)
    {
        var list = new List<Copy>();
        foreach (string f in Files(dir))
        {
            var i = new FileInfo(f);
            int? lines;
            try
            {
                lines = seen.GetOrAdd((f, i.Length, i.LastWriteTimeUtc), _ => Lines(f));
            }
            catch (IOException) { continue; }
            if (lines is { } n && DateTime.TryParseExact(Named().Match(i.Name).Groups[1].Value, Stamp, CultureInfo.InvariantCulture, DateTimeStyles.None, out var when))
                list.Add(new(i.Name, f, when, n));
        }
        return [.. list.OrderByDescending(c => c.When)];
    }
    // Those on this computer, and those only the second place still has
    List<Copy> All()
    {
        var list = In(folder);
        string p = Place();
        if (p.Length > 0)
            list.AddRange(In(Sub(p)).Where(c => !list.Any(o => o.Name == c.Name)).ToList());
        return [.. list.OrderByDescending(c => c.When)];
    }
    // How many lines are in this file, or nothing when it is not a whole copy (see store/carry.js for its form)
    static int? Lines(string file)
    {
        try
        {
            using var f = File.OpenRead(file);
            var head = new byte[16];
            f.ReadExactly(head);
            if (!head.AsSpan(0, 8).SequenceEqual("ReadPDF1"u8))
                return null;
            long a = BitConverter.ToUInt32(head, 8), b = BitConverter.ToUInt32(head, 12), from = 16 + a + b;
            if (f.Length < from)
                return null;
            byte[] Part(long length)
            {
                var zipped = new byte[length];
                f.ReadExactly(zipped);
                using var z = new GZipStream(new MemoryStream(zipped), CompressionMode.Decompress);
                var o = new MemoryStream();
                z.CopyTo(o);
                return o.ToArray();
            }
            using var all = JsonDocument.Parse(Part(a));
            var points = Part(b);
            if (f.Length != from + all.RootElement.GetProperty("files").EnumerateArray().Sum(x => x[1].GetInt64()))
                return null;
            using var ink = JsonDocument.Parse(all.RootElement.GetProperty("ink").GetString()!);
            var lines = ink.RootElement[0];
            return lines.EnumerateArray().Sum(s => s.GetProperty("n").GetInt64()) * 4 == points.Length ? lines.GetArrayLength() : null;
        }
        catch (Exception x) when (x is UnauthorizedAccessException or InvalidDataException or EndOfStreamException or JsonException or InvalidOperationException or KeyNotFoundException or IndexOutOfRangeException or FormatException or OverflowException)
        {
            return null;
        }
    }

    bool Store(MemoryStream file)
    {
        lock (gate)
            try
            {
                Directory.CreateDirectory(folder);
                string part = Path.Combine(folder, "making.part");
                using (var o = new FileStream(part, FileMode.Create))
                {
                    file.WriteTo(o);
                    o.Flush(true);
                }
                if (Lines(part) is not > 0)
                {
                    File.Delete(part);
                    return false;
                }
                string made = $"Milori notes {DateTime.Now.ToString(Stamp, CultureInfo.InvariantCulture)}.readpdf";
                File.Move(part, Path.Combine(folder, made), true);
                Thin(folder, made);
                Also();
                return true;
            }
            catch (Exception x) when (x is IOException or UnauthorizedAccessException) { return false; }
    }
    // The newest copy goes to the second place too, when that place is there.
    void Also()
    {
        lock (gate)
            try
            {
                string p = Place();
                if (p.Length == 0 || !Directory.Exists(p) || In(folder) is not [var newest, ..])
                    return;
                string dir = Sub(p), to = Path.Combine(dir, newest.Name);
                if (File.Exists(to))
                    return;
                Directory.CreateDirectory(dir);
                string part = Path.Combine(dir, "making.part");
                File.Copy(newest.Path, part, true);
                if (Lines(part) is null)
                {
                    File.Delete(part);
                    return;
                }
                File.Move(part, to);
                Thin(dir, newest.Name);
            }
            catch (Exception x) when (x is IOException or UnauthorizedAccessException) { }
    }
    // Kept: the last 5, one for each of the last 7 days and 4 weeks. A copy with much less in it than the one before may be a sign
    // of loss: it deletes nothing, and the one before it stays for good.
    void Thin(string dir, string made)
    {
        var list = In(dir);
        static bool Less(Copy newer, Copy older) => newer.Lines < older.Lines * 0.7;
        if (list.Count < 2 || Less(list[0], list[1]))
            return;
        var keep = list.Take(5).ToHashSet();
        int Age(Copy c) => (DateTime.Today - c.When.Date).Days;
        keep.UnionWith(list.Where(c => Age(c) < 7).GroupBy(Age).Select(g => g.First()));
        keep.UnionWith(list.Where(c => Age(c) < 28).GroupBy(c => Math.Max(0, Age(c)) / 7).Select(g => g.First()));
        for (int i = 1; i < list.Count; i++)
            if (!keep.Contains(list[i]) && !Less(list[i - 1], list[i]) && list[i].Name != made) // the one that was just made is not the newest by its name when the clock was set back
                File.Delete(list[i].Path);
    }
}
