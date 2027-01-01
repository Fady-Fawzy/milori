using System.Collections.Concurrent;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace Milori;

// Reads the words of pictures of pages with the reader that Windows has, and answers in the form that more/scan/reader.js gives:
// { box, rtl, words: [x0, y0, x1, y1, sure, text] }, in points, the words in the order they are read.
// The reading is done by a second Milori without a window. Windows reads on threads of its own, so only the priority of a whole
// program makes it give way to the person, and ending that program stops it at once.
public sealed partial class Reader(ProcessPriorityClass priority) : IDisposable
{
    public const string Switch = "--read-pictures";
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    static int Together => Math.Max(1, Environment.ProcessorCount / 2);

    // The languages that matter here: Arabic, and English beside it. Empty when Windows cannot read pictures or has no Arabic for it:
    // then the page reads them itself, as the extension does, which knows both.
    public static List<string> Languages()
    {
        if (Test("none"))
            return [];
        try
        {
            var all = Ocr.Engine.Installed();
            string? arabic = all.Find(t => t.StartsWith("ar", StringComparison.OrdinalIgnoreCase)), english = all.Find(t => t.StartsWith("en", StringComparison.OrdinalIgnoreCase));
            return arabic is null ? [] : english is null ? [arabic] : [arabic, english];
        }
        catch (Exception x) when (x is COMException or InvalidCastException or DllNotFoundException or EntryPointNotFoundException or NotSupportedException)
        {
            return [];
        }
    }

    static bool Test(string what) => Environment.GetEnvironmentVariable("MILORI_TEST") is not null && Environment.GetEnvironmentVariable("MILORI_OCR") == what;

    /* For the window: the other program, and what is asked of it */
    sealed record Answer(int Id, JsonElement Lines, string? Error);
    readonly Lock gate = new(), pen = new();
    readonly Dictionary<int, TaskCompletionSource<JsonElement>> waiting = [];
    Process? helper;
    Timer? idle;
    int last;
    bool closed;

    // `width` is that of the page in points; the answer is in points too.
    public Task<JsonElement> Read(byte[] picture, double width)
    {
        var done = new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);
        Stream to;
        int id;
        lock (gate)
        {
            if (closed)
            {
                done.SetCanceled();
                return done.Task;
            }
            idle?.Change(Timeout.Infinite, Timeout.Infinite);
            if (helper is null || helper.HasExited)
                Begin();
            id = ++last;
            waiting[id] = done;
            to = helper!.StandardInput.BaseStream;
        }
        // Not while holding the gate: the other program may be slow to take the picture, and stopping it must not wait for that.
        try
        {
            lock (pen)
            {
                to.Write(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new
                {
                    id,
                    width,
                    length = picture.Length
                }, Json) + "\n"));
                to.Write(picture);
                to.Flush();
            }
        }
        catch (Exception x) when (x is IOException or ObjectDisposedException) { lock (gate) waiting.Remove(id); done.TrySetException(x); }
        return done.Task;
    }
    void Begin()
    {
        helper?.Dispose();
        var p = helper = Process.Start(new ProcessStartInfo(Environment.ProcessPath!, [Switch, priority.ToString()]) { UseShellExecute = false, RedirectStandardInput = true, RedirectStandardOutput = true, StandardOutputEncoding = Encoding.UTF8 })!;
        _ = Task.Run(async () =>
        {
            try
            {
                while (await p.StandardOutput.ReadLineAsync() is { } line)
                {
                    var a = JsonSerializer.Deserialize<Answer>(line, Json)!;
                    TaskCompletionSource<JsonElement>? done;
                    lock (gate)
                    {
                        if (!waiting.Remove(a.Id, out done))
                            continue;
                        if (waiting.Count == 0)
                            idle ??= new(_ => Rest());
                        if (waiting.Count == 0)
                            idle!.Change(60_000, Timeout.Infinite);
                    }
                    if (a.Error is null)
                        done.TrySetResult(a.Lines);
                    else
                        done.TrySetException(new InvalidOperationException(a.Error));
                }
            }
            catch (Exception x) when (x is IOException or JsonException or ObjectDisposedException or InvalidOperationException) { }
            lock (gate)
                if (helper == p)
                    End(new IOException("The reader of pictures stopped"));
        });
    }
    // The memory is given back when nothing was asked for a while
    void Rest()
    {
        lock (gate)
            if (waiting.Count == 0)
                End(null);
    }
    void End(Exception? why)
    {
        if (helper is { } p)
        {
            helper = null;
            try
            {
                if (!p.HasExited)
                    p.Kill();
            }
            catch (Exception x) when (x is InvalidOperationException or System.ComponentModel.Win32Exception) { }
            p.Dispose();
        }
        foreach (var w in waiting.Values)
            if (why is null)
                w.TrySetCanceled();
            else
                w.TrySetException(why);
        waiting.Clear();
    }
    public void Dispose()
    {
        lock (gate)
        {
            closed = true;
            idle?.Dispose();
            idle = null;
            End(null);
        }
    }

    // What a page of the application may ask. Each has a reader of its own, so that stopping one stops nothing else.
    public static void Teach(Bridge b)
    {
        Reader? reader = null;
        b.On("ocr-able", async _ => new { able = (await Task.Run(Languages)).Count > 0, together = Math.Min(4, Together) });
        b.On("ocr-read", async a => await Send(reader ??= new(ProcessPriorityClass.BelowNormal), a));
        b.On("ocr-stop", _ => { reader?.Dispose(); reader = null; });
    }

    // Off the window's own thread: the other program may still be starting and not yet taking the picture in.
    public static Task<JsonElement> Send(Reader to, JsonElement a)
    {
        byte[] picture = a.GetProperty("picture").GetBytesFromBase64();
        double width = a.GetProperty("width").GetDouble();
        return Task.Run(() => to.Read(picture, width));
    }

    /* The other program */
    sealed record Ask(int Id, double Width, int Length);
    public sealed record Line(double[] Box, bool Rtl, List<object[]> Words);

    // Takes pictures from whoever started it until that one is gone.
    public static void Serve(string priority)
    {
        using (var me = Process.GetCurrentProcess())
            if (Enum.TryParse<ProcessPriorityClass>(priority, out var p))
                me.PriorityClass = p;
        var languages = Languages();
        var free = new ConcurrentBag<Ocr.Engine[]>();
        var room = new SemaphoreSlim(Together);
        var door = new Lock();
        using var from = new BufferedStream(Console.OpenStandardInput(), 1 << 16);
        var to = Console.OpenStandardOutput();
        void Say(object answer)
        {
            var bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(answer, Json) + "\n");
            lock (door)
            {
                to.Write(bytes);
                to.Flush();
            }
        }
        try
        {
            while (true)
            {
                var head = new List<byte>();
                int c;
                while ((c = from.ReadByte()) is not (-1 or '\n'))
                    head.Add((byte)c);
                if (c < 0)
                    return;
                var ask = JsonSerializer.Deserialize<Ask>(CollectionsMarshal.AsSpan(head), Json)!;
                var picture = new byte[ask.Length];
                from.ReadExactly(picture);
                room.Wait();
                _ = Task.Run(() =>
                {
                    Ocr.Engine[]? engines = null;
                    try
                    {
                        if (!free.TryTake(out engines))
                            engines = [.. languages.Select(Ocr.Engine.Open).OfType<Ocr.Engine>()];
                        if (Test("fail"))
                            throw new InvalidOperationException("Told to fail by a test");
                        if (engines.Length == 0)
                            throw new InvalidOperationException("Windows has no language to read pictures with");
                        Say(new
                        {
                            ask.Id,
                            lines = Page(engines, picture, ask.Width)
                        });
                    }
                    catch (Exception x) { Say(new { ask.Id, error = x.Message }); }
                    finally { if (engines is not null) free.Add(engines); room.Release(); }
                });
            }
        }
        catch (Exception x) when (x is IOException or JsonException) { } // the one who asked is gone
    }

    static List<Line> Page(Ocr.Engine[] engines, byte[] picture, double width)
    {
        BitmapSource image = new FormatConvertedBitmap(BitmapDecoder.Create(new MemoryStream(picture), BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad).Frames[0], PixelFormats.Gray8, null, 0);
        // Larger pictures read no better than 200 dots to the inch, and some are larger than Windows takes.
        double fit = Math.Min(1, (double)Math.Min(4000, Ocr.Largest) / Math.Max(image.PixelWidth, image.PixelHeight));
        if (fit < 1)
            image = new TransformedBitmap(image, new ScaleTransform(fit, fit));
        int w = image.PixelWidth, h = image.PixelHeight;
        var grey = new byte[w * h];
        image.CopyPixels(grey, w, 0);
        var lines = engines[0].Read(grey, w, h, default);
        // The second language is only asked when the first saw something that is not all its own.
        if (engines.Length > 1 && (lines.Count == 0 || lines.Any(l => l.Any(x => !ArabicLetter().IsMatch(x.Text)))))
            Combine(lines, engines[1].Read(grey, w, h, default));
        return Finish(lines, w / width);
    }

    [GeneratedRegex(@"[\u0620-\u064a\u066e-\u06d3\ufb50-\ufdff\ufe70-\ufefc]")] private static partial Regex ArabicLetter();
    [GeneratedRegex(@"[A-Za-z\u00c0-\u024f]")] private static partial Regex LatinLetter();
    [GeneratedRegex(@"[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]")] private static partial Regex RightToLeft();
    [GeneratedRegex(@"^[\p{N}\p{P}]+$")] private static partial Regex NumberOnly();

    /* Two readings of one page. Windows says nothing about how sure it is, so this is decided by what the two are good at. The
       Arabic reader reads Arabic and Latin words on the same line, and English nearly as well as the English one, while the English
       reader turns Arabic into signs that mean nothing. So the Arabic reading is the page. Only where it saw no Arabic letter is
       the English reading taken for the same place: it has the marks of an English word on the right side ("Dose:", not ":Dose"),
       and where the two differ it knows English words. A word that only the English reader saw is added if it looks like a word. */
    static void Combine(List<List<Ocr.Word>> mine, List<List<Ocr.Word>> english)
    {
        var other = english.SelectMany(l => l).ToList();
        if (mine.Count == 0)
        {
            mine.AddRange(english.Where(l => l.Any(x => Sense(x.Text) > .7)));
            return;
        }
        foreach (var line in mine)
            for (int i = 0; i < line.Count; i++)
            {
                var a = line[i];
                if (ArabicLetter().IsMatch(a.Text))
                    continue;
                foreach (var e in other)
                    if (Same(a, e))
                    {
                        if (Prefer(e.Text, a.Text))
                            line[i] = a with
                            {
                                Text = e.Text
                            };
                        break;
                    }
            }
        foreach (var e in other)
            if (LatinLetter().Count(e.Text) >= 3 && Sense(e.Text) > .9 && !mine.Any(l => l.Any(a => Cover(a, e) > .2)))
            {
                var at = mine.Find(l => l.Count > 0 && Math.Abs((l[0].Y0 + l[0].Y1) - (e.Y0 + e.Y1)) < e.Y1 - e.Y0);
                if (at is not null)
                    at.Add(e);
                else
                {
                    int n = mine.FindIndex(l => l.Count > 0 && l[0].Y0 > e.Y0);
                    mine.Insert(n < 0 ? mine.Count : n, [e]);
                }
            }
    }
    static double Cover(Ocr.Word a, Ocr.Word b) => Math.Max(0, Math.Min(a.X1, b.X1) - Math.Max(a.X0, b.X0)) * Math.Max(0, Math.Min(a.Y1, b.Y1) - Math.Max(a.Y0, b.Y0)) / Math.Max(1, Math.Min((a.X1 - a.X0) * (a.Y1 - a.Y0), (b.X1 - b.X0) * (b.Y1 - b.Y0)));
    static bool Same(Ocr.Word a, Ocr.Word b) => Cover(a, b) > .6 && Math.Min(a.X1 - a.X0, b.X1 - b.X0) > .7 * Math.Max(a.X1 - a.X0, b.X1 - b.X0);
    static bool Prefer(string english, string arabic)
    {
        if (LatinLetter().IsMatch(arabic))
            return Sense(english) >= Sense(arabic);
        return arabic.Any(char.IsLetterOrDigit) && string.Concat(english.Order()) == string.Concat(arabic.Order()); // the same signs of a number, in the order of the English reading
    }
    // How much a reading looks like an English word or a number, from 0 to 1, without a dictionary.
    static double Sense(string s)
    {
        var core = s.Trim('.', ',', ':', ';', '!', '?', '(', ')', '[', ']', '"', '\'', '%', '-');
        if (core.Length == 0)
            return 0;
        double good = core.Count(c => char.IsAsciiLetterOrDigit(c)) / (double)core.Length;
        if (core.Any(char.IsAsciiLetter) && core.Length > 2 && core.IndexOfAny(['a', 'e', 'i', 'o', 'u', 'y', 'A', 'E', 'I', 'O', 'U', 'Y']) < 0)
            good -= .2; // short forms such as DNA have vowels often enough
        for (int i = 1; i < core.Length; i++)
            if (char.IsLower(core[i - 1]) && char.IsUpper(core[i]))
            {
                good -= .2;
                break;
            }
        return Math.Max(0, good);
    }

    static List<Line> Finish(List<List<Ocr.Word>> read, double scale)
    {
        // Windows cuts a line where the space between two words is wide, as in a stretched line. The parts belong together.
        var lines = new List<(double X0, double Y0, double X1, double Y1, List<Ocr.Word> Words)>();
        foreach (var words in read)
        {
            var kept = words.Select(w => w with { Text = string.Concat(w.Text.Normalize(NormalizationForm.FormKC).Where(c => char.GetUnicodeCategory(c) != System.Globalization.UnicodeCategory.Format)).Trim() }).Where(w => w.Text.Length > 0 && w.Y1 - w.Y0 > 3).ToList();
            if (!kept.Any(w => w.Text.Any(char.IsLetterOrDigit)))
                continue;
            double x0 = kept.Min(w => w.X0), y0 = kept.Min(w => w.Y0), x1 = kept.Max(w => w.X1), y1 = kept.Max(w => w.Y1);
            int i = lines.FindIndex(l => Math.Min(l.Y1, y1) - Math.Max(l.Y0, y0) > .6 * Math.Min(l.Y1 - l.Y0, y1 - y0) && Math.Max(x0 - l.X1, l.X0 - x1) < 1.2 * Math.Min(l.Y1 - l.Y0, y1 - y0));
            if (i < 0)
                lines.Add((x0, y0, x1, y1, kept));
            else
            {
                var l = lines[i];
                l.Words.AddRange(kept);
                lines[i] = (Math.Min(l.X0, x0), Math.Min(l.Y0, y0), Math.Max(l.X1, x1), Math.Max(l.Y1, y1), l.Words);
            }
        }
        double P(double v) => Math.Round(v / scale, 1);
        return [.. lines.Select(l =>
        {
            var (rtl, words) = Ordered(l.Words);
            return new Line([P(l.X0), P(l.Y0), P(l.X1), P(l.Y1)], rtl, [.. words.Select(w => new object[] { P(w.X0), P(w.Y0), P(w.X1), P(w.Y1), 90, w.Text })]);
        })];
    }
    // The words of a line as they stand on the paper, put into the order they are read in (as in more/scan/reader.js).
    static (bool, List<Ocr.Word>) Ordered(List<Ocr.Word> words)
    {
        bool rtl = words.Sum(w => ArabicLetter().Count(w.Text)) > words.Sum(w => LatinLetter().Count(w.Text));
        var line = (rtl ? words.OrderByDescending(w => w.X1) : words.OrderBy(w => w.X0)).ToList();
        var kind = line.Select(w => LatinLetter().IsMatch(w.Text) ? 'L' : RightToLeft().IsMatch(w.Text) && !NumberOnly().IsMatch(w.Text) ? 'R' : w.Text.Any(char.IsNumber) ? 'D' : 'N').ToArray();
        for (int i = 0; i < kind.Length; i++)
            if (kind[i] == 'D')
                kind[i] = i > 0 && kind[i - 1] == 'L' || i + 1 < kind.Length && kind[i + 1] == 'L' ? 'L' : 'N'; // a number beside Latin words belongs to them
        char against = rtl ? 'L' : 'R';
        for (int i = 0; i < kind.Length; i++)
        {
            if (kind[i] != against)
                continue;
            int end = i;
            for (int j = i + 1; j < kind.Length && (kind[j] == against || kind[j] == 'N'); j++)
                if (kind[j] == against)
                    end = j;
            line.Reverse(i, end - i + 1);
            i = end;
        }
        return (rtl, line);
    }
}
