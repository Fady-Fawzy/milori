using System.IO;
using System.Text.Json;

namespace Milori;

// What the window remembers: its place, the tabs that were open, and the folders of the library. The notes are not here; the
// reader keeps those itself, each line as it is written.
public sealed class Memory
{
    public double[]? Place { get; set; }
    public bool Large { get; set; }
    public string[] Tabs { get; set; } = [];
    public string? Shown { get; set; }
    public string[]? Folders { get; set; }
    public Dictionary<string, string> Names { get; set; } = []; // of the whiteboards that are tabs
    public Node? Split { get; set; } // panes side by side; none when there is one
    public const double Half = .42;
    public string? Assistant { get; set; }
    public bool Asking { get; set; }
    public double AssistantShare { get; set; } = Half;
    public double AssistantZoom { get; set; } = 1.1; // which one, whether it is open, its part of the window, how large its letters are
    public string Keys { get; set; } = "Ctrl+Alt+D";
    public bool Stay { get; set; }
    public bool Film { get; set; } = true; // the short film when the window opens
    public string BoardKeys { get; set; } = "Ctrl+Alt+B";
    public string PieceKeys { get; set; } = "Ctrl+Alt+S";
    public string? Board { get; set; }
    public string[] Recent { get; set; } = []; // the whiteboard and the files used last

    public DateTime Screen { get; set; } // when the screen was last written on
    public List<StudySet> Sets { get; set; } = []; // files that are opened together

    static readonly JsonSerializerOptions Json = new() { WriteIndented = true };
    string file = "";
    public static Memory Read(string folder)
    {
        string file = Path.Combine(folder, "window.json");
        Memory m;
        try
        {
            m = JsonSerializer.Deserialize<Memory>(File.ReadAllText(file)) ?? new();
        }
        catch (Exception x) when (x is IOException or JsonException or UnauthorizedAccessException) { m = new(); }
        m.file = file;
        return m;
    }
    // Written beside and then put in place, so that a sudden end never leaves half a file.
    public void Write()
    {
        try
        {
            string next = file + ".new";
            File.WriteAllText(next, JsonSerializer.Serialize(this, Json));
            File.Move(next, file, true);
        }
        catch (Exception x) when (x is IOException or UnauthorizedAccessException) { }
    }
}
