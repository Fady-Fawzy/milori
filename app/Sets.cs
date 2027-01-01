using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace Milori;

// Files that are studied together, such as those of one course: kept under a name, and all opened with one press in the library.
public sealed class StudySet
{
    public string Name { get; set; } = "";
    public string[] Tabs { get; set; } = [];
}

public partial class MainWindow
{
    StudySet? Set(string name) => memory.Sets.Find(s => string.Equals(s.Name, name, StringComparison.CurrentCultureIgnoreCase));
    string Named(string path) => IsOwn(path) ? memory.Names.GetValueOrDefault(path, "Whiteboard") : Path.GetFileNameWithoutExtension(path);
    void TeachSets(Bridge b)
    {
        b.On("sets", _ => Task.FromResult<object?>(new { open = sheets.Count, sets = memory.Sets.Select(s => new { s.Name, files = s.Tabs.Select(Named) }) }));
        b.On("set-keep", a =>
        {
            string name = a.GetProperty("name").GetString()!.Trim();
            if (name.Length == 0 || sheets.Count == 0)
                return;
            if (Set(name) is not { } set)
                memory.Sets.Insert(0, set = new() { Name = name });
            set.Tabs = [.. sheets.Select(s => s.Path!)];
            memory.Write();
        });
        b.On("set-open", a =>
        {
            if (Set(a.GetProperty("name").GetString()!) is not { } set)
                return;
            memory.Sets.Remove(set); // the one used last stands first
            memory.Sets.Insert(0, set);
            var tabs = set.Tabs.Where(There).Select(p => sheets.Find(s => string.Equals(s.Path, p, StringComparison.OrdinalIgnoreCase)) ?? Add(p)).ToList();
            if (tabs.Count > 0)
                Select(tabs[0]);
        });
        b.On("set-name", a =>
        {
            string to = a.GetProperty("to").GetString()!.Trim();
            if (to.Length == 0 || Set(a.GetProperty("name").GetString()!) is not { } set || Set(to) is { } other && other != set)
                return;
            set.Name = to;
            memory.Write();
        });
        b.On("set-drop", a =>
        {
            memory.Sets.RemoveAll(s => s.Name == a.GetProperty("name").GetString());
            memory.Write();
        });
        if (start.Hidden)
            b.On("tab-menu", a => Task.FromResult<object?>(TabMenuForTest(a)));
    }

    /* What can be done with a tab: its right button */
    (string Text, string Keys, Action? Run)[] TabChoices(Sheet s)
    {
        bool file = !IsOwn(s.Path);
        return
        [
            ("Close", "Ctrl+W", () => _ = Close(s)),
            .. sheets.Count > 1 ? new (string, string, Action?)[] { ("Close the others", "", () => { foreach (var o in sheets.Where(o => o != s).ToList()) _ = Close(o); }) } : [],
            .. closed.Count > 0 ? new (string, string, Action?)[] { ("Open the last closed tab", "Ctrl+Shift+T", Reopen) } : [],
            ("", "", null),
            .. Leaf(s) is null ? new (string, string, Action?)[] { ("Open beside this one", "", () => Next(s)) } : [],
            .. file ? new (string, string, Action?)[] { ("Show in its folder", "", () => Reveal(s.Path!)) } : [],
            .. sheets.Count > 1 ? new (string, string, Action?)[] { ("Keep the open tabs as a study set", "", () => { Select(library); Tell(library, new { @do = "new-set" }); }) } : [],
        ];
    }
    void TabMenu(Sheet s)
    {
        var menu = MenuOf(s);
        menu.PlacementTarget = s.Head;
        menu.Placement = PlacementMode.Bottom;
        menu.IsOpen = true;
    }
    ContextMenu MenuOf(Sheet s)
    {
        var menu = new ContextMenu();
        foreach (var (text, keys, run) in TabChoices(s))
        {
            if (run is null)
            {
                if (menu.Items.Count > 0)
                    menu.Items.Add(new Separator());
                continue;
            }
            var item = new MenuItem { Header = text, InputGestureText = keys };
            item.Click += (_, _) => run();
            menu.Items.Add(item);
        }
        return menu;
    }
    object TabMenuForTest(JsonElement a)
    {
        var s = sheets.First(s => s.Title.Contains(a.GetProperty("tab").GetString()!));
        var all = TabChoices(s);
        if (a.TryGetProperty("shot", out var file)) // a picture of the menu or of a question, which are never opened
        {
            FrameworkElement menu = a.TryGetProperty("question", out var _) ? new Border { Background = (Brush)FindResource("Raised"), Child = Question.Words("2 changes are not saved", LoseWhy, "Keep it open", "Close and lose them", _ => { }) } : MenuOf(s);
            System.Windows.Documents.TextElement.SetFontFamily(menu, FontFamily);
            menu.Measure(new Size(600, 600));
            menu.Arrange(new Rect(menu.DesiredSize));
            menu.UpdateLayout();
            var picture = new RenderTargetBitmap((int)menu.ActualWidth * 2, (int)menu.ActualHeight * 2, 192, 192, PixelFormats.Pbgra32);
            picture.Render(menu);
            var png = new PngBitmapEncoder();
            png.Frames.Add(BitmapFrame.Create(picture));
            using var to = File.Create(file.GetString()!);
            png.Save(to);
        }
        if (a.TryGetProperty("choose", out var text))
            all.First(c => c.Text == text.GetString()).Run!();
        return new { choices = all.Select(c => c.Text), tabs = sheets.Select(o => o.Title) };
    }
    // In a pane of its own at the right of the one in use, when there is room for it
    void Next(Sheet s)
    {
        foreach (bool down in new[] { false, true })
        {
            var next = tree.Copy();
            if (next.Leaves().Count() >= 4)
                break;
            next.Split(next.Find(shown)!, down, false, s);
            if (next.Leaves().Count() == 4)
                next = next.Grid(Stage.RenderSize);
            if (!next.Fits(Stage.RenderSize))
                continue;
            origin = null;
            tree = next;
            break;
        }
        Select(s);
    }
    void Reveal(string path)
    {
        if (File.Exists(path) && !start.Hidden)
            Process.Start("explorer.exe", $"/select,\"{path}\"");
    }

    // After an update of Windows that restarts the computer, or when the program was ended by a fault, Windows starts it again, if the
    // person lets it. The tabs come back by themselves.
    void Return()
    {
        if (!start.Hidden)
            _ = RegisterApplicationRestart(IsVisible ? null : "--quiet", 0);
    }
    [LibraryImport("kernel32.dll", StringMarshalling = StringMarshalling.Utf16)] private static partial int RegisterApplicationRestart(string? arguments, uint how);
}
