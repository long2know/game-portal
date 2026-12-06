using System.Net;
using System.Text;
using System.Text.Json;
using static Mahjong.Server.Tests.BoardTableTests;

namespace Mahjong.Server.Tests;

public sealed class FeltTableTests
{
    private const string Pool = "/api/pool";
    private const string Craps = "/api/craps";

    [Fact]
    public async Task PoolWaitingVariantAndSoloTablePersistAndRecipientInviteStartsOnlyTheExactFullTable()
    {
        const string mount = "/game-portal";
        await using var server = Mounted(mount);
        await server.StartAsync();
        var host = await Enter(server, mount, "Host");
        var peer = await Enter(server, mount, "Peer");
        var third = await Enter(server, mount, "Third");
        var viewer = new User(server, mount);

        foreach (var variant in new object?[] { null, "classic", "Nine-ball", 9 })
            await Error(await host.Request(HttpMethod.Post, Pool + "/tables", new { players = 3, bots = false, variant }),
                HttpStatusCode.BadRequest, "invalid_request");
        await Error(await host.Request(HttpMethod.Post, "/api/farkle/tables", new { players = 2, bots = false, variant = "eight-ball" }),
            HttpStatusCode.BadRequest, "invalid_request");
        await Error(await host.Request(HttpMethod.Post, Pool + "/tables", new { players = 1, bots = true }),
            HttpStatusCode.BadRequest, "invalid_request");

        var solo = await Post(host, Pool + "/tables", new { players = 1, bots = false });
        var soloPath = Pool + "/tables/" + solo.Text("id");
        Assert.Equal(("playing", "eight-ball", "eight-ball"), (solo.Text("status"), solo.Text("variant"), Position(solo).Text("variant")));
        Assert.Null(solo.Text("invite"));
        Assert.False(Assert.Single(Rows(solo, "seats")).GetProperty("bot").GetBoolean());
        await AssertSave(host, "pool", solo, 1, "eight-ball", fresh: true);

        var waiting = await Post(host, Pool + "/tables", new { players = 3, bots = false, variant = "nine-ball" });
        var id = waiting.Text("id");
        var path = Pool + "/tables/" + id;
        var invite = waiting.Text("invite");
        Assert.Equal(("waiting", "nine-ball", JsonValueKind.Null),
            (waiting.Text("status"), waiting.Text("variant"), Position(waiting).ValueKind));
        Assert.NotEqual(id, invite);
        await Error(await viewer.Request(HttpMethod.Get, path), HttpStatusCode.Unauthorized, "not_authenticated");
        await Error(await peer.Request(HttpMethod.Post, Pool + "/join", new { tableId = id }), HttpStatusCode.NotFound, "room_not_found");
        await Error(await peer.Request(HttpMethod.Post, Craps + "/join", new { invite }), HttpStatusCode.NotFound, "room_not_found");
        await Error(await viewer.Request(HttpMethod.Get, "/api/watch/public/pool/" + id), HttpStatusCode.NotFound, "watch_unavailable");
        var watch = await Post(host, "/api/watch/link", new { game = "pool", tableId = id, enabled = true });
        var watchCode = watch.Text("code");
        Assert.NotEqual(invite, watchCode);

        await server.StopAsync();
        await server.StartAsync();
        Assert.True(JsonElement.DeepEquals(solo, await Read(host, soloPath)));
        Assert.True(JsonElement.DeepEquals(waiting, await Read(host, path)));
        await AssertSave(host, "pool", waiting, 3, "nine-ball", fresh: false);
        var waitingWatch = await Watch(viewer, viewer.Request(HttpMethod.Post, "/api/watch/read", new { code = watchCode }));
        Assert.Equal(("waiting", JsonValueKind.Null, 3),
            (waitingWatch.Text("status"), Position(waitingWatch).ValueKind, Rows(waitingWatch, "seats").Count()));

        var joined = await Post(peer, Pool + "/join", new { invite });
        Assert.Equal((id, "waiting", "nine-ball", 1L), (joined.Text("id"), joined.Text("status"), joined.Text("variant"), Revision(joined)));
        await Error(await Action(host, path, joined, new { kind = "shoot", angle = 0, power = 0.8 }),
            HttpStatusCode.BadRequest, "room_not_started");
        await Post(third, "/api/social/presence", new { tabId = "target", active = true, busy = false, available = true });
        var discovery = await Post(host, "/api/social/presence", new { tabId = "host", active = true, busy = true, available = true });
        var playerId = Assert.Single(Rows(discovery, "players")).Text("id");
        await Error(await host.Request(HttpMethod.Post, "/api/social/invites", new { playerId, game = "pool", tableId = solo.Text("id") }),
            HttpStatusCode.NotFound, "invite_unavailable");
        var offer = await Post(host, "/api/social/invites", new { playerId, game = "pool", tableId = id });
        var acceptPath = "/api/social/invites/" + offer.Text("id") + "/accept";
        await Error(await peer.Request(HttpMethod.Post, acceptPath, new { }), HttpStatusCode.NotFound, "invite_unavailable");
        var accepted = await Post(third, acceptPath, new { });
        Assert.Equal(("pool", id), (accepted.Text("game"), accepted.Text("tableId")));
        Assert.True(JsonElement.DeepEquals(accepted, await Post(third, acceptPath, new { })));
        var playing = await Read(third, path);
        Assert.Equal(("playing", "nine-ball", 2L), (playing.Text("status"), Position(playing).Text("variant"), Revision(playing)));
        Assert.Equal(10, Rows(Position(playing), "balls").Count());
        Assert.Null(playing.Text("invite"));
        await Error(await Action(third, path, playing, new { kind = "shoot", angle = 0, power = 1 }),
            HttpStatusCode.BadRequest, "not_your_turn");
        Assert.True(JsonElement.DeepEquals(solo, await Read(host, soloPath)));
        await AssertSave(third, "pool", playing, 3, "nine-ball", fresh: false);
        var playingWatch = await Watch(viewer, viewer.Request(HttpMethod.Post, "/api/watch/read", new { code = watchCode }));
        Assert.Equal((2L, "nine-ball"), (Revision(playingWatch), Position(playingWatch).Text("variant")));
        Assert.False(playingWatch.TryGetProperty("actionMotion", out _));
        Assert.DoesNotContain(id, playingWatch.GetRawText(), StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(1, false)]
    [InlineData(3, true)]
    public async Task PoolActionMotionTracksTheActualPlayerShotButReadsUseTheFinalCommittedPosition(int players, bool bots)
    {
        const string mount = "/portal";
        await using var server = Mounted(mount);
        await server.StartAsync();
        var host = await Enter(server, mount, "Shooter");
        var viewer = new User(server, mount);
        var table = await Post(host, Pool + "/tables", new { players, bots, visibility = "public", variant = "nine-ball" });
        var id = table.Text("id");
        var path = Pool + "/tables/" + id;
        var watchPath = "/api/watch/public/pool/" + id;
        var quietShot = new { kind = "shoot", angle = 0, power = 0.01 };
        await Error(await host.Request(HttpMethod.Post, path + "/actions", new { revision = Revision(table), action = quietShot },
            includeOrigin: false), HttpStatusCode.Forbidden, "forbidden");
        foreach (var malformed in new[]
        {
            """{"kind":"shoot","angle":1e309,"power":0.5}""",
            """{"kind":"shoot","angle":0,"power":0}""",
            """{"kind":"shoot","angle":0,"angle":1,"power":0.5}""",
            """{"kind":"shoot","angle":0,"power":0.5,"cueX":0.6}""",
            """{"kind":"shoot","angle":0,"power":0.5,"cueX":null,"cueY":null}""",
            """{"kind":"shoot","angle":0,"power":0.5,"seed":5}"""
        })
        {
            using var body = new StringContent($$"""{"revision":{{Revision(table)}},"action":{{malformed}}}""",
                Encoding.UTF8, "application/json");
            await Error(await host.Request(HttpMethod.Post, path + "/actions", body), HttpStatusCode.BadRequest, "invalid_request");
        }
        await Error(await Action(host, path, table, new { kind = "shoot", angle = 0, power = 1, pocket = 1 }),
            HttpStatusCode.BadRequest, "illegal_action");
        await Error(await Action(host, path, table, new { kind = "shoot", angle = 0, power = 1, cueX = 0.6, cueY = 0.7 }),
            HttpStatusCode.BadRequest, "illegal_action");
        Assert.True(JsonElement.DeepEquals(table, await Read(host, path)));

        var response = await Ok(await Action(host, path, table, quietShot));
        Assert.Equal(Revision(table) + 1, Revision(response));
        var motion = response.GetProperty("actionMotion");
        var firstShot = motion.GetProperty("frames");
        Assert.Equal(Int(Position(table), "shotNumber"), Int(motion, "fromShotNumber"));
        Assert.InRange(Int(motion, "frameMs"), 10, 130);
        Assert.InRange(firstShot.GetArrayLength(), 2, 40);
        var startingBalls = Rows(Position(table), "balls").ToArray();
        Assert.Equal(startingBalls.Length, firstShot[0].GetArrayLength());
        foreach (var (before, frame) in startingBalls.Zip(firstShot[0].EnumerateArray()))
        {
            Assert.Equal(Int(before, "id"), Int(frame, "id"));
            Assert.Equal(before.GetProperty("pocketed").GetBoolean(), frame.GetProperty("pocketed").GetBoolean());
            foreach (var axis in new[] { "x", "y" })
                Assert.InRange(Math.Abs(before.GetProperty(axis).GetDouble() - frame.GetProperty(axis).GetDouble()), 0, 0.000051);
        }
        var lastPlayerFrame = firstShot[firstShot.GetArrayLength() - 1];
        Assert.True(lastPlayerFrame[0].GetProperty("x").GetDouble() > firstShot[0][0].GetProperty("x").GetDouble());
        var position = Position(response);
        var committedFrames = position.At("motion", "frames");
        Assert.True(JsonElement.DeepEquals(position.GetProperty("balls"), committedFrames[committedFrames.GetArrayLength() - 1]));
        if (bots)
        {
            Assert.InRange(Int(position, "shotNumber"), 2, 12);
            Assert.False(JsonElement.DeepEquals(firstShot, committedFrames));
            if (response.Text("status") == "playing") Assert.Equal(0, Int(position, "turnSeat"));
        }
        else
        {
            Assert.True(JsonElement.DeepEquals(firstShot, committedFrames));
            Assert.Equal(("no_contact", true), (position.Text("foul"), position.GetProperty("ballInHand").GetBoolean()));
        }
        await Error(await Action(host, path, table, quietShot), HttpStatusCode.Conflict, "stale_room");
        var watched = await Watch(viewer, viewer.Request(HttpMethod.Get, watchPath, includeOrigin: false));
        Assert.Equal(Revision(response), Revision(watched));
        Assert.True(JsonElement.DeepEquals(position, Position(watched)));
        var read = await Read(host, path);
        Assert.False(read.TryGetProperty("actionMotion", out _));
        await server.StopAsync();
        await server.StartAsync();
        Assert.True(JsonElement.DeepEquals(read, await Read(host, path)));
        Assert.True(JsonElement.DeepEquals(watched, await Watch(viewer, viewer.Request(HttpMethod.Get, watchPath, includeOrigin: false))));
    }

    [Fact]
    public async Task CrapsBotFillClosesBettingWithoutRollingAndCommitsOneServerDicePairAcrossRestart()
    {
        const string mount = "/portal";
        await using var server = Mounted(mount);
        await server.StartAsync();
        var human = await Enter(server, mount, "Shooter");
        var viewer = new User(server, mount);

        await Error(await human.Request(HttpMethod.Post, Craps + "/tables", new { players = 13, bots = true }),
            HttpStatusCode.BadRequest, "invalid_request");
        await Error(await human.Request(HttpMethod.Post, Craps + "/tables", new { players = 1, bots = false, variant = "eight-ball" }),
            HttpStatusCode.BadRequest, "invalid_request");
        var table = await Post(human, Craps + "/tables", new { players = 12, bots = true, visibility = "public" });
        var id = table.Text("id");
        var path = Craps + "/tables/" + id;
        var watchPath = "/api/watch/public/craps/" + id;
        Assert.Null(table.Text("invite"));
        Assert.Equal(11, Rows(table, "seats").Count(seat => seat.GetProperty("bot").GetBoolean()));
        Assert.All(Rows(Position(table), "seats"), seat => Assert.Equal(100, Int(seat, "stack")));
        await Error(await Action(human, path, table, new { kind = "roll" }), HttpStatusCode.BadRequest, "illegal_action");
        await Error(await Action(human, path, table, new { kind = "pass", amount = 101 }), HttpStatusCode.BadRequest, "illegal_action");
        await Error(await Action(human, path, table, new { kind = "skip", amount = (int?)null }),
            HttpStatusCode.BadRequest, "invalid_request");
        Assert.True(JsonElement.DeepEquals(table, await Read(human, path)));

        var ready = await Ok(await Action(human, path, table, new { kind = "dont-pass", amount = 10 }));
        var bettingClosed = Position(ready);
        Assert.Equal(("rolling", 1, 0), (bettingClosed.Text("phase"), Int(bettingClosed, "round"), Int(bettingClosed, "rollNumber")));
        Assert.Equal(JsonValueKind.Null, bettingClosed.GetProperty("turnSeat").ValueKind);
        Assert.Empty(Rows(bettingClosed, "dice"));
        Assert.All(Rows(bettingClosed, "seats"), seat => Assert.True(seat.GetProperty("decided").GetBoolean()));
        Assert.Equal(("dont-pass", 10, 90), (bettingClosed.GetProperty("seats")[0].Text("bet"),
            Int(bettingClosed.GetProperty("seats")[0], "stake"), Int(bettingClosed.GetProperty("seats")[0], "stack")));
        Assert.Contains(Rows(bettingClosed, "seats").Skip(1), seat => Int(seat, "stake") > 0);
        await Error(await Action(human, path, ready, new { kind = "roll", die1 = 6, die2 = 6 }),
            HttpStatusCode.BadRequest, "invalid_request");
        await Error(await Action(human, path, ready, new { kind = "roll", seed = 12 }),
            HttpStatusCode.BadRequest, "invalid_request");
        await Error(await Action(human, path, ready, new { kind = "pass", amount = 10 }), HttpStatusCode.BadRequest, "illegal_action");
        Assert.True(JsonElement.DeepEquals(ready, await Read(human, path)));

        var roll = new { kind = "roll" };
        var replies = await Task.WhenAll(Action(human, path, ready, roll), Action(human, path, ready, roll));
        var accepted = await Ok(Assert.Single(replies, reply => reply.StatusCode == HttpStatusCode.OK));
        await Error(Assert.Single(replies, reply => reply.StatusCode != HttpStatusCode.OK), HttpStatusCode.Conflict, "stale_room");
        Assert.Equal(Revision(ready) + 1, Revision(accepted));
        var rolled = Position(accepted);
        var dice = Rows(rolled, "dice").Select(die => die.GetInt32()).ToArray();
        Assert.Equal(2, dice.Length);
        Assert.All(dice, die => Assert.InRange(die, 1, 6));
        Assert.Equal(1, Int(rolled, "rollNumber"));
        var total = dice.Sum();
        if (total is 2 or 3 or 7 or 11 or 12)
        {
            var result = rolled.GetProperty("lastResult");
            Assert.Equal(("betting", 2, total), (rolled.Text("phase"), Int(rolled, "round"), Int(result, "total")));
            var playerResult = result.GetProperty("seats")[0];
            Assert.Equal((10, total is 2 or 3 ? 110 : total == 12 ? 100 : 90),
                (Int(playerResult, "stake"), Int(playerResult, "stack")));
        }
        else
        {
            Assert.Equal(("rolling", 1, total), (rolled.Text("phase"), Int(rolled, "round"), Int(rolled, "point")));
            Assert.True(JsonElement.DeepEquals(bettingClosed.GetProperty("seats"), rolled.GetProperty("seats")));
        }

        var watched = await Watch(viewer, viewer.Request(HttpMethod.Get, watchPath, includeOrigin: false));
        Assert.Equal(Revision(accepted), Revision(watched));
        Assert.True(JsonElement.DeepEquals(rolled, Position(watched)));
        await Error(await viewer.Request(HttpMethod.Get, path), HttpStatusCode.Unauthorized, "not_authenticated");
        await server.StopAsync();
        await server.StartAsync();
        Assert.True(JsonElement.DeepEquals(accepted, await Read(human, path)));
        Assert.True(JsonElement.DeepEquals(watched, await Watch(viewer, viewer.Request(HttpMethod.Get, watchPath, includeOrigin: false))));
        await AssertSave(human, "craps", accepted, 12, null, fresh: true);
        Assert.Equal(Revision(accepted) + 1, Revision(await Post(human, path + "/exit", new { revision = Revision(accepted) })));
        await Error(await viewer.Request(HttpMethod.Get, watchPath), HttpStatusCode.NotFound, "watch_unavailable");
        Assert.Null((await Read(human, Craps + "/resume")).Text("tableId"));
    }

    [Fact]
    public async Task ASeatedNonshooterCanRollCrapsButCannotBetOutOfTurn()
    {
        const string mount = "/game-portal";
        await using var server = Mounted(mount);
        await server.StartAsync();
        var host = await Enter(server, mount, "Shooter");
        var peer = await Enter(server, mount, "Peer");
        var outsider = await Enter(server, mount, "Outsider");
        var waiting = await Post(host, Craps + "/tables", new { players = 2, bots = false, visibility = "public" });
        var id = waiting.Text("id");
        var path = Craps + "/tables/" + id;
        var joined = await Post(peer, Craps + "/join", new { tableId = id });
        Assert.Equal(("playing", 1), (joined.Text("status"), Int(joined, "seat")));
        var skip = new { kind = "skip" };
        await Error(await Action(peer, path, joined, skip), HttpStatusCode.BadRequest, "not_your_turn");
        await Error(await Action(outsider, path, joined, new { kind = "roll" }), HttpStatusCode.NotFound, "room_not_found");
        var first = await Ok(await Action(host, path, joined, skip));
        var second = await Ok(await Action(peer, path, first, skip));
        Assert.Equal(("rolling", 0), (Position(second).Text("phase"), Int(Position(second), "shooter")));
        var rolled = await Ok(await Action(peer, path, second, new { kind = "roll" }));
        Assert.Equal(1, Int(Position(rolled), "rollNumber"));
        var solo = await Post(peer, Craps + "/tables", new { players = 1, bots = false });
        Assert.Equal("playing", solo.Text("status"));
        Assert.Null(solo.Text("invite"));
        Assert.Equal(100, Int(Assert.Single(Rows(Position(solo), "seats")), "stack"));
        await AssertSave(peer, "craps", solo, 1, null, fresh: true);
    }

    private static Kestrel Mounted(string mount)
    {
        var server = PortalServer().WithSetting("BASE_URL", mount);
        return server.WithSetting("GamePortal__DataDirectory", Path.Combine(server.DataDirectory, "portal"));
    }

    private static async Task<User> Enter(Kestrel server, string mount, string name)
    {
        var user = new User(server, mount);
        Assert.Equal(name, (await user.Guest(name)).Text("displayName"));
        return user;
    }

    private static async Task<JsonElement> Watch(User viewer, Task<HttpResponseMessage> request)
    {
        var response = await request;
        Assert.False(response.Headers.Contains("Set-Cookie"));
        Assert.Empty(viewer.Cookies.GetAllCookies());
        var data = await Ok(response);
        Assert.Equal(new[] { "game", "position", "revision", "seats", "status", "turnSeat" },
            data.EnumerateObject().Select(field => field.Name).Order(StringComparer.Ordinal));
        return data;
    }

    private static async Task AssertSave(User user, string game, JsonElement table, int players, string? variant, bool fresh)
    {
        Assert.Equal(table.Text("id"), (await Read(user, $"/api/{game}/resume")).Text("tableId"));
        var save = Assert.Single(Rows(await Read(user, "/api/saves"), "saves"), row => row.Text("game") == game);
        Assert.Equal((table.Text("id"), players, variant, fresh),
            (save.Text("tableId"), Int(save, "players"), save.Text("variant"), save.GetProperty("canStartFresh").GetBoolean()));
        Assert.Null(save.Text("botDifficulty"));
    }

    private static Task<HttpResponseMessage> Action(User user, string path, JsonElement table, object action) =>
        user.Request(HttpMethod.Post, path + "/actions", new { revision = Revision(table), action });
    private static async Task<JsonElement> Read(User user, string path) => await Ok(await user.Request(HttpMethod.Get, path));
    private static async Task<JsonElement> Post(User user, string path, object body) => await Ok(await user.Request(HttpMethod.Post, path, body));
    private static JsonElement Position(JsonElement table) => table.GetProperty("position");
    private static long Revision(JsonElement table) => table.GetProperty("revision").GetInt64();
    private static int Int(JsonElement node, string key) => node.GetProperty(key).GetInt32();
    private static JsonElement.ArrayEnumerator Rows(JsonElement node, string key) => node.GetProperty(key).EnumerateArray();
}
