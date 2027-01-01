using System.IO;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;

namespace Milori;

// A piece of the screen: the screen stands still, a rectangle is drawn on it, and what is inside goes to the whiteboard or the
// clipboard. It is a picture in a window without edges over that same screen, counted in the screen's own dots, so that nothing is
// stretched on a screen with a scale. A test has no window: it moves and chooses through the same methods.
public sealed partial class Piece
{
    const int Least = 4; // dots; a smaller drag was not meant
    readonly Capture shot;
    readonly BitmapSource picture;
    readonly Grid root = new() { Cursor = Cursors.Cross, Focusable = true, Background = Brushes.Black, FocusVisualStyle = null };
    readonly System.Windows.Shapes.Path shade = new() { Fill = new SolidColorBrush(Color.FromArgb(0x80, 0, 0, 0)), IsHitTestVisible = false };
    readonly Rectangle edge = new() { StrokeThickness = 1, Stroke = Brushes.White, IsHitTestVisible = false, SnapsToDevicePixels = true };
    readonly Border bar = new() { CornerRadius = new(10), Padding = new(4), BorderThickness = new(1), Cursor = Cursors.Arrow, Visibility = Visibility.Collapsed, HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Top }, hint = new() { CornerRadius = new(10), Padding = new(14, 7, 14, 8), Margin = new(0, 24, 0, 0), IsHitTestVisible = false, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Top };
    HwndSource? window; Point from; bool drawing, over, front;
    public Int32Rect Area { get; private set; }
    public event Action<byte[]?, bool>? Done; // the piece as a PNG (nothing when it was given up), and whether it is for the whiteboard

    public Piece(Capture shot, bool hidden)
    {
        this.shot = shot;
        picture = BitmapSource.Create(shot.Width, shot.Height, 96, 96, PixelFormats.Bgr32, null, shot.Dots, shot.Width * 4);
        picture.Freeze();
        var still = new Image { Source = picture, Stretch = Stretch.Fill, IsHitTestVisible = false };
        RenderOptions.SetBitmapScalingMode(still, BitmapScalingMode.NearestNeighbor);
        foreach (var b in new[] { bar, hint })
        {
            b.SetResourceReference(Border.BackgroundProperty, "Raised");
            b.SetResourceReference(Border.BorderBrushProperty, "Line");
        }
        var words = new TextBlock { Text = "Drag around what you want. Esc cancels.", FontSize = 15 };
        words.SetResourceReference(TextBlock.ForegroundProperty, "Text");
        hint.Child = words;
        bar.Child = new StackPanel { Orientation = Orientation.Horizontal, Children = { Choice("Whiteboard", true), Choice("Copy", false) } };
        foreach (UIElement e in new UIElement[] { still, shade, edge, hint, bar })
            root.Children.Add(e);
        edge.HorizontalAlignment = HorizontalAlignment.Left;
        edge.VerticalAlignment = VerticalAlignment.Top;
        if (hidden)
        {
            Lay();
            return;
        }
        const int Popup = unchecked((int)0x8000_0000);
        window = new HwndSource(new HwndSourceParameters("Milori: a piece of the screen") { WindowStyle = Popup, ExtendedWindowStyle = 0x88, PositionX = shot.X, PositionY = shot.Y, Width = shot.Width, Height = shot.Height });
        window.RootVisual = root;
        window.AddHook(Hook);
        root.MouseLeftButtonDown += (_, e) => { if (InBar(e.OriginalSource)) return; var p = At(); Down(p.X, p.Y); root.CaptureMouse(); };
        root.MouseMove += (_, _) => { if (drawing) { var p = At(); Move(p.X, p.Y); } };
        root.MouseLeftButtonUp += (_, _) => { if (!drawing) return; var p = At(); Up(p.X, p.Y); root.ReleaseMouseCapture(); };
        root.MouseRightButtonDown += (_, _) => Cancel();
        root.KeyDown += (_, e) =>
        {
            if (e.Key == Key.Escape)
                Cancel();
            else if (e.Key == Key.Enter)
                Choose(true);
            else if (e.Key == Key.C && Keyboard.Modifiers == ModifierKeys.Control)
                Choose(false);
            else
                return;
            e.Handled = true;
        };
        root.SizeChanged += (_, _) => Lay();
        ShowWindow(window.Handle, 5);
        SetForegroundWindow(window.Handle);
        Keyboard.Focus(root);
        Lay();
    }
    double K => window is null ? shot.Scale : VisualTreeHelper.GetDpi(root).DpiScaleX;
    Point At()
    {
        GetCursorPos(out var p);
        return new(p.X - shot.X, p.Y - shot.Y);
    }
    bool InBar(object source)
    {
        for (var d = source as DependencyObject; d is not null; d = VisualTreeHelper.GetParent(d))
            if (d == bar)
                return true;
        return false;
    }
    Button Choice(string name, bool board)
    {
        var b = new Button { Focusable = false, Tag = new CornerRadius(7), Content = new TextBlock { Text = name, Margin = new(16, 0, 16, 1), FontSize = 15, FontFamily = new("Segoe UI") } };
        b.SetResourceReference(FrameworkElement.StyleProperty, "Chrome");
        b.Width = double.NaN;
        b.Height = 38;
        b.Click += (_, _) => Choose(board);
        return b;
    }

    // All places are in dots of the screen, from its own corner.
    Point Inside(double x, double y) => new(Math.Clamp(Math.Round(x), 0, shot.Width), Math.Clamp(Math.Round(y), 0, shot.Height));
    public void Down(double x, double y)
    {
        if (over)
            return;
        drawing = true;
        from = Inside(x, y);
        Area = default;
        hint.Visibility = bar.Visibility = Visibility.Collapsed;
        Lay();
    }
    public void Move(double x, double y)
    {
        if (over || !drawing)
            return;
        var r = new Rect(from, Inside(x, y));
        Area = new((int)r.X, (int)r.Y, (int)r.Width, (int)r.Height);
        Lay();
    }
    public void Up(double x, double y)
    {
        if (over || !drawing)
            return;
        Move(x, y);
        drawing = false;
        if (Area.Width < Least || Area.Height < Least)
        {
            Area = default;
            hint.Visibility = Visibility.Visible;
        }
        else
            bar.Visibility = Visibility.Visible;
        Lay();
    }
    public void Choose(bool board)
    {
        if (over || drawing || Area.Width == 0)
            return;
        var png = new PngBitmapEncoder();
        png.Frames.Add(BitmapFrame.Create(new CroppedBitmap(picture, Area)));
        using var all = new MemoryStream();
        png.Save(all);
        End(all.ToArray(), board);
    }
    public void Cancel()
    {
        if (!over)
            End(null, false);
    }
    void End(byte[]? png, bool board)
    {
        over = true;
        if (window is { } w)
        {
            window = null;
            ShowWindow(w.Handle, 0);
            root.Dispatcher.BeginInvoke(w.Dispose);
        }
        Done?.Invoke(png, board);
    }

    void Lay()
    {
        double k = K, wide = shot.Width / k, high = shot.Height / k;
        if (window is null)
        {
            root.Measure(new(wide, high));
            root.Arrange(new(0, 0, wide, high));
        }
        var area = new Rect(Area.X / k, Area.Y / k, Area.Width / k, Area.Height / k);
        bool some = Area.Width > 0 && Area.Height > 0;
        shade.Data = new CombinedGeometry(GeometryCombineMode.Exclude, new RectangleGeometry(new(0, 0, wide, high)), some ? new RectangleGeometry(area) : Geometry.Empty);
        edge.Visibility = some ? Visibility.Visible : Visibility.Collapsed;
        edge.StrokeThickness = 1 / k;
        edge.Margin = new(area.X - 1 / k, area.Y - 1 / k, 0, 0);
        edge.Width = area.Width + 2 / k;
        edge.Height = area.Height + 2 / k; // one dot, all of it outside the piece
        // Under the piece, at its right end; above it, or inside it, when there is no room
        if (bar.Visibility == Visibility.Visible)
        {
            bar.Margin = default;
            bar.Measure(new(double.PositiveInfinity, double.PositiveInfinity));
            var s = bar.DesiredSize;
            double y = area.Bottom + 8;
            if (y + s.Height > high)
                y = area.Top - 8 - s.Height;
            if (y < 0)
                y = area.Bottom - 8 - s.Height;
            bar.Margin = new(Math.Clamp(area.Right - s.Width, 0, Math.Max(0, wide - s.Width)), Math.Max(0, y), 0, 0);
        }
    }
    // For tests: what the window would show, dot for dot
    public void Shot(string file)
    {
        Lay();
        root.UpdateLayout();
        var r = new RenderTargetBitmap(shot.Width, shot.Height, 96 * K, 96 * K, PixelFormats.Pbgra32);
        r.Render(root);
        var p = new PngBitmapEncoder();
        p.Frames.Add(BitmapFrame.Create(r));
        using var o = File.Create(file);
        p.Save(o);
    }

    nint Hook(nint w, int message, nint a, nint b, ref bool handled)
    {
        const int Active = 0x06; // another window was called to the front: the screen under it is not this one any more
        if (message == Active)
        {
            if ((a & 0xffff) != 0)
                front = true;
            else if (front)
                root.Dispatcher.BeginInvoke(Cancel);
        }
        return 0;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Spot
    {
        public int X, Y;
    }
    [LibraryImport("user32.dll")][return: MarshalAs(UnmanagedType.Bool)] private static partial bool GetCursorPos(out Spot p);
    [LibraryImport("user32.dll")][return: MarshalAs(UnmanagedType.Bool)] private static partial bool ShowWindow(nint window, int how);
    [LibraryImport("user32.dll")][return: MarshalAs(UnmanagedType.Bool)] private static partial bool SetForegroundWindow(nint window);
}
