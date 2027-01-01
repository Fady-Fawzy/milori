using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Win32;

namespace Milori;

// Being the application that opens PDFs in Windows. Windows lets nobody but the person choose that: Milori puts itself on the
// list, for this person only, and then opens the page of the settings where it is chosen.
public static partial class Usual
{
    const string Kind = "ReadPDF.Document", Own = @"Software\ReadPDF\Capabilities";
    public static bool Is => (Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.pdf\UserChoice", "ProgId", null) as string) == Kind;
    // Windows goes on showing the name under which it was put on the list, so an older name there is replaced. The key itself keeps its name.
    public static void Named()
    {
        using var k = Registry.CurrentUser.OpenSubKey(Own, true);
        if (k?.GetValue("ApplicationName") is "ReadPDF")
            k.SetValue("ApplicationName", "Milori");
    }
    public static void Offer()
    {
        string exe = Environment.ProcessPath!, open = $"\"{exe}\" \"%1\"";
        var user = Registry.CurrentUser;
        using (var k = user.CreateSubKey($@"Software\Classes\{Kind}"))
        {
            k.SetValue(null, "PDF document");
            k.SetValue("FriendlyTypeName", "PDF document");
        }
        using (var k = user.CreateSubKey($@"Software\Classes\{Kind}\DefaultIcon"))
            k.SetValue(null, $"\"{exe}\",0");
        using (var k = user.CreateSubKey($@"Software\Classes\{Kind}\shell\open\command"))
            k.SetValue(null, open);
        using (var k = user.CreateSubKey(@"Software\Classes\.pdf\OpenWithProgids"))
            k.SetValue(Kind, Array.Empty<byte>(), RegistryValueKind.None);
        using (var k = user.CreateSubKey(Own))
        {
            k.SetValue("ApplicationName", "Milori");
            k.SetValue("ApplicationDescription", "Read PDFs and write on them by hand");
        }
        using (var k = user.CreateSubKey(Own + @"\FileAssociations"))
            k.SetValue(".pdf", Kind);
        using (var k = user.CreateSubKey(@"Software\RegisteredApplications"))
            k.SetValue("ReadPDF", Own);
        SHChangeNotify(0x0800_0000, 0, 0, 0); // kinds of files have changed
        Process.Start(new ProcessStartInfo("ms-settings:defaultapps?registeredAppUser=ReadPDF") { UseShellExecute = true });
    }
    [LibraryImport("shell32.dll")] private static partial void SHChangeNotify(int what, uint flags, nint a, nint b);
}
