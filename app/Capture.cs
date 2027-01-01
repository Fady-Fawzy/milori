using System.Buffers.Binary;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace Milori;

// What one screen shows at this moment, and where that screen is. Four bytes for each dot: blue, green, red, and one unused.
public sealed partial record Capture(int X, int Y, int Width, int Height, double Scale, byte[] Dots)
{
    // The screen that the mouse is on. A test gives a picture instead, and never sees what is really on the screen.
    public static Capture Take(bool test)
    {
        if (test)
            return Picture(Environment.GetEnvironmentVariable("MILORI_SCREEN") ?? throw new InvalidOperationException("A test has to bring its own picture of a screen"));
        GetCursorPos(out var at);
        nint monitor = MonitorFromPoint(at, 2);
        var info = new Info { Size = Marshal.SizeOf<Info>() };
        if (!GetMonitorInfoW(monitor, ref info))
            throw new InvalidOperationException("Windows did not say where the screen is");
        var r = info.Whole;
        int w = r.Right - r.Left, h = r.Bottom - r.Top;
        double scale = GetDpiForMonitor(monitor, 0, out uint dpi, out _) == 0 ? dpi / 96.0 : 1;
        var dots = new byte[w * h * 4];
        nint screen = GetDC(0), copy = CreateCompatibleDC(screen), bitmap = 0, was = 0;
        try
        {
            var head = new Head { Size = 40, Width = w, Height = -h, Planes = 1, Bits = 32 };
            bitmap = CreateDIBSection(screen, ref head, 0, out nint bits, 0, 0);
            if (bitmap == 0)
                throw new InvalidOperationException("There is no memory for a picture of the screen");
            was = SelectObject(copy, bitmap);
            if (!BitBlt(copy, 0, 0, w, h, screen, r.Left, r.Top, 0x00CC0020 | 0x40000000))
                throw new InvalidOperationException("Windows did not give a picture of the screen");
            GdiFlush();
            Marshal.Copy(bits, dots, 0, dots.Length);
        }
        finally { if (was != 0) SelectObject(copy, was); if (bitmap != 0) DeleteObject(bitmap); DeleteDC(copy); _ = ReleaseDC(0, screen); }
        return new(r.Left, r.Top, w, h, Whole(w, h, scale), dots);
    }
    // The scale nearest to that of the screen at which both sides are whole numbers of the page's own units. Else the page would be
    // a part of a dot larger than the screen, and every letter on it a little blurred.
    static double Whole(int w, int h, double scale)
    {
        int a = w, b = h;
        while (b != 0)
            (a, b) = (b, a % b);
        return a / Math.Max(1, Math.Round(a / scale));
    }
    static Capture Picture(string file)
    {
        var p = new FormatConvertedBitmap(BitmapFrame.Create(new Uri(file), BitmapCreateOptions.None, BitmapCacheOption.OnLoad), PixelFormats.Bgr32, null, 0);
        var dots = new byte[p.PixelWidth * p.PixelHeight * 4];
        p.CopyPixels(dots, p.PixelWidth * 4, 0);
        double scale = double.TryParse(Environment.GetEnvironmentVariable("MILORI_SCALE"), CultureInfo.InvariantCulture, out double s) ? s : 1;
        return new(-20000, -20000, p.PixelWidth, p.PixelHeight, Whole(p.PixelWidth, p.PixelHeight, scale), dots);
    }

    // A PDF of one page, as large as the screen, with every dot exactly as it was. It is packed on all cores at once, because
    // someone is waiting for it.
    public void Write(string file)
    {
        int parts = Math.Clamp(Environment.ProcessorCount / 2, 1, 12), each = (Height + parts - 1) / parts, wide = Width * 3 + 1;
        var packed = new byte[parts][];
        var sums = new (uint A, uint B, int Length)[parts];
        Parallel.For(0, parts, i =>
        {
            int from = Math.Min(Height, i * each), to = Math.Min(Height, from + each);
            var rows = new byte[(to - from) * wide];
            for (int y = from; y < to; y++)
            {
                var row = rows.AsSpan((y - from) * wide, wide);
                row[0] = 2; // each dot as its difference from the one above, which on a screen is mostly nothing
                ReadOnlySpan<byte> now = Dots.AsSpan(y * Width * 4, Width * 4), above = y > 0 ? Dots.AsSpan((y - 1) * Width * 4, Width * 4) : default;
                if (y == 0)
                    for (int s = 0, d = 1; s < now.Length; s += 4, d += 3)
                    {
                        row[d] = now[s + 2];
                        row[d + 1] = now[s + 1];
                        row[d + 2] = now[s];
                    }
                else
                    for (int s = 0, d = 1; s < now.Length; s += 4, d += 3)
                    {
                        row[d] = (byte)(now[s + 2] - above[s + 2]);
                        row[d + 1] = (byte)(now[s + 1] - above[s + 1]);
                        row[d + 2] = (byte)(now[s] - above[s]);
                    }
            }
            using var o = new MemoryStream(rows.Length / 8);
            using (var z = new DeflateStream(o, CompressionLevel.Fastest, true))
            {
                z.Write(rows);
                if (i < parts - 1)
                {
                    z.Flush();
                    packed[i] = o.ToArray();
                }
            }
            packed[i] ??= o.ToArray();
            sums[i] = Sum(rows);
        });
        // The parts end on whole bytes, so they follow one another as if they had been packed as one.
        uint a = 1, b = 0;
        foreach (var (A, B, length) in sums)
        {
            b = (uint)((b + B + (ulong)(a + 65520) * (ulong)length) % 65521);
            a = (a + A + 65520) % 65521;
        }
        var tail = new byte[4];
        BinaryPrimitives.WriteUInt32BigEndian(tail, b << 16 | a);
        int size = 2 + packed.Sum(p => p.Length) + 4;

        string N(double v) => v.ToString("0.####", CultureInfo.InvariantCulture);
        string w = N(Width / Scale * .75), h = N(Height / Scale * .75), draw = $"q {w} 0 0 {h} 0 0 cm /S Do Q", id = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)); // its own id: two screens that look the same are not the same page
        string beside = file + ".new";
        var at = new List<long>();
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        using (var f = new FileStream(beside, FileMode.Create, FileAccess.Write, FileShare.None, 1 << 16))
        {
            void Put(string s) => f.Write(Encoding.Latin1.GetBytes(s));
            void Begin(string s)
            {
                at.Add(f.Position);
                Put($"{at.Count} 0 obj\n{s}");
            }
            Put("%PDF-1.7\n%\u00e2\u00e3\u00cf\u00d3\n");
            Begin("<</Type/Catalog/Pages 2 0 R>>\nendobj\n");
            Begin("<</Type/Pages/Kids[3 0 R]/Count 1>>\nendobj\n");
            Begin($"<</Type/Page/Parent 2 0 R/MediaBox[0 0 {w} {h}]/Resources<</XObject<</S 5 0 R>>>>/Contents 4 0 R>>\nendobj\n");
            Begin($"<</Length {draw.Length}>>stream\n{draw}\nendstream\nendobj\n");
            Begin($"<</Type/XObject/Subtype/Image/Width {Width}/Height {Height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/FlateDecode/DecodeParms<</Predictor 15/Colors 3/BitsPerComponent 8/Columns {Width}>>/Length {size}>>stream\n");
            f.Write([0x78, 0x01]);
            foreach (var p in packed)
                f.Write(p);
            f.Write(tail);
            Put("\nendstream\nendobj\n");
            Begin($"<</Producer(Milori)/CreationDate(D:{DateTime.UtcNow:yyyyMMddHHmmss}Z)>>\nendobj\n");
            long table = f.Position;
            Put($"xref\n0 {at.Count + 1}\n0000000000 65535 f \n");
            foreach (long p in at)
                Put($"{p:0000000000} 00000 n \n");
            Put($"trailer\n<</Size {at.Count + 1}/Root 1 0 R/Info 6 0 R/ID[<{id}><{id}>]>>\nstartxref\n{table}\n%%EOF\n");
        }
        File.Move(beside, file, true);
    }
    static (uint, uint, int) Sum(byte[] all)
    {
        uint a = 1, b = 0;
        for (int i = 0; i < all.Length;)
        {
            int end = Math.Min(all.Length, i + 5552);
            for (; i < end; i++)
            {
                a += all[i];
                b += a;
            }
            a %= 65521;
            b %= 65521;
        }
        return (a, b, all.Length);
    }

    [StructLayout(LayoutKind.Sequential)]
    struct Spot
    {
        public int X, Y;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Area
    {
        public int Left, Top, Right, Bottom;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Info
    {
        public int Size; public Area Whole, Work; public uint Flags;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Head
    {
        public int Size, Width, Height; public short Planes, Bits; public int Packing, Length, X, Y, Used, Important;
    }
    [LibraryImport("user32.dll")][return: MarshalAs(UnmanagedType.Bool)] private static partial bool GetCursorPos(out Spot p);
    [LibraryImport("user32.dll")] private static partial nint MonitorFromPoint(Spot p, uint how);
    [LibraryImport("user32.dll")][return: MarshalAs(UnmanagedType.Bool)] private static partial bool GetMonitorInfoW(nint monitor, ref Info i);
    [LibraryImport("shcore.dll")] private static partial int GetDpiForMonitor(nint monitor, int kind, out uint x, out uint y);
    [LibraryImport("user32.dll")] private static partial nint GetDC(nint window);
    [LibraryImport("user32.dll")] private static partial int ReleaseDC(nint window, nint dc);
    [LibraryImport("gdi32.dll")] private static partial nint CreateCompatibleDC(nint dc);
    [LibraryImport("gdi32.dll")] private static partial nint CreateDIBSection(nint dc, ref Head h, uint use, out nint bits, nint section, uint offset);
    [LibraryImport("gdi32.dll")] private static partial nint SelectObject(nint dc, nint what);
    [LibraryImport("gdi32.dll")][return: MarshalAs(UnmanagedType.Bool)] private static partial bool BitBlt(nint to, int x, int y, int w, int h, nint from, int fx, int fy, uint how);
    [LibraryImport("gdi32.dll")][return: MarshalAs(UnmanagedType.Bool)] private static partial bool GdiFlush();
    [LibraryImport("gdi32.dll")][return: MarshalAs(UnmanagedType.Bool)] private static partial bool DeleteObject(nint what);
    [LibraryImport("gdi32.dll")][return: MarshalAs(UnmanagedType.Bool)] private static partial bool DeleteDC(nint dc);
}
