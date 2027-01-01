using System.IO;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Milori;

// What the database would not take, because the disk is full or it does not answer. A page goes on trying for as long as it is there.
// Meanwhile its changes stand here in a file of their own, so that they outlive the page, the window and the program, and the next page
// that opens brings them in (site/rescue.js). A file goes only when the database has said that it has them.
public sealed partial class Unsaved(string data)
{
    [GeneratedRegex("^[0-9a-f-]{36}$")] private static partial Regex Named();
    readonly string folder = Path.Combine(data, "Unsaved");
    readonly Dictionary<Bridge, string> owners = []; // the file of each page that is there now
    readonly Lock gate = new();

    public void Attach(Bridge b)
    {
        b.On("unsaved", async a =>
        {
            string name = Name(a);
            owners[b] = name;
            string text = a.GetProperty("changes").GetString()!;
            return await Task.Run(() => Keep(name, text));
        });
        b.On("saved", a =>
        {
            string name = Name(a);
            owners.Remove(b);
            Task.Run(() => Drop(name));
        });
        // Those that no page is looking after any more. A page that asks has just begun, so it has none of its own yet.
        b.On("unsaved-left", async _ =>
        {
            owners.Remove(b);
            var taken = owners.Values.ToHashSet();
            return await Task.Run(() => Left(taken));
        });
        b.On("unsaved-done", a =>
        {
            string name = Name(a);
            Task.Run(() => Drop(name));
        });
    }
    public void Forget(Bridge? b)
    {
        if (b is not null)
            owners.Remove(b);
    }

    static string Name(JsonElement a)
    {
        string name = a.GetProperty("name").GetString()!;
        return Named().IsMatch(name) ? name : throw new ArgumentException("Not the name of such a file");
    }
    string At(string name) => Path.Combine(folder, name + ".json");
    // Written beside and then put in place. True only when the disk itself has it.
    bool Keep(string name, string text)
    {
        lock (gate)
        {
            try
            {
                Directory.CreateDirectory(folder);
                string part = At(name) + ".new";
                using (var file = new FileStream(part, FileMode.Create, FileAccess.Write))
                {
                    file.Write(System.Text.Encoding.UTF8.GetBytes(text));
                    file.Flush(true);
                }
                File.Move(part, At(name), true);
                return true;
            }
            catch (Exception x) when (x is IOException or UnauthorizedAccessException)
            {
                App.Fault(x, "unsaved");
                return false;
            }
        }
    }
    void Drop(string name)
    {
        lock (gate)
        {
            try
            {
                File.Delete(At(name));
            }
            catch (Exception x) when (x is IOException or UnauthorizedAccessException) { }
        }
    }
    List<object> Left(HashSet<string> taken)
    {
        var all = new List<object>();
        lock (gate)
        {
            try
            {
                if (!Directory.Exists(folder))
                    return all;
                foreach (string file in Directory.GetFiles(folder, "*.json"))
                    if (Path.GetFileNameWithoutExtension(file) is { } name && Named().IsMatch(name) && !taken.Contains(name))
                        all.Add(new { name, changes = File.ReadAllText(file) });
            }
            catch (Exception x) when (x is IOException or UnauthorizedAccessException)
            {
                App.Fault(x, "unsaved");
            }
        }
        return all;
    }
}
