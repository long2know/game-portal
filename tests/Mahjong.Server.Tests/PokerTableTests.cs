using System.Net;
using System.Text.Json;
using static Mahjong.Server.Tests.BoardTableTests;

namespace Mahjong.Server.Tests;

public sealed class PokerTableTests
{
    private const string PokerApi = "/api/poker";
    private const string Api = "/portal" + PokerApi;

    [Fact]
    public async Task PrivateSeatsReconnectAndEitherMayDealTheNextHandOnce()
    {
        await using var server = PortalServer();
        await server.StartAsync();
        var host = await Guest(server, "Button");
        var peer = await Guest(server, "Blind");
        var stranger = await Guest(server, "Stranger");
        var created = await Post(host, Api + "/tables", new { players = 2, bots = false });
        var id = created.Text("id");
        var path = Api + "/tables/" + id;
        var invite = created.Text("invite");
        Assert.Equal("waiting", created.Text("status"));
        Assert.Equal(0, Revision(created));
        Assert.Equal(JsonValueKind.Null, Position(created).ValueKind);
        Assert.NotEqual(id, invite);
        await Error(await stranger.Request(HttpMethod.Get, path), HttpStatusCode.NotFound, "room_not_found");
        await Error(await new User(server).Request(HttpMethod.Get, path), HttpStatusCode.Unauthorized, "not_authenticated");
        await Error(await host.Request(HttpMethod.Post, path + "/actions", Action(0, "fold")),
            HttpStatusCode.BadRequest, "room_not_started");

        var joins = await Task.WhenAll(Enumerable.Range(0, 2).Select(_ => Post(peer, Api + "/join", new { invite })));
        var joined = joins[0];
        Assert.True(JsonElement.DeepEquals(joined, joins[1]));
        Assert.Equal("playing", joined.Text("status"));
        Assert.Equal(1, Revision(joined));
        Assert.Equal("Blind", joined.GetProperty("seats")[1].Text("name"));
        await Error(await stranger.Request(HttpMethod.Post, Api + "/join", new { invite }), HttpStatusCode.NotFound, "room_not_found");
        Assert.Equal(id, (await Read(peer, Api + "/resume")).Text("tableId"));
        var opening = await Read(host, path);
        AssertView(opening, 0, true);
        AssertView(joined, 1, false);
        Assert.Empty(Cards(opening).Intersect(Cards(joined)));
        Assert.Equal(0, Position(opening).GetProperty("street").GetInt32());
        Assert.Equal(15, Position(opening).GetProperty("potChips").GetInt32());
        Assert.Equal(5, Position(opening).At("legalActions", "callAmount").GetInt32());

        await Error(await host.Request(HttpMethod.Post, path + "/next", new { revision = 1 }),
            HttpStatusCode.BadRequest, "hand_in_progress");
        await Error(await peer.Request(HttpMethod.Post, path + "/actions", Action(1, "check")),
            HttpStatusCode.BadRequest, "not_your_turn");
        await Error(await host.Request(HttpMethod.Post, path + "/actions", Action(1, "call"), includeOrigin: false),
            HttpStatusCode.Forbidden, "forbidden");
        await Error(await host.Request(HttpMethod.Post, path + "/actions", new { revision = 1, seat = 1, action = new { kind = "call" } }),
            HttpStatusCode.BadRequest, "invalid_request");
        await Error(await host.Request(HttpMethod.Post, path + "/actions", Action(1, "call", 5)),
            HttpStatusCode.BadRequest, "invalid_request");
        await Error(await host.Request(HttpMethod.Post, path + "/actions", Action(1, "raise", 11)),
            HttpStatusCode.BadRequest, "illegal_action");

        var called = await Post(host, path + "/actions", Action(1, "call"));
        Assert.Equal(2, Revision(called));
        AssertView(called, 0, false);
        Assert.Equal(20, Position(called).GetProperty("potChips").GetInt32());
        var raised = await Post(peer, path + "/actions", Action(2, "raise", 20));
        Assert.Equal(30, Position(raised).GetProperty("potChips").GetInt32());
        Assert.Equal(20, Position(raised).GetProperty("seats")[1].GetProperty("streetCommitted").GetInt32());
        AssertSameCards(opening, called);
        AssertSameCards(joined, raised);
        var settled = await Post(host, path + "/actions", Action(3, "fold"));
        Assert.Equal("playing", settled.Text("status"));
        Assert.Equal(JsonValueKind.Null, Position(settled).GetProperty("matchWinnerSeat").ValueKind);
        var result = Position(settled).GetProperty("result");
        Assert.Equal(0, result.GetProperty("reason").GetInt32());
        Assert.Equal(20, Assert.Single(result.GetProperty("pots").EnumerateArray()).GetProperty("chips").GetInt32());
        Assert.Empty(result.GetProperty("showdownHands").EnumerateArray());
        await Error(await host.Request(HttpMethod.Post, path + "/actions", Action(4, "fold")),
            HttpStatusCode.BadRequest, "hand_finished");
        await Error(await stranger.Request(HttpMethod.Post, path + "/next", new { revision = 4 }),
            HttpStatusCode.NotFound, "room_not_found");

        await server.StopAsync();
        await server.StartAsync();
        Assert.Equal(id, (await Read(host, Api + "/resume")).Text("tableId"));
        Assert.True(JsonElement.DeepEquals(settled, await Read(host, path)));
        var reopened = await Read(peer, path);
        AssertView(reopened, 1, false);
        AssertSameCards(joined, reopened);
        await Error(await peer.Request(HttpMethod.Post, path + "/next", new { revision = 3 }),
            HttpStatusCode.Conflict, "stale_room");
        var requests = await Task.WhenAll(peer.Request(HttpMethod.Post, path + "/next", new { revision = 4 }),
            host.Request(HttpMethod.Post, path + "/next", new { revision = 4 }));
        var next = await Ok(Assert.Single(requests, r => r.IsSuccessStatusCode));
        await Error(Assert.Single(requests, r => !r.IsSuccessStatusCode), HttpStatusCode.Conflict, "stale_room");
        Assert.Equal(5, Revision(next));
        Assert.Equal(2, Position(next).GetProperty("handNumber").GetInt32());
        Assert.Equal(JsonValueKind.Null, Position(next).GetProperty("result").ValueKind);
        var closed = await Post(peer, path + "/leave", new { revision = 5 });
        Assert.Equal("closed", closed.Text("status"));
        Assert.Equal("left", closed.Text("endReason"));
        Assert.Equal(6, Revision(closed));
        AssertView(closed, 1, false);
        Assert.Equal(JsonValueKind.Null, Position(closed).GetProperty("actingSeat").ValueKind);
        Assert.Null((await Read(host, Api + "/resume")).Text("tableId"));
        Assert.Null((await Read(peer, Api + "/resume")).Text("tableId"));
        Assert.Equal("closed", (await Read(host, path)).Text("status"));
        await Error(await host.Request(HttpMethod.Post, path + "/exit", new { revision = 6 }),
            HttpStatusCode.BadRequest, "room_closed");
        await Error(await peer.Request(HttpMethod.Post, Api + "/join", new { invite }), HttpStatusCode.NotFound, "room_not_found");
    }

    [Fact]
    public async Task CreateRejectsUnsupportedSeatCountsAndCannotSpecifySecretsOrStakes()
    {
        await using var server = PortalServer();
        await server.StartAsync();
        var host = await Guest(server, "Human");
        foreach (var count in new[] { 1, 9, int.MaxValue })
            await Error(await host.Request(HttpMethod.Post, Api + "/tables", new { players = count, bots = true }),
                HttpStatusCode.BadRequest, "invalid_request");
        await Error(await host.Request(HttpMethod.Post, Api + "/tables", new { players = 7.5, bots = true }),
            HttpStatusCode.BadRequest, "invalid_request");
        await Error(await host.Request(HttpMethod.Post, Api + "/tables", new { players = 2, bots = true, seed = 25, chips = 100 }),
            HttpStatusCode.BadRequest, "invalid_request");
        Assert.Null((await Read(host, Api + "/resume")).Text("tableId"));
    }

    [Theory]
    [InlineData(6, "/portal")]
    [InlineData(7, "/portal")]
    [InlineData(8, "/game-portal")]
    public async Task BotSeatsPlayToSettlementAndResumeTheNextHand(int players, string mount)
    {
        await using var server = PortalServer().WithSetting("BASE_URL", mount);
        await server.StartAsync();
        var host = new User(server, mount);
        await host.Guest("Human");
        var viewer = new User(server, mount);

        var table = await Post(host, PokerApi + "/tables", new { players, bots = true, visibility = "public" });
        var id = table.Text("id");
        var path = PokerApi + "/tables/" + id;
        Assert.Equal("playing", table.Text("status"));
        Assert.Equal(0, Revision(table));
        Assert.Null(table.Text("invite"));
        var seats = table.GetProperty("seats").EnumerateArray().ToArray();
        Assert.Equal(Enumerable.Range(0, players), seats.Select(seat => seat.GetProperty("seat").GetInt32()));
        Assert.False(seats[0].GetProperty("bot").GetBoolean());
        Assert.All(seats[1..], seat => Assert.True(seat.GetProperty("bot").GetBoolean()));
        Assert.All(seats, seat => Assert.True(seat.GetProperty("occupied").GetBoolean()));
        AssertView(table, 0, true);
        Assert.Equal(0, Position(table).GetProperty("actingSeat").GetInt32());
        Assert.Empty(Position(table).GetProperty("board").EnumerateArray());
        Assert.All(Position(table).GetProperty("seats").EnumerateArray(),
            seat => Assert.True(seat.GetProperty("dealtIn").GetBoolean()));
        var engineRevision = Position(table).GetProperty("revision").GetInt64();
        Assert.True(engineRevision > 1);
        AssertChips(table, players * 1000);
        AssertWatch(table, await ReadWatch(viewer, id));

        await Error(await host.Request(HttpMethod.Post, path + "/actions", Action(engineRevision, "fold")),
            HttpStatusCode.Conflict, "stale_room");
        var folded = await Post(host, path + "/actions", Action(Revision(table), "fold"));
        Assert.Equal(1, Revision(folded));
        Assert.True(Position(folded).GetProperty("revision").GetInt64() > engineRevision + 1);
        Assert.Equal(JsonValueKind.Object, Position(folded).GetProperty("result").ValueKind);
        Assert.True(Position(folded).GetProperty("seats")[0].GetProperty("folded").GetBoolean());
        AssertView(folded, 0, false);
        AssertSameCards(table, folded);
        AssertChips(folded, players * 1000);
        AssertWatch(folded, await ReadWatch(viewer, id));

        var next = await Post(host, path + "/next", new { revision = Revision(folded) });
        Assert.Equal(2, Revision(next));
        Assert.Equal(2, Position(next).GetProperty("handNumber").GetInt32());
        Assert.Equal("playing", next.Text("status"));
        var nextActor = Position(next).GetProperty("actingSeat");
        var inProgress = Position(next).GetProperty("result").ValueKind == JsonValueKind.Null;
        if (inProgress) Assert.Equal(0, nextActor.GetInt32());
        else Assert.Equal(JsonValueKind.Null, nextActor.ValueKind);
        AssertView(next, 0, inProgress);
        AssertChips(next, players * 1000);
        var watch = await ReadWatch(viewer, id);
        AssertWatch(next, watch);

        await server.StopAsync();
        await server.StartAsync();
        Assert.Equal(id, (await Read(host, PokerApi + "/resume")).Text("tableId"));
        Assert.True(JsonElement.DeepEquals(next, await Read(host, path)));
        Assert.True(JsonElement.DeepEquals(watch, await ReadWatch(viewer, id)));
        Assert.Empty(viewer.Cookies.GetAllCookies());
    }

    [Fact]
    public async Task EightHumanSeatsJoinPlayAndTransferTheHostToSeatSeven()
    {
        await using var server = PortalServer();
        await server.StartAsync();
        var host = await Guest(server, "Button");
        var viewer = new User(server, "/portal");
        var waiting = await Post(host, Api + "/tables", new { players = 8, bots = false, visibility = "public" });
        var tableId = waiting.Text("id");
        var path = Api + "/tables/" + tableId;
        var invite = waiting.Text("invite");
        var members = new List<User> { host };
        var joined = waiting;
        for (var seat = 1; seat < 8; seat++)
        {
            var guest = await Guest(server, $"Seat {seat}");
            members.Add(guest);
            joined = await Post(guest, Api + "/join", seat == 7 ? new { invite } : new { tableId });
            Assert.Equal(seat, joined.GetProperty("seat").GetInt32());
            Assert.Equal(seat, Revision(joined));
            Assert.Equal(seat == 7 ? "playing" : "waiting", joined.Text("status"));
        }
        Assert.Null(joined.Text("invite"));
        AssertView(joined, 7, false);
        Assert.True(JsonElement.DeepEquals(joined, await Post(members[7], Api + "/join", new { tableId })));

        var openings = await Task.WhenAll(members.Select(member => Read(member, path)));
        for (var seat = 0; seat < 8; seat++)
            AssertView(openings[seat], seat, seat == 3);
        Assert.Equal(16, openings.SelectMany(Cards).Distinct().Count());
        Assert.All(joined.GetProperty("seats").EnumerateArray(), seat =>
        {
            Assert.True(seat.GetProperty("occupied").GetBoolean());
            Assert.False(seat.GetProperty("bot").GetBoolean());
        });
        await Error(await (await Guest(server, "Outside")).Request(HttpMethod.Post, Api + "/join", new { tableId }),
            HttpStatusCode.NotFound, "room_not_found");

        for (var seat = 3; seat < 7; seat++)
            joined = await Post(members[seat], path + "/actions", Action(Revision(joined), "fold"));
        Assert.Equal(7, Position(joined).GetProperty("actingSeat").GetInt32());
        joined = await Post(members[7], path + "/actions", Action(Revision(joined), "raise", 1000));
        AssertSameCards(openings[7], joined);
        for (var seat = 0; seat < 2; seat++)
            joined = await Post(members[seat], path + "/actions", Action(Revision(joined), "fold"));
        var settled = await Post(members[2], path + "/actions", Action(Revision(joined), "call"));
        AssertView(settled, 2, false);
        AssertSameCards(openings[2], settled);
        var result = Position(settled).GetProperty("result");
        Assert.Equal(new[] { "pots", "reason", "showdownHands" },
            result.EnumerateObject().Select(property => property.Name).Order(StringComparer.Ordinal));
        var shown = result.GetProperty("showdownHands").EnumerateArray().ToArray();
        Assert.Equal(new[] { 2, 7 }, shown.Select(hand => hand.GetProperty("seat").GetInt32()));
        foreach (var hand in shown)
            Assert.Equal(Cards(openings[hand.GetProperty("seat").GetInt32()]), CardValues(hand.GetProperty("cards")));
        Assert.Equal(5, Position(settled).GetProperty("board").GetArrayLength());
        AssertChips(settled, 8000);
        AssertWatch(settled, await ReadWatch(viewer, tableId));

        var handoff = await Post(host, path + "/exit", new { revision = Revision(settled), nextHostSeat = 7 });
        var promoted = await Read(members[7], path);
        Assert.Equal(Revision(settled) + 1, Revision(handoff));
        Assert.Equal(Revision(handoff), Revision(promoted));
        Assert.Equal(7, promoted.GetProperty("hostSeat").GetInt32());
        Assert.True(promoted.GetProperty("seats")[0].GetProperty("bot").GetBoolean());
        Assert.True(JsonElement.DeepEquals(result, Position(promoted).GetProperty("result")));
        AssertSameCards(openings[7], promoted);
        await Error(await host.Request(HttpMethod.Get, path), HttpStatusCode.NotFound, "room_not_found");
    }

    private static object Action(long revision, string kind, int? to = null) =>
        to is int total ? new { revision, action = new { kind, to = total } } : new { revision, action = new { kind } };

    private static async Task<JsonElement> Post(User guest, string path, object body) =>
        await Ok(await guest.Request(HttpMethod.Post, path, body));

    private static async Task<JsonElement> Read(User guest, string path) =>
        await Ok(await guest.Request(HttpMethod.Get, path));

    private static async Task<JsonElement> ReadWatch(User viewer, string id) =>
        await Ok(await viewer.Request(HttpMethod.Get, "/api/watch/public/holdem/" + id, includeOrigin: false));

    private static JsonElement Position(JsonElement table) => table.GetProperty("position");
    private static long Revision(JsonElement table) => table.GetProperty("revision").GetInt64();
    private static IEnumerable<(int Rank, int Suit)> Cards(JsonElement table) =>
        CardValues(Position(table).GetProperty("ownCards"));
    private static IEnumerable<(int Rank, int Suit)> CardValues(JsonElement cards) =>
        cards.EnumerateArray().Select(card => (card.GetProperty("rank").GetInt32(), card.GetProperty("suit").GetInt32()));

    private static void AssertSameCards(JsonElement before, JsonElement after) => Assert.Equal(Cards(before), Cards(after));

    private static void AssertChips(JsonElement table, int total) =>
        Assert.Equal(total, Position(table).GetProperty("seats").EnumerateArray().Sum(s =>
            s.GetProperty("stack").GetInt32() + s.GetProperty("handCommitted").GetInt32()));

    private static void AssertWatch(JsonElement table, JsonElement watch)
    {
        Assert.Equal("holdem", watch.Text("game"));
        Assert.Equal(table.Text("status"), watch.Text("status"));
        Assert.Equal(Revision(table), Revision(watch));
        Assert.Equal(new[] { "game", "position", "revision", "seats", "status", "turnSeat" },
            watch.EnumerateObject().Select(property => property.Name).Order(StringComparer.Ordinal));
        Assert.True(JsonElement.DeepEquals(table.GetProperty("seats"), watch.GetProperty("seats")));
        Assert.True(JsonElement.DeepEquals(Position(table).GetProperty("actingSeat"), watch.GetProperty("turnSeat")));
        var position = Position(watch);
        Assert.Equal(new[] { "board", "buttonSeat", "handNumber", "matchWinnerSeat", "potChips", "seats", "street" },
            position.EnumerateObject().Select(property => property.Name).Order(StringComparer.Ordinal));
        foreach (var field in position.EnumerateObject())
            Assert.True(JsonElement.DeepEquals(field.Value, Position(table).GetProperty(field.Name)),
                $"Watch field {field.Name} differs from the committed table.");
    }

    private static void AssertView(JsonElement table, int seat, bool canAct)
    {
        var position = Position(table);
        Assert.Equal(seat, table.GetProperty("seat").GetInt32());
        Assert.Equal(seat, position.GetProperty("viewerSeat").GetInt32());
        Assert.Equal(canAct ? JsonValueKind.Object : JsonValueKind.Null, position.GetProperty("legalActions").ValueKind);
        Assert.Equal(new[]
        {
            "actingSeat", "bigBlind", "bigBlindSeat", "board", "buttonSeat", "currentBet", "handNumber", "legalActions",
            "matchWinnerSeat", "ownCards", "potChips", "result", "revision", "seats", "smallBlind", "smallBlindSeat",
            "street", "uncalledReturns", "viewerSeat"
        }, position.EnumerateObject().Select(property => property.Name).Order(StringComparer.Ordinal));
        Assert.Equal(2, Cards(table).Distinct().Count());
        Assert.All(Cards(table), card =>
        {
            Assert.InRange(card.Rank, 2, 14);
            Assert.InRange(card.Suit, 0, 3);
        });
        Assert.All(position.GetProperty("seats").EnumerateArray(), s => Assert.Equal(new[]
        {
            "dealtIn", "folded", "handCommitted", "isAllIn", "seat", "stack", "streetCommitted"
        }, s.EnumerateObject().Select(property => property.Name).Order(StringComparer.Ordinal)));
        Assert.False(table.TryGetProperty("checkpoint", out _));
    }
}
