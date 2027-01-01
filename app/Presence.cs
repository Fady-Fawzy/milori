using System.Runtime.InteropServices;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using Microsoft.Win32;

namespace Milori;

// What of the application is there when its window is not: the shortcut that works in every program, the small icon beside the
// clock, and starting with Windows. The last two only when the person asked for them.
public sealed partial class Presence : IDisposable
{
    const int Pressed = 0x0312, Icon = 0x8001;
    readonly HwndSource ear;
    readonly bool test;
    readonly uint again = RegisterWindowMessageW("TaskbarCreated");
    ContextMenu? menu;
    bool seen;
    int held;
    public event Action? Asked, Opened;
    public event Action<int>? Also; public Func<(string Text, Action Run)[]> Menu = () => [];

    public Presence(bool test)
    {
        this.test = test;
        ear = new HwndSource(new HwndSourceParameters("ReadPDF.ear") { WindowStyle = 0, ExtendedWindowStyle = 0x80 });
        ear.AddHook(Hear);
    }

    // Keys are written as "Ctrl+Alt+D". False when they are no shortcut, or when Windows or another program has them already.
    public bool Hold(string keys, int id = 1)
    {
        if ((held & 1 << id) != 0)
            UnregisterHotKey(ear.Handle, id);
        held &= ~(1 << id);
        if (keys.Length == 0)
            return true;
        var (how, key) = Read(keys);
        if (key == Key.None)
            return false;
        if (test && key is < Key.F13 or > Key.F24)
            return true; // a test never takes keys that a person could press
        if (!RegisterHotKey(ear.Handle, id, how | 0x4000, (uint)KeyInterop.VirtualKeyFromKey(key)))
            return false;
        held |= 1 << id;
        return true;
    }
    static (uint, Key) Read(string keys)
    {
        uint how = 0;
        var key = Key.None;
        foreach (string p in keys.Split('+'))
            switch (p)
            {
                case "Ctrl":
                    how |= 2;
                    break;
                case "Alt":
                    how |= 1;
                    break;
                case "Shift":
                    how |= 4;
                    break;
                case "Win":
                    how |= 8;
                    break;
                default:
                    if (p.Length == 1 && char.IsAsciiDigit(p[0]))
                        key = Key.D0 + (p[0] - '0');
                    else if (!char.IsAsciiDigit(p.FirstOrDefault()) && Enum.TryParse<Key>(p, true, out var k))
                        key = k;
                    break;
            }
        return key is >= Key.F1 and <= Key.F24 or Key.PrintScreen || (how & ~4u) != 0 ? (how, key) : (0, Key.None); // a letter alone would be taken from every program
    }

    public void Show(bool on)
    {
        if (on == seen || test)
            return;
        seen = on;
        var d = Data();
        if (on)
        {
            d.Flags = 7;
            d.Message = Icon;
            d.Picture = Own();
            d.Tip = "Milori";
        }
        Shell_NotifyIconW(on ? 0u : 2u, ref d);
    }
    static nint own; static nint Own()
    {
        if (own == 0)
            ExtractIconExW(Environment.ProcessPath!, 0, 0, out own, 1);
        return own;
    }
    Note Data() => new() { Size = Marshal.SizeOf<Note>(), Window = ear.Handle, Id = 1, Tip = "", Info = "", Title = "" };

    nint Hear(nint w, int message, nint a, nint b, ref bool handled)
    {
        if (message == Pressed)
        {
            handled = true;
            if (a == 1)
                Asked?.Invoke();
            else
                Also?.Invoke((int)a);
        }
        else if (message == Icon)
        {
            int what = (int)(b & 0xffff);
            if (what is 0x0202 or 0x0203)
                Opened?.Invoke();
            else if (what == 0x0205)
                Choices();
        }
        // The taskbar was started anew
        else if (message == (int)again && seen)
        {
            seen = false;
            Show(true);
        }
        return 0;
    }
    void Choices()
    {
        menu = new ContextMenu();
        // A single _ would mark a letter
        foreach (var (text, run) in Menu())
        {
            if (text.Length == 0)
            {
                menu.Items.Add(new Separator());
                continue;
            }
            var item = new MenuItem { Header = text.Replace("_", "__") };
            item.Click += (_, _) => run();
            menu.Items.Add(item);
        }
        SetForegroundWindow(ear.Handle);
        menu.IsOpen = true;
    }
    public void Dispose()
    {
        for (int id = 1; id <= 3; id++)
            Hold("", id);
        Show(false);
        ear.Dispose();
    }

    const string Run = @"Software\Microsoft\Windows\CurrentVersion\Run";
    public static bool Starts => Registry.CurrentUser.OpenSubKey(Run)?.GetValue("ReadPDF") is string;
    public static void Start(bool on)
    {
        using var k = Registry.CurrentUser.CreateSubKey(Run);
        if (on)
            k.SetValue("ReadPDF", $"\"{Environment.ProcessPath}\" --quiet");
        else
            k.DeleteValue("ReadPDF", false);
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Note
    {
        public int Size;
        public nint Window;
        public uint Id, Flags;
        public int Message;
        public nint Picture;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Tip;
        public uint State, Mask;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string Info;
        public uint Version;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string Title;
        public uint More;
        public Guid Guid;
        public nint Large;
    }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)][return: MarshalAs(UnmanagedType.Bool)] static extern bool Shell_NotifyIconW(uint what, ref Note n);
    [LibraryImport("shell32.dll", StringMarshalling = StringMarshalling.Utf16)] private static partial uint ExtractIconExW(string file, int at, nint large, out nint small, uint count);
    [LibraryImport("user32.dll")][return: MarshalAs(UnmanagedType.Bool)] private static partial bool RegisterHotKey(nint window, int id, uint how, uint key);
    [LibraryImport("user32.dll")][return: MarshalAs(UnmanagedType.Bool)] private static partial bool UnregisterHotKey(nint window, int id);
    [LibraryImport("user32.dll", StringMarshalling = StringMarshalling.Utf16)] private static partial uint RegisterWindowMessageW(string name);
    [LibraryImport("user32.dll")][return: MarshalAs(UnmanagedType.Bool)] private static partial bool SetForegroundWindow(nint window);
}
