#:property PublishAot=false
#:property JsonSerializerIsReflectionEnabledByDefault=true
// Headless Edge driver over the DevTools Protocol, plus a tiny static file server.
// Usage:
//   dotnet run tools/cdp.cs -- <appRoot> icons                       render icons/icon.svg to PNGs
//   dotnet run tools/cdp.cs -- <appRoot> test <script.js> <outDir>  run a step-based test with iPhone emulation
using System.Diagnostics;
using System.Net;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

var root = Path.GetFullPath(args[0]);
var mode = args[1];
const int Port = 8765, DebugPort = 9333;
bool serverDown = false;

var listener = new HttpListener();
listener.Prefixes.Add($"http://localhost:{Port}/");
listener.Start();
_ = Task.Run(async () => {
    while (true) {
        var ctx = await listener.GetContextAsync();
        _ = Task.Run(() => Serve(ctx));
    }
});
void Serve(HttpListenerContext ctx) {
    try {
        if (serverDown) { ctx.Response.Abort(); return; }
        var rel = Uri.UnescapeDataString(ctx.Request.Url!.AbsolutePath).TrimStart('/');
        if (rel == "" || rel.EndsWith("/")) rel += "index.html";
        var path = Path.GetFullPath(Path.Combine(root, rel));
        if (!path.StartsWith(root) || !File.Exists(path)) { ctx.Response.StatusCode = 404; ctx.Response.Close(); return; }
        var ext = Path.GetExtension(path).ToLowerInvariant();
        ctx.Response.ContentType = ext switch {
            ".html" => "text/html; charset=utf-8", ".js" => "text/javascript; charset=utf-8", ".css" => "text/css; charset=utf-8",
            ".svg" => "image/svg+xml", ".png" => "image/png", ".jpg" => "image/jpeg", ".json" => "application/json",
            ".webmanifest" => "application/manifest+json", _ => "application/octet-stream" };
        ctx.Response.Headers["Cache-Control"] = "no-cache";
        var bytes = File.ReadAllBytes(path);
        ctx.Response.OutputStream.Write(bytes);
        ctx.Response.Close();
    } catch { try { ctx.Response.Abort(); } catch { } }
}

var profile = Path.Combine(Path.GetTempPath(), "chalklog-edge-" + Guid.NewGuid().ToString("N")[..8]);
var edge = Process.Start(new ProcessStartInfo(@"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    $"--headless=new --remote-debugging-port={DebugPort} --user-data-dir=\"{profile}\" --no-first-run --no-default-browser-check --disable-gpu --disable-extensions --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --window-size=390,844 about:blank") { UseShellExecute = false })!;
int exit = 0;
try {
    using var http = new HttpClient();
    string? ws = null;
    for (int i = 0; i < 50 && ws == null; i++) {
        try {
            var list = JsonNode.Parse(await http.GetStringAsync($"http://127.0.0.1:{DebugPort}/json/list"))!.AsArray();
            ws = list.FirstOrDefault(t => (string?)t!["type"] == "page")?["webSocketDebuggerUrl"]?.ToString();
        } catch { }
        if (ws == null) await Task.Delay(200);
    }
    if (ws == null) throw new Exception("Edge debug endpoint not reachable");
    var cdp = new Cdp(); await cdp.Connect(ws);
    await cdp.Send("Page.enable"); await cdp.Send("Runtime.enable");
    string baseUrl = Environment.GetEnvironmentVariable("CHALK_BASE") ?? $"http://localhost:{Port}/";

    if (mode == "icons") {
        await cdp.Navigate(baseUrl + "icons/icon.svg");
        var js = """
          (async () => {
            const img = new Image(); img.src = '/icons/icon.svg'; await img.decode();
            const out = {};
            const draw = (size, pad) => { const c = document.createElementNS('http://www.w3.org/1999/xhtml','canvas'); c.width = c.height = size; const g = c.getContext('2d');
              g.fillStyle = '#ece8e1'; g.fillRect(0,0,size,size); const p = size*pad; g.drawImage(img, p, p, size-2*p, size-2*p); return c.toDataURL('image/png'); };
            out['apple-touch-icon.png'] = draw(180, 0); out['icon-192.png'] = draw(192, 0); out['icon-512.png'] = draw(512, 0);
            out['icon-maskable-512.png'] = draw(512, 0.1); out['favicon-32.png'] = draw(32, 0);
            return out; })()
          """;
        var r = await cdp.Eval(js);
        foreach (var kv in r!.AsObject()) {
            var b64 = kv.Value!.ToString().Split(',')[1];
            File.WriteAllBytes(Path.Combine(root, "icons", kv.Key), Convert.FromBase64String(b64));
            Console.WriteLine("wrote icons/" + kv.Key);
        }
    } else if (mode == "test") {
        var script = File.ReadAllText(args[2]);
        var outDir = Path.GetFullPath(args[3]); Directory.CreateDirectory(outDir);
        await cdp.Send("Network.enable");
        await cdp.Send("Emulation.setDeviceMetricsOverride", new { width = 390, height = 844, deviceScaleFactor = 2, mobile = true });
        await cdp.Send("Emulation.setUserAgentOverride", new { userAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1", platform = "iPhone" });
        await cdp.Send("Emulation.setTouchEmulationEnabled", new { enabled = true, maxTouchPoints = 5 });
        await cdp.Send("Emulation.setFocusEmulationEnabled", new { enabled = true });
        await cdp.Send("Emulation.setEmulatedMedia", new { features = new[] { new { name = "prefers-color-scheme", value = "light" } } });
        await cdp.Navigate(baseUrl + "index.html");
        await cdp.WaitFor("document.documentElement.dataset.ready === '1'");
        await cdp.Eval(script);
        int n = (int)(await cdp.Eval("window.__steps.length"))!;
        int fails = 0;
        for (int i = 0; i < n; i++) {
            var res = await cdp.Eval($"window.__runStep({i})", 120);
            var name = (string?)res!["name"]; var ok = (bool)res["ok"]!;
            if (res["action"] is JsonNode act) await HarnessAction(cdp, (string)act!, baseUrl, script, outDir);
            Console.WriteLine($"{(ok ? "PASS" : "FAIL")}  {name}  {res["info"]?.ToJsonString()}");
            if (!ok) fails++;
            if (res["save"] is JsonObject files) foreach (var kv in files) File.WriteAllBytes(Path.Combine(outDir, kv.Key), Convert.FromBase64String(kv.Value!.ToString().Split(',')[1]));
            await cdp.Screenshot(Path.Combine(outDir, $"{i:00}-{name}.png"));
        }
        foreach (var m in cdp.Console.Where(m => m.StartsWith("error") || m.StartsWith("exception"))) Console.WriteLine("CONSOLE " + m);
        Console.WriteLine(fails == 0 ? "ALL PASSED" : $"{fails} FAILED");
        exit = fails == 0 ? 0 : 1;
    }
} catch (Exception e) { Console.WriteLine("HARNESS ERROR: " + e); exit = 2; }
finally {
    try { edge.Kill(true); } catch { }
    listener.Stop();
    try { await Task.Delay(500); Directory.Delete(profile, true); } catch { }
}
return exit;

// Steps can ask the harness to do browser-level things.
async Task HarnessAction(Cdp cdp, string act, string baseUrl, string script, string outDir) {
    if (act == "offline-reload") {
        serverDown = true;
        await cdp.Send("Network.emulateNetworkConditions", new { offline = true, latency = 0, downloadThroughput = -1, uploadThroughput = -1 });
        await cdp.Send("Page.reload", new { ignoreCache = false });
        await Task.Delay(1500);
        await cdp.WaitFor("document.documentElement.dataset.ready === '1'", 20);
        await cdp.Eval(script);
    } else if (act == "reload") {
        await cdp.Send("Page.reload");
        await Task.Delay(800);
        await cdp.WaitFor("document.documentElement.dataset.ready === '1'", 20);
        await cdp.Eval(script);
    } else if (act == "dark") {
        await cdp.Send("Emulation.setEmulatedMedia", new { features = new[] { new { name = "prefers-color-scheme", value = "dark" } } });
    } else if (act == "light") {
        await cdp.Send("Emulation.setEmulatedMedia", new { features = new[] { new { name = "prefers-color-scheme", value = "light" } } });
    }
}

class Cdp {
    readonly ClientWebSocket ws = new();
    int nextId = 0;
    readonly Dictionary<int, TaskCompletionSource<JsonNode>> pending = new();
    public readonly List<string> Console = new();
    public async Task Connect(string url) {
        ws.Options.KeepAliveInterval = TimeSpan.FromSeconds(10);
        await ws.ConnectAsync(new Uri(url), CancellationToken.None);
        _ = Task.Run(Loop);
    }
    async Task Loop() {
        var buf = new byte[1 << 20]; var ms = new MemoryStream();
        while (ws.State == WebSocketState.Open) {
            ms.SetLength(0);
            WebSocketReceiveResult r;
            do { r = await ws.ReceiveAsync(buf, CancellationToken.None); ms.Write(buf, 0, r.Count); } while (!r.EndOfMessage);
            var msg = JsonNode.Parse(Encoding.UTF8.GetString(ms.ToArray()))!;
            if (msg["id"] is JsonNode idn) {
                TaskCompletionSource<JsonNode>? tcs;
                lock (pending) { pending.Remove((int)idn, out tcs); }
                tcs?.SetResult(msg);
            } else {
                var m = (string?)msg["method"];
                if (m == "Runtime.consoleAPICalled") {
                    var parts = msg["params"]!["args"]!.AsArray().Select(a => a!["value"]?.ToString() ?? a!["description"]?.ToString() ?? "");
                    lock (Console) Console.Add($"{msg["params"]!["type"]}: {string.Join(" ", parts)}");
                } else if (m == "Runtime.exceptionThrown") {
                    lock (Console) Console.Add("exception: " + msg["params"]!["exceptionDetails"]!.ToJsonString());
                }
            }
        }
    }
    public async Task<JsonNode> Send(string method, object? prms = null, int timeoutSec = 60) {
        int id = Interlocked.Increment(ref nextId);
        var tcs = new TaskCompletionSource<JsonNode>(TaskCreationOptions.RunContinuationsAsynchronously);
        lock (pending) pending[id] = tcs;
        var json = JsonSerializer.Serialize(new { id, method, @params = prms ?? new { } });
        await ws.SendAsync(Encoding.UTF8.GetBytes(json), WebSocketMessageType.Text, true, CancellationToken.None);
        var done = await Task.WhenAny(tcs.Task, Task.Delay(timeoutSec * 1000));
        if (done != tcs.Task) throw new TimeoutException(method);
        var res = tcs.Task.Result;
        if (res["error"] != null) throw new Exception(method + ": " + res["error"]!.ToJsonString());
        return res["result"]!;
    }
    public async Task<JsonNode?> Eval(string expr, int timeoutSec = 60) {
        var r = await Send("Runtime.evaluate", new { expression = expr, awaitPromise = true, returnByValue = true }, timeoutSec);
        if (r["exceptionDetails"] != null) throw new Exception("JS: " + r["exceptionDetails"]!.ToJsonString());
        return r["result"]!["value"];
    }
    public async Task Navigate(string url) {
        await Send("Page.navigate", new { url });
        await Task.Delay(800);
    }
    public async Task WaitFor(string cond, int sec = 20) {
        for (int i = 0; i < sec * 10; i++) {
            try { if ((await Eval(cond))?.GetValue<bool>() == true) return; } catch { }
            await Task.Delay(100);
        }
        throw new TimeoutException("waiting for " + cond);
    }
    public async Task Screenshot(string path) {
        var r = await Send("Page.captureScreenshot", new { format = "png" });
        File.WriteAllBytes(path, Convert.FromBase64String((string)r["data"]!));
    }
}
