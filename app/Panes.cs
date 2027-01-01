using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Threading;

namespace Milori;

// Several things side by side in the one window: up to four panes, each with a PDF, a whiteboard or the library.

// What a pane can show
public interface IPane
{
    UIElement? View { get; }
}

// The layout as a tree: a pane, or parts beside one another (Down: above one another). It is also what Memory keeps.
public sealed class Node
{
    public const double Gap = 4, Edge = 2, Narrow = 320, Low = 220;
    public string? Path { get; set; }
    public bool Active { get; set; } // only in what is kept
    public bool Down { get; set; }
    public double Size { get; set; } = 1;
    public List<Node>? Parts { get; set; }
    internal IPane? It; internal Rect Place;

    internal IEnumerable<Node> Leaves() => Parts is null ? [this] : Parts.SelectMany(p => p.Leaves());
    internal IEnumerable<Node> Splits() => Parts is null ? [] : Parts.SelectMany(p => p.Splits()).Prepend(this);
    internal Node? Find(IPane it) => Leaves().FirstOrDefault(l => l.It == it);
    internal Node Copy() => new() { It = It, Down = Down, Size = Size, Place = Place, Parts = Parts?.Select(p => p.Copy()).ToList() };
    internal Node Kept(IPane shown, Func<IPane, string?> path) => new() { Path = It is null ? null : path(It), Active = It == shown, Down = Down, Size = Size, Parts = Parts?.Select(p => p.Kept(shown, path)).ToList() };

    // The tree as it was kept; a pane whose file is gone goes with it, and nothing is shown twice.
    internal static Node? Again(Node? kept, Func<string?, IPane?> find, HashSet<IPane> used)
    {
        if (kept is null)
            return null;
        if (kept.Parts is null)
            return find(kept.Path) is { } it && used.Count < 4 && used.Add(it) ? new()
            {
                It = it,
                Size = Fair(kept.Size),
                Active = kept.Active
            } : null;
        var parts = kept.Parts.Select(p => Again(p, find, used)).OfType<Node>().ToList();
        if (parts.Count == 0)
            return null;
        return new Node { Down = kept.Down, Size = Fair(kept.Size), Parts = parts }.Tidy();
        static double Fair(double size) => size > 0 && double.IsFinite(size) ? size : 1;
    }
    Node Tidy()
    {
        if (Parts is null)
            return this;
        if (Parts.Count == 1)
        {
            Parts[0].Size = Size;
            return Parts[0];
        }
        for (int i = Parts.Count - 1; i >= 0; i--)
            if (Parts[i] is { Parts: { } inner } p && p.Down == Down)
            {
                double all = inner.Sum(o => o.Size);
                foreach (var o in inner)
                    o.Size *= p.Size / all;
                Parts.RemoveAt(i);
                Parts.InsertRange(i, inner);
            }
        return this;
    }
    internal Node? Without(IPane it)
    {
        if (Parts is null)
            return It == it ? null : this;
        Parts = Parts.Select(p => p.Without(it)).OfType<Node>().ToList();
        return Parts.Count == 0 ? null : Tidy();
    }
    // A new pane at one side of another. Parts that lie the same way share the room equally.
    internal void Split(Node at, bool down, bool first, IPane it)
    {
        var added = new Node { It = it };
        if (Splits().FirstOrDefault(s => s.Parts!.Contains(at)) is { } whole && whole.Down == down)
        {
            whole.Parts!.Insert(whole.Parts.IndexOf(at) + (first ? 0 : 1), added);
            foreach (var p in whole.Parts)
                p.Size = 1;
            return;
        }
        var old = new Node { It = at.It };
        at.It = null;
        at.Down = down;
        at.Parts = first ? [added, old] : [old, added];
    }
    // Four panes are always two and two, each staying near where it was.
    internal Node Grid(Size room)
    {
        Lay(new Rect(room));
        var four = Leaves().OrderBy(l => l.Place.X + l.Place.Width / 2).ToList();
        return new()
        {
            Parts = [.. four.Chunk(2).Select(two => new Node { Down = true, Parts = [.. two.OrderBy(l => l.Place.Y + l.Place.Height / 2).Select(l => new Node { It = l.It })] })]
        };
    }

    internal Size Least()
    {
        if (Parts is null)
            return new(Narrow, Low);
        var each = Parts.Select(p => p.Least()).ToList();
        double gaps = Gap * (each.Count - 1);
        return Down ? new(each.Max(s => s.Width), each.Sum(s => s.Height) + gaps) : new(each.Sum(s => s.Width) + gaps, each.Max(s => s.Height));
    }
    // Room for every pane, and no arrangement of three above one another
    internal bool Fits(Size room)
    {
        var least = Least();
        return least.Width <= room.Width && least.Height <= room.Height && Leaves().Count() <= 4 && !(Down && Parts?.Count == 3 && Parts.All(p => p.Parts is null));
    }
    internal void Lay(Rect place)
    {
        Place = place;
        if (Parts is null)
            return;
        double room = Math.Max(0, (Down ? place.Height : place.Width) - Gap * (Parts.Count - 1)), at = Down ? place.Y : place.X;
        var long_ = Share(room, [.. Parts.Select(p => p.Size)], [.. Parts.Select(p => Down ? p.Least().Height : p.Least().Width)]);
        for (int i = 0; i < Parts.Count; i++)
        {
            Parts[i].Lay(Down ? new(place.X, at, place.Width, long_[i]) : new(at, place.Y, long_[i], place.Height));
            at += long_[i] + Gap;
        }
    }
    // By their sizes, but none under its least; when the window itself is too small for that, all give way alike.
    static double[] Share(double room, double[] size, double[] least)
    {
        if (least.Sum() >= room)
            return [.. least.Select(l => room * l / least.Sum())];
        var held = new bool[size.Length];
        while (true)
        {
            double free = room - least.Where((_, i) => held[i]).Sum(), all = size.Where((_, i) => !held[i]).Sum();
            bool again = false;
            for (int i = 0; i < size.Length; i++)
                if (!held[i] && free * size[i] / all < least[i])
                    held[i] = again = true;
            if (!again)
                return [.. size.Select((s, i) => held[i] ? least[i] : free * s / all)];
        }
    }
}

// Lays the pages out as the tree says, with a line to pull between them and an edge around the one in use. The pages are windows
// of their own that cover whatever is under them, so the lines and the edge are in the room that is left between them.
public sealed class PaneStage : Panel
{
    internal sealed class Bar : Border
    {
        internal Node Of = new(); internal int At;
    }
    Node tree = new();
    IPane? active;
    bool whole;
    internal readonly List<Bar> Bars = [];
    readonly Border edge = new() { IsHitTestVisible = false, BorderThickness = new(Node.Edge) };
    public event Action? Settled;
    readonly DispatcherTimer pace = new() { Interval = TimeSpan.FromMilliseconds(33) }; Bar? held; Point to; bool waiting;

    public PaneStage()
    {
        edge.SetResourceReference(Border.BorderBrushProperty, "Accent");
        // The pages are not laid out anew more often than they can follow
        pace.Tick += (_, _) =>
        {
            if (waiting && held is not null)
            {
                waiting = false;
                Pull(held, to);
            }
            else
                pace.Stop();
        };
    }
    internal void Show(Node layout, IPane shown, bool full)
    {
        tree = layout;
        active = shown;
        whole = full;
        var wanted = tree.Splits().SelectMany(s => Enumerable.Range(0, s.Parts!.Count - 1).Select(i => (s, i))).ToList();
        while (Bars.Count > wanted.Count)
        {
            Children.Remove(Bars[^1]);
            Bars.RemoveAt(Bars.Count - 1);
        }
        while (Bars.Count < wanted.Count)
        {
            var b = NewBar();
            Bars.Add(b);
            Children.Add(b);
        }
        for (int i = 0; i < wanted.Count; i++)
        {
            var (of, at) = wanted[i];
            var b = Bars[i];
            b.Of = of;
            b.At = at;
            b.Cursor = of.Down ? Cursors.SizeNS : Cursors.SizeWE;
            var line = (Border)b.Child;
            line.Width = of.Down ? double.NaN : 1;
            line.Height = of.Down ? 1 : double.NaN;
        }
        if (tree.Parts is not null && !Children.Contains(edge))
            Children.Add(edge);
        else if (tree.Parts is null)
            Children.Remove(edge);
        InvalidateArrange();
    }
    Bar NewBar()
    {
        var line = new Border { HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        var bar = new Bar { Background = Brushes.Transparent, Child = line };
        line.HorizontalAlignment = HorizontalAlignment.Stretch;
        line.VerticalAlignment = VerticalAlignment.Stretch;
        void Look(bool lit) => line.SetResourceReference(Border.BackgroundProperty, lit ? "Accent" : "Line");
        Look(false);
        bar.MouseEnter += (_, _) => Look(true);
        bar.MouseLeave += (_, _) => Look(held == bar);
        bar.MouseLeftButtonDown += (_, e) =>
        {
            e.Handled = true;
            if (e.ClickCount == 2)
            {
                Equal(bar);
                return;
            }
            Grab(bar);
            held = bar;
            bar.CaptureMouse();
        };
        bar.MouseMove += (_, e) =>
        {
            if (held != bar)
                return;
            to = e.GetPosition(this);
            if (pace.IsEnabled)
                waiting = true;
            else
            {
                Pull(bar, to);
                pace.Start();
            }
        };
        bar.MouseLeftButtonUp += (_, e) => { if (held != bar) return; to = e.GetPosition(this); bar.ReleaseMouseCapture(); };
        bar.LostMouseCapture += (_, _) =>
        {
            if (held != bar)
                return;
            if (waiting)
                Pull(bar, to);
            held = null;
            waiting = false;
            pace.Stop();
            Look(bar.IsMouseOver);
            Settled?.Invoke();
        };
        return bar;
    }
    // The sizes become the lengths as they are now, so that only the two beside the line change.
    internal void Grab(Bar b)
    {
        foreach (var p in b.Of.Parts!)
            p.Size = b.Of.Down ? p.Place.Height : p.Place.Width;
        to = default;
    }
    internal void Pull(Bar b, Point point)
    {
        Node a = b.Of.Parts![b.At], c = b.Of.Parts[b.At + 1];
        bool down = b.Of.Down;
        double both = a.Size + c.Size, low = down ? a.Least().Height : a.Least().Width, high = both - (down ? c.Least().Height : c.Least().Width);
        if (high < low)
            return;
        double first = Math.Clamp((down ? point.Y - a.Place.Y : point.X - a.Place.X) - Node.Gap / 2, low, high);
        if (first == a.Size)
            return;
        a.Size = first;
        c.Size = both - first;
        InvalidateArrange();
    }
    internal void Equal(Bar b)
    {
        foreach (var p in b.Of.Parts!)
            p.Size = 1;
        InvalidateArrange();
        Settled?.Invoke();
    }

    protected override Size MeasureOverride(Size room)
    {
        foreach (UIElement c in InternalChildren)
            c.Measure(room);
        return default;
    }
    protected override Size ArrangeOverride(Size size)
    {
        var all = new Rect(size);
        tree.Lay(all);
        bool many = tree.Parts is not null;
        var leaves = tree.Leaves().ToList();
        foreach (UIElement c in InternalChildren)
        {
            if (c is Bar b)
            {
                Node a = b.Of.Parts![b.At];
                b.Arrange(whole ? default : b.Of.Down ? new Rect(b.Of.Place.X, a.Place.Bottom - Node.Edge, b.Of.Place.Width, Node.Gap + 2 * Node.Edge) : new Rect(a.Place.Right - Node.Edge, b.Of.Place.Y, Node.Gap + 2 * Node.Edge, b.Of.Place.Height));
                continue;
            }
            if (c == edge)
            {
                edge.Arrange(whole || active is null || tree.Find(active) is not { } on ? default : on.Place);
                continue;
            }
            var leaf = leaves.FirstOrDefault(l => l.It?.View == c);
            // With one pane every page is as large as the window, seen or not; with more, one that is out of sight is left as it was.
            var place = !many || whole && leaf?.It == active ? all : leaf is not null && !whole ? Inside(leaf.Place) : LayoutInformation.GetLayoutSlot((FrameworkElement)c) is { Width: > 0 } last ? last : all;
            c.Arrange(place);
        }
        return size;
        static Rect Inside(Rect r) => new(r.X + Node.Edge, r.Y + Node.Edge, Math.Max(0, r.Width - 2 * Node.Edge), Math.Max(0, r.Height - 2 * Node.Edge));
    }
}

public partial class MainWindow
{
    Node tree = new(); Node? planned; Sheet? before; bool pulled; Window? hint; Rect? hinted;

    bool Many => tree.Parts is not null;
    Node? Leaf(Sheet s) => tree.Find(s);
    List<Sheet> Across() => [.. tree.Leaves().OrderBy(l => l.Place.X).ThenBy(l => l.Place.Y).Select(l => (Sheet)l.It!)];

    // What was open side by side the last time, or the one pane that there always is.
    void Recall()
    {
        var saved = Node.Again(memory.Split, path => path is null ? library : sheets.Find(s => s.Path == path), []);
        shown = sheets.Find(s => s.Path == memory.Shown) ?? library;
        if (saved?.Parts is null)
        {
            tree = new()
            {
                It = shown
            };
            return;
        }
        tree = saved;
        shown = (Sheet)(saved.Leaves().FirstOrDefault(l => l.Active)?.It ?? saved.Find(shown)?.It ?? saved.Leaves().First().It)!;
    }
    // Puts the window in step with the tree: which pages are seen, the tabs, and the layout.
    void Apply()
    {
        foreach (var s in sheets.Append(library))
            if (s.View is { } v)
                v.Visibility = Leaf(s) is not null && (!full || s == shown) ? Visibility.Visible : Visibility.Hidden;
        foreach (var s in Across())
            if (s.View is null && (!full || s == shown))
                _ = Begin(s);
        Stage.Show(tree, shown, full);
        Share();
        Marks();
        Arrange(true);
        Remember();
    }
    void Marks()
    {
        foreach (var o in sheets)
            o.Head!.Show(o == shown, Leaf(o) is not null);
        Lit(Home, Leaf(library) is not null);
        Lit(Beside, Many);
        Title = shown == library ? "Milori" : $"{shown.Title} - Milori";
        Beside.IsEnabled = Many || sheets.Count > 0;
        Beside.Opacity = Beside.IsEnabled ? 1 : .35;
        Beside.ToolTip = Many ? "Back to one file (Ctrl+\\)" : "Two files side by side (Ctrl+\\)";
    }
    // The page that was pressed or typed in is the one in use.
    void Here(Sheet s)
    {
        if (s == shown || s.View is null || !IsVisible || Leaf(s) is null)
            return;
        shown = s;
        Apply();
    }

    // The next tab that is not on show, or else the library
    Sheet? Other(Sheet s)
    {
        int at = sheets.IndexOf(s);
        return Enumerable.Range(1, sheets.Count).Select(i => sheets[(at + i) % sheets.Count]).FirstOrDefault(o => o != s && Leaf(o) is null) ?? (s == library ? null : library);
    }
    // The button brings a second file beside this one, or the library to choose it from, and the next press makes it one again: what was
    // there before when nothing was done with the other, or else the one in use.
    Sheet? origin;
    void Divide()
    {
        if (full)
            return;
        if (Many)
        {
            var stay = origin is { } o && Leaf(o) is not null ? o : shown != library ? shown : Across().First(s => s != library);
            origin = null;
            tree = new()
            {
                It = stay
            };
            Select(stay);
            return;
        }
        if (sheets.Count == 0 || Other(shown) is not { } other)
            return;
        foreach (bool down in new[] { false, true })
        {
            var next = tree.Copy();
            next.Split(next, down, false, other);
            if (next.Fits(Stage.RenderSize))
            {
                origin = shown;
                tree = next;
                Select(other);
                return;
            }
        }
    }
    void OnBeside(object sender, RoutedEventArgs e) => Divide();
    // Takes a pane away and says which one is in use then.
    Sheet Gone(Sheet s)
    {
        var order = Across();
        int at = order.IndexOf(s);
        tree = tree.Without(s)!;
        order.RemoveAt(at);
        return shown == s ? order[Math.Max(0, at - 1)] : shown;
    }
    void Along(int by)
    {
        var order = Across();
        if (order.Count > 1)
            Select(order[(order.IndexOf(shown) + by + order.Count) % order.Count]);
    }

    /* A tab pulled down out of the title bar */
    void Chosen(Sheet s)
    {
        origin = null;
        before = shown;
        pulled = false;
        Select(s);
    }
    bool Pull(Sheet s, Point p)
    {
        if (full || p.Y < 8)
        {
            planned = null;
            Hint(null);
            return false;
        }
        // Pressing the tab had put it here already
        if (!pulled)
        {
            pulled = true;
            if (before is { } old && old != s && (old == library || sheets.Contains(old)) && Leaf(old) is null && Leaf(s) is { } at)
            {
                at.It = old;
                shown = old;
                Apply();
            }
        }
        planned = Plan(s, p);
        Hint(planned?.Find(s)?.Place);
        return true;
    }
    void Released(Sheet s, bool back)
    {
        var next = planned;
        planned = null;
        Hint(null);
        if (!pulled)
            return;
        pulled = false;
        if (!sheets.Contains(s))
            return;
        if (next is not null)
        {
            tree = next;
            Select(s);
        }
        else if (back)
            Select(s);
    }
    void Dragging(Sheet s, TabHead head)
    {
        head.Chosen += () => Chosen(s);
        head.Pulled = e => Pull(s, e.GetPosition(Stage));
        head.Released += e => Released(s, e is not null && e.GetPosition(Stage).Y < 8);
    }
    // What the window would be if the tab were let go of here: beside or above the pane under it, or in its place.
    Node? Plan(Sheet s, Point p)
    {
        var all = new Rect(Stage.RenderSize);
        if (!all.Contains(p))
            return null;
        var target = tree.Leaves().OrderBy(l => Math.Max(0, Math.Max(l.Place.X - p.X, p.X - l.Place.Right)) + Math.Max(0, Math.Max(l.Place.Y - p.Y, p.Y - l.Place.Bottom))).First();
        var there = (Sheet)target.It!;
        double x = (p.X - target.Place.X) / target.Place.Width, y = (p.Y - target.Place.Y) / target.Place.Height, near = Math.Min(Math.Min(x, 1 - x), Math.Min(y, 1 - y));
        if (!(x is > .3 and < .7 && y is > .3 and < .7) && At(near == y || near == 1 - y, near == x || near == y) is { } side)
            return side;
        var swap = tree.Copy();
        var from = swap.Find(s);
        var to = swap.Find(there)!;
        to.It = s;
        if (from is not null && from != to)
            from.It = there;
        swap.Lay(all);
        return swap;

        Node? At(bool down, bool first)
        {
            var next = tree.Copy();
            var beside = there;
            if (there == s)
            {
                if (Many || Other(s) is not { } o)
                    return null;
                next.It = beside = o;
            }
            else if (next.Find(s) is not null)
                next = next.Without(s)!;
            if (next.Leaves().Count() >= 4)
                return null;
            next.Split(next.Find(beside)!, down, first, s);
            if (next.Leaves().Count() == 4)
                next = next.Grid(all.Size);
            if (!next.Fits(all.Size))
                return null;
            next.Lay(all);
            return next;
        }
    }
    // A soft area where the tab would land. It is a window of its own, since the pages cover all that the window itself draws.
    void Hint(Rect? r)
    {
        hinted = r;
        if (start.Hidden)
            return;
        if (r is not { } place)
        {
            hint?.Hide();
            return;
        }
        if (hint is null)
        {
            var accent = ((SolidColorBrush)FindResource("Accent")).Color;
            hint = new Window { Owner = this, WindowStyle = WindowStyle.None, ResizeMode = ResizeMode.NoResize, AllowsTransparency = true, Background = Brushes.Transparent, ShowInTaskbar = false, ShowActivated = false, Focusable = false, IsHitTestVisible = false, Width = 1, Height = 1, Content = new Border { Margin = new(4), CornerRadius = new(10), BorderThickness = new(2), BorderBrush = new SolidColorBrush(accent), Background = new SolidColorBrush(accent) { Opacity = .22 } } };
        }
        Point a = Stage.PointToScreen(place.TopLeft), b = Stage.PointToScreen(place.BottomRight);
        if (!hint.IsVisible)
            hint.Show();
        SetWindowPos(new WindowInteropHelper(hint).Handle, 0, (int)a.X, (int)a.Y, (int)(b.X - a.X), (int)(b.Y - a.Y), 0x0014);
    }
    [System.Runtime.InteropServices.LibraryImport("user32.dll")][return: System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.Bool)] private static partial bool SetWindowPos(nint window, nint after, int x, int y, int w, int h, uint how);

    // For tests only, since nobody can use a mouse on a window that is not seen: the button, a tab pulled to a place (in parts of
    // the whole), a line pulled or pressed twice; and what the window then is.
    object PanesForTest(JsonElement a)
    {
        if (a.TryGetProperty("size", out var size))
            Width = size.GetDouble();
        if (a.TryGetProperty("wheel", out var turned))
            Roll(-turned.GetDouble());
        if (a.TryGetProperty("press", out _))
            Beside.RaiseEvent(new RoutedEventArgs(ButtonBase.ClickEvent));
        if (a.TryGetProperty("drop", out var d) && sheets.Find(s => s.Title.Contains(d.GetString()!)) is { } s)
        {
            Chosen(s);
            Pull(s, new(a.GetProperty("x").GetDouble() * Stage.ActualWidth, a.GetProperty("y").GetDouble() * Stage.ActualHeight));
            if (!a.TryGetProperty("hold", out _))
                Released(s, false);
        }
        if (a.TryGetProperty("bar", out var n))
        {
            var b = Stage.Bars[n.GetInt32()];
            if (a.TryGetProperty("twice", out _))
                Stage.Equal(b);
            else
            {
                var from = b.TranslatePoint(new(b.ActualWidth / 2, b.ActualHeight / 2), Stage);
                Stage.Grab(b);
                Stage.Pull(b, new(from.X + a.GetProperty("by").GetDouble(), from.Y + a.GetProperty("by").GetDouble()));
                Remember();
            }
        }
        UpdateLayout();
        return new
        {
            panes = tree.Leaves().Select(l => new { path = ((Sheet)l.It!).Path, on = l.It == shown, x = l.Place.X, y = l.Place.Y, w = l.Place.Width, h = l.Place.Height }),
            hint = hinted is { } r ? new
            {
                x = r.X,
                y = r.Y,
                w = r.Width,
                h = r.Height
            } : null,
            bars = Stage.Bars.Count,
            full,
            scale = VisualTreeHelper.GetDpi(this).DpiScaleX,
            wide = Stage.ActualWidth,
            high = Stage.ActualHeight,
            tabs = sheets.Select(s => new { s.Title, x = System.Windows.Controls.Canvas.GetLeft(s.Head!), w = s.Head!.ActualWidth, on = s == shown }),
            room = Tabs.ActualWidth,
            buttons = Pressable.Count(b => b.IsVisible)
        };
    }
}
