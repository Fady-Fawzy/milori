using System.Text.Json;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;

namespace Milori;

// Calls between the window and a page in it, spoken as the page's own lib/rpc.js does with its workers.
public sealed class Bridge
{
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    readonly CoreWebView2 web;
    readonly Dictionary<string, Func<JsonElement, Task<object?>>> calls = [];
    readonly Dictionary<int, TaskCompletionSource<JsonElement?>> waiting = [];
    int last;

    public Bridge(CoreWebView2 web, string origin)
    {
        this.web = web;
        web.WebMessageReceived += async (_, e) =>
        {
            if (!e.Source.StartsWith(origin, StringComparison.Ordinal))
                return; // nothing but our own page is heard
            using var message = JsonDocument.Parse(e.WebMessageAsJson);
            var m = message.RootElement.Clone();
            if (m.TryGetProperty("reply", out var reply))
            {
                if (waiting.Remove(reply.GetInt32(), out var done))
                    done.TrySetResult(m.TryGetProperty("value", out var said) ? said : default(JsonElement));
                return;
            }
            if (!m.TryGetProperty("call", out var name) || !calls.TryGetValue(name.GetString()!, out var run))
                return;
            bool asked = m.TryGetProperty("id", out var id);
            var args = m.TryGetProperty("args", out var a) ? a : default;
            if (e.AdditionalObjects is { Count: > 0 } more)
                Dropped = [.. more.OfType<CoreWebView2File>().Select(f => f.Path)];
            await Dispatcher.Yield(DispatcherPriority.Normal); // the page is let go first: a call may open a dialog, and all pages would stand still behind it
            try
            {
                var value = await run(args);
                if (asked)
                    Post(new
                    {
                        reply = id.GetInt32(),
                        value
                    });
            }
            catch (Exception x)
            {
                if (asked)
                    Post(new
                    {
                        reply = id.GetInt32(),
                        error = new
                        {
                            name = x.GetType().Name,
                            message = x.Message
                        }
                    });
                else
                    App.Fault(x, name.GetString()!);
            }
        };
    }
    public string[] Dropped { get; private set; } = [];
    public void On(string call, Func<JsonElement, Task<object?>> run) => calls[call] = run;
    public void On(string call, Action<JsonElement> run) => calls[call] = a => { run(a); return Task.FromResult<object?>(null); };
    // The page is gone
    void Post(object message)
    {
        try
        {
            web.PostWebMessageAsJson(JsonSerializer.Serialize(message, Json));
        }
        catch (Exception x) when (x is InvalidOperationException or ObjectDisposedException or System.Runtime.InteropServices.COMException) { }
    }
    public void Send(string call, object? args = null) => Post(new { call, args });
    // Waits for the page to answer, but not for ever. Nothing when it did not.
    public async Task<JsonElement?> Ask(string call, int ms)
    {
        var done = new TaskCompletionSource<JsonElement?>();
        int id = ++last;
        waiting[id] = done;
        Post(new
        {
            call,
            args = new
            {
            },
            id
        });
        await Task.WhenAny(done.Task, Task.Delay(ms));
        waiting.Remove(id);
        return done.Task.IsCompletedSuccessfully ? done.Task.Result : null;
    }
}
