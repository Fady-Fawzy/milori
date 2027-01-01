using System.IO;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Wpf;

namespace Milori;

// A page is made before it is asked for, with the reader in it already, so that a PDF opens without waiting for one. There is one at
// a time, and only while the library is in sight, since it takes memory.
public partial class MainWindow
{
    sealed class Warm(WebView2 view)
    {
        public readonly WebView2 View = view; public Bridge? Bridge; public bool Loaded;
    }
    Warm? spare; DispatcherTimer? warming;

    void Spare()
    {
        if (warming is null)
        {
            warming = new()
            {
                Interval = TimeSpan.FromSeconds(2)
            };
            warming.Tick += (_, _) =>
            {
                if (film is not null)
                    return; // it would make the film stutter; the clock comes round again
                warming.Stop();
                _ = Heat();
            };
        }
        warming.Stop();
        warming.Interval = TimeSpan.FromMilliseconds(shown == library ? 500 : 2000);
        if (spare is null && !leaving && Leaf(library) is not null)
            warming.Start(); // counted from the last thing that was asked for
    }
    async Task Heat()
    {
        if (leaving || !IsVisible || spare is not null || Leaf(library) is null || Load() >= Tight)
            return;
        var w = spare = new Warm(NewView());
        w.View.Visibility = Visibility.Hidden;
        Stage.Children.Insert(0, w.View);
        try
        {
            await Wire(w.View);
            if (spare != w)
                return;
            var web = w.View.CoreWebView2;
            web.ProcessFailed += (_, _) => { if (spare == w) Cool(); };
            Teach(new Sheet(), w.Bridge = new Bridge(web, Pages.Origin));
            w.Bridge.On("warm", _ => w.Loaded = true);
            Guard(web, w.Bridge);
            web.Navigate(Pages.Origin + "index.html?warm");
        }
        // It was thrown away meanwhile, or the PDF makes its own page
        catch (Exception x) when (spare != w || x is COMException or InvalidOperationException)
        {
            if (spare == w)
                Cool();
        }
    }
    // The page that waits is given to this PDF, if it can be: then it is that PDF's page like any other. Only a file on this computer
    // gets it, never a whiteboard or anything else that is a tab, and only one: nobody waits any more once it is given.
    bool Adopt(Sheet s)
    {
        if (spare is not { Loaded: true } w || s.Path is not { } file || !Pages.Opens(file) || !File.Exists(file))
            return false;
        spare = null;
        s.View = w.View;
        Teach(s, s.Bridge = w.Bridge!);
        w.View.Visibility = shown == s ? Visibility.Visible : Visibility.Hidden;
        s.Bridge.Send("take", new
        {
            url = new Uri(s.Path).AbsoluteUri
        });
        return true;
    }
    void Cool()
    {
        if (spare is not { } w)
            return;
        spare = null;
        Stage.Children.Remove(w.View);
        w.View.Dispose();
    }
}
