using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using static Mahjong.Server.Tests.BoardTableTests;

namespace Mahjong.Server.Tests;

public sealed class SeatedExitTests
{
    [Fact]
    public async Task WaitingExitTransfersHostAndRejoiningFillsTheLowestHoleWithoutTakingHost()
    {
        const string mount = "/game-portal";
        const string api = "/api/farkle";
        await using var server = new Kestrel().WithSetting("BASE_URL", mount).WithSetting("Portal__Enabled", "true");
        await server.StartAsync();
        var users = Enumerable.Range(0, 4).Select(_ => new User(server, mount)).ToArray();
        for (var index = 0; index < users.Length; index++) await users[index].Guest($"Guest {index}");
        var (host, first, second, last) = (users[0], users[1], users[2], users[3]);
        var older = await Post(host, api + "/tables", new { players = 2, bots = true });
        var waiting = await Post(host, api + "/tables", new { players = 4, bots = false });
        var id = waiting.Text("id");
        var path = api + "/tables/" + id;
        var invite = waiting.Text("invite");
        Assert.Equal(0, Number(waiting, "hostSeat"));
        Assert.Equal(1, Number(await Post(first, api + "/join", new { invite }), "seat"));
        Assert.Equal(2, Number(await Post(second, api + "/join", new { invite }), "seat"));
        await Error(await host.Request(HttpMethod.Post, path + "/exit", new { revision = 1 }),
            HttpStatusCode.Conflict, "stale_room");
        Assert.Equal(0, Number(await Read(second, path), "hostSeat"));

        await Exit(host, path, 2);
        await Error(await host.Request(HttpMethod.Get, path), HttpStatusCode.NotFound, "room_not_found");
        Assert.Equal(older.Text("id"), (await Read(host, api + "/resume")).Text("tableId"));
        var save = Assert.Single((await Read(host, "/api/saves")).GetProperty("saves").EnumerateArray());
        Assert.Equal(older.Text("id"), save.Text("tableId"));
        Assert.True(JsonElement.DeepEquals(older, await Read(host, api + "/tables/" + older.Text("id"))));
        var vacant = await Read(first, path);
        Assert.Equal("waiting", vacant.Text("status"));
        Assert.Equal(invite, vacant.Text("invite"));
        Assert.Equal(1, Number(vacant, "hostSeat"));
        Assert.Equal(3, Revision(vacant));
        Assert.False(vacant.AtSeat(0).GetProperty("occupied").GetBoolean());
        Assert.False(vacant.AtSeat(0).GetProperty("bot").GetBoolean());

        await server.StopAsync();
        server.SetClockOffset(-60);
        await server.StartAsync();
        Assert.True(JsonElement.DeepEquals(vacant, await Read(first, path)));
        var returned = await Post(host, api + "/join", new { invite });
        Assert.Equal(0, Number(returned, "seat"));
        Assert.Equal(1, Number(returned, "hostSeat"));
        Assert.Equal("waiting", returned.Text("status"));
        var started = await Post(last, api + "/join", new { invite });
        Assert.Equal("playing", started.Text("status"));
        Assert.Equal(id, started.Text("id"));
        Assert.Equal(1, Number(started, "hostSeat"));
        Assert.Equal(new[] { "Guest 0", "Guest 1", "Guest 2", "Guest 3" },
            started.GetProperty("seats").EnumerateArray().Select(seat => seat.Text("name")));
        Assert.All(started.GetProperty("seats").EnumerateArray(), seat => Assert.False(seat.GetProperty("bot").GetBoolean()));

        for (var index = 0; index < 31; index++)
            await Post(first, api + "/tables", new { players = 2, bots = false });
        await Error(await first.Request(HttpMethod.Post, api + "/tables", new { players = 2, bots = false }),
            HttpStatusCode.TooManyRequests, "table_limit");
    }

    [Fact]
    public async Task HostChoiceCommitsWithMembershipAndSurvivesRestartAndRejoin()
    {
        const string api = "/portal/api/farkle";
        await using var server = PortalServer();
        await server.StartAsync();
        var host = await Guest(server, "Leaving host");
        var oldest = await Guest(server, "Automatic successor");
        var chosen = await Guest(server, "Chosen successor");
        var last = await Guest(server, "Last");
        var created = await Post(host, api + "/tables", new { players = 4, bots = false });
        var path = api + "/tables/" + created.Text("id");
        var link = new { invite = created.Text("invite") };
        Assert.False(created.TryGetProperty("defaultNextHostSeat", out _));
        await Post(oldest, api + "/join", link);
        var joined = await Post(chosen, api + "/join", link);
        Assert.Equal(2, Number(joined, "seat"));
        Assert.False(joined.TryGetProperty("defaultNextHostSeat", out _));
        var before = await Read(host, path);
        var revision = Revision(before);
        Assert.Equal(1, Number(before, "defaultNextHostSeat"));

        await Reject(host, revision - 1, 2, HttpStatusCode.Conflict, "stale_room");
        await Reject(oldest, revision, 2, HttpStatusCode.Forbidden, "forbidden");
        foreach (var target in new object?[] { null, 2.5, 0, 3, 4 })
            await Reject(host, revision, target, HttpStatusCode.BadRequest, "invalid_request");
        await Error(await host.Request(HttpMethod.Post, path + "/leave", new { revision, nextHostSeat = 2 }),
            HttpStatusCode.BadRequest, "invalid_request");
        await IgnoreSeatDelete(server, true);
        await Reject(host, revision, 2, HttpStatusCode.Conflict, "stale_room");
        await IgnoreSeatDelete(server, false);
        Assert.True(JsonElement.DeepEquals(before, await Read(host, path)));

        await Exit(host, path, revision, 2);
        await Error(await host.Request(HttpMethod.Get, path), HttpStatusCode.NotFound, "room_not_found");
        Assert.Null((await Read(host, api + "/resume")).Text("tableId"));
        var promoted = await Read(chosen, path);
        Assert.Equal(2, Number(promoted, "hostSeat"));
        Assert.Equal(1, Number(promoted, "defaultNextHostSeat"));
        Assert.Equal(revision + 1, Revision(promoted));
        Assert.Equal(link.invite, promoted.Text("invite"));
        Assert.False(promoted.AtSeat(0).GetProperty("occupied").GetBoolean());
        Assert.True(JsonElement.DeepEquals(before.AtSeat(1), promoted.AtSeat(1)));
        Assert.True(JsonElement.DeepEquals(before.AtSeat(2), promoted.AtSeat(2)));

        await server.StopAsync();
        server.SetClockOffset(-60);
        await server.StartAsync();
        Assert.True(JsonElement.DeepEquals(promoted, await Read(chosen, path)));
        var returned = await Post(host, api + "/join", link);
        Assert.Equal(0, Number(returned, "seat"));
        Assert.Equal(2, Number(returned, "hostSeat"));
        var live = await Post(last, api + "/join", link);
        Assert.Equal("playing", live.Text("status"));
        Assert.Equal(2, Number(live, "hostSeat"));

        for (var index = 0; index < 31; index++)
            await Post(chosen, api + "/tables", new { players = 2, bots = false });
        await Error(await chosen.Request(HttpMethod.Post, api + "/tables", new { players = 2, bots = false }),
            HttpStatusCode.TooManyRequests, "table_limit");

        var turn = Position(await Read(host, path));
        Assert.Equal(0, Number(turn, "turn"));
        await Exit(last, path, Revision(live));
        var retained = await Read(chosen, path);
        Assert.Equal(2, Number(retained, "hostSeat"));
        await Reject(chosen, Revision(retained), 3, HttpStatusCode.BadRequest, "invalid_request");
        Assert.True(JsonElement.DeepEquals(retained, await Read(chosen, path)));
        await Exit(chosen, path, Revision(retained), 0);
        var newHost = await Read(host, path);
        Assert.Equal(0, Number(newHost, "hostSeat"));
        Assert.Equal(1, Number(newHost, "defaultNextHostSeat"));
        Assert.True(newHost.AtSeat(2).GetProperty("bot").GetBoolean());
        Assert.True(JsonElement.DeepEquals(turn, Position(newHost)));

        await Exit(host, path, Revision(newHost));
        var automatic = await Read(oldest, path);
        Assert.Equal(1, Number(automatic, "hostSeat"));
        Assert.False(automatic.TryGetProperty("defaultNextHostSeat", out _));
        Assert.Equal(1, Number(Position(automatic), "turn"));
        Assert.Equal(0, Number(Assert.Single(Position(automatic).GetProperty("recentTurns").EnumerateArray()), "seat"));

        async Task Reject(User user, long displayedRevision, object? nextHostSeat, HttpStatusCode status, string code) =>
            await Error(await user.Request(HttpMethod.Post, path + "/exit", new { revision = displayedRevision, nextHostSeat }),
                status, code);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task LastHumanExitDoesNotReturnOrChangeTheGameAndRevokesAccess(bool bots)
    {
        const string api = "/portal/api/words";
        await using var server = PortalServer();
        await server.StartAsync();
        var host = await Guest(server, "Owner");
        var other = await Guest(server, "Unseated");
        var table = await Post(host, api + "/tables", new { players = 2, bots });
        var id = table.Text("id");
        var path = api + "/tables/" + id;
        var revision = Revision(table);
        var before = await Stored(server, id);

        await Reject(other, "room_not_found", HttpStatusCode.NotFound, new { revision });
        await Reject(new User(server), "not_authenticated", HttpStatusCode.Unauthorized, new { revision });
        await Error(await host.Request(HttpMethod.Post, path + "/exit", new { revision }, includeOrigin: false),
            HttpStatusCode.Forbidden, "forbidden");
        await Reject(host, "invalid_request", HttpStatusCode.BadRequest, new { revision, seat = 0 });
        await Reject(host, "invalid_request", HttpStatusCode.BadRequest, new { });
        using var duplicate = new StringContent($$"""{"revision":{{revision}},"revision":{{revision}}}""",
            Encoding.UTF8, "application/json");
        await Reject(host, "invalid_request", HttpStatusCode.BadRequest, duplicate);
        await Reject(host, "stale_room", HttpStatusCode.Conflict, new { revision = revision + 1 });
        if (bots)
        {
            await IgnoreSeatDelete(server, true);
            await Reject(host, "stale_room", HttpStatusCode.Conflict, new { revision });
            await IgnoreSeatDelete(server, false);
        }
        Assert.True(JsonElement.DeepEquals(table, await Read(host, path)));

        await Exit(host, path, revision);
        await server.StopAsync();
        await server.StartAsync();
        var after = await Stored(server, id);
        Assert.Equal(("closed", "left", (string?)null, revision + 1, 0L),
            (after.Status, after.EndReason, after.Invite, after.Revision, after.Members));
        Assert.True(before.Checkpoint == after.Checkpoint);
        await Error(await host.Request(HttpMethod.Get, path), HttpStatusCode.NotFound, "room_not_found");
        await Reject(host, "room_not_found", HttpStatusCode.NotFound, new { revision = revision + 1 });
        Assert.Null((await Read(host, api + "/resume")).Text("tableId"));
        Assert.Empty((await Read(host, "/portal/api/saves")).GetProperty("saves").EnumerateArray());
        if (!bots)
            await Error(await other.Request(HttpMethod.Post, api + "/join", new { invite = table.Text("invite") }),
                HttpStatusCode.NotFound, "room_not_found");

        async Task Reject(User user, string code, HttpStatusCode status, object payload)
        {
            using var response = await user.Request(HttpMethod.Post, path + "/exit", payload);
            Assert.Equal(status, response.StatusCode);
            using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            Assert.Equal("error", Assert.Single(body.RootElement.EnumerateObject()).Name);
            Assert.Equal(code, body.RootElement.Error());
        }
    }

    [Theory]
    [InlineData("words", "turn")]
    [InlineData("backgammon", "turn")]
    [InlineData("farkle", "turn")]
    [InlineData("koi-koi", "turnSeat")]
    [InlineData("poker", "actingSeat")]
    public async Task OnTurnExitAdvancesTheExistingPositionToTheOtherSeat(string game, string turnField)
    {
        await using var server = PortalServer();
        await server.StartAsync();
        var (users, path, table, _) = await Start(server, game, 2);
        var departing = Number(Position(table), turnField);
        var survivor = 1 - departing;
        var before = Position(await Read(users[survivor], path));

        await Exit(users[departing], path, Revision(table));
        var resumed = await Read(users[survivor], path);
        Assert.Equal(table.Text("id"), resumed.Text("id"));
        Assert.Equal("playing", resumed.Text("status"));
        Assert.Equal(Revision(table) + 1, Revision(resumed));
        Assert.Equal(survivor, Number(resumed, "hostSeat"));
        Assert.Equal(survivor, Number(resumed, "seat"));
        Assert.True(resumed.AtSeat(departing).GetProperty("bot").GetBoolean());
        Assert.True(resumed.AtSeat(departing).GetProperty("occupied").GetBoolean());
        Assert.False(resumed.AtSeat(survivor).GetProperty("bot").GetBoolean());
        var after = Position(resumed);
        if ((game is "poker" or "koi-koi") && after.GetProperty(turnField).ValueKind == JsonValueKind.Null)
            Assert.Equal(JsonValueKind.Object, after.GetProperty("result").ValueKind);
        else
            Assert.Equal(survivor, Number(after, turnField));
        switch (game)
        {
            case "words":
                Assert.Equal(0, departing);
                Assert.True(JsonElement.DeepEquals(before.GetProperty("rack"), after.GetProperty("rack")));
                break;
            case "backgammon":
                Assert.True(JsonElement.DeepEquals(before.GetProperty("openingRoll"), after.GetProperty("openingRoll")));
                Assert.Equal(departing, Number(after.GetProperty("lastTurn"), "seat"));
                Assert.False(JsonElement.DeepEquals(before.GetProperty("points"), after.GetProperty("points")));
                break;
            case "farkle":
                Assert.Equal(0, departing);
                Assert.Equal(0, Number(Assert.Single(after.GetProperty("recentTurns").EnumerateArray()), "seat"));
                Assert.True(after.GetProperty("canRoll").GetBoolean());
                break;
            case "koi-koi":
                Assert.Equal(Number(before, "stockCount") - 1, Number(after, "stockCount"));
                Assert.True(JsonElement.DeepEquals(before.GetProperty("ownCards"), after.GetProperty("ownCards")));
                break;
            case "poker":
                Assert.Equal(1, Number(after, "handNumber"));
                Assert.True(Revision(after) > Revision(before));
                Assert.True(JsonElement.DeepEquals(before.GetProperty("ownCards"), after.GetProperty("ownCards")));
                break;
        }
        await Error(await users[departing].Request(HttpMethod.Get, path), HttpStatusCode.NotFound, "room_not_found");
        Assert.Null((await Read(users[departing], $"/portal/api/{game}/resume")).Text("tableId"));
        await server.StopAsync();
        await server.StartAsync();
        Assert.True(JsonElement.DeepEquals(resumed, await Read(users[survivor], path)));
    }

    [Fact]
    public async Task BigTwoStopsAtTheNextHumanAndNeverProjectsAnotherHand()
    {
        await using var server = PortalServer();
        await server.StartAsync();
        var (users, path, table, invite) = await Start(server, "big-two", 4);
        var departing = Number(Position(table), "turnSeat");
        var following = (departing + 1) % 4;
        var next = (following + 1) % 4;
        var before = await Task.WhenAll(users.Select(user => Read(user, path)));

        await Exit(users[departing], path, Revision(table));
        await Error(await users[departing].Request(HttpMethod.Post, "/portal/api/big-two/join", new { invite }),
            HttpStatusCode.NotFound, "room_not_found");
        var viewed = await Read(users[following], path);
        Assert.Equal(following, Number(Position(viewed), "turnSeat"));
        Assert.Equal(departing, Number(Position(viewed).GetProperty("lastPlay"), "seat"));
        Assert.Equal(departing == 0 ? 1 : 0, Number(viewed, "hostSeat"));
        Assert.True(viewed.AtSeat(departing).GetProperty("bot").GetBoolean());
        await Error(await users[next].Request(HttpMethod.Post, path + "/actions",
            new { revision = Revision(table), action = new { kind = "pass" } }), HttpStatusCode.Conflict, "stale_room");

        var passed = await Post(users[following], path + "/actions",
            new { revision = Revision(viewed), action = new { kind = "pass" } });
        Assert.Equal(next, Number(Position(passed), "turnSeat"));
        var hands = new List<int>();
        foreach (var seat in Enumerable.Range(0, 4).Where(seat => seat != departing))
        {
            var fresh = await Read(users[seat], path);
            Assert.True(JsonElement.DeepEquals(Position(before[seat]).GetProperty("ownCards"), Position(fresh).GetProperty("ownCards")));
            hands.AddRange(Position(fresh).GetProperty("ownCards").EnumerateArray().Select(card => Number(card, "id")));
            if (seat != next)
            {
                Assert.Empty(Position(fresh).GetProperty("legalMasks").EnumerateArray());
                Assert.False(Position(fresh).GetProperty("canPass").GetBoolean());
            }
        }
        Assert.Equal(39, hands.Distinct().Count());
    }

    [Fact]
    public async Task HarborsBotFinishesTheExistingPlacementAndDoesNotPlayEitherRemainingHuman()
    {
        await using var server = PortalServer();
        await server.StartAsync();
        var (users, path, table, _) = await Start(server, "jade-harbors", 3);
        var host = await Read(users[0], path);
        var pier = host.At("position", "legalActions").GetProperty("piers")[0].GetInt32();
        var routePhase = await Play(users[0], path, table, new { kind = "buildPier", target = pier });
        Assert.Equal("placeRoute", Position(routePhase).Text("phase"));
        var legalRoutes = Position(routePhase).At("legalActions", "routes").EnumerateArray().Select(x => x.GetInt32()).ToArray();
        await Exit(users[0], path, Revision(routePhase));

        var human = await Read(users[1], path);
        var position = Position(human);
        Assert.Equal("placePier", position.Text("phase"));
        Assert.Equal(1, Number(position, "turnSeat"));
        Assert.Equal(0, Number(position.GetProperty("nodes")[pier], "seat"));
        var built = Assert.Single(position.GetProperty("routes").EnumerateArray(),
            route => route.GetProperty("seat").ValueKind != JsonValueKind.Null);
        Assert.Equal(0, Number(built, "seat"));
        Assert.Contains(Number(built, "id"), legalRoutes);

        var humanPier = position.At("legalActions", "piers")[0].GetInt32();
        var humanRoute = await Play(users[1], path, human, new { kind = "buildPier", target = humanPier });
        var route = Position(humanRoute).At("legalActions", "routes")[0].GetInt32();
        var humanTurn = await Play(users[1], path, humanRoute, new { kind = "buildRoute", target = route });
        Assert.Equal(2, Number(Position(humanTurn), "turnSeat"));
        var third = Position(await Read(users[2], path));
        Assert.NotEmpty(third.At("legalActions", "piers").EnumerateArray());
    }

    [Fact]
    public async Task PokerExitAtTheBreakPreservesSettlementUntilTheSurvivorDeals()
    {
        await using var server = PortalServer();
        await server.StartAsync();
        var (users, path, table, _) = await Start(server, "poker", 2);
        var settled = await Play(users[0], path, table, new { kind = "fold" });
        var before = await Read(users[1], path);
        await Exit(users[0], path, Revision(settled));
        var after = await Read(users[1], path);
        Assert.True(JsonElement.DeepEquals(Position(before), Position(after)));

        await Error(await users[1].Request(HttpMethod.Post, path + "/next", new { revision = Revision(after), nextHostSeat = 0 }),
            HttpStatusCode.BadRequest, "invalid_request");
        Assert.True(JsonElement.DeepEquals(after, await Read(users[1], path)));
        var next = await Post(users[1], path + "/next", new { revision = Revision(after) });
        Assert.Equal(2, Number(Position(next), "handNumber"));
        Assert.Equal(1, Number(Position(next), "actingSeat"));
        var called = await Play(users[1], path, next, new { kind = "call" });
        var turn = Position(called).GetProperty("actingSeat");
        Assert.True(turn.ValueKind == JsonValueKind.Null || turn.GetInt32() == 1);
        Assert.True(Revision(Position(called)) > Revision(Position(next)) + 1);
    }

    private static async Task<(User[] Users, string Path, JsonElement Table, string Invite)> Start(Kestrel server, string game, int players)
    {
        var api = "/portal/api/" + game;
        var users = new User[players];
        for (var index = 0; index < players; index++) users[index] = await Guest(server, $"Seat {index}");
        var table = await Post(users[0], api + "/tables", new { players, bots = false });
        var invite = table.Text("invite");
        foreach (var user in users[1..]) table = await Post(user, api + "/join", new { invite });
        Assert.Equal("playing", table.Text("status"));
        return (users, api + "/tables/" + table.Text("id"), table, invite);
    }

    private static async Task Exit(User user, string path, long revision, int? nextHostSeat = null)
    {
        var reply = await Post(user, path + "/exit", nextHostSeat is null ? new { revision } : new { revision, nextHostSeat });
        var field = Assert.Single(reply.EnumerateObject());
        Assert.Equal("revision", field.Name);
        Assert.Equal(revision + 1, field.Value.GetInt64());
    }

    private static async Task<(string? Checkpoint, string Status, string? EndReason, string? Invite, long Revision, long Members)>
        Stored(Kestrel server, string id)
    {
        await using var db = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = Path.Combine(server.DataDirectory, "mahjong.db"), Mode = SqliteOpenMode.ReadOnly, Pooling = false
        }.ToString());
        await db.OpenAsync();
        await using var command = db.CreateCommand();
        command.CommandText = """
            SELECT Checkpoint, Status, EndReason, InviteCode, Revision,
                (SELECT count(*) FROM SeatedMemberships WHERE TableId = $id)
            FROM SeatedTables WHERE Id = $id
            """;
        command.Parameters.AddWithValue("$id", id);
        await using var row = await command.ExecuteReaderAsync();
        Assert.True(await row.ReadAsync());
        return (row.IsDBNull(0) ? null : row.GetString(0), row.GetString(1), row.IsDBNull(2) ? null : row.GetString(2),
            row.IsDBNull(3) ? null : row.GetString(3), row.GetInt64(4), row.GetInt64(5));
    }

    private static async Task IgnoreSeatDelete(Kestrel server, bool enabled)
    {
        await using var db = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = Path.Combine(server.DataDirectory, "mahjong.db"), Mode = SqliteOpenMode.ReadWrite, Pooling = false
        }.ToString());
        await db.OpenAsync();
        await using var command = db.CreateCommand();
        command.CommandText = enabled ? """
            CREATE TRIGGER IgnoreExitForTest BEFORE DELETE ON SeatedMemberships
            BEGIN SELECT RAISE(IGNORE); END
            """ : "DROP TRIGGER IgnoreExitForTest";
        await command.ExecuteNonQueryAsync();
    }

    internal static void AssertTableFields(JsonElement table, int? expectedNextHostSeat)
    {
        string[] fields = ["id", "revision", "status", "seat", "hostSeat", "seats", "invite", "position"];
        if (table.Text("status") == "closed") fields = [.. fields, "endReason"];
        if (expectedNextHostSeat is { } seat)
        {
            fields = [.. fields, "defaultNextHostSeat"];
            Assert.Equal(seat, Number(table, "defaultNextHostSeat"));
        }
        Assert.Equal(fields.Order(StringComparer.Ordinal),
            table.EnumerateObject().Select(member => member.Name).Order(StringComparer.Ordinal));
    }

    private static JsonElement Position(JsonElement table) => table.GetProperty("position");
    private static int Number(JsonElement node, string key) => node.GetProperty(key).GetInt32();
    private static long Revision(JsonElement table) => table.GetProperty("revision").GetInt64();
    private static Task<JsonElement> Play(User user, string path, JsonElement table, object action) =>
        Post(user, path + "/actions", new { revision = Revision(table), action });
    private static async Task<JsonElement> Post(User user, string path, object payload) => await Ok(await user.Request(HttpMethod.Post, path, payload));
    private static async Task<JsonElement> Read(User user, string path) => await Ok(await user.Request(HttpMethod.Get, path));
}

file static class SeatedJson
{
    public static JsonElement AtSeat(this JsonElement table, int seat) => table.GetProperty("seats")[seat];
}
