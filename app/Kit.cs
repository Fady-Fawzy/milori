using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Shapes;

namespace Milori;

// One bar of tools for everything that is open side by side. The pages have no bars of their own then: what is pressed here is done in
// the pane in use, and the pen in the hand is the same in all of them (site/kit.js is the page's side of it).
public partial class MainWindow
{
    // What a page says of itself: whether it can be written on, what is in the hand, and where in the file it is
    sealed record Hand(bool Can, bool On, string Tool, string Kind, string Form, string[] Colors, string? Color, bool Undo, bool Redo, int Page, int Count, int Zoom, bool Board);
    static readonly JsonSerializerOptions Plain = new(JsonSerializerDefaults.Web);

    // The signs of the pages (ui/icons.js), on a square of 20
    static readonly Dictionary<string, string> Signs = new()
    {
        ["read"] = "M5.500 3.500l9.500 7-4.300.9 2.400 4.700-2 1-2.400-4.700-3.200 3z",
        ["pen"] = "M12.600 4.100l3.300 3.300L7.200 16.100l-4 .7.7-4zM10.600 6.100l3.300 3.300",
        ["highlighter"] = "M12.700 3.200l4.100 4.100-6.300 6.200H6.500V9.500zM6.500 11.300L4.200 13.500h2.300M3.500 17h13",
        ["eraser"] = "M8.200 15.300L4 11.100a1.300 1.300 0 0 1 0-1.800l5.400-5.400a1.300 1.300 0 0 1 1.800 0l4.600 4.600a1.300 1.300 0 0 1 0 1.800l-5 5zM6.700 6.600l6.400 6.400M7 17h9.500",
        ["lasso"] = "M7.200 12.900C4.700 12.300 3 10.700 3 8.700 3 6 6.100 3.800 10 3.800s7 2.200 7 4.900-3.100 4.900-7 4.900M10 13.500a1.700 1.700 0 1 1-3.400 0 1.700 1.700 0 0 1 3.400 0zM8.300 15.200c0 1.200-.8 2-2.100 2.100",
        ["cover"] = "M3.500 6.500h13v7.500H8.500l-5-5zM3.500 9h5v5",
        ["hand"] = "M10 3v14M3 10h14M10 3L8 5M10 3l2 2M10 17l-2-2M10 17l2-2M3 10l2-2M3 10l2 2M17 10l-2-2M17 10l-2 2",
        ["line"] = "M4 16L16 4",
        ["arrow"] = "M4 16L16 4M9.500 4H16v6.500",
        ["twoway"] = "M4 16L16 4M10.500 4H16v5.500M4 10.500V16h5.500",
        ["axes"] = "M4.500 3v12.500H17M2.300 5.200L4.500 3l2.200 2.200M14.800 13.300l2.200 2.200-2.200 2.200",
        ["box"] = "M3.500 5.500h13v9h-13z",
        ["ellipse"] = "M3 10a7 5 0 1 0 14 0 7 5 0 1 0-14 0z",
        ["triangle"] = "M10 4l7 12H3z",
        ["diamond"] = "M10 3l7 7-7 7-7-7z",
        ["tune"] = "M3.500 6.500h7M14.500 6.500h2M3.500 13.500h2M9.500 13.500h7M14.500 6.500a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM9.500 13.500a2 2 0 1 1-4 0 2 2 0 0 1 4 0z",
        ["undo"] = "M7 4L3.500 7.500 7 11M3.500 7.500h8.250a4.250 4.250 0 0 1 0 8.500H8",
        ["redo"] = "M13 4l3.500 3.500L13 11M16.500 7.500H8.250a4.250 4.250 0 0 0 0 8.500H12",
        ["picture"] = "M4.500 4h11a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM3.500 13.300l3.700-3.800 3.300 3.300 2-2 4 4M13.700 7.700a.9.9 0 1 1-1.800 0 .9.9 0 0 1 1.800 0z",
        ["paste"] = "M7.500 4.500H6A1.500 1.500 0 0 0 4.500 6v9A1.500 1.500 0 0 0 6 16.500h8a1.500 1.500 0 0 0 1.500-1.500V6A1.500 1.500 0 0 0 14 4.500h-1.500M8.500 3h3a1 1 0 0 1 1 1v1a1 1 0 0 1-1 1h-3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z",
        ["up"] = "M5 12l5-5 5 5",
        ["down"] = "M5 8l5 5 5-5",
        ["minus"] = "M5 10h10",
        ["plus"] = "M5 10h10M10 5v10",
        ["find"] = "M13.500 8.750a4.750 4.750 0 1 1-9.500 0 4.750 4.750 0 0 1 9.500 0zM12.200 12.200l4.300 4.300",
        ["board"] = "M4.500 3.500h11A1.500 1.500 0 0 1 17 5v7a1.500 1.500 0 0 1-1.500 1.500h-11A1.500 1.500 0 0 1 3 12V5a1.500 1.500 0 0 1 1.500-1.500zM6.300 10c1-2.900 2.100-3 2.500-1.300s1.500 1.600 2.200 0 1.800-1.500 2.500-.2M7.700 13.500L6.200 17M12.300 13.500l1.500 3.500",
        ["menu"] = "M4 5.500h12M4 10h12M4 14.500h12",
    };
    static readonly (string Name, string Said)[] Forms = [("line", "Line"), ("arrow", "Arrow"), ("twoway", "Two-way arrow"), ("axes", "Axes"), ("box", "Rectangle"), ("ellipse", "Ellipse"), ("triangle", "Triangle"), ("diamond", "Diamond")];

    readonly Dictionary<string, Button> kit = [];
    readonly Dictionary<string, TextBlock> kitNames = [];
    readonly StackPanel dabs = new() { Orientation = Orientation.Horizontal, Margin = new(5, 0, 0, 0) };
    readonly TextBox kitPage = new() { Width = 40, Height = 32, FontSize = 15, TextAlignment = TextAlignment.Center, VerticalContentAlignment = VerticalAlignment.Center, BorderThickness = new(0), Padding = new(0) };
    readonly TextBlock kitCount = new() { FontSize = 15, VerticalAlignment = VerticalAlignment.Center, Margin = new(6, 0, 4, 0) }, kitZoom = new() { FontSize = 15, VerticalAlignment = VerticalAlignment.Center, TextAlignment = TextAlignment.Center, Width = 48 };
    StackPanel? pages, zooms;
    object? hand;      // what is in the hand of all pages: { on, tool, kind }, as the page said it
    Sheet? alone;      // the one that had the whole window last
    Sheet? settingsAt; // where the settings of the pen are open
    Sheet? inUse;
    bool sharing;

    // The bar serves the pane in use, or the one beside it when nothing can be written on that one, such as the library.
    Sheet Served => shown.Now?.Can == true ? shown : Across().FirstOrDefault(s => s.Now?.Can == true) ?? shown;
    static string NameOf(Sheet s) => s.Path ?? "library";

    static FrameworkElement Sign(string name)
    {
        var p = new Path { Data = Geometry.Parse(Signs[name]), StrokeThickness = 1.4, StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round, StrokeLineJoin = PenLineJoin.Round };
        p.SetBinding(Shape.StrokeProperty, new System.Windows.Data.Binding("Foreground") { RelativeSource = new(System.Windows.Data.RelativeSourceMode.FindAncestor, typeof(Button), 1) });
        var on = new Canvas { Width = 20, Height = 20 };
        on.Children.Add(p);
        return new Viewbox { Width = 22, Height = 22, Child = on };
    }
    Button Key_(string id, string sign, string name, string tip, Action press, bool named = true)
    {
        var words = new TextBlock { Text = name, Style = (Style)FindResource("Name") };
        var inside = new StackPanel { Orientation = Orientation.Horizontal };
        inside.Children.Add(Sign(sign));
        if (named)
        {
            inside.Children.Add(words);
            kitNames[id] = words;
        }
        var b = new Button { Style = (Style)FindResource("Named"), Height = 40, Padding = new(named ? 10 : 9, 0, named ? 11 : 9, 0), Content = inside, ToolTip = tip };
        System.Windows.Automation.AutomationProperties.SetName(b, name);
        b.Click += (_, _) => press();
        return kit[id] = b;
    }
    static Border Gap() { var b = new Border { Width = 1, Height = 24, Margin = new(5, 0, 5, 0) }; b.SetResourceReference(Border.BackgroundProperty, "Line"); return b; }

    void MakeKit()
    {
        if (kit.Count > 0)
            return;
        var left = new StackPanel { Orientation = Orientation.Horizontal, Margin = new(6, 0, 0, 0) };
        var right = new StackPanel { Orientation = Orientation.Horizontal, Margin = new(0, 0, 8, 0) };
        left.Children.Add(Key_("read", "read", "Read", "Read and pick words, without a pen", () => Do("read")));
        left.Children.Add(Key_("pen", "pen", "Pen", "Pen (P). Press again for its settings.", () => Take("pen")));
        left.Children.Add(Key_("highlighter", "highlighter", "Highlighter", "Highlighter (H). Press again for its settings.", () => Take("highlighter")));
        left.Children.Add(Key_("eraser", "eraser", "Eraser", "Eraser (E). Press again for its settings.", () => Take("eraser")));
        left.Children.Add(Key_("lasso", "lasso", "Select", "Pick writing and pictures, to move or copy them (L)", () => Do("lasso")));
        left.Children.Add(Key_("shape", "arrow", "Shapes", "Shapes and more tools (G)", ShapeMenu));
        left.Children.Add(dabs);
        left.Children.Add(Key_("tune", "tune", "Pen settings", "Thickness, colour and opacity", () => Settings(kit["tune"]), false));
        left.Children.Add(Gap());
        left.Children.Add(Key_("undo", "undo", "Undo", "Undo (Ctrl+Z)", () => Do("undo"), false));
        left.Children.Add(Key_("redo", "redo", "Redo", "Redo (Ctrl+Y)", () => Do("redo"), false));
        left.Children.Add(Gap());
        left.Children.Add(Key_("picture", "picture", "Picture", "Put a picture on the page", () => Pictures(Served)));
        left.Children.Add(Key_("paste", "paste", "Paste", "Put what was copied on the page (Ctrl+V)", Paste));

        pages = new() { Orientation = Orientation.Horizontal };
        pages.Children.Add(Key_("previous", "up", "Previous page", "Previous page", () => Do("previous"), false));
        pages.Children.Add(new Border { Child = kitPage, CornerRadius = new(16), Padding = new(4, 0, 4, 0), VerticalAlignment = VerticalAlignment.Center });
        ((Border)pages.Children[1]).SetResourceReference(Border.BackgroundProperty, "Raised");
        pages.Children.Add(kitCount);
        pages.Children.Add(Key_("next", "down", "Next page", "Next page", () => Do("next"), false));
        pages.Children.Add(Gap());
        zooms = new() { Orientation = Orientation.Horizontal };
        zooms.Children.Add(Key_("zoom-out", "minus", "Zoom out", "Zoom out (Ctrl+-)", () => Do("zoom-out"), false));
        zooms.Children.Add(kitZoom);
        zooms.Children.Add(Key_("zoom-in", "plus", "Zoom in", "Zoom in (Ctrl++)", () => Do("zoom-in"), false));
        zooms.Children.Add(Gap());
        right.Children.Add(pages);
        right.Children.Add(zooms);
        right.Children.Add(Key_("find", "find", "Search", "Search in this file (Ctrl+F)", () => Do("find")));
        right.Children.Add(Key_("board", "board", "Board", "The whiteboard of this file (B)", () => Do("board")));
        right.Children.Add(Key_("menu", "menu", "Menu", "Everything else", () => Do("menu")));
        foreach (var t in new[] { kitCount, kitZoom })
            t.SetResourceReference(TextBlock.ForegroundProperty, "Text");
        kitPage.SetResourceReference(TextBox.ForegroundProperty, "Text");
        kitPage.Background = Brushes.Transparent;
        kitPage.SetResourceReference(TextBox.CaretBrushProperty, "Text");
        System.Windows.Automation.AutomationProperties.SetName(kitPage, "Page number");
        kitPage.GotKeyboardFocus += (_, _) => kitPage.SelectAll();
        kitPage.LostKeyboardFocus += (_, _) => Kit();
        kitPage.KeyDown += (_, e) =>
        {
            if (e.Key is not (Key.Return or Key.Escape))
                return;
            e.Handled = true;
            if (e.Key == Key.Return && int.TryParse(kitPage.Text, out int n)) // digits of every script
                Do("page", n);
            Give(Served.View);
        };
        var row = new DockPanel { LastChildFill = false };
        DockPanel.SetDock(right, Dock.Right);
        row.Children.Add(right);
        row.Children.Add(left);
        KitRow.Child = row;
        KitRow.SizeChanged += (_, e) => { if (e.WidthChanged) { Room_(); Kit(); } };
        Rounded();
    }
    void Rounded()
    {
        foreach (var b in kit.Values)
            b.Tag = new CornerRadius(Look.Glass ? 20 : 8);
    }

    /* What it does */
    void Do(string name, object? value = null)
    {
        Served.Bridge?.Send("tool", new { name, value });
        settingsAt?.Bridge?.Send("tool", new { name = "close" });
        settingsAt = null;
    }
    // Pressed once more, a tool that is in the hand shows its settings.
    void Take(string tool)
    {
        if (Served.Now is { On: true } now && now.Tool == tool)
            Settings(kit[tool]);
        else
            Do(tool);
    }
    // They hang under their button, in the pane that lies there.
    void Settings(Button under)
    {
        double x = under.TranslatePoint(new(under.ActualWidth / 2, 0), Stage).X;
        var at = tree.Leaves().OrderBy(l => l.Place.Y).ThenBy(l => Math.Abs(l.Place.X + l.Place.Width / 2 - x)).FirstOrDefault(l => x >= l.Place.X && x <= l.Place.Right && ((Sheet)l.It!).Bridge is not null);
        var s = (Sheet?)at?.It ?? Served;
        if (settingsAt is { } old && old != s)
            old.Bridge?.Send("tool", new { name = "close" });
        settingsAt = s;
        s.Bridge?.Send("tool", new { name = "settings", value = Math.Round(x - (Leaf(s)?.Place.X ?? 0)) });
    }
    void ShapeMenu()
    {
        var m = new ContextMenu { PlacementTarget = kit["shape"], Placement = PlacementMode.Bottom };
        void Row(string sign, string said, Action press, string keys = "")
        {
            var inside = new StackPanel { Orientation = Orientation.Horizontal };
            var p = Sign(sign);
            ((Path)((Canvas)((Viewbox)p).Child).Children[0]).SetResourceReference(Shape.StrokeProperty, "Text");
            inside.Children.Add(p);
            inside.Children.Add(new TextBlock { Text = said, Margin = new(12, 0, 0, 0), VerticalAlignment = VerticalAlignment.Center });
            var i = new MenuItem { Header = inside, InputGestureText = keys };
            i.Click += (_, _) => press();
            m.Items.Add(i);
        }
        foreach (var (name, said) in Forms)
            Row(name, said, () => Do("shape", name));
        m.Items.Add(new Separator());
        Row("cover", "Cover words to learn", () => Do("cover"), "C");
        Row("hand", "Move the page by hand", () => Do("hand"), "T");
        if (!start.Hidden)
            m.IsOpen = true;
    }
    void Pictures(Sheet s)
    {
        if (start.Hidden)
            return;
        var d = new Microsoft.Win32.OpenFileDialog { Filter = "Pictures|*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp;*.avif", Multiselect = true, Title = "Put a picture on the page" };
        if (d.ShowDialog(this) == true)
            Pictures(s, d.FileNames);
    }
    static void Pictures(Sheet s, string[] files) => s.Bridge?.Send("pictures", new { files = files.Select(f => new { url = Pages.Reach(f), name = System.IO.Path.GetFileName(f) }) });

    // Pages may not read the clipboard by themselves. Pressing the button is the person's own Ctrl+V, given to the page.
    void Paste()
    {
        var s = Served;
        if (start.Hidden || s.View is not { } v)
            return;
        bool some = true;
        try
        {
            some = Clipboard.GetDataObject()?.GetFormats(false).Length > 0;
        }
        catch (COMException) { } // another program has it at this moment
        s.Bridge?.Send("tool", new { name = some ? "middle" : "nothing" });
        if (!some)
            return;
        Give(v);
        Dispatcher.BeginInvoke(System.Windows.Threading.DispatcherPriority.Background, () =>
        {
            foreach (var (key, up) in new[] { (0x11, 0), (0x56, 0), (0x56, 2), (0x11, 2) })
                keybd_event((byte)key, 0, up, 0);
        });
    }
    [LibraryImport("user32.dll")] private static partial void keybd_event(byte key, byte scan, int how, nint more);

    // The pane under the mouse, for what is pasted: it is in use from then on.
    Point? mouseForTest;
    string? Hovered()
    {
        if (!GetCursorPos(out var at) && mouseForTest is null || !Many)
            return null;
        var p = mouseForTest ?? Stage.PointFromScreen(new(at.X, at.Y));
        if (tree.Leaves().FirstOrDefault(l => l.Place.Contains(p))?.It is not Sheet s || s.Now?.Can != true)
            return null;
        if (s != shown)
            Select(s);
        return NameOf(s);
    }
    [StructLayout(LayoutKind.Sequential)] struct Dot { public int X, Y; }
    [LibraryImport("user32.dll")][return: MarshalAs(UnmanagedType.Bool)] private static partial bool GetCursorPos(out Dot at);

    /* What it shows */
    void TeachKit(Sheet s, Bridge b)
    {
        b.On("kit", a => { s.Now = a.Deserialize<Hand>(Plain); if (s == Served || s == shown) Kit(); });
        b.On("held", a =>
        {
            hand = a.Clone();
            foreach (var o in Across())
                if (o != s)
                    o.Bridge?.Send("hold", hand);
        });
        b.On("sharing", _ => Task.FromResult<object?>(new { on = sharing && Leaf(s) is not null, lead = false, hand, name = NameOf(s) }));
        b.On("under", _ => Task.FromResult<object?>(Hovered()));
        b.On("pick-picture", _ => Pictures(s));
    }
    // Called whenever the panes have changed, or another one is in use
    void Share()
    {
        if (!Many || full)
            alone = shown;
        bool on = Many && !full;
        if (on)
            MakeKit();
        if (on != sharing)
        {
            sharing = on;
            KitRow.Visibility = on ? Visibility.Visible : Visibility.Collapsed;
            if (on)
                hand = null;
        }
        var lead = hand is null ? alone is { } a && Leaf(a) is not null ? a : shown : null;
        foreach (var s in sheets.Append(library))
        {
            bool part = on && Leaf(s) is not null;
            if (part == s.Shares && !(part && s == lead))
                continue;
            s.Shares = part;
            if (!part)
                s.Now = null;
            s.Bridge?.Send("share", new { on = part, lead = s == lead, hand });
        }
        if (inUse is { } old && old != shown && on)
            old.Bridge?.Send("away");
        inUse = shown;
        if (on)
            Kit();
    }
    void Kit()
    {
        if (!sharing || kit.Count == 0)
            return;
        var now = Served.Now;
        bool can = now?.Can == true;
        foreach (string t in new[] { "pen", "highlighter", "eraser", "lasso" })
            Lit(kit[t], can && now!.On && now.Tool == t);
        Lit(kit["read"], can && !now!.On);
        Lit(kit["shape"], can && now!.On && now.Tool is "shape" or "cover" or "hand");
        Lit(kit["board"], can && now!.Board);
        string sign = now is { On: true, Tool: "cover" or "hand" } ? now.Tool : now is { On: true, Tool: "shape" } && Signs.ContainsKey(now.Form) ? now.Form : "arrow";
        Data(kit["shape"], sign);
        foreach (var b in kit.Values)
            Can(b, can);
        Can(kit["undo"], now?.Undo == true);
        Can(kit["redo"], now?.Redo == true);
        bool paged = now?.Count > 0;
        pages!.IsEnabled = paged;
        pages.Opacity = paged ? 1 : .35;
        Can(kit["find"], paged);
        Can(kit["board"], paged);
        Can(kit["previous"], paged && now!.Page > 1);
        Can(kit["next"], paged && now!.Page < now.Count);
        if (!kitPage.IsKeyboardFocused)
            kitPage.Text = paged ? now!.Page.ToString() : "";
        kitCount.Text = paged ? $"/ {now!.Count}" : "";
        kitZoom.Text = can ? $"{now!.Zoom}%" : "";
        // The room of the colours stays, so that nothing moves from under the hand
        bool inks = can && now!.On && now.Colors.Length > 0, tuned = inks || can && now!.On && now.Tool == "eraser";
        dabs.Visibility = lean > 7 ? Visibility.Collapsed : inks ? Visibility.Visible : Visibility.Hidden;
        kit["tune"].Visibility = lean > 6 ? Visibility.Collapsed : tuned ? Visibility.Visible : Visibility.Hidden;
        string key = inks ? string.Join(' ', now!.Colors) + now.Color + Look.Dark : "";
        if (inks && !Equals(dabs.Tag, key))
        {
            dabs.Tag = key;
            dabs.Children.Clear();
            foreach (string c in now!.Colors)
                dabs.Children.Add(Dab(c, c == now.Color));
        }
        while (dabs.Children.Count < 4)
            dabs.Children.Add(Dab("#808080", false));
        static void Can(Button b, bool can)
        {
            b.IsEnabled = can;
            b.Opacity = can ? 1 : .35;
        }
        static void Data(Button b, string sign)
        {
            var p = (Path)((Canvas)((Viewbox)((StackPanel)b.Content).Children[0]).Child).Children[0];
            if (!Equals(p.Tag, sign))
            {
                p.Tag = sign;
                p.Data = Geometry.Parse(Signs[sign]);
            }
        }
    }
    Button Dab(string color, bool on)
    {
        var dot = new Grid { Width = 31, Height = 40 };
        var ring = new Ellipse { Width = 29, Height = 29, StrokeThickness = 2 };
        if (on)
            ring.SetResourceReference(Shape.StrokeProperty, "Accent");
        var ink = new Ellipse { Width = on ? 20 : 23, Height = on ? 20 : 23, Fill = new SolidColorBrush((Color)ColorConverter.ConvertFromString(color)), StrokeThickness = 1 };
        ink.SetResourceReference(Shape.StrokeProperty, "Line");
        dot.Children.Add(ring);
        dot.Children.Add(ink);
        var b = new Button { Style = (Style)FindResource("Named"), Height = 40, Padding = new(0), Margin = new(0), Content = dot, ToolTip = on ? "This colour is in use" : "Take this colour" };
        System.Windows.Automation.AutomationProperties.SetName(b, $"Colour {color}");
        b.Click += (_, _) => Do("color", color);
        return b;
    }
    // Everything has its name as long as there is room. Without it first the names go that the signs say as well, and at last what is also in the menu.
    double? tight;
    int lean;
    static void Fresh(DependencyObject e)
    {
        (e as UIElement)?.InvalidateMeasure();
        for (int i = 0; i < VisualTreeHelper.GetChildrenCount(e); i++)
            Fresh(VisualTreeHelper.GetChild(e, i));
    }
    void Room_()
    {
        if (KitRow.Child is not DockPanel row || KitRow.ActualWidth < 1)
            return;
        tight = KitRow.ActualWidth;
        string[] more = ["find", "board", "menu"], things = ["picture", "paste"];
        for (int less = 0; less < 9; less++)
        {
            lean = less;
            foreach (var (id, name) in kitNames)
                name.Visibility = less < (more.Contains(id) ? 1 : things.Contains(id) ? 2 : 3) ? Visibility.Visible : Visibility.Collapsed;
            zooms!.Visibility = less < 4 ? Visibility.Visible : Visibility.Collapsed;
            pages!.Visibility = less < 6 ? Visibility.Visible : Visibility.Collapsed;
            kit["board"].Visibility = kit["paste"].Visibility = less < 5 ? Visibility.Visible : Visibility.Collapsed;
            kit["picture"].Visibility = less < 7 ? Visibility.Visible : Visibility.Collapsed;
            foreach (var (part, end) in new (UIElement, int)[] { (dabs, 8), (kit["tune"], 7) })
                part.Visibility = less >= end ? Visibility.Collapsed : part.Visibility == Visibility.Collapsed ? Visibility.Hidden : part.Visibility;
            Fresh(row);
            row.Measure(new(double.PositiveInfinity, 60));
            if (row.Children.Cast<UIElement>().Sum(e => e.DesiredSize.Width) <= tight - 8)
                break;
        }
        Fresh(row);
    }
    // For tests: presses a button of the bar, and says what it shows
    object KitForTest(JsonElement a)
    {
        if (a.TryGetProperty("press", out var p) && kit.TryGetValue(p.GetString()!, out var b) && b.IsEnabled && b.IsVisible)
            b.RaiseEvent(new RoutedEventArgs(ButtonBase.ClickEvent));
        if (a.TryGetProperty("color", out var c))
            Do("color", c.GetString());
        if (a.TryGetProperty("shape", out var f))
            Do("shape", f.GetString());
        if (a.TryGetProperty("page", out var n))
            Do("page", n.GetInt32());
        if (a.TryGetProperty("pictures", out var files))
            Pictures(Served, [.. files.EnumerateArray().Select(x => x.GetString()!)]);
        if (a.TryGetProperty("mouse", out var m))
            mouseForTest = new(m[0].GetDouble() * Stage.ActualWidth, m[1].GetDouble() * Stage.ActualHeight);
        UpdateLayout();
        return new
        {
            seen = KitRow.IsVisible,
            now = Served.Now,
            of = NameOf(Served),
            lit = kit.Where(k => k.Value.Foreground == FindResource("Accent")).Select(k => k.Key),
            named = kitNames.Where(k => k.Value.IsVisible).Select(k => k.Key),
            there = kit.Where(k => k.Value.IsVisible).Select(k => k.Key),
            able = kit.Where(k => k.Value.IsEnabled).Select(k => k.Key),
            wide = KitRow.ActualWidth,
            used = KitRow.Child is DockPanel r ? r.Children.Cast<FrameworkElement>().Sum(e => e.ActualWidth) : 0,
            high = KitRow.ActualHeight
        };
    }
}
