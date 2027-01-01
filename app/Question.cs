using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Shell;

namespace Milori;

// A question of the window itself, in the look of the rest: large words, and the safe answer as the one that Enter and Esc give.
public static class Question
{
    // True when the first, safe answer was given. A test says beforehand what it would answer, and sees no window.
    public static bool Ask(Window? owner, string title, string text, string safe, string? other, bool hidden)
    {
        if (hidden)
            return Environment.GetEnvironmentVariable("MILORI_ANSWER") != "other";
        bool answer = true;
        Window? window = null;
        var words = Words(title, text, safe, other, given =>
        {
            answer = given;
            window!.Close();
        });
        window = new Window
        {
            Title = "Milori",
            Owner = owner,
            Content = words,
            SizeToContent = SizeToContent.WidthAndHeight,
            ResizeMode = ResizeMode.NoResize,
            WindowStyle = WindowStyle.None,
            ShowInTaskbar = owner is null,
            Topmost = owner is null,
            WindowStartupLocation = owner is null ? WindowStartupLocation.CenterScreen : WindowStartupLocation.CenterOwner,
            FontFamily = new("Segoe UI Variable Text, Segoe UI"),
        };
        window.SetResourceReference(Control.BackgroundProperty, "Raised");
        WindowChrome.SetWindowChrome(window, new WindowChrome { CaptionHeight = 0, GlassFrameThickness = new(0, 0, 0, 1), ResizeBorderThickness = new(0) });
        window.SourceInitialized += (_, _) => Look.Round(new WindowInteropHelper(window).Handle);
        window.Loaded += (_, _) => words.Children.OfType<StackPanel>().Single().Children[^1].Focus();
        window.ShowDialog();
        return answer;
    }
    public static StackPanel Words(string title, string text, string safe, string? other, Action<bool> run)
    {
        var words = new StackPanel { Margin = new(28, 24, 28, 22), MaxWidth = 460 };
        words.Children.Add(Text(title, 19, "Text", new(0, 0, 0, 10)));
        words.Children.Add(Text(text, 15, "Quiet", new(0, 0, 0, 24)));
        var row = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right };
        if (other is not null)
            row.Children.Add(Button(other, "Text", false));
        var main = Button(safe, "Accent", true);
        main.IsDefault = main.IsCancel = true;
        row.Children.Add(main);
        words.Children.Add(row);
        return words;

        Button Button(string name, string color, bool answer)
        {
            var b = new Button { Content = name, Style = (Style)Application.Current.FindResource("Named"), Height = 40, FontSize = 16, Margin = new(8, 0, 0, 0), Padding = new(18, 0, 18, 1), Focusable = true };
            b.SetResourceReference(Control.ForegroundProperty, color);
            b.SetResourceReference(Control.BackgroundProperty, "Hover");
            b.Tag = new CornerRadius(Look.Glass ? 20 : 8);
            b.Click += (_, _) => run(answer);
            return b;
        }
        static TextBlock Text(string words, double size, string color, Thickness margin)
        {
            var t = new TextBlock { Text = words, FontSize = size, Margin = margin, TextWrapping = TextWrapping.Wrap, LineHeight = size * 1.45 };
            t.SetResourceReference(TextBlock.ForegroundProperty, color);
            return t;
        }
    }
}
