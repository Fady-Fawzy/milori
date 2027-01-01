using System.Windows;
using System.Windows.Automation.Peers;
using System.Windows.Automation.Provider;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Shell;

namespace Milori;

// A tab in the title bar. It glides to its place, and it can be dragged along the bar.
public sealed class TabHead : Border
{
    static readonly IEasingFunction Ease = new CubicEase { EasingMode = EasingMode.EaseOut };
    readonly TextBlock name = new() { FontSize = 14, VerticalAlignment = VerticalAlignment.Center, TextTrimming = TextTrimming.CharacterEllipsis, Margin = new(14, 0, 2, 1) };
    readonly Button close = new() { Content = "\uE8BB", FontSize = 10, Width = 28, Height = 28, Margin = new(0, 0, 5, 0), Tag = new CornerRadius(6) };
    bool on, soft, narrow; double from, start; bool held, moved, away;

    public event Action? Chosen, Closed, Asked; public event Action<double>? Dragged; public event Action? Dropped;
    // Pulled down out of the bar: true while it is over the content. Released: let go of (null when the pull was broken off).
    public Func<MouseEventArgs, bool>? Pulled; public event Action<MouseEventArgs?>? Released;
    public TabHead(string title)
    {
        Height = 36;
        CornerRadius = new(8);
        Background = Brushes.Transparent;
        Canvas.SetTop(this, 6);
        WindowChrome.SetIsHitTestVisibleInChrome(this, true);
        close.SetResourceReference(StyleProperty, "Chrome");
        close.Width = close.Height = 28;
        System.Windows.Automation.AutomationProperties.SetName(close, "Close tab");
        close.Click += (_, _) => Closed?.Invoke();
        var row = new DockPanel();
        DockPanel.SetDock(close, Dock.Right);
        row.Children.Add(close);
        row.Children.Add(name);
        Child = row;
        Title = title;
        Show(false);
        MouseEnter += (_, _) => Show(on, soft);
        MouseLeave += (_, _) => Show(on, soft);
        MouseLeftButtonDown += (_, e) =>
        {
            if (close.IsMouseOver)
                return;
            held = true;
            moved = away = false;
            from = e.GetPosition(Parent as UIElement).X;
            start = Canvas.GetLeft(this);
            CaptureMouse();
            Chosen?.Invoke();
            e.Handled = true;
        };
        MouseMove += (_, e) =>
        {
            if (!held)
                return;
            var at = e.GetPosition(Parent as UIElement);
            double by = at.X - from;
            if (!moved && Math.Abs(by) < 6 && at.Y < 56)
                return;
            moved = true;
            if (Pulled?.Invoke(e) == true)
            {
                if (!away)
                {
                    away = true;
                    Panel.SetZIndex(this, 0);
                    Dropped?.Invoke();
                }
                return;
            }
            away = false;
            Panel.SetZIndex(this, 2);
            BeginAnimation(Canvas.LeftProperty, null);
            Canvas.SetLeft(this, start + by);
            Dragged?.Invoke(start + by + ActualWidth / 2);
        };
        MouseLeftButtonUp += (_, e) =>
        {
            if (!held)
                return;
            held = false;
            ReleaseMouseCapture();
            Panel.SetZIndex(this, 0);
            if (moved)
            {
                Dropped?.Invoke();
                Released?.Invoke(e);
            }
        };
        LostMouseCapture += (_, _) => { if (!held) return; held = false; Panel.SetZIndex(this, 0); Dropped?.Invoke(); Released?.Invoke(null); };
        MouseRightButtonUp += (_, e) => { Asked?.Invoke(); e.Handled = true; };
        MouseDown += (_, e) => { if (e.ChangedButton == MouseButton.Middle) { Closed?.Invoke(); e.Handled = true; } };
    }
    // For those who do not see the bar: it is a tab, with a name, and it can be chosen
    protected override AutomationPeer OnCreateAutomationPeer() => new Peer(this);
    sealed class Peer(TabHead tab) : FrameworkElementAutomationPeer(tab), ISelectionItemProvider
    {
        protected override AutomationControlType GetAutomationControlTypeCore() => AutomationControlType.TabItem;
        protected override string GetClassNameCore() => "Tab";
        public override object GetPattern(PatternInterface what) => what == PatternInterface.SelectionItem ? this : base.GetPattern(what);
        public bool IsSelected => tab.on;
        public void Select() => tab.Dispatcher.BeginInvoke(() => tab.Chosen?.Invoke());
        public void AddToSelection() => Select();
        public void RemoveFromSelection() { }
        public IRawElementProviderSimple? SelectionContainer => null;
    }
    public bool IsHeld => held && moved && !away;
    public string Title
    {
        get => name.Text; set
        {
            name.Text = value;
            ToolTip = value;
            System.Windows.Automation.AutomationProperties.SetName(this, value);
            name.FlowDirection = value.Any(c => c is >= '\u0590' and <= '\u08ff') ? FlowDirection.RightToLeft : FlowDirection.LeftToRight;
            name.TextAlignment = name.FlowDirection == FlowDirection.RightToLeft ? TextAlignment.Right : TextAlignment.Left;
        }
    }
    public void Show(bool chosen, bool seen = false)
    {
        on = chosen;
        soft = seen && !chosen; /* seen: in a pane that is not the one in use */
        CornerRadius = new(Look.Glass ? 18 : 8);
        close.Tag = new CornerRadius(Look.Glass ? 14 : 6);
        SetResourceReference(BackgroundProperty, on ? "Raised" : IsMouseOver ? "Hover" : "Surface");
        BorderThickness = new(soft ? 1 : 0);
        SetResourceReference(BorderBrushProperty, "Line");
        name.SetResourceReference(TextBlock.ForegroundProperty, on || soft ? "Text" : "Quiet");
        close.Visibility = on || IsMouseOver ? Visibility.Visible : narrow ? Visibility.Collapsed : Visibility.Hidden; // a narrow one gives that room to the name
    }
    public void MoveTo(double left, double width, bool glide)
    {
        if (narrow != width < 180)
        {
            narrow = !narrow;
            Show(on, soft);
        }
        if (!glide || !SystemParameters.ClientAreaAnimation || double.IsNaN(Canvas.GetLeft(this)) || double.IsNaN(Width))
        {
            BeginAnimation(Canvas.LeftProperty, null);
            BeginAnimation(WidthProperty, null);
            if (!IsHeld)
                Canvas.SetLeft(this, left);
            Width = width;
            return;
        }
        var time = TimeSpan.FromMilliseconds(160);
        if (!IsHeld)
            BeginAnimation(Canvas.LeftProperty, new DoubleAnimation(left, time) { EasingFunction = Ease });
        BeginAnimation(WidthProperty, new DoubleAnimation(width, time) { EasingFunction = Ease });
    }
}
