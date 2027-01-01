using System.IO;
using System.IO.Compression;
using System.IO.MemoryMappedFiles;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Milori;

// The words of every PDF in the library, one file for each, so that a word is found in all of them without opening any. They are
// kept twice: as they are compared (small letters, no Arabic marks; the page's own fold.js makes that) and, packed, as they
// stand on the page, for showing. They never leave this computer, and go when the PDF goes.
public sealed unsafe class Words(string folder) : IDisposable
{
    const int Together = 8;
    static readonly byte[] Mark = "RPWORDS1"u8.ToArray();
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    // `Why` says why there are no words: "locked", "bad", "blank" (a scan, only pictures), or nothing.
    public sealed record Head(string Path, long Changed, long Size, int Pages, string Why, int Plain, int[] Packed, int Scanned = 0); // Scanned: pages of a scan read from their pictures so far
    sealed class Book(string file, Head head, long body) : IDisposable
    {
        public readonly string File = file;
        public readonly Head Head = head;
        MemoryMappedFile? map;
        MemoryMappedViewAccessor? view;
        byte* start;
        int[]? pages;
        readonly Lock gate = new();
        void Open()
        {
            lock (gate)
            {
                if (pages is not null)
                    return;
                map = MemoryMappedFile.CreateFromFile(File, FileMode.Open, null, 0, MemoryMappedFileAccess.Read);
                view = map.CreateViewAccessor(0, 0, MemoryMappedFileAccess.Read);
                view.SafeMemoryMappedViewHandle.AcquirePointer(ref start);
                var at = new List<int> { 0 };
                var s = new ReadOnlySpan<byte>(start + body, Head.Plain);
                for (int i = 0, n; (n = s[i..].IndexOf((byte)'\f')) >= 0;)
                    at.Add(i += n + 1);
                pages = [.. at];
            }
        }
        public ReadOnlySpan<byte> Plain
        {
            get
            {
                Open();
                return new(start + body, Head.Plain);
            }
        }
        public int PageAt(int at)
        {
            int i = Array.BinarySearch(pages!, at);
            return i >= 0 ? i : ~i - 1;
        }
        public (int From, int To) Page(int i) => (pages![i], i + 1 < pages.Length ? pages[i + 1] - 1 : Head.Plain);
        public string Text(int page)
        {
            Open();
            int part = page / Together;
            long at = body + Head.Plain;
            for (int i = 0; i < part; i++)
                at += Head.Packed[i];
            using var m = new UnmanagedMemoryStream(start + at, Head.Packed[part]);
            using var z = new DeflateStream(m, CompressionMode.Decompress);
            using var r = new StreamReader(z, Encoding.UTF8);
            return r.ReadToEnd().Split('\f') is var all && page % Together < all.Length ? all[page % Together] : "";
        }
        public void Dispose()
        {
            lock (gate)
            {
                if (view is not null)
                {
                    view.SafeMemoryMappedViewHandle.ReleasePointer();
                    view.Dispose();
                }
                map?.Dispose();
                view = null;
                map = null;
                pages = null;
            }
        }
    }
    readonly Dictionary<string, Book> books = new(StringComparer.OrdinalIgnoreCase); readonly ReaderWriterLockSlim door = new(); bool read; int asked;

    void Read()
    {
        if (read)
            return;
        door.EnterWriteLock();
        try
        {
            if (read)
                return;
            read = true;
            Directory.CreateDirectory(folder);
            foreach (string file in Directory.EnumerateFiles(folder, "*.words"))
                try
                {
                    using var f = new BinaryReader(new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 1 << 12));
                    if (!f.ReadBytes(8).AsSpan().SequenceEqual(Mark))
                        continue;
                    int n = f.ReadInt32();
                    var h = JsonSerializer.Deserialize<Head>(f.ReadBytes(n), Json)!;
                    if (f.BaseStream.Length == 12L + n + h.Plain + h.Packed.Sum(p => (long)p))
                        books[h.Path] = new(file, h, 12 + n);
                }
                // It is simply read again from its PDF
                catch (Exception x) when (x is IOException or JsonException or UnauthorizedAccessException or OverflowException)
                {

                }
        }
        finally { door.ExitWriteLock(); }
    }

    // What is still to be read out of these, the newest first. Words of a PDF that is not among them any more are thrown away, but not
    // while its whole disk is out of reach: reading a scan again takes long.
    public (List<Found> Wanted, int Read, int Blank, int Shut, List<Found> Scans) Compare(List<Found> all)
    {
        Read();
        var here = all.ToDictionary(f => f.Path, StringComparer.OrdinalIgnoreCase);
        List<Book> gone;
        door.EnterReadLock();
        try
        {
            gone = [.. books.Values.Where(b => !here.ContainsKey(b.Head.Path))];
        }
        finally { door.ExitReadLock(); }
        var disks = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
        gone.RemoveAll(b =>
        {
            string disk = Path.GetPathRoot(b.Head.Path) ?? "";
            if (!disks.TryGetValue(disk, out bool there))
                disks[disk] = there = Directory.Exists(disk);
            return !there;
        });
        if (gone.Count > 0)
        {
            door.EnterWriteLock();
            try
            {
                foreach (var b in gone)
                {
                    books.Remove(b.Head.Path);
                    b.Dispose();
                    try
                    {
                        File.Delete(b.File);
                    }
                    catch (Exception x) when (x is IOException or UnauthorizedAccessException) { }
                }
            }
            finally { door.ExitWriteLock(); }
        }
        door.EnterReadLock();
        try
        {
            var had = all.Where(f => books.TryGetValue(f.Path, out var b) && b.Head.Changed == f.Changed && b.Head.Size == f.Size).Select(f => books[f.Path].Head).ToList();
            var done = had.Select(h => h.Path).ToHashSet(StringComparer.OrdinalIgnoreCase);
            return ([.. all.Where(f => !done.Contains(f.Path) && !f.Cloud)], had.Count, had.Count(h => h.Why == "blank"), had.Count(h => h.Why is "locked" or "bad"), [.. all.Where(f => !f.Cloud && done.Contains(f.Path) && books[f.Path].Head is { Why: "blank" } h && (h.Pages == 0 || h.Scanned < h.Pages))]);
        }
        finally { door.ExitReadLock(); }
    }

    // A PDF whose pages all have next to nothing on them is taken for a scan (a stamp such as "Scanned with ..." counts as nothing).
    public string Keep(Found f, List<string> plain, List<string> text, string why, int scanned = 0, bool judged = false)
    {
        if (why.Length == 0 && !judged && plain.All(p => p.Count(c => !char.IsWhiteSpace(c)) < 30))
            why = "blank";
        if (why is not ("" or "blank"))
        {
            plain = [];
            text = [];
        }
        var all = Encoding.UTF8.GetBytes(string.Join('\f', plain));
        var packed = new List<byte[]>();
        for (int i = 0; i < text.Count; i += Together)
        {
            using var m = new MemoryStream();
            using (var z = new DeflateStream(m, CompressionLevel.Optimal, true))
                z.Write(Encoding.UTF8.GetBytes(string.Join('\f', text.Skip(i).Take(Together))));
            packed.Add(m.ToArray());
        }
        var head = new Head(f.Path, f.Changed, f.Size, plain.Count, why, all.Length, [.. packed.Select(p => p.Length)], scanned);
        var h = JsonSerializer.SerializeToUtf8Bytes(head, Json);
        string file = Path.Combine(folder, Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(f.Path.ToLowerInvariant())))[..32] + ".words"), next = file + ".new";
        using (var o = new BinaryWriter(File.Create(next)))
        {
            o.Write(Mark);
            o.Write(h.Length);
            o.Write(h);
            o.Write(all);
            foreach (var p in packed)
                o.Write(p);
        }
        door.EnterWriteLock();
        try
        {
            if (books.Remove(f.Path, out var old))
                old.Dispose();
            File.Move(next, file, true);
            books[f.Path] = new(file, head, 12 + h.Length);
        }
        finally { door.ExitWriteLock(); }
        return why;
    }

    // The pages of a scan that were read before, to go on after them
    public (List<string> Plain, List<string> Text) Before(string path)
    {
        door.EnterReadLock();
        try
        {
            if (!books.TryGetValue(path, out var b) || b.Head.Scanned == 0)
                return ([], []);
            var plain = Encoding.UTF8.GetString(b.Plain).Split('\f').Take(b.Head.Scanned).ToList();
            return (plain, [.. Enumerable.Range(0, plain.Count).Select(b.Text)]);
        }
        finally { door.ExitReadLock(); }
    }

    public sealed record Hit(int Page, int Times, string? Text);
    public sealed record Result(string Path, bool Loose, int Times, int Pages, List<Hit> Best, int[] Others);
    // The words are looked for as they were typed, one after another. A PDF without that counts too when all of them are on one page.
    public (List<Result> Books, int Pages)? Find(string wanted, int most = 30)
    {
        int mine = Interlocked.Increment(ref asked);
        Read();
        var phrase = Encoding.UTF8.GetBytes(wanted);
        var words = wanted.Split(' ', StringSplitOptions.RemoveEmptyEntries).Distinct().OrderByDescending(w => w.Length).Select(Encoding.UTF8.GetBytes).ToArray();
        if (phrase.Length < 2)
            return ([], 0);
        door.EnterReadLock();
        try
        {
            var found = books.Values.Where(b => b.Head.Plain > 0).AsParallel().Select(b =>
            {
                if (mine != asked)
                    return null;
                var on = new SortedDictionary<int, int>();
                var all = b.Plain;
                bool loose = false;
                for (int i = 0, n; (n = all[i..].IndexOf(phrase)) >= 0; i += n + phrase.Length)
                {
                    int p = b.PageAt(i + n);
                    on[p] = on.GetValueOrDefault(p) + 1;
                }
                // The rarest is likely the longest
                if (on.Count == 0 && words.Length > 1)
                {
                    loose = true;
                    for (int i = 0, n; (n = all[i..].IndexOf(words[0])) >= 0;)
                    {
                        int p = b.PageAt(i + n);
                        var (from, to) = b.Page(p);
                        var page = all[from..to];
                        bool every = true;
                        foreach (var w in words)
                            every &= page.IndexOf(w) >= 0;
                        if (every)
                            on[p] = 1;
                        if (to >= all.Length)
                            break;
                        i = to;
                    }
                }
                return on.Count == 0 ? null : (Book: b, On: on, Loose: loose, Times: on.Values.Sum()) as (Book Book, SortedDictionary<int, int> On, bool Loose, int Times)?;
            }).Where(r => r is not null).Select(r => r!.Value).ToList();
            if (mine != asked)
                return null;
            var top = found.OrderBy(r => r.Loose).ThenByDescending(r => r.Times).ThenBy(r => r.Book.Head.Path, StringComparer.OrdinalIgnoreCase).Take(most).Select(r =>
            {
                var best = r.On.OrderByDescending(p => p.Value).ThenBy(p => p.Key).Take(3).OrderBy(p => p.Key).ToList();
                var shown = best.Select(p => p.Key).ToHashSet();
                return new Result(r.Book.Head.Path, r.Loose, r.Times, r.On.Count, [.. best.Select(p => new Hit(p.Key, p.Value, r.Book.Text(p.Key)))], [.. r.On.Keys.Where(p => !shown.Contains(p)).Take(400)]);
            }).ToList();
            return (top, found.Sum(r => r.On.Count));
        }
        finally { door.ExitReadLock(); }
    }
    // Someone is about to search: what is on the disk is brought near, so that the first word is found as fast as the next.
    public void Warm()
    {
        Read();
        door.EnterReadLock();
        try
        {
            books.Values.Where(b => b.Head.Plain > 0).AsParallel().ForAll(b => _ = b.Plain.Length);
        }
        finally { door.ExitReadLock(); }
    }
    public void Dispose()
    {
        door.EnterWriteLock();
        try
        {
            foreach (var b in books.Values)
                b.Dispose();
            books.Clear();
        }
        finally { door.ExitWriteLock(); }
    }
}
