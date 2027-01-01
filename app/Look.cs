using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;

namespace Milori;

// The two sets of colours, the same as in the page's styles/tokens.css
public static partial class Look
{
    static readonly Dictionary<string, (string Dark, string Light)> Colors = new()
    {
        ["Surface"] = ("#131615", "#dde1df"),
        ["Raised"] = ("#1d2020", "#f6f7f7"),
        ["Text"] = ("#e8ecea", "#1a1e1d"),
        ["Quiet"] = ("#a7b0ac", "#56605c"),
        ["Hover"] = ("#14ffffff", "#0f1a1e1d"),
        ["Press"] = ("#26ffffff", "#1f1a1e1d"),
        ["Line"] = ("#1fffffff", "#1f1a1e1d"),
        ["Accent"] = ("#3fd69b", "#0b6b57"),
    };
    public static bool Dark { get; private set; } = true;
    public static bool Glass { get; set; } = true; // under glass everything is round, the tabs too
    public static System.Drawing.Color Desk => Dark ? Glass ? System.Drawing.Color.Black : System.Drawing.Color.FromArgb(0x30, 0x34, 0x33) : System.Drawing.Color.FromArgb(0xdc, 0xdf, 0xde);
    public static bool SystemIsDark() => Microsoft.Win32.Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "AppsUseLightTheme", 1) is 0;

    // Under dark glass the bar with the tabs is as black as what is behind the pages, so that the window is one piece.
    public static void Use(bool dark, Window window)
    {
        Dark = dark;
        foreach (var (name, c) in Colors)
        {
            var b = new SolidColorBrush((Color)ColorConverter.ConvertFromString(dark ? Glass && name == "Surface" ? "#000000" : c.Dark : c.Light));
            b.Freeze();
            Application.Current.Resources[name] = b;
        }
        nint handle = new WindowInteropHelper(window).Handle;
        if (handle == 0)
            return;
        int on = dark ? 1 : 0;
        DwmSetWindowAttribute(handle, 20, ref on, 4); // the window's own edge
    }
    // Round corners and the shadow of Windows 11 for a window that draws its own edge
    public static void Round(nint window)
    {
        int dark = Dark ? 1 : 0, round = 2;
        DwmSetWindowAttribute(window, 20, ref dark, 4);
        DwmSetWindowAttribute(window, 33, ref round, 4);
    }
    [LibraryImport("dwmapi.dll")] private static partial int DwmSetWindowAttribute(nint window, int what, ref int value, int size);
}
