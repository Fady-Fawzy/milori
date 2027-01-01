using System.IO;
using System.IO.Enumeration;
using System.Runtime.InteropServices;

namespace Milori;

public sealed record Found(string Path, string Name, string Folder, long Size, long Changed, bool Cloud);

// The PDFs on this computer. Only names, sizes and dates are read here, and they go nowhere but to the library.
public static partial class Shelf
{
    const FileAttributes Away = (FileAttributes)0x0040_0000; // kept in OneDrive only: reading it would download it
    static readonly HashSet<string> Never = new(StringComparer.OrdinalIgnoreCase) { "node_modules", ".git", "AppData", "$RECYCLE.BIN", "Windows", "Program Files", "Program Files (x86)" };

    public static string[] Usual() => [.. new[] { Folder(Environment.SpecialFolder.DesktopDirectory), Folder(Environment.SpecialFolder.MyDocuments), Downloads() }.Where(f => f.Length > 0 && Directory.Exists(f)).Distinct(StringComparer.OrdinalIgnoreCase)];
    static string Folder(Environment.SpecialFolder f) => Environment.GetFolderPath(f);
    static string Downloads()
    {
        try
        {
            return SHGetKnownFolderPath(new Guid("374DE290-123F-4565-9164-39C4925E467B"), 0, 0, out nint p) == 0 ? Take(p) : "";
        }
        catch (Exception x) when (x is DllNotFoundException or ArgumentException) { return ""; }
    }
    static string Take(nint p)
    {
        try
        {
            return Marshal.PtrToStringUni(p) ?? "";
        }
        finally { Marshal.FreeCoTaskMem(p); }
    }
    [LibraryImport("shell32.dll")] private static partial int SHGetKnownFolderPath(in Guid folder, uint flags, nint token, out nint path);

    // Whole: every folder could be read to its end. A disk may be pulled out in the middle.
    public static (List<Found> Files, bool Whole) Look(IEnumerable<string> folders)
    {
        bool whole = true;
        var all = new Dictionary<string, Found>(StringComparer.OrdinalIgnoreCase);
        var how = new EnumerationOptions { RecurseSubdirectories = true, MaxRecursionDepth = 8, IgnoreInaccessible = true, AttributesToSkip = FileAttributes.Hidden | FileAttributes.System };
        foreach (string folder in folders)
        {
            if (!Directory.Exists(folder))
                continue;
            var found = new FileSystemEnumerable<Found>(folder, (ref FileSystemEntry e) =>
            {
                string path = e.ToFullPath();
                return new(path, Path.GetFileName(path), Path.GetFileName(Path.GetDirectoryName(path)) ?? "", e.Length, e.LastWriteTimeUtc.ToUnixTimeMilliseconds(), (e.Attributes & (Away | FileAttributes.Offline)) != 0);
            }, how)
            {
                ShouldIncludePredicate = (ref FileSystemEntry e) => !e.IsDirectory && e.FileName.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase),
                ShouldRecursePredicate = (ref FileSystemEntry e) => !Never.Contains(e.FileName.ToString()),
            };
            try
            {
                foreach (var f in found)
                    all[f.Path] = f;
            }
            catch (Exception x) when (x is IOException or UnauthorizedAccessException) { whole = false; }
        }
        return ([.. all.Values.OrderByDescending(f => f.Changed)], whole);
    }
}
