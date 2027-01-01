using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;

namespace Milori;

// What every page of the application has in common, in a tab or over the whole screen: where it comes from, which files it can
// read, and that nothing else is ever shown in its place.
public static class Pages
{
    public const string Origin = "https://readpdf.example/";
    const string Files = "https://files.readpdf.example/"; // names that can never be real websites: the folder `web`, and the PDFs on this computer

    public static void Prepare(CoreWebView2 web, Start start)
    {
        var o = web.Settings;
        o.AreBrowserAcceleratorKeysEnabled = false;
        o.IsStatusBarEnabled = false;
        o.IsZoomControlEnabled = false;
        o.IsPinchZoomEnabled = true; // or two fingers on a touchpad never reach the page; that the program itself stays as large as it is, the page sees to
        o.IsSwipeNavigationEnabled = false;
        o.AreDefaultContextMenusEnabled = false;
        o.IsPasswordAutosaveEnabled = false;
        o.IsGeneralAutofillEnabled = false;
        o.IsBuiltInErrorPageEnabled = false;
        o.AreDevToolsEnabled = start.Port > 0;
        o.IsReputationCheckingRequired = false; // nothing is asked of any server about what is shown
        web.SetVirtualHostNameToFolderMapping(new Uri(Origin).Host, Path.Combine(AppContext.BaseDirectory, "web"), CoreWebView2HostResourceAccessKind.DenyCors);
        web.AddWebResourceRequestedFilter(Files + "*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
        web.WebResourceRequested += (_, e) => e.Response = Give(web.Environment, e.Request.Uri);
        // Nothing but the reader's own page is ever shown in here. Links go to the usual browser.
        web.NavigationStarting += (_, e) => { if (!e.Uri.StartsWith(Origin, StringComparison.Ordinal)) { e.Cancel = true; Outside(e.Uri, start); } };
        web.NewWindowRequested += (_, e) => { e.Handled = true; Outside(e.Uri, start); };
        // What a page saves goes to the downloads, never over another file, and the page says where it went
        web.DownloadStarting += (_, e) =>
        {
            e.ResultFilePath = Free(start.Hidden ? Path.Combine(start.Data, Path.GetFileName(e.ResultFilePath)) : e.ResultFilePath); // a test never puts anything among the person's own files
            e.Handled = true;
            var d = e.DownloadOperation;
            d.StateChanged += (_, _) =>
            {
                if (d.State == CoreWebView2DownloadState.InProgress || d.InterruptReason == CoreWebView2DownloadInterruptReason.UserCanceled)
                    return;
                string at = d.ResultFilePath;
                try
                {
                    web.PostWebMessageAsJson(JsonSerializer.Serialize(new { call = "saved", args = new { ok = d.State == CoreWebView2DownloadState.Completed, name = Path.GetFileName(at), folder = Path.GetFileName(Path.GetDirectoryName(at)), path = at } }));
                }
                catch (Exception x) when (x is InvalidOperationException or ObjectDisposedException or COMException) { } // the page is gone
            };
        };
        web.PermissionRequested += (_, e) => e.State = e.PermissionKind switch
        {
            CoreWebView2PermissionKind.PersistentStorage => CoreWebView2PermissionState.Allow, // the notes are not to be thrown away for want of room
            CoreWebView2PermissionKind.MultipleAutomaticDownloads => CoreWebView2PermissionState.Allow, // or the second PDF that is saved is held up by a question, as on a website
            CoreWebView2PermissionKind.ClipboardRead => CoreWebView2PermissionState.Deny,
            _ => CoreWebView2PermissionState.Default,
        };
    }
    // What the reader can open: PDFs, and what it makes PDFs of
    static readonly HashSet<string> Known = new(StringComparer.OrdinalIgnoreCase) { ".pdf", ".docx", ".docm", ".dotx", ".pptx", ".pptm", ".ppsx", ".xlsx", ".xlsm", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".avif", ".txt", ".md", ".csv" };
    public static bool Opens(string path) => Known.Contains(Path.GetExtension(path));
    public const string Kinds = "All files that open here|*.pdf;*.docx;*.docm;*.dotx;*.pptx;*.pptm;*.ppsx;*.xlsx;*.xlsm;*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp;*.avif;*.txt;*.md;*.csv|PDF documents|*.pdf";
    // An address under which the page can read this file. Only the kinds above have one.
    public static string Reach(string path)
    {
        path = Path.GetFullPath(path);
        if (!Opens(path))
            throw new ArgumentException("Files of this kind are not opened");
        if (!File.Exists(path))
            throw new FileNotFoundException("The file is not there any more");
        return Files + Uri.EscapeDataString(path);
    }
    static CoreWebView2WebResourceResponse Give(CoreWebView2Environment engine, string uri)
    {
        const string May = "Access-Control-Allow-Origin: https://readpdf.example\r\nCache-Control: no-store";
        try
        {
            string path = Uri.UnescapeDataString(uri[Files.Length..]);
            if (!Opens(path))
                return engine.CreateWebResourceResponse(null, 403, "Not opened here", May);
            var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 1 << 17, FileOptions.SequentialScan);
            return engine.CreateWebResourceResponse(new Once(file), 200, "OK", $"{May}\r\nContent-Type: {(path.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase) ? "application/pdf" : "application/octet-stream")}\r\nContent-Length: {file.Length}");
        }
        catch (Exception x) when (x is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
        {
            return engine.CreateWebResourceResponse(null, 404, "Not there", May);
        }
    }
    // The engine keeps a file that it was given until the memory is next tidied up, and until then no other program could save over it.
    // This one lets go of it with its last byte.
    sealed class Once(FileStream file) : Stream
    {
        readonly long length = file.Length; bool done;
        public override int Read(byte[] to, int at, int count) => Read(to.AsSpan(at, count));
        public override int Read(Span<byte> to)
        {
            if (done)
                return 0;
            int n = file.Read(to);
            if (n == 0 || file.Position >= length)
            {
                done = true;
                file.Dispose();
            }
            return n;
        }
        public override long Seek(long offset, SeekOrigin origin) => file.Seek(offset, origin);
        public override long Length => length; public override long Position
        {
            get => done ? length : file.Position; set => file.Position = value;
        }
        public override bool CanRead => true; public override bool CanSeek => !done; public override bool CanWrite => false;
        public override void Flush()
        {
        }
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] from, int at, int count) => throw new NotSupportedException();
        protected override void Dispose(bool all)
        {
            if (all)
                file.Dispose();
            base.Dispose(all);
        }
    }

    // What to do when a page breaks. One that stands still is given time, since it may only be busy and hold ink that is not saved yet.
    // One that ends again and again is not started for ever.
    public static void Mend(CoreWebView2 web, Action again, Action hopeless, Action all)
    {
        long since = 0, last = 0;
        var ends = new Queue<long>();
        web.ProcessFailed += (_, e) =>
        {
            long now = Environment.TickCount64;
            if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited)
                all();
            else if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessUnresponsive)
            {
                if (now - last > 40_000)
                    since = now;
                last = now;
                if (now - since < 45_000)
                    return;
                last = 0;
                again();
            }
            else if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
            {
                ends.Enqueue(now);
                while (now - ends.Peek() > 60_000)
                    ends.Dequeue();
                if (ends.Count <= 3)
                    again();
                else
                    hopeless();
            }
        };
    }
    static string Free(string path)
    {
        string to = path;
        for (int n = 2; File.Exists(to); n++)
            to = Path.Combine(Path.GetDirectoryName(path)!, $"{Path.GetFileNameWithoutExtension(path)} ({n}){Path.GetExtension(path)}");
        return to;
    }
    static void Outside(string uri, Start start)
    {
        if (start.Hidden || !Uri.TryCreate(uri, UriKind.Absolute, out var u) || u.Scheme is not ("https" or "http" or "mailto"))
            return;
        try
        {
            Process.Start(new ProcessStartInfo(u.AbsoluteUri) { UseShellExecute = true });
        }
        catch (Win32Exception) { }
    }
}
