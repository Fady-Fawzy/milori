using System.Runtime.InteropServices;

namespace Milori;

// Windows' own reader of words in pictures, spoken to directly. The ready-made bindings for it would add 25 MB to the application
// for these few calls. Every number is the place of a method in its interface, as the Windows headers list them.
static unsafe partial class Ocr
{
    public readonly record struct Word(double X0, double Y0, double X1, double Y1, string Text);

    static readonly Guid Statics = new("5BFFA85A-3384-3540-9940-699120D428A8"), Bitmaps = new("C99FEB69-2D62-4D47-A6B3-4FDB6A07FDF8"), Memory = new("FBC4DD2A-245B-11E4-AF98-689423260CF8"), Bytes = new("5B0D3235-4DBA-4D44-865E-8F1D0E4FD04D"), Closable = new("30D5A829-7FA4-4026-83BB-D75BAE4EA99E"), Info = new("00000036-0000-0000-C000-000000000046");
    const int Gray8 = 62, Write = 2;

    [LibraryImport("combase.dll")] private static partial int RoGetActivationFactory(nint name, in Guid iid, out nint factory);
    [LibraryImport("combase.dll", StringMarshalling = StringMarshalling.Utf16)] private static partial int WindowsCreateString(string text, int length, out nint s);
    [LibraryImport("combase.dll")] private static partial int WindowsDeleteString(nint s);
    [LibraryImport("combase.dll")] private static partial char* WindowsGetStringRawBuffer(nint s, out uint length);

    static void* Slot(nint o, int n) => (*(void***)o)[n];
    static void Check(int hr) => Marshal.ThrowExceptionForHR(hr);
    static nint Get(nint o, int n)
    {
        nint r;
        Check(((delegate* unmanaged<nint, nint*, int>)Slot(o, n))(o, &r));
        return r;
    }
    static int Number(nint o, int n)
    {
        int r;
        Check(((delegate* unmanaged<nint, int*, int>)Slot(o, n))(o, &r));
        return r;
    }
    static nint At(nint list, int i)
    {
        nint r;
        Check(((delegate* unmanaged<nint, uint, nint*, int>)Slot(list, 6))(list, (uint)i, &r));
        return r;
    }
    static nint As(nint o, in Guid iid)
    {
        Check(Marshal.QueryInterface(o, in iid, out nint r));
        return r;
    }
    static void Free(nint o)
    {
        if (o != 0)
            Marshal.Release(o);
    }
    static string Text(nint o, int n)
    {
        nint s = Get(o, n);
        try
        {
            return new string(WindowsGetStringRawBuffer(s, out uint length), 0, (int)length);
        }
        finally { _ = WindowsDeleteString(s); }
    }
    static nint Factory(string type, in Guid iid)
    {
        Check(WindowsCreateString(type, type.Length, out nint name));
        try
        {
            Check(RoGetActivationFactory(name, in iid, out nint f));
            return f;
        }
        finally { _ = WindowsDeleteString(name); }
    }
    static void Shut(nint o)
    {
        if (o == 0)
            return;
        if (Marshal.QueryInterface(o, in Closable, out nint c) == 0)
        {
            ((delegate* unmanaged<nint, int>)Slot(c, 6))(c);
            Free(c);
        }
        Free(o);
    }

    // The longest side a picture may have
    public static int Largest
    {
        get
        {
            nint s = Factory("Windows.Media.Ocr.OcrEngine", Statics);
            try
            {
                return Number(s, 6);
            }
            finally { Free(s); }
        }
    }

    // One language, ready to read. It may be used for one picture at a time.
    public sealed class Engine : IDisposable
    {
        nint engine; public readonly string Tag;
        Engine(nint engine, string tag)
        {
            this.engine = engine;
            Tag = tag;
        }
        // Every installed language that the person can read pictures in, as `ar-SA`, without anything being made ready
        public static List<string> Installed()
        {
            var tags = new List<string>();
            nint s = Factory("Windows.Media.Ocr.OcrEngine", Statics), list = 0;
            try
            {
                list = Get(s, 7);
                for (int i = 0, n = Number(list, 7); i < n; i++)
                {
                    nint language = At(list, i);
                    try
                    {
                        tags.Add(Ocr.Text(language, 6));
                    }
                    finally { Free(language); }
                }
                return tags;
            }
            finally { Free(list); Free(s); }
        }
        public static Engine? Open(string tag)
        {
            nint s = Factory("Windows.Media.Ocr.OcrEngine", Statics), list = 0;
            try
            {
                list = Get(s, 7);
                for (int i = 0, n = Number(list, 7); i < n; i++)
                {
                    nint language = At(list, i);
                    try
                    {
                        if (Ocr.Text(language, 6) != tag)
                            continue;
                        nint e;
                        Check(((delegate* unmanaged<nint, nint, nint*, int>)Slot(s, 9))(s, language, &e));
                        return e == 0 ? null : new(e, tag);
                    }
                    finally { Free(language); }
                }
                return null;
            }
            finally { Free(list); Free(s); }
        }
        // The words of a grey picture, line by line, with their places in it
        public List<List<Word>> Read(byte[] grey, int width, int height, CancellationToken stop)
        {
            nint bitmaps = 0, bitmap = 0, running = 0, info = 0, result = 0, lines = 0;
            try
            {
                bitmaps = Factory("Windows.Graphics.Imaging.SoftwareBitmap", Bitmaps);
                Check(((delegate* unmanaged<nint, int, int, int, nint*, int>)Slot(bitmaps, 6))(bitmaps, Gray8, width, height, &bitmap));
                Fill(bitmap, grey, width, height);
                stop.ThrowIfCancellationRequested();
                Check(((delegate* unmanaged<nint, nint, nint*, int>)Slot(engine, 6))(engine, bitmap, &running));
                info = As(running, in Info);
                int state;
                while ((state = Number(info, 7)) == 0)
                {
                    if (stop.WaitHandle.WaitOne(3))
                    {
                        ((delegate* unmanaged<nint, int>)Slot(info, 9))(info);
                        stop.ThrowIfCancellationRequested();
                    }
                }
                if (state != 1)
                    Check(Number(info, 8));
                result = Get(running, 8);
                lines = Get(result, 6);
                // A page that lies askew is read straightened: the places are turned back to where they are on the picture.
                double turn = 0;
                nint angle = Get(result, 7);
                if (angle != 0)
                {
                    double a;
                    Check(((delegate* unmanaged<nint, double*, int>)Slot(angle, 6))(angle, &a));
                    Free(angle);
                    turn = a * Math.PI / 180;
                }
                double cos = Math.Cos(turn), sin = Math.Sin(turn), cx = width / 2.0, cy = height / 2.0;
                var page = new List<List<Word>>();
                float* r = stackalloc float[4];
                for (int i = 0, n = Number(lines, 7); i < n; i++)
                {
                    nint line = At(lines, i), words = 0;
                    try
                    {
                        words = Get(line, 6);
                        var read = new List<Word>();
                        for (int j = 0, m = Number(words, 7); j < m; j++)
                        {
                            nint word = At(words, j);
                            try
                            {
                                Check(((delegate* unmanaged<nint, float*, int>)Slot(word, 6))(word, r));
                                double x = r[0] + r[2] / 2 - cx, y = r[1] + r[3] / 2 - cy, mx = cx + x * cos - y * sin, my = cy + x * sin + y * cos, hw = r[2] / 2, hh = r[3] / 2;
                                read.Add(new(mx - hw, my - hh, mx + hw, my + hh, Ocr.Text(word, 7)));
                            }
                            finally { Free(word); }
                        }
                        page.Add(read);
                    }
                    finally { Free(words); Free(line); }
                }
                return page;
            }
            finally { Free(lines); Free(result); Free(info); Free(running); Shut(bitmap); Free(bitmaps); }
        }
        static void Fill(nint bitmap, byte[] grey, int width, int height)
        {
            nint buffer = 0, memory = 0, reference = 0, bytes = 0;
            try
            {
                Check(((delegate* unmanaged<nint, int, nint*, int>)Slot(bitmap, 15))(bitmap, Write, &buffer));
                memory = As(buffer, in Memory);
                reference = Get(memory, 6);
                bytes = As(reference, in Bytes);
                int* plane = stackalloc int[4];
                Check(((delegate* unmanaged<nint, int, int*, int>)Slot(buffer, 7))(buffer, 0, plane));
                byte* at;
                uint size;
                Check(((delegate* unmanaged<nint, byte**, uint*, int>)Slot(bytes, 3))(bytes, &at, &size));
                for (int y = 0; y < height; y++)
                    grey.AsSpan(y * width, width).CopyTo(new Span<byte>(at + plane[0] + y * plane[3], width));
            }
            finally { Free(bytes); Shut(reference); Free(memory); Shut(buffer); }
        }
        public void Dispose()
        {
            Free(engine);
            engine = 0;
        }
    }
}
