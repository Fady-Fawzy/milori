using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Shell;
using System.Windows.Threading;

namespace Milori;

// Getting to Milori from anywhere in Windows: the keys for the whiteboard and for a piece of the screen, the menu of the icon
// beside the clock, the list on the taskbar button, and the words it can be started with.
public partial class MainWindow
{
    public static readonly string[] Orders = ["--board", "--new-board", "--piece", "--write"];
    readonly Dictionary<Sheet, List<object>> jobs = [];
    readonly HashSet<Bridge> listening = [];
    readonly List<object> forBoard = [];
    Piece? piece;
    bool putAway, taking, listing, boardTaken, pieceTaken;

    // At the start. Asked only for the screen, it stays out of sight, or it would be in the picture.
    bool Behind => !start.Hidden && start.Files.Length == 0 && start.Asks.Length > 0 && start.Asks.All(a => a is "--piece" or "--write");
    public void Open()
    {
        if (start.Quiet)
            return;
        if (Behind)
            foreach (string a in start.Asks)
                Ask(a);
        else
        {
            if (start.Files.Length == 0 && start.Asks.Length == 0)
                Roll();
            Show();
        }
    }

    void Ways()
    {
        presence.Also += id => Pressed(id == 2 ? "board" : "piece");
        presence.Menu = Choices;
        Rehold();
        Loaded += (_, _) => { if (!Behind) foreach (string a in start.Asks) Ask(a); ListJumps(); };
    }
    // The three shortcuts are taken anew together, so that one that was given up can be had by another. The same keys twice are taken once.
    void Rehold()
    {
        string[] keys = [memory.Keys, memory.BoardKeys, memory.PieceKeys];
        for (int id = 1; id <= 3; id++)
            presence.Hold("", id);
        bool[] no = [.. keys.Select((k, i) => k.Length > 0 && (keys.Take(i).Contains(k) || !presence.Hold(k, i + 1)))];
        (taken, boardTaken, pieceTaken) = (no[0], no[1], no[2]);
    }
    void Pressed(string what)
    {
        if (what == "piece")
            TakePiece(false);
        else if (InFront && IsOwn(shown.Path))
            Away();
        else
            Ask("--board");
    }
    bool InFront => IsVisible && (start.Hidden ? !putAway : WindowState != WindowState.Minimized && GetForegroundWindow() == new WindowInteropHelper(this).Handle);
    // A minimized window without a place on the taskbar would be seen
    void Away()
    {
        if (start.Hidden)
            putAway = true;
        else
            SystemCommands.MinimizeWindow(this);
    }
    // Out of the taskbar or from beside the clock, and in front of the others
    void Front()
    {
        putAway = false;
        if (!IsVisible)
            Show();
        if (start.Hidden)
            return;
        if (WindowState == WindowState.Minimized)
            SystemCommands.RestoreWindow(this);
        Activate();
        SetForegroundWindow(new WindowInteropHelper(this).Handle);
    }

    void Ask(string word, bool fromMenu = true)
    {
        if (word == "--board")
            ToBoard(new
            {
                @do = "write"
            });
        else if (word == "--new-board")
        {
            Front();
            Tell(Awake(), new
            {
                @do = "new-board"
            });
        }
        else if (word == "--write")
            WriteOver();
        else if (word == "--piece")
            TakePiece(fromMenu);
    }
    Sheet Awake()
    {
        if (shown.View is null)
            Select(shown);
        return shown;
    }
    // To the whiteboard that was used last. When the window does not know which that is, a page of it asks the database.
    void ToBoard(object job)
    {
        Front();
        if (memory.Board is { } path)
        {
            var s = Board(path);
            Tell(s, job);
        }
        else
        {
            forBoard.Add(job);
            Tell(Awake(), new
            {
                @do = "last-board"
            });
        }
    }
    Sheet Came(Sheet board)
    {
        foreach (var job in forBoard)
            Tell(board, job);
        forBoard.Clear();
        return board;
    }
    // A page is told at once when it listens, and else when it asks what there is for it to do.
    void Tell(Sheet s, object job)
    {
        if (s.Bridge is { } b && listening.Contains(b))
            b.Send("quick", job);
        else
        {
            if (!jobs.TryGetValue(s, out var list))
                jobs[s] = list = [];
            list.Add(job);
        }
    }

    async void WriteOver()
    {
        piece?.Cancel();
        if (overlay.On)
            return;
        if (!start.Hidden)
            await Task.Delay(300);
        await overlay.Toggle();
        while (overlay.On)
            await Task.Delay(500);
        LeftBehind();
    }
    // Started for nothing but the screen, and done with it: there is no window to keep the program.
    void LeftBehind()
    {
        if (!begun && !IsVisible && !memory.Stay)
            Quit();
    }
    async void TakePiece(bool fromMenu)
    {
        if (piece is not null)
        {
            piece.Cancel();
            return;
        }
        if (overlay.On || taking)
            return;
        taking = true;
        try
        {
            if (fromMenu && !start.Hidden)
                await Task.Delay(300); // the menu it was chosen from has to be gone
            var p = piece = new Piece(Capture.Take(start.Hidden), start.Hidden);
            p.Done += (png, board) =>
            {
                piece = null;
                if (png is not null && board)
                    ToBoard(new
                    {
                        @do = "piece",
                        png = Convert.ToBase64String(png)
                    });
                else
                {
                    if (png is not null)
                        try
                        {
                            overlay.Copy(png);
                        }
                        catch (COMException) { if (!start.Hidden) MessageBox.Show("Another program is using the clipboard. Try again.", "Milori"); }
                    LeftBehind();
                }
            };
        }
        catch (Exception x) when (x is IOException or InvalidOperationException or OutOfMemoryException)
        {
            if (!start.Hidden)
                MessageBox.Show($"The screen could not be taken.\n\n{x.Message}", "Milori");
        }
        finally { taking = false; }
    }

    /* What was used last */
    void Used()
    {
        if (shown.Path is not { } path)
            return;
        if (IsOwn(path))
            memory.Board = path;
        else if (memory.Recent.FirstOrDefault() != path)
        {
            memory.Recent = [path, .. memory.Recent.Where(p => !string.Equals(p, path, StringComparison.OrdinalIgnoreCase)).Take(7)];
            ListJumps();
        }
    }
    void Forget(string board)
    {
        const string Id = "whiteboard:own";
        if (memory.Board == Own + (board.Length > Id.Length ? board[(Id.Length + 1)..] : ""))
        {
            memory.Board = null;
            memory.Write();
        }
    }
    string[] Last => [.. memory.Recent.Where(File.Exists).Take(3)];

    (string Text, Action Run)[] Choices() =>
    [
        ("Open Milori", () => Receive([])), ("Write on the screen", () => Ask("--write")), ("New whiteboard", () => Ask("--new-board")), ("Piece of the screen", () => Ask("--piece")),
        .. Last.Length > 0 ? new (string, Action)[] { ("", () => { }) } : [], .. Last.Select(p => (System.IO.Path.GetFileName(p), (Action)(() => Receive([p])))),
        ("", () => { }), ("Quit", Quit),
    ];
    (string? Group, string Title, string Arguments)[] Jumps() =>
    [
        .. Last.Select(p => ((string?)"Recent", System.IO.Path.GetFileNameWithoutExtension(p), $"\"{p}\"")),
        (null, "Whiteboard", "--board"), (null, "New whiteboard", "--new-board"), (null, "Piece of the screen", "--piece"), (null, "Write on the screen", "--write"),
    ];
    // The list of the taskbar button is written when nothing else is waiting. A test never writes it.
    void ListJumps()
    {
        if (start.Hidden || listing)
            return;
        listing = true;
        Dispatcher.BeginInvoke(DispatcherPriority.ApplicationIdle, () =>
        {
            listing = false;
            var list = new JumpList();
            foreach (var (group, title, arguments) in Jumps())
                list.JumpItems.Add(new JumpTask { Title = title, Arguments = arguments, ApplicationPath = Environment.ProcessPath, IconResourcePath = Environment.ProcessPath, CustomCategory = group });
            JumpList.SetJumpList(Application.Current, list);
        });
    }

    /* The page's side of it */
    void Ways(Sheet s, Bridge b)
    {
        b.On("quick-jobs", _ => { listening.Add(b); return Task.FromResult<object?>(jobs.Remove(s, out var list) ? list : []); });
        b.On("board-gone", a => Forget(a.GetProperty("id").GetString()!));
        b.On("quick-keys", a =>
        {
            if (a.TryGetProperty("board", out var k))
                memory.BoardKeys = k.GetString()!;
            if (a.TryGetProperty("piece", out var p))
                memory.PieceKeys = p.GetString()!;
            if (a.EnumerateObject().Any())
            {
                Rehold();
                memory.Write();
            }
            return Task.FromResult<object?>(new
            {
                board = new
                {
                    keys = memory.BoardKeys,
                    taken = boardTaken
                },
                piece = new
                {
                    keys = memory.PieceKeys,
                    taken = pieceTaken
                }
            });
        });
        if (start.Hidden)
            b.On("quick-test", a => Task.FromResult<object?>(Test(a)));
    }
    // For tests: nobody can press keys, open a menu or draw on a window that is not there.
    object Test(JsonElement a)
    {
        string? Text(string name) => a.TryGetProperty(name, out var v) ? v.GetString() : null;
        if (Text("press") is { } key)
            Pressed(key);
        if (Text("heard") is { } code)
            RaiseEvent(new System.Windows.Input.KeyEventArgs(System.Windows.Input.Keyboard.PrimaryDevice, PresentationSource.FromVisual(this)!, 0, Enum.Parse<System.Windows.Input.Key>(code)) { RoutedEvent = PreviewKeyDownEvent });
        if (Text("choose") is { } item)
            Choices().First(c => c.Text == item).Run();
        if (a.TryGetProperty("drag", out var d) && piece is not null)
        {
            var n = d.EnumerateArray().Select(v => v.GetDouble()).ToArray();
            piece.Down(n[0], n[1]);
            piece.Move(n[2], n[3]);
            piece.Up(n[2], n[3]);
        }
        if (Text("shot") is { } file)
            piece?.Shot(file);
        if (Text("answer") is { } answer)
        {
            if (answer == "cancel")
                piece?.Cancel();
            else
                piece?.Choose(answer == "board");
        }
        return new
        {
            front = InFront,
            shown = shown.Path,
            title = Title,
            picking = piece is not null,
            area = piece is { } q ? new[] { q.Area.X, q.Area.Y, q.Area.Width, q.Area.Height } : null,
            menu = Choices().Select(c => c.Text),
            jumps = Jumps().Select(j => new { j.Group, j.Title, j.Arguments }),
            board = memory.Board
        };
    }
    [LibraryImport("user32.dll")] private static partial nint GetForegroundWindow();
    [LibraryImport("user32.dll")][return: MarshalAs(UnmanagedType.Bool)] private static partial bool SetForegroundWindow(nint window);
}
