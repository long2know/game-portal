using System.Net;
using System.Net.Http.Json;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using static Mahjong.Server.Tests.BoardTableTests;

namespace Mahjong.Server.Tests;

public sealed class AccountTests
{
    private const string Mount = "/game-portal";
    private const string Session = "/api/account/session", Code = "/api/account/code",
        Verify = "/api/account/verify", SignOut = "/api/account/sign-out";
    private const string GuestCookie = "mahjong_guest", AccountCookie = "jade_account",
        ChallengeCookie = "jade_account_challenge";
    private const string Solitaire = "/api/solo/solitaire";
    private const string Email = "Player@example.test";

    [Theory]
    [InlineData(true, "/portal")]
    [InlineData(false, "/mahjong")]
    public async Task DisabledDeliveryDoesNotCreateAnAccountOrPreventGuestPlay(bool portal, string mount)
    {
        await using var server = new Kestrel().WithSetting("BASE_URL", mount)
            .WithSetting("GamePortal__Enabled", portal ? "true" : "false")
            .WithSetting("Mahjong__AllowHttpLoopbackOrigin", "true")
            .WithSetting("GamePortal__Accounts__Enabled", "true");
        await server.StartAsync();
        var browser = new User(server, mount);
        using var session = await browser.Request(HttpMethod.Get, Session, includeOrigin: false);
        Assert.False(session.Headers.Contains("Set-Cookie"));
        Assert.Equal(0L, await Sql(server, "SELECT count(*) FROM Guests"));
        if (portal)
        {
            var view = await Ok(session);
            AssertSession(view, "anonymous", available: false);
            await Error(await browser.Request(HttpMethod.Post, Code, new { email = Email }),
                HttpStatusCode.ServiceUnavailable, "sign_in_unavailable");
            Assert.Equal(0L, await Sql(server, "SELECT count(*) FROM AccountChallenges"));
            Assert.Equal(0L, await Sql(server, "SELECT count(*) FROM AccountKeys"));
        }
        else
            await Error(session, HttpStatusCode.NotFound, "invalid_request");

        var guest = await browser.Guest("Unregistered");
        Assert.Equal("Unregistered", guest.Text("displayName"));
        if (portal)
        {
            var view = await Status(browser);
            AssertSession(view, "guest", available: false);
            Assert.True(JsonElement.DeepEquals(guest, view.GetProperty("profile")));
        }
        using var socket = await browser.Connect();
        (await socket.Command("createRoom", new { visibility = "invite", matchHands = 1 })).Ok();
        Assert.Equal("Unregistered", (await socket.Snapshot()).Chair(0).Text("displayName"));
    }

    [AccountTestMail.LinuxFact]
    public async Task AdoptionAndCrossBrowserSignInKeepTheOriginalProfileSaveAndMahjongSeat()
    {
        await using var server = AccountTestMail.Configure(Mounted());
        await server.StartAsync();
        var owner = new User(server, Mount);
        await owner.Guest("Original");
        var prior = await Ok(await owner.Request(HttpMethod.Patch, "/api/profile", new
        {
            preferences = new { sound = false, music = true, volume = 0.4, reducedMotion = true }
        }));
        var saved = await Ok(await owner.Request(HttpMethod.Post, Solitaire, new { variant = "draw-one" }));
        var oldCredential = Copy(server, owner, GuestCookie);
        var id = Assert.IsType<string>(await Sql(server, "SELECT Id FROM Guests"));
        using var oldSocket = await owner.Connect();
        var created = await oldSocket.Command("createRoom", new { visibility = "invite", matchHands = 1 });
        created.Ok();
        var roomId = created.Text("roomId");
        var oldLease = oldSocket.Lease;

        var mail = await Issue(server, owner, "  Player@EXAMPLE.TEST  ", Email);
        using var verification = await owner.Request(HttpMethod.Post, Verify, new { code = mail, remember = false, publishStats = true });
        AssertCookie(verification, AccountCookie, maxAge: null);
        var account = await Ok(verification);
        var profile = account.GetProperty("profile");
        AssertSession(account, "account", available: true, statsPublished: true);
        Assert.Equal("Original", profile.Text("displayName"));
        Assert.True(JsonElement.DeepEquals(prior.GetProperty("preferences"), profile.GetProperty("preferences")));
        Assert.Equal(roomId, profile.Text("resumeRoomId"));
        Assert.Null(CookieIn(server, owner, GuestCookie));
        Assert.Null(CookieIn(server, owner, ChallengeCookie));
        await oldSocket.Send(new { v = 1, type = "command", requestId = Guid.NewGuid(), lease = oldLease, op = "leaveRoom",
            payload = new { roomId, expectedRoomRevision = created.RoomRevision() } });
        Assert.Equal("not_authenticated", (await oldSocket.Take("error")).Error());
        Assert.Equal(4003, await oldSocket.CloseCode());
        Assert.Equal(id, await Sql(server, "SELECT PlayerId FROM AccountProfiles"));
        Assert.Equal(roomId, await Sql(server, "SELECT RoomId FROM Memberships WHERE GuestId = $id", ("$id", id)));

        AssertSession(await Status(oldCredential), "expired", available: true);
        await Error(await oldCredential.Request(HttpMethod.Get, "/api/saves"), HttpStatusCode.Unauthorized, "not_authenticated");
        await Error(await oldCredential.Request(HttpMethod.Patch, "/api/profile", new { displayName = "Crooked" }),
            HttpStatusCode.Unauthorized, "not_authenticated");
        await Error(await oldCredential.Request(HttpMethod.Post, "/api/guest", new { displayName = "Crooked" }),
            HttpStatusCode.Unauthorized, "not_authenticated");
        await DeniedSocket(server, oldCredential);

        var firstDeadline = Assert.IsType<long>(await Sql(server, "SELECT ExpiresAtTicks FROM AccountSessions"));
        Assert.InRange(new DateTimeOffset(firstDeadline, TimeSpan.Zero) - DateTimeOffset.UtcNow,
            TimeSpan.FromHours(11.9), TimeSpan.FromHours(12));
        using var bootstrap = await owner.Request(HttpMethod.Post, "/api/guest", new { displayName = "Stale Browser" });
        Assert.False(bootstrap.Headers.Contains("Set-Cookie"));
        Assert.True(JsonElement.DeepEquals(profile, await Ok(bootstrap)));
        Assert.Equal(firstDeadline, await Sql(server, "SELECT ExpiresAtTicks FROM AccountSessions"));
        var updated = await Ok(await owner.Request(HttpMethod.Patch, "/api/profile", new { displayName = "Explicit edit" }));
        Assert.Equal("Explicit edit", updated.Text("displayName"));
        await Error(await owner.Request(HttpMethod.Post, Code, new { email = "other@example.test" }),
            HttpStatusCode.Conflict, "already_signed_in");
        await Error(await owner.Request(HttpMethod.Post, Verify, new { code = mail, remember = false }),
            HttpStatusCode.Conflict, "already_signed_in");

        var other = new User(server, Mount);
        await other.Guest("Separate guest");
        await Ok(await other.Request(HttpMethod.Post, Solitaire, new { variant = "draw-one" }));
        var otherSaved = await Ok(await other.Request(HttpMethod.Post, Solitaire + "/moves",
            new { revision = 0, action = new { kind = "draw" } }));
        var otherOldGuest = Copy(server, other, GuestCookie);
        await Error(await other.Request(HttpMethod.Post, Code, new { email = "Player@EXAMPLE.TEST" }),
            HttpStatusCode.TooManyRequests, "busy");

        await server.StopAsync();
        server.SetClockOffset(65);
        await server.StartAsync();
        Assert.True(JsonElement.DeepEquals(updated, (await Status(owner)).GetProperty("profile")));
        var secondCode = await Issue(server, other, Email, Email);
        using var secondVerification = await other.Request(HttpMethod.Post, Verify, new { code = secondCode, remember = true, publishStats = false });
        AssertCookie(secondVerification, AccountCookie, maxAge: 7_776_000);
        var secondAccount = await Ok(secondVerification);
        AssertSession(secondAccount, "account", available: true, statsPublished: true);
        Assert.True(JsonElement.DeepEquals(updated, secondAccount.GetProperty("profile")));
        Assert.True(JsonElement.DeepEquals(saved, (await Ok(await other.Request(HttpMethod.Get, Solitaire))).GetProperty("table")));
        Assert.True(JsonElement.DeepEquals(otherSaved,
            (await Ok(await otherOldGuest.Request(HttpMethod.Get, Solitaire))).GetProperty("table")));
        Assert.Equal(1L, await Sql(server, "SELECT count(*) FROM AccountProfiles"));
        Assert.Matches("^[A-F0-9]{64}$", Assert.IsType<string>(await Sql(server, "SELECT EmailDigest FROM AccountProfiles")));
        Assert.Equal(1L, await Sql(server, "SELECT count(*) FROM AccountKeys"));
        Assert.InRange(new DateTimeOffset(Assert.IsType<long>(await Sql(server, "SELECT max(ExpiresAtTicks) FROM AccountSessions")),
            TimeSpan.Zero) - DateTimeOffset.UtcNow.AddSeconds(65), TimeSpan.FromDays(89.9), TimeSpan.FromDays(90));

        using var firstSession = await owner.Connect();
        using var resumed = await other.Connect();
        Assert.Equal("forbidden", (await resumed.Command("leaveRoom", new { roomId }, lease: firstSession.Lease)).Error());
        Assert.Equal("forbidden", (await resumed.Command("leaveRoom", new { roomId }, lease: oldLease)).Error());
        (await resumed.Sync(roomId)).Ok();
        Assert.Equal("Explicit edit", (await resumed.Snapshot()).Chair(0).Text("displayName"));
        var revoked = Copy(server, owner, AccountCookie);
        await SignOutBrowser(owner);
        Assert.Equal(4003, await firstSession.CloseCode());
        (await resumed.Sync(roomId)).Ok();
        await DeniedSocket(server, revoked);
        await SignOutBrowser(owner);
        AssertSession(await Status(revoked), "expired", available: true);
        AssertSession(await Status(owner), "anonymous", available: true);
        var freshGuest = await owner.Guest("Fresh");
        Assert.Equal("Fresh", freshGuest.Text("displayName"));
        Assert.Null(freshGuest.Text("resumeRoomId"));
        AssertSession(await Status(other), "account", available: true, statsPublished: true);

        await server.StopAsync();
        server.WithSetting("GamePortal__Smtp__Enabled", "false");
        await server.StartAsync();
        AssertSession(await Status(other), "account", available: false, statsPublished: true);
        Assert.True(JsonElement.DeepEquals(saved, (await Ok(await other.Request(HttpMethod.Get, Solitaire))).GetProperty("table")));
    }

    [AccountTestMail.LinuxFact]
    public async Task VerificationRejectsNonBooleanLeaderboardPreferencesWithoutConsumingTheCode()
    {
        await using var server = AccountTestMail.Configure(Mounted());
        await server.StartAsync();
        var browser = new User(server, Mount);
        var mail = await Issue(server, browser, Email, Email);
        foreach (var invalid in new object?[] { "true", 1, null })
        {
            using var rejected = await browser.Request(HttpMethod.Post, Verify, new { code = mail, remember = false, publishStats = invalid });
            await Error(rejected, HttpStatusCode.BadRequest, "invalid_request");
            Assert.False(rejected.Headers.Contains("Set-Cookie"));
        }
        AssertSession(await Status(browser), "anonymous", available: true);

        using var verification = await browser.Request(HttpMethod.Post, Verify, new { code = mail, remember = false, publishStats = true });
        AssertSession(await Ok(verification), "account", available: true, statsPublished: true);
        AssertSession(await Status(browser), "account", available: true, statsPublished: true);
    }

    [AccountTestMail.LinuxFact]
    public async Task ChallengesAreBrowserBoundSingleUseAndLimitedToFiveAtomicGuesses()
    {
        await using var server = AccountTestMail.Configure(Mounted());
        await server.StartAsync();
        var browser = new User(server, Mount);
        var mail = await Issue(server, browser, Email, Email);
        var wrong = mail == "000000" ? "999999" : "000000";
        await InvalidCode(new User(server, Mount), mail);
        var attempts = Enumerable.Range(0, 5).Select(_ => InvalidCode(Copy(server, browser, ChallengeCookie), wrong));
        await Task.WhenAll(attempts);
        await InvalidCode(browser, mail);
        Assert.Equal(0L, await Sql(server, "SELECT count(*) FROM AccountProfiles"));
        Assert.Equal(0L, await Sql(server, "SELECT AttemptsLeft FROM AccountChallenges"));
        Assert.Equal(32L, await Sql(server, "SELECT length(Proof) FROM AccountChallenges"));

        const string other = "Second@example.test";
        var next = await Issue(server, browser, other, other);
        var raced = Copy(server, browser, ChallengeCookie);
        var replay = Copy(server, browser, ChallengeCookie);
        var submissions = await Task.WhenAll(browser.Request(HttpMethod.Post, Verify, new { code = next, remember = false }),
            raced.Request(HttpMethod.Post, Verify, new { code = next, remember = false }));
        var success = Assert.Single(submissions, r => r.IsSuccessStatusCode);
        var winner = ReferenceEquals(success, submissions[0]) ? browser : raced;
        var verified = await Ok(success);
        AssertSession(verified, "account", available: true, statsPublished: false);
        var saved = verified.GetProperty("profile");
        Assert.Equal("Guest", saved.Text("displayName"));
        await Error(Assert.Single(submissions, r => !r.IsSuccessStatusCode), HttpStatusCode.BadRequest, "invalid_code");
        await InvalidCode(replay, next);
        Assert.Equal(1L, await Sql(server, "SELECT count(*) FROM AccountSessions"));

        var waiting = new User(server, Mount);
        const string late = "too-late@example.test";
        var delayed = await Issue(server, waiting, late, late);
        var savedSolo = await Ok(await winner.Request(HttpMethod.Post, Solitaire, new { variant = "draw-one" }));
        await server.StopAsync();
        server.SetClockOffset(12 * 60 * 60 + 1);
        await server.StartAsync();
        await InvalidCode(waiting, delayed);
        AssertSession(await Status(winner), "expired", available: true);
        Assert.Equal(0L, await Sql(server, "SELECT count(*) FROM AccountSessions"));
        Assert.Equal(1L, await Sql(server, "SELECT count(*) FROM Guests WHERE ExpiresAtTicks = 0"));
        await Error(await winner.Request(HttpMethod.Post, "/api/guest", new { }),
            HttpStatusCode.Unauthorized, "not_authenticated");
        var recoveredCode = await Issue(server, waiting, other, other);
        AssertSession(await Ok(await waiting.Request(HttpMethod.Post, Verify, new { code = recoveredCode, remember = false })),
            "account", available: true, statsPublished: false);
        Assert.True(JsonElement.DeepEquals(savedSolo,
            (await Ok(await waiting.Request(HttpMethod.Get, Solitaire))).GetProperty("table")));

        using var connected = await waiting.Connect();
        await Sql(server, "UPDATE AccountSessions SET ExpiresAtTicks = 1");
        await connected.Send(new
        {
            v = 1, type = "command", requestId = Guid.NewGuid(), lease = connected.Lease, op = "createRoom",
            payload = new { visibility = "public", matchHands = 1 }
        });
        Assert.Equal("not_authenticated", (await connected.Take("error")).Error());
        Assert.Equal(4003, await connected.CloseCode());
        Assert.Equal(0L, await Sql(server, "SELECT count(*) FROM Rooms"));
    }

    [AccountTestMail.LinuxFact]
    public async Task ResendsCountTowardsThePerAddressDailyLimitEvenAfterReplacingTheChallenge()
    {
        await using var server = AccountTestMail.Configure(Mounted());
        await server.StartAsync();
        var browser = new User(server, Mount);
        for (var sent = 0; sent < 5; sent++)
        {
            await Issue(server, browser, Email, Email);
            await Sql(server, "UPDATE AccountChallenges SET IssuedAtTicks = IssuedAtTicks - $elapsed",
                ("$elapsed", TimeSpan.FromSeconds(61).Ticks));
        }

        await Error(await new User(server, Mount).Request(HttpMethod.Post, Code, new { email = "Player@EXAMPLE.TEST" }),
            HttpStatusCode.TooManyRequests, "busy");
        Assert.Equal(5L, await Sql(server, "SELECT count(*) FROM AccountChallenges"));
        Assert.Equal(1L, await Sql(server, "SELECT count(*) FROM AccountChallenges WHERE AttemptsLeft > 0"));
    }

    [AccountTestMail.LinuxFact]
    public async Task AccountCookiesAreHostOnlyOnTheTlsProxyAndWritesRequireTheExactOrigin()
    {
        const string host = "games.example.test:8443";
        const string origin = "https://" + host;
        await using var server = AccountTestMail.Configure(Mounted()).WithSetting("GamePortal__BehindHttpsProxy", "true");
        await server.StartAsync();
        using var http = new HttpClient(new HttpClientHandler { UseCookies = false, UseProxy = false }) { BaseAddress = server.Address };
        async Task<HttpResponseMessage> Request(HttpMethod method, string path, object? body = null, string? cookie = null,
            string? requestOrigin = origin)
        {
            using var request = new HttpRequestMessage(method, path);
            request.Headers.Host = host;
            if (requestOrigin is not null) request.Headers.Add("Origin", requestOrigin);
            if (cookie is not null) request.Headers.Add("Cookie", cookie);
            if (body is not null) request.Content = body as HttpContent ?? JsonContent.Create(body);
            return await http.SendAsync(request);
        }

        foreach (var (path, body) in new (string, object)[]
        {
            (Code, new { email = Email }), (Verify, new { code = "000000", remember = false }), (SignOut, new { })
        })
            foreach (var source in new[] { null, "http://" + host, "https://other.example.test:8443" })
                await Error(await Request(HttpMethod.Post, Mount + path, body, requestOrigin: source),
                    HttpStatusCode.Forbidden, "forbidden");
        using var unmounted = await Request(HttpMethod.Post, Code, new { email = Email });
        Assert.Equal(HttpStatusCode.NotFound, unmounted.StatusCode);
        Assert.False(unmounted.Headers.Contains("Set-Cookie"));
        await Error(await Request(HttpMethod.Post, Mount + Code, new { email = "Display <Player@example.test>" }),
            HttpStatusCode.BadRequest, "invalid_request");
        await Error(await Request(HttpMethod.Post, Mount + Code,
            new StringContent("{\"email\":\"" + new string('a', 4096) + "\"}", Encoding.UTF8, "application/json")),
            HttpStatusCode.BadRequest, "invalid_request");
        await Error(await Request(HttpMethod.Post, Mount + Verify, new { code = 123456, remember = false }),
            HttpStatusCode.BadRequest, "invalid_request");

        using var issued = await Request(HttpMethod.Post, Mount + Code, new { email = Email });
        Assert.Equal(HttpStatusCode.Accepted, issued.StatusCode);
        var pending = AssertCookie(issued, ChallengeCookie, maxAge: 600, secure: true);
        var code = await AccountTestMail.TakeAsync(server, Email);
        using var accepted = await Request(HttpMethod.Post, Mount + Verify, new { code, remember = true }, pending);
        var cookie = AssertCookie(accepted, AccountCookie, maxAge: 7_776_000, secure: true);
        AssertSession(await Ok(accepted), "account", available: true, statsPublished: false);
        AssertSession(await Ok(await Request(HttpMethod.Get, Mount + Session, cookie: cookie, requestOrigin: null)),
            "account", available: true, statsPublished: false);
        using var removed = await Request(HttpMethod.Post, Mount + SignOut, new { }, cookie);
        foreach (var name in new[] { AccountCookie, ChallengeCookie, GuestCookie })
            AssertCookie(removed, name, maxAge: null, secure: true);
        Assert.True((await Ok(removed)).GetProperty("ok").GetBoolean());
        AssertSession(await Ok(await Request(HttpMethod.Get, Mount + Session, cookie: cookie)),
            "expired", available: true);
    }

    [Theory]
    [InlineData(true, false)]
    [InlineData(false, true)]
    public async Task AnHttpLoopbackPeerAloneDoesNotEnableEmailSignIn(bool production, bool effectiveRemoteAddress)
    {
        using var relay = PortalSmtpTests.Listen();
        await using var server = Mounted().WithSetting("GamePortal__Accounts__Enabled", "true")
            .WithSetting("Mahjong__AllowHttpLoopbackOrigin", "true");
        if (production) server.InProduction();
        foreach (var (key, value) in PortalSmtpTests.Settings(PortalSmtpTests.Port(relay))) server.WithSetting(key, value);
        await server.StartAsync();
        using var http = new HttpClient(new HttpClientHandler { UseProxy = false }) { BaseAddress = server.Address };
        using var probe = new HttpRequestMessage(HttpMethod.Get, Mount + Session);
        if (effectiveRemoteAddress) probe.Headers.Add("X-Forwarded-For", "198.51.100.10");
        AssertSession(await Ok(await http.SendAsync(probe)), "anonymous", available: false);
        using var issue = new HttpRequestMessage(HttpMethod.Post, Mount + Code) { Content = JsonContent.Create(new { email = Email }) };
        issue.Headers.Add("Origin", server.Origin);
        if (effectiveRemoteAddress) issue.Headers.Add("X-Forwarded-For", "198.51.100.10");
        await Error(await http.SendAsync(issue), HttpStatusCode.ServiceUnavailable, "sign_in_unavailable");
        Assert.False(relay.Pending());
    }

    [Fact]
    public async Task VerificationLimitUsesTheEffectiveTrustedClientAddress()
    {
        await using var server = Mounted();
        await server.StartAsync();
        using var http = new HttpClient(new HttpClientHandler { UseProxy = false }) { BaseAddress = server.Address };
        async Task<HttpResponseMessage> Attempt(string address)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, Mount + Verify)
            {
                Content = JsonContent.Create(new { code = "000000", remember = false })
            };
            request.Headers.Add("Origin", $"https://{server.Address.Authority}");
            request.Headers.Add("X-Forwarded-Proto", "https");
            request.Headers.Add("X-Forwarded-For", address);
            return await http.SendAsync(request);
        }

        for (var index = 0; index < 30; index++)
            await Error(await Attempt("198.51.100.10"), HttpStatusCode.ServiceUnavailable, "sign_in_unavailable");
        await Error(await Attempt("198.51.100.10"), HttpStatusCode.TooManyRequests, "busy");
        await Error(await Attempt("198.51.100.11"), HttpStatusCode.ServiceUnavailable, "sign_in_unavailable");
    }

    [Fact]
    public async Task AnInvalidAccountCredentialNeverFallsBackToAValidGuest()
    {
        await using var server = Mounted();
        await server.StartAsync();
        var browser = new User(server, Mount);
        await browser.Guest("Private guest");
        browser.Cookies.Add(server.Address, new Cookie(AccountCookie, "not-a-session", Mount));
        AssertSession(await Status(browser), "expired", available: false);
        await Error(await browser.Request(HttpMethod.Get, "/api/saves"), HttpStatusCode.Unauthorized, "not_authenticated");
        await Error(await browser.Request(HttpMethod.Post, "/api/guest", new { }),
            HttpStatusCode.Unauthorized, "not_authenticated");
        await DeniedSocket(server, browser);
        await SignOutBrowser(browser);
        AssertSession(await Status(browser), "anonymous", available: false);
        Assert.Equal(1L, await Sql(server, "SELECT count(*) FROM Guests"));
        Assert.Equal("Fresh guest", (await browser.Guest("Fresh guest")).Text("displayName"));
        Assert.Equal(2L, await Sql(server, "SELECT count(*) FROM Guests"));
    }

    private static Kestrel Mounted() => new Kestrel().WithSetting("BASE_URL", Mount).WithSetting("GamePortal__Enabled", "true");

    private static async Task<JsonElement> Status(User browser)
    {
        using var response = await browser.Request(HttpMethod.Get, Session, includeOrigin: false);
        Assert.False(response.Headers.Contains("Set-Cookie"));
        return await Ok(response);
    }

    private static void AssertSession(JsonElement view, string kind, bool available, bool? statsPublished = null)
    {
        Assert.Equal(kind == "account" ? new[] { "kind", "profile", "signInAvailable", "statsPublished" }
            : new[] { "kind", "profile", "signInAvailable" }, view.EnumerateObject().Select(p => p.Name).Order());
        Assert.Equal(kind, view.Text("kind"));
        Assert.Equal(available, view.GetProperty("signInAvailable").GetBoolean());
        Assert.Equal(kind is "account" or "guest" ? JsonValueKind.Object : JsonValueKind.Null,
            view.GetProperty("profile").ValueKind);
        if (kind == "account") Assert.Equal(statsPublished, view.GetProperty("statsPublished").GetBoolean());
    }

    private static async Task<string> Issue(Kestrel server, User browser, string submitted, string recipient)
    {
        using var response = await browser.Request(HttpMethod.Post, Code, new { email = submitted });
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        Assert.True(response.Headers.CacheControl?.NoStore);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("expiresAtUtc", Assert.Single(body.EnumerateObject()).Name);
        Assert.EndsWith("Z", body.Text("expiresAtUtc"), StringComparison.Ordinal);
        AssertCookie(response, ChallengeCookie, maxAge: 600);
        return await AccountTestMail.TakeAsync(server, recipient);
    }

    private static async Task InvalidCode(User browser, string code) =>
        await Error(await browser.Request(HttpMethod.Post, Verify, new { code, remember = false }),
            HttpStatusCode.BadRequest, "invalid_code");

    private static async Task SignOutBrowser(User browser) =>
        Assert.True((await Ok(await browser.Request(HttpMethod.Post, SignOut, new { }))).GetProperty("ok").GetBoolean());

    private static Cookie? CookieIn(Kestrel server, User browser, string name) =>
        browser.Cookies.GetCookies(new Uri(server.Address, Mount + Session))[name];

    private static User Copy(Kestrel server, User source, string name)
    {
        var destination = new User(server, Mount);
        destination.Cookies.Add(server.Address, new Cookie(name, CookieIn(server, source, name)!.Value, Mount));
        return destination;
    }

    private static string AssertCookie(HttpResponseMessage response, string name, int? maxAge, bool secure = false)
    {
        var cookie = Assert.Single(response.Headers.GetValues("Set-Cookie"), value => value.StartsWith(name + "=", StringComparison.Ordinal));
        var parts = cookie.Split(';');
        var attributes = parts.Skip(1).Select(part => part.Trim().ToLowerInvariant()).ToArray();
        Assert.Contains("path=" + Mount, attributes);
        Assert.Contains("httponly", attributes);
        Assert.Contains("samesite=lax", attributes);
        Assert.Equal(secure, attributes.Contains("secure"));
        Assert.DoesNotContain(attributes, part => part.StartsWith("domain=", StringComparison.Ordinal));
        if (maxAge.HasValue) Assert.Contains($"max-age={maxAge}", attributes);
        else Assert.DoesNotContain(attributes, part => part.StartsWith("max-age=", StringComparison.Ordinal));
        return parts[0];
    }

    private static async Task DeniedSocket(Kestrel server, User browser)
    {
        using var socket = new ClientWebSocket();
        socket.Options.Cookies = browser.Cookies;
        socket.Options.Proxy = null;
        socket.Options.CollectHttpResponseDetails = true;
        socket.Options.SetRequestHeader("Origin", server.Origin);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var uri = new UriBuilder(server.Address) { Scheme = "ws", Path = Mount + "/ws" }.Uri;
        await Assert.ThrowsAsync<WebSocketException>(() => socket.ConnectAsync(uri, timeout.Token));
        Assert.Equal(HttpStatusCode.Unauthorized, socket.HttpStatusCode);
    }

    private static async Task<object?> Sql(Kestrel server, string sql, params (string Key, object Value)[] parameters)
    {
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = Path.Combine(server.DataDirectory, "mahjong.db"), Mode = SqliteOpenMode.ReadWrite, Pooling = false
        }.ToString());
        await connection.OpenAsync();
        await using var command = connection.CreateCommand();
        command.CommandText = sql;
        foreach (var (key, value) in parameters) command.Parameters.AddWithValue(key, value);
        return await command.ExecuteScalarAsync();
    }
}
