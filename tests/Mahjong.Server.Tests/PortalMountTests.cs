using System.Buffers.Binary;
using System.Net;
using System.Net.Http.Json;
using System.Net.WebSockets;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Mahjong.Server.Tests;

public sealed class PortalMountTests
{
    private const string Mount = "/portal";
    private const string Authority = "games.example.test:8443";
    private const string Edge = "https://" + Authority;

    [Theory]
    [InlineData(Mount, "Portal__Enabled")]
    [InlineData("/game-portal", "GamePortal__Enabled")]
    public async Task ServesBothBuiltShellsOnlyAtTheirCanonicalMountedRoutes(string mount, string modeKey)
    {
        await using var server = new Kestrel().WithSetting("BASE_URL", mount).WithSetting(modeKey, "true");
        server.WithSetting("GamePortal__DataDirectory", Path.Combine(server.DataDirectory, "portal"));
        await server.StartAsync();
        using var http = Http(server);
        var portal = await ReadShell(mount + "/");
        var mahjong = await ReadShell(mount + "/mahjong/");
        Assert.Contains("<title>Jade Court · Board Games</title>", portal);
        Assert.Matches(
            $"""<link rel="icon" type="image/svg\+xml" href="{Regex.Escape(mount)}/assets/jade-court-[\w-]+\.svg">""", portal);
        var imageUrl = ReadShareImageUrl(portal);
        Assert.Equal(server.Origin + mount + "/assets/share-card.png", imageUrl.OriginalString);
        using var image = await http.GetAsync(imageUrl);
        await AssertShareImage(image);
        Assert.NotEqual(portal, mahjong);
        foreach (var feature in new[] { "watch", "stats", "leaderboards", "rules" })
        {
            Assert.Equal(portal, await ReadShell(mount + "/" + feature + "/"));
            using var bare = await http.GetAsync(mount + "/" + feature + "?from=shortcut&mode=private#reader");
            Assert.Equal(HttpStatusCode.PermanentRedirect, bare.StatusCode);
            Assert.Equal(mount + "/" + feature + "/?from=shortcut&mode=private", bare.Headers.Location?.OriginalString);
        }
        Assert.Contains("Changsha Mahjong</title>", mahjong);
        Assert.DoesNotContain("og:image", mahjong);
        Assert.Equal(mahjong, await ReadShell(mount + "/mahjong/play/reconnect"));
        foreach (var game in new[] { "", "mahjong", "chess", "go", "reversi", "checkers", "chinese-checkers",
            "holdem", "solitaire", "sudoku", "word-tiles", "farkle", "backgammon", "lantern-run", "seal-dash", "xiangqi", "gomoku",
            "mahjong-solitaire", "big-two", "daily-court", "koi-koi", "nonograms", "jade-harbors", "minesweeper", "conquest", "pool", "craps" })
        {
            var bare = game.Length == 0 ? mount : mount + "/" + game;
            const string query = "?next=invite%2Ftoken&keep=1";
            using var redirect = await http.GetAsync(bare + query + "#invite");
            Assert.Equal(HttpStatusCode.PermanentRedirect, redirect.StatusCode);
            Assert.Equal(bare + "/" + query, redirect.Headers.Location?.OriginalString);
            Assert.Equal(game == "mahjong" ? mahjong : portal, await ReadShell(bare + "/" + query));
        }
        foreach (var html in new[] { portal, mahjong })
        {
            var assets = Regex.Matches(html, $@"(?:src|href)=""({Regex.Escape(mount)}/assets/[^""]+)""")
                .Select(match => match.Groups[1].Value).ToArray();
            Assert.Contains(assets, asset => asset.EndsWith(".js", StringComparison.Ordinal));
            Assert.Contains(assets, asset => asset.EndsWith(".css", StringComparison.Ordinal));
            foreach (var asset in assets)
            {
                using var response = await http.GetAsync(asset);
                Assert.Equal(HttpStatusCode.OK, response.StatusCode);
                Assert.Contains(response.Headers.CacheControl!.Extensions, extension => extension.Name == "immutable");
                Assert.NotEmpty(await response.Content.ReadAsByteArrayAsync());
            }
        }
        foreach (var path in new[] { "/big-two/", "/daily-court/", "/koi-koi/", "/nonograms/", "/jade-harbors/", "/minesweeper/", "/seal-dash/",
            "/conquest/", "/pool/", "/craps/", "/watch/", "/stats/", "/leaderboards/", "/rules/" })
        {
            using var head = await http.SendAsync(new HttpRequestMessage(HttpMethod.Head, mount + path));
            Assert.Equal(HttpStatusCode.OK, head.StatusCode);
            Assert.Equal("text/html", head.Content.Headers.ContentType?.MediaType);
            Assert.True(head.Headers.CacheControl?.NoCache);
            Assert.Empty(await head.Content.ReadAsByteArrayAsync());
        }

        foreach (var path in new[] { "/", "/mahjong/", "/assets/share-card.png",
            mount + "-extra/chess/", mount + "/portal.html", mount + "/index.html",
            mount + "/Chess/", mount + "/chess/unknown", mount + "/chess-extra/", mount + "/unknown", mount + "/mahjong-extra/",
            mount + "/big-two/unknown", mount + "/big-two-extra/", mount + "/daily-court/unknown", mount + "/api/daily-court",
            mount + "/koi-koi/unknown", mount + "/nonograms/unknown", mount + "/api/nonograms", mount + "/jade-harbors/unknown",
            mount + "/jade-harbors-extra/", "/jade-harbors/", "/api/jade-harbors/resume",
            mount + "/windward-ledger?from=bookmark", mount + "/windward-ledger/", mount + "/windward-ledger/unknown",
            mount + "/windward-ledger-extra/", "/windward-ledger/", "/api/solo/windward-ledger",
            mount + "/minesweeper/private-table/", mount + "/minesweeper-extra/", mount + "/api/minesweeper", "/minesweeper/",
            mount + "/seal-dash/private-table/", mount + "/seal-dash-extra/", mount + "/api/seal-dash", "/seal-dash/",
            mount + "/conquest/private-table/", mount + "/conquest-extra/", "/conquest/", "/api/conquest/resume",
            mount + "/pool/private-table/", mount + "/craps-extra/", "/pool/", "/craps/", "/api/pool/resume", "/api/craps/resume",
            mount + "/watch/private-table/", mount + "/watch-extra/", "/watch/", mount + "/stats/unknown",
            mount + "/leaderboards/unknown", mount + "/rules/unknown", mount + "/rules-extra/", mount + "/api/rules", "/rules/" })
        {
            using var missing = await http.GetAsync(path);
            Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
            Assert.NotEqual("text/html", missing.Content.Headers.ContentType?.MediaType);
        }
        Assert.Equal("ready", (await http.GetFromJsonAsync<JsonElement>(mount + "/health/ready")).Text("status"));
        Assert.Equal(1, (await http.GetFromJsonAsync<JsonElement>(mount + "/api/version")).GetProperty("protocolVersion").GetInt32());

        async Task<string> ReadShell(string path)
        {
            using var response = await http.GetAsync(path);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Equal("text/html", response.Content.Headers.ContentType?.MediaType);
            Assert.True(response.Headers.CacheControl?.NoCache);
            var html = await response.Content.ReadAsStringAsync();
            Assert.Contains($"data-base=\"{mount}/\"", html);
            Assert.DoesNotContain("data-base=\"/\"", html);
            Assert.DoesNotContain("\"./assets/", html);
            return html;
        }
    }

    [Theory]
    [InlineData("127.0.0.1", null, "https://forwarded.example.test:9443")]
    [InlineData("198.51.100.1", null, "http://" + Authority)]
    [InlineData(null, null, Edge)]
    [InlineData(null, "https://public.example.test:9443/", "https://public.example.test:9443")]
    public async Task SharePreviewUsesTheConfiguredOrEffectivePublicOrigin(
        string? trustedProxy, string? publicOrigin, string expectedOrigin)
    {
        const string mount = "/game-portal";
        await using var server = new Kestrel().InProduction()
            .WithSetting("BASE_URL", mount).WithSetting("GamePortal__Enabled", "true");
        server.WithSetting("GamePortal__DataDirectory", Path.Combine(server.DataDirectory, "portal"));
        if (trustedProxy is null)
            server.WithSetting("GamePortal__BehindHttpsProxy", "true");
        else
            server.WithSetting("Mahjong__TrustedProxies__0", trustedProxy);
        if (publicOrigin is not null)
            server.WithSetting("Mahjong__PublicOrigin", publicOrigin);
        await server.StartAsync();
        using var http = Http(server);
        http.DefaultRequestHeaders.Host = Authority;
        http.DefaultRequestHeaders.Add("X-Forwarded-Host", "forwarded.example.test:9443");
        http.DefaultRequestHeaders.Add("X-Forwarded-Proto", trustedProxy is null ? "http" : "https");

        var portal = await http.GetStringAsync(mount + "/");
        var imageUrl = ReadShareImageUrl(portal);
        Assert.Equal(expectedOrigin + mount + "/assets/share-card.png", imageUrl.OriginalString);
        Assert.Equal(portal, await http.GetStringAsync(mount + "/chess/?invite=fixture"));
        // The proxy forwards the public URL's path to this HTTP loopback server.
        using var request = new HttpRequestMessage(HttpMethod.Get, imageUrl.PathAndQuery);
        request.Headers.Host = imageUrl.Authority;
        using var image = await http.SendAsync(request);
        await AssertShareImage(image);
    }

    [Fact]
    public async Task CanonicalFalseOverridesLegacyTrueAndServesOnlyStandaloneMahjong()
    {
        await using var server = new Kestrel().WithSetting("BASE_URL", "/mahjong")
            .WithSetting("Portal__Enabled", "true").WithSetting("GamePortal__Enabled", "false");
        await server.StartAsync();
        using var http = Http(server);
        var standalone = await http.GetStringAsync("/mahjong/");
        Assert.Contains("Changsha Mahjong</title>", standalone);
        Assert.DoesNotContain("og:image", standalone);
        Assert.Equal(standalone, await http.GetStringAsync("/mahjong/jade-harbors/"));
        await BoardTableTests.Error(await http.GetAsync("/mahjong/api/jade-harbors/resume"),
            HttpStatusCode.NotFound, "invalid_request");
        Assert.Equal(standalone, await http.GetStringAsync("/mahjong/conquest/"));
        await BoardTableTests.Error(await http.GetAsync("/mahjong/api/conquest/resume"),
            HttpStatusCode.NotFound, "invalid_request");
        foreach (var game in new[] { "pool", "craps" })
        {
            Assert.Equal(standalone, await http.GetStringAsync($"/mahjong/{game}/"));
            await BoardTableTests.Error(await http.GetAsync($"/mahjong/api/{game}/resume"), HttpStatusCode.NotFound, "invalid_request");
        }
        foreach (var feature in new[] { "watch", "stats", "leaderboards", "rules" })
            Assert.Equal(standalone, await http.GetStringAsync($"/mahjong/{feature}/"));
        await BoardTableTests.Error(await http.GetAsync("/mahjong/api/leaderboards/all"),
            HttpStatusCode.NotFound, "invalid_request");
        foreach (var route in new[] { "link", "read" })
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, $"/mahjong/api/watch/{route}")
            {
                Content = JsonContent.Create(new { })
            };
            request.Headers.Add("Origin", server.Origin);
            await BoardTableTests.Error(await http.SendAsync(request), HttpStatusCode.NotFound, "invalid_request");
        }
        foreach (var route in new[] { "public", "public/AAAAAAAAAAAAAAAAAAAAAA" })
            await BoardTableTests.Error(await http.GetAsync($"/mahjong/api/watch/{route}"),
                HttpStatusCode.NotFound, "invalid_request");
    }

    [Theory]
    [InlineData("")]
    [InlineData("invalid-fixture-mode")]
    public async Task InvalidCanonicalModeDoesNotFallBackOrOpenData(string value)
    {
        await using var server = new Kestrel().WithSetting("BASE_URL", "/game-portal")
            .WithSetting("GamePortal__Enabled", value).WithSetting("Portal__Enabled", "true");
        var error = await Assert.ThrowsAsync<InvalidOperationException>(server.StartAsync);
        Assert.Contains("GamePortal__Enabled must be true or false.", error.Message);
        if (value.Length != 0) Assert.DoesNotContain(value, error.Message);
        Assert.False(Directory.Exists(server.DataDirectory));
    }

    [Fact]
    public async Task BoardWritesHonorTheExistingRawHostAndOriginPolicyInPathPreservingProxyMode()
    {
        await using var server = BoardTableTests.PortalServer().InProduction()
            .WithSetting("Mahjong__BehindHttpsProxy", "false").WithSetting("GamePortal__BehindHttpsProxy", "true")
            .WithSetting("Mahjong__PublicOrigin", Edge);
        var portalData = Path.Combine(server.DataDirectory, "portal");
        server.WithSetting("GamePortal__DataDirectory", portalData);
        await server.StartAsync();
        using var http = Http(server);
        using var enter = new HttpRequestMessage(HttpMethod.Post, Mount + "/api/guest") { Content = JsonContent.Create(new { }) };
        enter.Headers.Host = Authority;
        enter.Headers.Add("Origin", Edge);
        using var guest = await http.SendAsync(enter);
        Assert.Equal(HttpStatusCode.OK, guest.StatusCode);
        var cookieParts = Assert.Single(guest.Headers.GetValues("Set-Cookie")).Split(';');
        var cookie = cookieParts[0];
        Assert.StartsWith("mahjong_guest=", cookie, StringComparison.Ordinal);
        var attributes = cookieParts.Skip(1).Select(a => a.Trim().ToLowerInvariant()).ToArray();
        Assert.Contains("path=/portal", attributes);
        Assert.Contains("secure", attributes);
        Assert.Contains("httponly", attributes);
        Assert.Contains("samesite=lax", attributes);
        Assert.DoesNotContain(attributes, a => a.StartsWith("domain=", StringComparison.Ordinal));
        Assert.True(File.Exists(Path.Combine(portalData, "mahjong.db")), "The portal database must use GamePortal__DataDirectory.");
        Assert.NotEmpty(Directory.GetFiles(Path.Combine(portalData, "keys"), "key-*.xml"));
        Assert.False(File.Exists(Path.Combine(server.DataDirectory, "mahjong.db")));
        Assert.False(Directory.Exists(Path.Combine(server.DataDirectory, "keys")));

        const string create = Mount + "/api/board/tables";
        var chess = new { game = "chess", variant = "standard", players = 2, bots = false };
        var table = await BoardTableTests.Ok(await Write(create, Authority, Edge, chess));
        var invite = table.Text("invite");
        var moves = create + "/" + table.Text("id") + "/moves";
        foreach (var (path, body) in new (string, object)[]
        {
            (create, chess), (Mount + "/api/board/join", new { invite }), (moves, new { revision = 0, moveId = "e2e4" })
        })
        {
            await BoardTableTests.Error(await Write(path, "alias.example.test:8443", Edge, body),
                HttpStatusCode.Forbidden, "forbidden");
            await BoardTableTests.Error(await Write(path, Authority, "https://alias.example.test:8443", body),
                HttpStatusCode.Forbidden, "forbidden");
        }
        using var stripped = await Write("/api/board/tables", Authority, Edge, chess);
        Assert.Equal(HttpStatusCode.NotFound, stripped.StatusCode);

        var ws = new ClientWebSocket();
        using var socket = new Client(ws);
        ws.Options.Proxy = null;
        ws.Options.SetRequestHeader("Host", Authority);
        ws.Options.SetRequestHeader("Origin", Edge);
        ws.Options.SetRequestHeader("Cookie", cookie);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        await ws.ConnectAsync(new UriBuilder(server.Address) { Scheme = "ws", Path = Mount + "/ws" }.Uri, timeout.Token);
        Assert.NotEmpty((await socket.Take("lease")).Text("lease"));

        async Task<HttpResponseMessage> Write(string path, string host, string origin, object body)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = JsonContent.Create(body) };
            request.Headers.Host = host;
            request.Headers.Add("Origin", origin);
            request.Headers.Add("Cookie", cookie);
            request.Headers.Add("X-Forwarded-Host", Authority);
            request.Headers.Add("X-Forwarded-Proto", "https");
            request.Headers.Add("X-Forwarded-Prefix", Mount);
            return await http.SendAsync(request);
        }
    }

    private static Uri ReadShareImageUrl(string html)
    {
        var tag = Assert.Single(Regex.Matches(html, """<meta\b[^>]* property="og:image"[^>]*>"""));
        var content = Assert.Single(Regex.Matches(tag.Value, """ content="([^"]+)"(?=[\s>])""")).Groups[1].Value;
        Assert.Contains("""<meta property="og:image:type" content="image/png">""", html);
        Assert.Contains("""<meta property="og:image:width" content="1200">""", html);
        Assert.Contains("""<meta property="og:image:height" content="630">""", html);
        Assert.Contains("""<meta property="og:image:alt" content="The Jade Court emblem, an ivory tile with a jade medallion.">""", html);
        return new Uri(WebUtility.HtmlDecode(content), UriKind.Absolute);
    }

    private static async Task AssertShareImage(HttpResponseMessage image)
    {
        Assert.Equal(HttpStatusCode.OK, image.StatusCode);
        Assert.Equal("image/png", image.Content.Headers.ContentType?.MediaType);
        Assert.True(image.Headers.CacheControl?.NoCache);
        Assert.False(image.Headers.Contains("Set-Cookie"));
        var bytes = await image.Content.ReadAsByteArrayAsync();
        Assert.Equal(new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A }, bytes[..8]);
        Assert.Equal("IHDR"u8.ToArray(), bytes[12..16]);
        Assert.Equal(1200, BinaryPrimitives.ReadInt32BigEndian(bytes.AsSpan(16, 4)));
        Assert.Equal(630, BinaryPrimitives.ReadInt32BigEndian(bytes.AsSpan(20, 4)));
    }

    private static HttpClient Http(Kestrel server) => new(
        new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false, UseCookies = false })
    {
        BaseAddress = server.Address, Timeout = TimeSpan.FromSeconds(10)
    };
}
