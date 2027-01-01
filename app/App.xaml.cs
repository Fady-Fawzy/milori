using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;

namespace Milori;

// How the application was started. The settings in the environment are for tests only: they give it a place of its own on the
// disk, folders of its own to look through, and a window that nobody sees.
public sealed record Start(string Data, string[]? Folders, int Port, bool Hidden, bool Quiet, string[] Files, string[] Asks)
{
    public static Start Read(string[] args)
    {
        string? test = Environment.GetEnvironmentVariable("MILORI_TEST"), folders = Environment.GetEnvironmentVariable("MILORI_FOLDERS");
        string data = test ?? Home(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData));
        int.TryParse(Environment.GetEnvironmentVariable("MILORI_PORT"), out int port);
        // The application had other names before. Notes that are in a folder of that name stay there.
        static string Home(string local) => new[] { "ReadPDF" }.Select(n => Path.Combine(local, n)).FirstOrDefault(Directory.Exists) ?? Path.Combine(local, "Milori");
        return new(data, test is null ? null : folders?.Split('|', StringSplitOptions.RemoveEmptyEntries) ?? [], port, test is not null, args.Contains("--quiet"), [.. args.Where(a => Pages.Opens(a) && File.Exists(a)).Select(Path.GetFullPath)], [.. args.Where(MainWindow.Orders.Contains).Distinct()]);
    }
}

public partial class App : Application
{
    // For tests: how long after the start of the program each step was reached
    static readonly List<string> steps = []; public static void Step(string what)
    {
        if (Environment.GetEnvironmentVariable("MILORI_TEST") is not { } data)
            return;
        steps.Add($"{what} {(DateTime.Now - System.Diagnostics.Process.GetCurrentProcess().StartTime).TotalMilliseconds:0}");
        try
        {
            File.WriteAllLines(Path.Combine(data, "steps.txt"), steps);
        }
        catch (IOException) { }
    }

    [StructLayout(LayoutKind.Sequential)]
    struct Speed
    {
        public uint Version, What, How;
    }
    [LibraryImport("kernel32.dll")][return: MarshalAs(UnmanagedType.Bool)] private static partial bool SetProcessInformation(nint process, int kind, ref Speed s, int size);
    string Name = "ReadPDF.one";
    Mutex? one;
    readonly CancellationTokenSource deaf = new();
    Task? listening;
    static string data = "";
    static readonly List<string> later = [];

    // What went wrong without anybody waiting for it is written down beside the notes, on this computer only, and the window goes on:
    // it may hold lines that are not on the disk yet.
    public static void Fault(Exception x, string where)
    {
        try
        {
            string file = Path.Combine(data, "faults.txt");
            if (new FileInfo(file) is { Exists: true, Length: > 200_000 })
                File.Delete(file);
            File.AppendAllText(file, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {where}: {x}\n\n");
        }
        catch (Exception y) when (y is IOException or UnauthorizedAccessException) { }
    }
    void Unexpected(object sender, DispatcherUnhandledExceptionEventArgs e)
    {
        Fault(e.Exception, "window");
        e.Handled = true;
        if (MainWindow is MainWindow { Works: true })
            return;
        if (Environment.GetEnvironmentVariable("MILORI_TEST") is null)
            MessageBox.Show($"Milori could not start. Restarting the computer, or updating Microsoft Edge, may help.\n\n{e.Exception.Message}", "Milori");
        Shutdown(1);
    }
    // The window has done all it had to do. First the name is given up, so that a start from now on becomes a Milori of its own and
    // hands nothing to one that is ending. What has come in by then is in the queue, before the end.
    public void End()
    {
        deaf.Cancel();
        listening?.Wait(1000);
        one?.Dispose();
        one = null;
        Shutdown();
    }
    // Asked for while the window was already closing: it is opened by the next Milori, which starts when this one has ended.
    public static void Later(string[] words) => later.AddRange(words);
    // It stays after all
    public static string[] Back()
    {
        string[] words = [.. later];
        later.Clear();
        return words;
    }
    protected override void OnExit(ExitEventArgs e)
    {
        base.OnExit(e);
        if (later.Count == 0)
            return;
        System.Diagnostics.Process.Start(Environment.ProcessPath!, later);
    }

    protected override void OnStartup(StartupEventArgs e)
    {
        // A second Milori that only reads pictures of pages
        if (e.Args is [Reader.Switch, var priority])
        {
            Reader.Serve(priority);
            Shutdown();
            return;
        }
        var start = Start.Read(e.Args);
        // Windows saves power on programs that nobody sees; a test would measure that instead of the application
        if (start.Hidden && Environment.GetEnvironmentVariable("MILORI_SLOW") is null)
        {
            var s = new Speed { Version = 1, What = 1 };
            SetProcessInformation(-1, 4, ref s, Marshal.SizeOf<Speed>());
        }
        base.OnStartup(e);
        Step("program");
        // One window for all PDFs: a second start only hands over what it was asked to open. A test has a window of its own.
        if (start.Hidden)
            Name += Path.GetFileName(start.Data);
        string[] words = e.Args.Contains("--quit") ? ["--quit"] : start.Quiet ? ["--quiet"] : [.. start.Files, .. start.Asks];
        for (int tries = 1; ; tries++)
        {
            one = new Mutex(true, Name, out bool first);
            if (first)
                break;
            one.Dispose();
            one = null;
            if (HandOver(words))
            {
                Shutdown();
                return;
            }
            if (tries < 8)
                continue; // it may just have ended, and then this one takes its place
            if (!start.Hidden && !start.Quiet)
                MessageBox.Show("Milori is open but does not answer. Close it in the Task Manager, then open the file again.", "Milori");
            Shutdown();
            return;
        }
        if (e.Args.Contains("--quit"))
        {
            Shutdown();
            return;
        }
        data = start.Data;
        Directory.CreateDirectory(data);
        DispatcherUnhandledException += Unexpected;
        // What shows the pages takes longest to start, so it starts first, while the window is being made.
        var engine = Engine(start);
        Step("asked for the engine");
        var window = new MainWindow(start, engine);
        Step("made");
        MainWindow = window;
        window.Open();
        Step("window");
        Listen(files => Dispatcher.BeginInvoke(() => window.Receive(files)));
    }

    static Task<CoreWebView2Environment> Engine(Start start)
    {
        // The tests need to look inside, and need the page to be drawn though nobody sees the window.
        string extra = start.Port > 0 && Environment.GetEnvironmentVariable("MILORI_PLAIN") is not null ? $"--remote-debugging-port={start.Port}" : start.Port > 0 ? $"--remote-debugging-port={start.Port} --disable-features=CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling" : "";
        return CoreWebView2Environment.CreateAsync(null, Path.Combine(start.Data, "web"), new CoreWebView2EnvironmentOptions(extra) { ScrollBarStyle = CoreWebView2ScrollbarStyle.FluentOverlay });
    }

    [LibraryImport("user32.dll")][return: MarshalAs(UnmanagedType.Bool)] private static partial bool AllowSetForegroundWindow(int process);
    bool HandOver(string[] files)
    {
        AllowSetForegroundWindow(-1); // this start was the person's own, so it may let the open window come to the front
        try
        {
            using var pipe = new NamedPipeClientStream(".", Name, PipeDirection.Out, PipeOptions.CurrentUserOnly);
            pipe.Connect(1000);
            pipe.Write(Encoding.UTF8.GetBytes(string.Join('\n', files)));
            return true;
        }
        catch (Exception x) when (x is IOException or TimeoutException or UnauthorizedAccessException) { return false; }
    }
    void Listen(Action<string[]> receive) => listening = Task.Run(async () =>
    {
        while (!deaf.IsCancellationRequested)
        {
            try
            {
                using var pipe = new NamedPipeServerStream(Name, PipeDirection.In, 1, PipeTransmissionMode.Byte, PipeOptions.CurrentUserOnly | PipeOptions.Asynchronous);
                await pipe.WaitForConnectionAsync(deaf.Token);
                using var reader = new StreamReader(pipe, Encoding.UTF8);
                receive((await reader.ReadToEndAsync()).Split('\n', StringSplitOptions.RemoveEmptyEntries));
            }
            catch (OperationCanceledException) { return; }
            // The one before this may still hold the name
            catch (Exception x) when (x is IOException or UnauthorizedAccessException)
            {
                await Task.Delay(200);
            }
        }
    });
}
