using System.IO;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media.Imaging;
using Microsoft.Web.WebView2.Core;

namespace Milori;

// Writing on the whole screen. The screen is taken as it is at that moment, made a PDF of one page, and shown by the same reader in
// a window without edges over that same screen. So every pen works on it, and what was written stays in the library.
// The page is kept ready beforehand, asleep; the window comes only when the picture is drawn on it, so nothing flashes.
public sealed partial class Overlay(Start start, Task<CoreWebView2Environment> engine, Action changed)
{
    HwndSource? window;
    CoreWebView2Controller? page;
    Bridge? bridge;
    TaskCompletionSource loaded = new(), drawn = new();
    Task? making;
    string? file;
    bool on, shown;
    (int X, int Y, int W, int H) place;
    public string Folder { get; } = Path.Combine(start.Data, "screens");
    public bool On => on;
    public Action<CoreWebView2, Bridge>? Made; public Bridge? Page => page is null ? null : bridge; // for the copies of the notes

    public Action? Began; // the person writes on the screen
    public Task Ready() => making is { IsFaulted: false } ? making : making = Make(); // a page that could not be made is tried again the next time
    async Task Make()
    {
        const int Popup = unchecked((int)0x8000_0000), Clip = 0x0200_0000;
        window?.Dispose();
        window = new HwndSource(new HwndSourceParameters("Milori: writing on the screen") { WindowStyle = Popup | Clip, ExtendedWindowStyle = 0, PositionX = -20000, PositionY = -20000, Width = 800, Height = 600 });
        window.AddHook(Hook);
        page = await (await engine).CreateCoreWebView2ControllerAsync(window.Handle);
        page.IsVisible = false;
        page.ShouldDetectMonitorScaleChanges = false;
        page.DefaultBackgroundColor = Look.Desk;
        page.Bounds = new(0, 0, 800, 600);
        var web = page.CoreWebView2;
        Pages.Prepare(web, start);
        web.Settings.AreDefaultScriptDialogsEnabled = false;
        // The page itself asks before it lets go of ink
        web.ScriptDialogOpening += (_, e) =>
        {
            if (e.Kind == CoreWebView2ScriptDialogKind.Beforeunload)
                e.Accept();
        };
        Pages.Mend(web, () => Lost(false), () => Lost(true), () => Lost(true));
        var b = bridge = new Bridge(web, Pages.Origin);
        Made?.Invoke(web, b);
        b.On("screen-ready", _ => loaded.TrySetResult());
        b.On("screen-drawn", _ => drawn.TrySetResult());
        b.On("screen-done", a => Done(a.GetProperty("kept").GetBoolean(), a.GetProperty("away").GetBoolean()));
        b.On("reach", a => Task.FromResult<object?>(Pages.Reach(a.GetProperty("path").GetString()!)));
        b.On("key", a => { if (a.GetProperty("key").GetString() == "W") b.Send("finish"); });
        b.On("copy", a => { Copy(Convert.FromBase64String(a.GetProperty("png").GetString()!)); return Task.FromResult<object?>(null); });
        b.On("save-picture", a => Task.FromResult<object?>(Save(Convert.FromBase64String(a.GetProperty("png").GetString()!))));
        web.Navigate(Pages.Origin + "index.html?screen");
        await Task.WhenAny(loaded.Task, Task.Delay(8000));
    }
    void Lost(bool all)
    {
        on = shown = false;
        if (window is not null)
            ShowWindow(window.Handle, 0);
        loaded = new();
        drawn.TrySetResult();
        // Each line was saved as it was written
        if (!all)
        {
            page!.CoreWebView2.Navigate(Pages.Origin + "index.html?screen");
            return;
        }
        making = null;
        page = null;
        bridge = null;
        window?.Dispose();
        window = null;
    }

    // The shortcut: takes the screen, or closes what it brought.
    public async Task Toggle()
    {
        if (on)
        {
            if (shown)
                bridge!.Send("finish");
            return;
        }
        on = true;
        Began?.Invoke();
        try
        {
            App.Step("asked");
            var screen = Capture.Take(start.Hidden);
            App.Step("taken");
            string to = file = Path.Combine(Folder, $"Screen {DateTime.Now:yyyy-MM-dd HH.mm.ss}.pdf");
            var written = Task.Run(() => screen.Write(to));
            await Ready();
            await loaded.Task.WaitAsync(TimeSpan.FromSeconds(8));
            drawn = new();
            // Until it is drawn it waits above all screens, where nobody sees it, but at its full size
            place = (screen.X, screen.Y, screen.Width, screen.Height);
            int above = start.Hidden ? -20000 : (int)GetSystemMetrics(77) - screen.Height - 200;
            SetWindowPos(window!.Handle, 1, screen.X, above, screen.Width, screen.Height, 0x0010 | 0x0040);
            page!.RasterizationScale = screen.Scale;
            page.Bounds = new(0, 0, screen.Width, screen.Height);
            page.IsVisible = true;
            await written;
            App.Step("written");
            bridge!.Send("screen", new
            {
                url = new Uri(to).AbsoluteUri,
                width = screen.Width,
                height = screen.Height,
                scale = screen.Scale
            });
            await Task.WhenAny(drawn.Task, Task.Delay(3000));
            App.Step("drawn");
            if (!on)
                return;
            shown = true;
            if (start.Hidden)
                return; // what went wrong, if anything did, is said on the page
            SetWindowPos(window.Handle, -1, place.X, place.Y, place.W, place.H, 0x0040);
            SetForegroundWindow(window.Handle);
            page.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
        }
        catch (Exception x)
        {
            App.Fault(x, "screen");
            on = shown = false;
            if (window is not null)
                ShowWindow(window.Handle, 0);
            Forget();
            if (!start.Hidden)
                MessageBox.Show($"The screen could not be opened for writing.\n\n{x.Message}", "Milori");
        }
    }
    // The page has saved all ink before it says this.
    void Done(bool kept, bool away)
    {
        ShowWindow(window!.Handle, 0);
        page!.IsVisible = false;
        on = shown = false;
        if (!kept)
            Forget();
        else if (away)
            Remove(file!, start.Hidden);
        file = null;
        changed();
        loaded = new();
        page.CoreWebView2.Navigate(Pages.Origin + "index.html?screen");
    }
    void Forget()
    {
        try
        {
            if (file is not null)
                File.Delete(file);
        }
        catch (Exception x) when (x is IOException or UnauthorizedAccessException) { }
    }
    // Into the recycle bin, so it can come back with its notes. Only what this window has made can be removed in here.
    public void Remove(string path, bool test)
    {
        path = Path.GetFullPath(path);
        if (!string.Equals(Path.GetDirectoryName(path), Folder, StringComparison.OrdinalIgnoreCase) || !File.Exists(path))
            return;
        if (test)
            File.Delete(path);
        else
            Microsoft.VisualBasic.FileIO.FileSystem.DeleteFile(path, Microsoft.VisualBasic.FileIO.UIOption.OnlyErrorDialogs, Microsoft.VisualBasic.FileIO.RecycleOption.SendToRecycleBin);
    }

    public void Copy(byte[] png)
    {
        // A test never touches the real clipboard
        if (start.Hidden)
        {
            File.WriteAllBytes(Path.Combine(start.Data, "copied.png"), png);
            return;
        }
        var picture = BitmapFrame.Create(new MemoryStream(png), BitmapCreateOptions.None, BitmapCacheOption.OnLoad);
        var data = new DataObject();
        data.SetImage(picture);
        data.SetData("PNG", new MemoryStream(png));
        for (int i = 0; ; i++)
            try
            {
                Clipboard.SetDataObject(data, true);
                return;
            }
            catch (COMException) when (i < 8) { Thread.Sleep(30); } // another program is using it
    }
    bool Save(byte[] png)
    {
        if (start.Hidden)
        {
            File.WriteAllBytes(Path.Combine(start.Data, "saved.png"), png);
            return true;
        }
        SetWindowPos(window!.Handle, -2, 0, 0, 0, 0, 0x0013);
        var d = new Microsoft.Win32.SaveFileDialog { Title = "Save as a picture", Filter = "Picture|*.png", FileName = Path.GetFileNameWithoutExtension(file) + ".png", InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.MyPictures) };
        var owner = new Window { Width = 0, Height = 0, WindowStyle = WindowStyle.None, ShowInTaskbar = false, ShowActivated = false, Opacity = 0, AllowsTransparency = true };
        new WindowInteropHelper(owner).Owner = window.Handle;
        try
        {
            owner.Show();
            if (d.ShowDialog(owner) != true)
                return false;
            File.WriteAllBytes(d.FileName, png);
            return true;
        }
        finally { owner.Close(); SetForegroundWindow(window.Handle); page!.MoveFocus(CoreWebView2MoveFocusReason.Programmatic); }
    }
    public Task Leave() => bridge is not null && on ? bridge.Ask("leave", 3000) : Task.CompletedTask;
    // Gives everything back. The next press of the keys makes it anew, which takes a moment longer.
    public void Free()
    {
        if (on || page is null || making is { IsCompleted: false })
            return;
        making = null;
        loaded = new();
        bridge = null;
        Dispose();
    }
    public void Dispose()
    {
        page?.Close();
        window?.Dispose();
        page = null;
        window = null;
    }

    nint Hook(nint w, int message, nint a, nint b, ref bool handled)
    {
        const int Active = 0x06, Shut = 0x10, Size = 0x05, Scaled = 0x02E0;
        // It lies over everything only while it is being used, so another window can always be called to the front.
        if (message == Active && shown)
        {
            SetWindowPos(w, (a & 0xffff) == 0 ? -2 : -1, 0, 0, 0, 0, 0x0013);
            if ((a & 0xffff) != 0)
                page?.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
        }
        else if (message == Shut)
        {
            handled = true;
            if (shown)
                bridge?.Send("finish");
        }
        else if (message == Size && page is not null && on)
            page.Bounds = new(0, 0, (int)(b & 0xffff), (int)(b >> 16 & 0xffff));
        else if (message == Scaled)
            handled = true; // it is as large as its screen, whatever the scale
        return 0;
    }
    [LibraryImport("user32.dll")][return: MarshalAs(UnmanagedType.Bool)] private static partial bool ShowWindow(nint window, int how);
    [LibraryImport("user32.dll")][return: MarshalAs(UnmanagedType.Bool)] private static partial bool SetWindowPos(nint window, nint after, int x, int y, int w, int h, uint how);
    [LibraryImport("user32.dll")][return: MarshalAs(UnmanagedType.Bool)] private static partial bool SetForegroundWindow(nint window);
    [LibraryImport("user32.dll")] private static partial int GetSystemMetrics(int what);
}
