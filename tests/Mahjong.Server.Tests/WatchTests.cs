using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Mahjong.Rules;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Mahjong.Server.Tests;

public sealed partial class WatchTests
{
    private const string Link = "/api/watch/link";
    private const string Read = "/api/watch/read";
    private const string Public = "/api/watch/public";
    private const string Board = "/api/board/tables";

    [Fact]
    public async Task WatchUpgradesExistingDatabaseAndReadsOneCommittedBoardWithoutMembership()
    {
        const string mount = "/game-portal";
        await using var server = Mounted(mount);
        Directory.CreateDirectory(Path.GetDirectoryName(Database(server))!);
        await using (var old = new MahjongDb(new DbContextOptionsBuilder<MahjongDb>()
            .UseSqlite(DatabaseConnection(server, SqliteOpenMode.ReadWriteCreate)).Options))
        {
            await old.Database.GetService<IMigrator>().MigrateAsync("20261130202000_HostSeatOverrides");
            old.Guests.Add(new() { Id = Guid.NewGuid(), DisplayName = "Before Watch",
                ExpiresAtTicks = DateTimeOffset.UtcNow.AddDays(1).UtcTicks });
            await old.SaveChangesAsync();
        }
        await server.StartAsync();
        Assert.Equal(1L, await Sql(server,
            "SELECT count(*) FROM __EFMigrationsHistory WHERE MigrationId='20261202060000_WatchLinks'"));
        Assert.Equal(1L, await Sql(server, "SELECT count(*) FROM Guests WHERE DisplayName='Before Watch'"));

        var host = await Guest(server, mount, "Watch host");
        var member = await Guest(server, mount, "Watch opponent");
        var stranger = await Guest(server, mount, "Outside");
        var anonymous = new User(server, mount);
        var table = await CreateBoard(host, "chess", 2);
        var id = table.Text("id");
        var invite = table.Text("invite");
        var code = await Enable(host, "chess", id);
        Assert.NotEqual(invite, code);
        Assert.NotEqual(id, code);
        await Unavailable(anonymous, Read, new { code = invite });
        await Unavailable(anonymous, Read, new { code = id });
        Assert.Empty(await PublicTables(anonymous));
        await UnavailablePublic(anonymous, id);
        const string fingerprint = """
            SELECT json_array((SELECT group_concat(ExpiresAtTicks) FROM (SELECT ExpiresAtTicks FROM Guests ORDER BY Id)),
                (SELECT count(*) FROM BoardMemberships), (SELECT count(*) FROM Receipts),
                (SELECT ExpiresAtTicks FROM BoardTables WHERE Id=$id),
                (SELECT ExpiresAtTicks FROM WatchLinks WHERE TableId=$id),
                (SELECT Checkpoint FROM BoardTables WHERE Id=$id))
            """;
        var state = await Sql(server, fingerprint, ("$id", id));
        var waiting = await Watch(anonymous, code);
        Assert.Equal("waiting", waiting.Text("status"));
        Assert.Equal(JsonValueKind.Null, Position(waiting).ValueKind);
        Assert.Equal(JsonValueKind.Null, waiting.GetProperty("turnSeat").ValueKind);
        Assert.Equal("Watch host", waiting.GetProperty("seats")[0].Text("name"));
        Assert.False(waiting.GetProperty("seats")[1].GetProperty("occupied").GetBoolean());
        Assert.Empty(anonymous.Cookies.GetAllCookies());
        Assert.DoesNotContain(invite, waiting.GetRawText());
        Assert.DoesNotContain(id, waiting.GetRawText());
        Assert.True(JsonElement.DeepEquals(waiting, await Watch(stranger, code)));
        Assert.Equal(state, await Sql(server, fingerprint, ("$id", id)));
        await BoardTableTests.Error(await stranger.Request(HttpMethod.Get, $"{Board}/{id}"),
            HttpStatusCode.NotFound, "room_not_found");

        await BoardTableTests.Error(await anonymous.Request(HttpMethod.Post, Link,
            new { game = "chess", tableId = id, enabled = true }), HttpStatusCode.Unauthorized, "not_authenticated");
        await BoardTableTests.Error(await host.Request(HttpMethod.Post, Link, new { game = "chess", tableId = id, enabled = true },
            origin: "https://other.example.test"), HttpStatusCode.Forbidden, "forbidden");
        await BoardTableTests.Error(await anonymous.Request(HttpMethod.Post, Read, new { code }, includeOrigin: false),
            HttpStatusCode.Forbidden, "forbidden");
        await BoardTableTests.Error(await anonymous.Request(HttpMethod.Post, Read, new { code },
            origin: "https://other.example.test"), HttpStatusCode.Forbidden, "forbidden");
        foreach (var malformed in new object[]
        {
            new { watch = code }, new { code = false }, new { code, tableId = id },
            new { code = new string('A', 32) },
            new StringContent("{\"code\":\"" + new string('a', 4096) + "\"}", Encoding.UTF8, "application/json")
        })
            await BoardTableTests.Error(await anonymous.Request(HttpMethod.Post, Read, malformed),
                HttpStatusCode.BadRequest, "invalid_request");
        await BoardTableTests.Error(await host.Request(HttpMethod.Post, Link, new { game = "chess", tableId = id }),
            HttpStatusCode.BadRequest, "invalid_request");

        var live = await Post(member, "/api/board/join", new { invite });
        await Unavailable(member, Link, new { game = "chess", tableId = id, enabled = true });
        await Unavailable(member, Link, new { game = "chess", tableId = id, enabled = false });
        await Unavailable(host, Link, new { game = "go", tableId = id, enabled = true });
        await Unavailable(host, Link, new { game = "solitaire", tableId = id, enabled = true });
        live = await Post(host, $"{Board}/{id}/moves", new { revision = Revision(live), moveId = "e2e4" });
        var view = await Watch(anonymous, code);
        var position = Position(view);
        Keys(position, "rows columns cells winners scores");
        Assert.All(position.GetProperty("cells").EnumerateArray(), cell => Keys(cell, "id row column owner piece"));
        Assert.Equal(8, position.GetProperty("rows").GetInt32());
        Assert.Equal(1, view.GetProperty("turnSeat").GetInt32());
        Assert.Equal(Revision(live), Revision(view));
        Assert.True(JsonElement.DeepEquals(Position(live).GetProperty("cells"), position.GetProperty("cells")));

        var finished = await Post(host, $"{Board}/{id}/resign", new { revision = Revision(live) });
        Assert.Equal("finished", finished.Text("status"));
        view = await Watch(anonymous, code);
        Assert.Equal("finished", view.Text("status"));
        Assert.Equal(JsonValueKind.Null, view.GetProperty("turnSeat").ValueKind);
        Assert.Equal(1, Assert.Single(Position(view).GetProperty("winners").EnumerateArray()).GetInt32());
        Assert.Null(await SetLink(host, "chess", id, enabled: false));
        await Unavailable(anonymous, Read, new { code });
    }

    [Fact]
    public async Task RevocationRotationRestartAndBothExpiryBoundariesAreDurable()
    {
        await using var server = Mounted();
        await server.StartAsync();
        var host = await Guest(server, "/portal", "Host");
        var watch = new User(server, "/portal");
        var table = await CreateBoard(host, "chess", 2, bots: true);
        var id = table.Text("id");
        var code = await Enable(host, "chess", id);
        Assert.Equal(code, await Enable(host, "chess", id));
        var before = await Watch(watch, code);
        await server.StopAsync();
        await server.StartAsync();
        Assert.Equal(code, await Enable(host, "chess", id));
        Assert.Equal(before.GetRawText(), (await Watch(watch, code)).GetRawText());

        Assert.Null(await SetLink(host, "chess", id, enabled: false));
        await Unavailable(watch, Read, new { code });
        var renewed = await Enable(host, "chess", id);
        Assert.NotEqual(code, renewed);
        await server.StopAsync();
        await server.StartAsync();
        await Unavailable(watch, Read, new { code });
        Assert.Equal(before.GetRawText(), (await Watch(watch, renewed)).GetRawText());

        await Sql(server, "UPDATE WatchLinks SET ExpiresAtTicks=1 WHERE TableId=$id", ("$id", id));
        await Unavailable(watch, Read, new { code = renewed });
        Assert.Equal(id, (await Json(host.Request(HttpMethod.Get, $"{Board}/{id}"))).Text("id"));
        var last = await Enable(host, "chess", id);
        Assert.NotEqual(renewed, last);
        await Watch(watch, last);
        await Sql(server, "UPDATE BoardTables SET ExpiresAtTicks=1 WHERE Id=$id", ("$id", id));
        await Unavailable(watch, Read, new { code = last });
        await Unavailable(host, Link, new { game = "chess", tableId = id, enabled = true });
    }

    [Theory]
    [InlineData("chinese-checkers", "/api/board", true)]
    [InlineData("jade-harbors", "/api/jade-harbors", false)]
    public async Task OldCapabilityCannotReturnWhenFormerHostRejoinsAndBecomesHostAgain(string game, string api, bool board)
    {
        await using var server = Mounted();
        await server.StartAsync();
        var original = await Guest(server, "/portal", "Old host");
        var successor = await Guest(server, "/portal", "Next host");
        var viewer = new User(server, "/portal");
        var table = board ? await CreateBoard(original, game, 3) : await CreateSeated(original, api, 3, bots: false);
        var id = table.Text("id");
        var invite = table.Text("invite");
        var old = await Enable(original, game, id);
        var joined = await Post(successor, api + "/join", new { invite });
        var exit = $"{api}/tables/{id}/exit";
        await Post(original, exit, new { revision = Revision(joined), nextHostSeat = 1 });
        await Unavailable(viewer, Read, new { code = old });
        await Unavailable(original, Link, new { game, tableId = id, enabled = false });
        var returned = await Post(original, api + "/join", new { invite });
        await Post(successor, exit, new { revision = Revision(returned), nextHostSeat = 0 });
        await Unavailable(viewer, Read, new { code = old });
        var fresh = await Enable(original, game, id);
        Assert.NotEqual(old, fresh);
        var watching = await Watch(viewer, fresh);
        Assert.Equal("Old host", watching.GetProperty("seats")[0].Text("name"));

        await Post(original, $"{api}/tables/{id}/leave", new { revision = Revision(watching) });
        await Unavailable(viewer, Read, new { code = fresh });
    }

    [Fact]
    public async Task PublicDirectoryAndSelectionOnlyReadCurrentExplicitlyPublicTables()
    {
        const string mount = "/game-portal";
        await using var server = Mounted(mount);
        await server.StartAsync();
        var viewer = new User(server, mount);
        Assert.Empty(await PublicTables(viewer));
        var owner = await Guest(server, mount, "Open host");
        var other = await Guest(server, mount, "Bot table host");
        using var host = await owner.Connect();
        using var full = await other.Connect();
        (await host.Command("createRoom", new { visibility = "public", matchHands = 1 })).Ok();
        var id = (await host.Snapshot()).Text("roomId");
        (await full.Command("createRoom", new { visibility = "public", matchHands = 4, fillBots = true })).Ok();
        var fullId = (await full.Snapshot()).Text("roomId");

        var openState = await MahjongState(server, id);
        var fullState = await MahjongState(server, fullId);
        var tables = await PublicTables(viewer);
        Assert.Equal(new[] { id, fullId }.Order(StringComparer.Ordinal), tables.Select(row => row.Text("roomId")));
        AssertPublicTable(Assert.Single(tables, row => row.Text("roomId") == id),
            id, "Open host", "waiting", occupied: 1, bots: 0, hands: 1);
        AssertPublicTable(Assert.Single(tables, row => row.Text("roomId") == fullId),
            fullId, "Bot table host", "waiting", occupied: 4, bots: 3, hands: 4);
        var group = Assert.Single(await GroupedTables(viewer));
        Assert.Equal("mahjong", group.Text("game"));
        var rows = group.GetProperty("tables").EnumerateArray().ToArray();
        Assert.Equal(new[] { id, fullId }.Order(StringComparer.Ordinal), rows.Select(row => row.Text("tableId")));
        AssertDirectoryRow(Assert.Single(rows, row => row.Text("tableId") == id),
            id, "Open host", "waiting", occupied: 1, total: 4, bots: 0, join: "seat", hands: 1);
        AssertDirectoryRow(Assert.Single(rows, row => row.Text("tableId") == fullId),
            fullId, "Bot table host", "waiting", occupied: 4, total: 4, bots: 3, join: "bot", hands: 4);
        var waiting = await PublicWatch(viewer, id);
        Assert.Equal("mahjong", waiting.Text("game"));
        Assert.Equal("waiting", waiting.Text("status"));
        Assert.Equal(JsonValueKind.Null, Position(waiting).ValueKind);
        Assert.Equal(JsonValueKind.Null, waiting.GetProperty("turnSeat").ValueKind);
        Assert.Equal("Open host", Assert.Single(waiting.GetProperty("seats").EnumerateArray(),
            seat => seat.GetProperty("occupied").GetBoolean()).Text("name"));
        Assert.Equal(fullId, (await PublicWatch(viewer, fullId, handoff: true)).Text("takeBotRoomId"));
        await PublicWatch(owner, fullId);
        Assert.Empty(viewer.Cookies.GetAllCookies());
        Assert.Equal(openState, await MahjongState(server, id));
        Assert.Equal(fullState, await MahjongState(server, fullId));
        await BoardTableTests.Error(await viewer.Request(HttpMethod.Get, "/api/rooms", includeOrigin: false),
            HttpStatusCode.Unauthorized, "not_authenticated");

        foreach (var path in new[] { Public, $"{Public}/{id}" })
        {
            using var stripped = await new User(server).Request(HttpMethod.Get, path, includeOrigin: false);
            Assert.Equal(HttpStatusCode.NotFound, stripped.StatusCode);
        }
        await UnavailablePublic(viewer, "AAAAAAAAAAAAAAAAAAAAAA");
        await UnavailablePublic(viewer, "!AAAAAAAAAAAAAAAAAAAAA");
        await Sql(server, "UPDATE Rooms SET IsPublic=0 WHERE Id=$id", ("$id", fullId));
        AssertPublicTable(Assert.Single(await PublicTables(viewer)),
            id, "Open host", "waiting", occupied: 1, bots: 0, hands: 1);
        await UnavailablePublic(viewer, fullId);

        await Sql(server, "UPDATE Rooms SET IsPublic=1 WHERE Id=$id", ("$id", fullId));
        await PublicWatch(viewer, fullId, handoff: true);
        await Sql(server, "UPDATE Rooms SET ExpiresAtTicks=1 WHERE Id=$id", ("$id", fullId));
        AssertPublicTable(Assert.Single(await PublicTables(viewer)),
            id, "Open host", "waiting", occupied: 1, bots: 0, hands: 1);
        await UnavailablePublic(viewer, fullId);
    }

    [Fact]
    public async Task WatchOfLiveMahjongCanOnlyOfferTheExistingAvailablePublicBotSeat()
    {
        const string mount = "/portal";
        await using var server = Mounted(mount);
        await server.StartAsync();
        var owner = await Guest(server, mount, "Mahjong host");
        var prospective = await Guest(server, mount, "New player");
        var viewer = new User(server, mount);
        using var host = await owner.Connect();
        using var player = await prospective.Connect();
        var live = await StartMahjong(host, "invite");
        var id = live.Text("roomId");
        (await host.Command("setPaused", new { roomId = id, expectedRoomRevision = live.RoomRevision(), paused = true })).Ok();
        var paused = await host.Snapshot(s => s.At("room", "paused").GetBoolean());
        (await host.Command("chat", new { roomId = id, text = "Private chat must stay private" })).Ok();
        paused = await host.Snapshot(s => s.RoomRevision() > paused.RoomRevision());
        var code = await Enable(owner, "mahjong", id);
        Assert.Empty(viewer.Cookies.GetCookies(server.Address));
        Assert.Empty(await PublicTables(viewer));
        foreach (var locator in new[] { id, paused.Private().Text("inviteCode"), code })
            await UnavailablePublic(viewer, locator);
        await Sql(server, "UPDATE Rooms SET IsPublic=1 WHERE Id=$id", ("$id", id));
        Assert.Empty(await PublicTables(viewer));
        Assert.Empty(await GroupedTables(viewer));
        await UnavailablePublic(viewer, id);
        await Sql(server, "UPDATE Rooms SET IsPublic=0 WHERE Id=$id", ("$id", id));

        var read = await Watch(viewer, code);
        Assert.Equal("playing", read.Text("status"));
        AssertMahjongPosition(read, await StoredMahjong(server, id));
        Assert.True(Position(read).GetProperty("paused").GetBoolean());
        Assert.Equal(paused.At("room", "seats").EnumerateArray().Select(seat => seat.Text("displayName")),
            read.GetProperty("seats").EnumerateArray().Select(seat => seat.Text("name")));
        Assert.DoesNotContain(paused.Private().Text("inviteCode"), read.GetRawText());
        Assert.DoesNotContain(id, read.GetRawText());
        Assert.DoesNotContain("Private chat must stay private", read.GetRawText());
        Assert.Equal("room_not_found", (await player.Command("joinRoom", new { roomId = id, takeBot = true })).Error());
        var saved = await MahjongState(server, id);
        Assert.True(JsonElement.DeepEquals(read, await Watch(viewer, code)));
        Assert.Equal(saved, await MahjongState(server, id));

        (await host.Command("makePublic", Expected(paused))).Ok();
        var published = await host.Snapshot();
        read = await Watch(viewer, code, handoff: true);
        Assert.Equal(id, read.Text("takeBotRoomId"));
        AssertPublicTable(Assert.Single(await PublicTables(viewer)),
            id, "Mahjong host", "playing", occupied: 4, bots: 3, hands: 4);
        AssertDirectoryRow(await OnlyDirectoryRow(viewer), id, "Mahjong host", "playing",
            occupied: 4, total: 4, bots: 3, join: "bot", hands: 4);
        var publicState = await MahjongState(server, id);
        Assert.True(JsonElement.DeepEquals(read, await PublicWatch(viewer, id, handoff: true)));
        Assert.Equal(publicState, await MahjongState(server, id));
        await Watch(owner, code);
        await PublicWatch(owner, id);
        Assert.Equal("room_not_found", (await player.Sync(id)).Error());
        Assert.Null((await prospective.Guest()).Text("resumeRoomId"));
        (await player.Command("joinRoom", new { roomId = read.Text("takeBotRoomId"), takeBot = true })).Ok();
        var joined = await player.Snapshot();
        Assert.Equal(1, joined.Private().GetProperty("seat").GetInt32());
        Assert.Equal(published.Table().GetRawText(), joined.Table().GetRawText());
        Assert.Equal(id, (await prospective.Guest()).Text("resumeRoomId"));
        await Watch(prospective, code);
        await PublicWatch(prospective, id);

        var released = await player.Command("leaveRoom", new
        {
            roomId = id, expectedRoomRevision = joined.RoomRevision(), replaceWithBot = true
        });
        released.Ok();
        await Watch(prospective, code);
        await PublicWatch(prospective, id);
        await Watch(viewer, code, handoff: true);
        Assert.Equal("seat_released", (await player.Command("joinRoom", new { roomId = id, takeBot = true })).Error());
        var after = await host.Snapshot(s => s.RoomRevision() == released.RoomRevision());
        (await host.Command("restartMatch", Expected(after))).Ok();
        var restarted = await host.Snapshot(s => s.GameRevision() > after.GameRevision());
        (await host.Command("setPaused", new { roomId = id, expectedRoomRevision = restarted.RoomRevision(), paused = true })).Ok();
        await Unavailable(viewer, Read, new { code });
        var next = await Enable(owner, "mahjong", id);
        var nextView = await PublicWatch(viewer, id, handoff: true);
        (await player.Command("joinRoom", new { roomId = nextView.Text("takeBotRoomId"), takeBot = true })).Ok();
        using var third = await (await Guest(server, mount, "Third player")).Connect();
        using var fourth = await (await Guest(server, mount, "Fourth player")).Connect();
        (await third.Command("joinRoom", new { roomId = id, takeBot = true })).Ok();
        var filled = await fourth.Command("joinRoom", new { roomId = id, takeBot = true });
        filled.Ok();
        AssertPublicTable(Assert.Single(await PublicTables(viewer)),
            id, "Mahjong host", "playing", occupied: 4, bots: 0, hands: 4);
        AssertDirectoryRow(await OnlyDirectoryRow(viewer), id, "Mahjong host", "playing",
            occupied: 4, total: 4, bots: 0, join: null, hands: 4);
        var joins = await Json(prospective.Request(HttpMethod.Get, "/api/rooms"));
        Assert.Empty(joins.GetProperty("rooms").EnumerateArray());
        Assert.All((await PublicWatch(viewer, id)).GetProperty("seats").EnumerateArray(),
            seat => Assert.False(seat.GetProperty("bot").GetBoolean()));

        (await host.Command("leaveRoom", new { roomId = id, expectedRoomRevision = filled.RoomRevision(),
            replaceWithBot = true, nextHostSeat = 1 })).Ok();
        await Unavailable(viewer, Read, new { code = next });
        await Unavailable(owner, Link, new { game = "mahjong", tableId = id, enabled = true });
        var ownLink = await Enable(prospective, "mahjong", id);
        var current = await Watch(viewer, ownLink, handoff: true);
        Assert.Equal("New player", current.GetProperty("seats")[1].Text("name"));
        AssertDirectoryRow(await OnlyDirectoryRow(viewer), id, "New player", "playing",
            occupied: 4, total: 4, bots: 1, join: "bot", hands: 4);
        Assert.True(JsonElement.DeepEquals(current, await PublicWatch(viewer, id, handoff: true)));
        Assert.Null(await SetLink(prospective, "mahjong", id, enabled: false));
        await Unavailable(viewer, Read, new { code = ownLink });
        Assert.True(JsonElement.DeepEquals(current, await PublicWatch(viewer, id, handoff: true)));
    }

    [Fact]
    public async Task WatchMahjongShowsOnlyCommittedPublicFacesAndDice()
    {
        const string mount = "/game-portal";
        const string profile = ChangshaEngine.TwoTileKongV2Profile;
        await using var server = Mounted(mount);
        await server.StartAsync();
        var owner = await Guest(server, mount, "Mahjong host");
        var viewer = new User(server, mount);
        using var host = await owner.Connect();
        var id = (await StartMahjong(host, "public", profile)).Text("roomId");
        var code = await Enable(owner, "mahjong", id);

        IEnumerable<GameState> Play(ulong seed) => PlayMahjong(new(1, 0,
            new(seed * 256 + 1, 0x9e3779b97f4a7c15ul ^ seed), profile,
            TimeSpan.FromSeconds(30), TimeSpan.FromSeconds(8)));
        var claim = Play(11).First(game =>
        {
            var view = ChangshaEngine.ViewPublic(game);
            return view.Window?.Trigger is not null && view.Seats.Any(seat => !seat.RevealedTiles.IsEmpty)
                && view.Seats.Any(seat => seat.Melds.Any(meld => meld.FromSeat.HasValue));
        });
        var roll = Play(110).First(game =>
        {
            var view = ChangshaEngine.ViewPublic(game);
            return view.KongRoll is { } dice && view.Seats[dice.Seat].Melds.Any(meld => meld.Method == "concealed")
                && ChangshaEngine.ViewSeat(game, dice.Seat).KongReplacements is { IsEmpty: false };
        });

        foreach (var game in new[] { claim, roll })
        {
            var room = await SeedMahjong(server, id, _ => game);
            var watch = await Watch(viewer, code, handoff: true);
            AssertMahjongPosition(watch, room);
            Assert.True(JsonElement.DeepEquals(watch, await PublicWatch(viewer, id, handoff: true)));
        }
        Assert.Empty(viewer.Cookies.GetAllCookies());
    }

    [Fact]
    public async Task MahjongLinkSurvivesOrdinaryHandsAndTerminalRecoveryButNotRematch()
    {
        await using var server = Mounted();
        await server.StartAsync();
        var owner = await Guest(server, "/portal", "Host");
        var viewer = new User(server, "/portal");
        using var host = await owner.Connect();
        var live = await StartMahjong(host, "public");
        var id = live.Text("roomId");
        var code = await Enable(owner, "mahjong", id);
        var firstHand = await SeedSettledMahjong(server, id, hand: 1);
        using var between = await owner.Connect();
        (await between.Sync(id)).Ok();
        var waiting = await between.Snapshot();
        var settled = await Watch(viewer, code);
        AssertPublicTable(Assert.Single(await PublicTables(viewer)),
            id, "Host", "betweenHands", occupied: 4, bots: 3, hands: 4);
        AssertDirectoryRow(await OnlyDirectoryRow(viewer), id, "Host", "betweenHands",
            occupied: 4, total: 4, bots: 3, join: null, hands: 4);
        Assert.True(JsonElement.DeepEquals(settled, await PublicWatch(viewer, id)));
        Assert.Equal("playing", settled.Text("status"));
        Assert.Equal("settled", Position(settled).Text("phase"));
        AssertMahjongPosition(settled, firstHand);
        (await between.Command("nextHand", Expected(waiting))).Ok();
        var next = await Watch(viewer, code, handoff: true);
        Assert.Equal(2, Position(next).GetProperty("handNumber").GetInt32());
        Assert.True(Revision(next) > Revision(settled));

        var lastHand = await SeedSettledMahjong(server, id, hand: 4);
        using var complete = await owner.Connect();
        (await complete.Sync(id)).Ok();
        var finished = await complete.Snapshot();
        var terminal = await Watch(viewer, code);
        Assert.Empty(await PublicTables(viewer));
        Assert.Empty(await GroupedTables(viewer));
        Assert.True(JsonElement.DeepEquals(terminal, await PublicWatch(viewer, id)));
        Assert.Equal("finished", terminal.Text("status"));
        Assert.Equal(JsonValueKind.Null, terminal.GetProperty("turnSeat").ValueKind);
        Assert.Equal(4, Position(terminal).GetProperty("handNumber").GetInt32());
        Assert.NotEmpty(ChangshaEngine.ViewPublic(lastHand.Game!).Settlement!.Winners[0].WinningHand.ConcealedTiles);
        AssertMahjongPosition(terminal, lastHand);
        (await complete.Command("rematch", Expected(finished))).Ok();
        await Unavailable(viewer, Read, new { code });
        var again = await Enable(owner, "mahjong", id);
        var after = await Watch(viewer, again, handoff: true);
        Assert.Equal("waiting", after.Text("status"));
        Assert.Equal(JsonValueKind.Null, Position(after).ValueKind);
        var newRoom = await complete.Snapshot();
        (await complete.Command("leaveRoom", new { roomId = id, expectedRoomRevision = newRoom.RoomRevision(), abandon = true })).Ok();
        await Unavailable(viewer, Read, new { code = again });
        Assert.Empty(await PublicTables(viewer));
        await UnavailablePublic(viewer, id);
    }

    [Fact]
    public async Task EverySeatedAdapterProjectsOnlyPublicFieldsThroughKestrel()
    {
        await using var server = Mounted();
        await server.StartAsync();
        var owner = await Guest(server, "/portal", "Host");
        var other = await Guest(server, "/portal", "Guest");
        var viewer = new User(server, "/portal");
        foreach (var (slug, adapter, players, fields, shared) in new (string, string, int, string, string)[]
        {
            ("holdem", "poker", 2, "handNumber buttonSeat street potChips matchWinnerSeat board seats", "potChips"),
            ("word-tiles", "words", 2, "rows columns scores rackSizes bagCount variant winners board premiums", "scores"),
            ("big-two", "big-two", 4, "winnerSeat seats lastPlay", "seats"),
            ("jade-harbors", "jade-harbors", 3, "phase turn winnerSeat lastRoll tiles nodes routes seats", "nodes"),
            ("koi-koi", "koi-koi", 2, "phase dealerSeat round totalRounds matchWinnerSeat field drawnCard seats result", "field"),
            ("farkle", "farkle", 2, "phase scores dice kept diceToRoll turnPoints winners", "scores"),
            ("backgammon", "backgammon", 2, "points bar off dice remaining openingRoll winner", "points"),
            ("conquest", "conquest", 2, "phase turn winnerSeat endReason regions territories seats", "territories"),
            ("pool", "pool", 2, "variant turnSeat seats ballInHand balls targetBall winners finished shotNumber foul motion", "balls"),
            ("craps", "craps", 2, "phase round totalRounds shooter turnSeat point dice rollNumber seats winners lastResult", "seats")
        })
        {
            var api = "/api/" + adapter;
            var table = await CreateSeated(owner, api, players, bots: slug is not ("holdem" or "word-tiles"));
            var id = table.Text("id");
            var code = await Enable(owner, slug, id);
            await UnavailablePublic(viewer, id);
            var tablePath = $"{api}/tables/{id}";
            if (slug is "holdem" or "word-tiles")
                table = await Post(other, api + "/join", new { invite = table.Text("invite") });

            if (slug == "holdem")
            {
                var called = await Post(owner, tablePath + "/actions", new { revision = Revision(table), action = new { kind = "call" } });
                table = await Post(other, tablePath + "/actions", new { revision = Revision(called), action = new { kind = "check" } });
                Assert.Equal(3, Position(table).GetProperty("board").GetArrayLength());
                Assert.Equal(2, Position(table).GetProperty("ownCards").GetArrayLength());
            }
            if (slug == "word-tiles") table = await PlayWord(server, owner, table, tablePath);

            var read = await Watch(viewer, code);
            var publicPosition = Position(read);
            Assert.Equal(slug, read.Text("game"));
            Assert.Equal(table.Text("status"), read.Text("status"));
            Assert.Equal(Revision(table), Revision(read));
            Assert.DoesNotContain(id, read.GetRawText());
            Keys(publicPosition, fields);
            Assert.True(JsonElement.DeepEquals(Position(table).GetProperty(shared), publicPosition.GetProperty(shared)));
            if (slug == "holdem")
            {
                Assert.All(publicPosition.GetProperty("board").EnumerateArray(), card => Keys(card, "rank suit"));
                Assert.All(publicPosition.GetProperty("seats").EnumerateArray(),
                    seat => Keys(seat, "seat stack streetCommitted handCommitted dealtIn folded isAllIn"));
            }
            if (slug == "word-tiles")
            {
                var tiles = publicPosition.GetProperty("board").EnumerateArray().Select(cell => cell.GetProperty("tile")).ToArray();
                Assert.Equal("CAT", string.Concat(tiles.Select(tile => tile.Text("letter"))));
                Assert.All(tiles, tile => Keys(tile, "letter points blank"));
            }
        }
    }

    private static async Task<JsonElement> PlayWord(Kestrel server, User host, JsonElement table, string path)
    {
        int[][] racks = [[12, 1, 84, 19, 73, 79, 103], [70, 41, 62, 57, 14, 10, 51]];
        var validDeal = JsonSerializer.Serialize(new
        {
            version = 3, turn = 0, racks, bag = Enumerable.Range(1, 104).Except(racks.SelectMany(rack => rack)),
            board = Array.Empty<int>(), scores = new[] { 0, 0 }, dryTurns = 0, last = (object?)null
        });
        await Sql(server, "UPDATE SeatedTables SET Checkpoint=$checkpoint WHERE Id=$id",
            ("$checkpoint", validDeal), ("$id", table.Text("id")));
        var played = await Post(host, path + "/actions", new
        {
            revision = Revision(table),
            action = new { kind = "place", placements = racks[0][..3].Select((tileId, index) => new { row = 7, column = 6 + index, tileId }) }
        });
        Assert.Equal(7, Position(played).GetProperty("rack").GetArrayLength());
        Assert.Equal(racks[0][..3], Position(played).GetProperty("board").EnumerateArray()
            .Select(cell => cell.At("tile", "id").GetInt32()));
        return played;
    }

    private static async Task<JsonElement> StartMahjong(Client host, string visibility, string rulesVersion = ChangshaEngine.Profile)
    {
        (await host.Command("createRoom", new { visibility, matchHands = 4, fillBots = true, rulesVersion })).Ok();
        var waiting = await host.Snapshot();
        (await host.Command("setReady", new { roomId = waiting.Text("roomId"), expectedRoomRevision = waiting.RoomRevision(),
            ready = true })).Ok();
        waiting = await host.Snapshot();
        (await host.Command("start", Expected(waiting))).Ok();
        return await host.Snapshot();
    }

    private static Task<RoomCheckpoint> SeedSettledMahjong(Kestrel server, string id, int hand) =>
        SeedMahjong(server, id, room => PlayMahjong(new(hand, 0, new(257, 0x9e3779b97f4a7c14ul), room.RulesVersion,
            TimeSpan.FromSeconds(30), TimeSpan.FromSeconds(8))).Last());

    private static IEnumerable<GameState> PlayMahjong(HandStart start)
    {
        var game = ChangshaEngine.StartHand(start, DateTimeOffset.UtcNow);
        for (var step = 0; step < 300; step++)
        {
            yield return game;
            if (game.Window is null) yield break;
            var view = ChangshaEngine.ViewPublic(game);
            var (seat, choice) = Enumerable.Range(0, 4)
                .Select(seat => (seat, BotPolicy.Pick(view, ChangshaEngine.ViewSeat(game, seat))))
                .First(candidate => candidate.Item2 is not null);
            var result = ChangshaEngine.Apply(game, new Choose(seat, game.Window.Id, choice!),
                game.AdvancedAtGameTime.AddMilliseconds(10));
            Assert.Equal(MoveStatus.Accepted, result.Status);
            game = result.State;
        }
        Assert.Fail("Seeded hand did not settle.");
    }

    private static async Task<RoomCheckpoint> StoredMahjong(Kestrel server, string id) => RoomCheckpoint.Read(id,
        Assert.IsType<string>(await Sql(server, "SELECT Checkpoint FROM Rooms WHERE Id=$id", ("$id", id))));

    private static async Task<RoomCheckpoint> SeedMahjong(Kestrel server, string id, Func<RoomCheckpoint, GameState> fixture)
    {
        await server.StopAsync();
        var row = new RoomRow { Id = id, Checkpoint = "" };
        var room = await StoredMahjong(server, id);
        var game = fixture(room);
        var view = ChangshaEngine.ViewPublic(game);
        room.Game = game;
        room.Status = view.Settlement is null ? "playing" : view.HandNumber == room.MatchHands ? "complete" : "betweenHands";
        room.PauseStartedUtc = view.Settlement is null ? game.AdvancedAtGameTime : null;
        room.AutoResumeAtUtc = room.PauseStartedUtc?.AddMinutes(3);
        room.NextBotGameTime = null;
        if (view.Settlement is { } result) room.Totals = result.SeatResults.Select(seat => seat.Delta).ToArray();
        room.TableTotals[0] = room.Totals[0] + 23;
        room.TouchRevision();
        room.AdvanceGameRevision();
        room.WindowAnchor = view.Window is null ? null : room.GameRevision;
        room.Store(row);
        await Sql(server, "UPDATE Rooms SET Checkpoint=$checkpoint, Waiting=0 WHERE Id=$id",
            ("$checkpoint", row.Checkpoint), ("$id", id));
        await server.StartAsync();
        return room;
    }

    private static void AssertMahjongPosition(JsonElement watch, RoomCheckpoint room)
    {
        var game = room.Game!;
        var expected = ChangshaEngine.ViewPublic(game);
        var position = Position(watch);
        Keys(position, "handNumber matchHands rulesVersion dealerSeat phase wallCount paused kongRoll trigger seats settlement");
        AssertJsonValue(watch.GetProperty("turnSeat"), expected.TurnSeat);
        AssertJsonValue(position.GetProperty("handNumber"), expected.HandNumber);
        AssertJsonValue(position.GetProperty("matchHands"), room.MatchHands);
        AssertJsonValue(position.GetProperty("rulesVersion"), room.RulesVersion);
        AssertJsonValue(position.GetProperty("phase"), expected.Phase);
        AssertJsonValue(position.GetProperty("dealerSeat"), expected.DealerSeat);
        AssertJsonValue(position.GetProperty("wallCount"), expected.WallCount);
        AssertJsonValue(position.GetProperty("paused"), room.PauseStartedUtc.HasValue);
        AssertJsonValue(position.GetProperty("trigger"), expected.Window?.Trigger);
        AssertJsonValue(position.GetProperty("kongRoll"), expected.KongRoll is { } roll ? new { roll.Seat, roll.Dice } : null);
        AssertJsonValue(position.GetProperty("settlement"), expected.Settlement is { } settlement ? new
        {
            settlement.Reason, settlement.NextDealerSeat,
            winners = settlement.Winners.Select(winner => winner.Seat).ToArray()
        } : null);

        var visible = new HashSet<string>(expected.Window?.Trigger?.Faces ?? []);
        var seats = position.GetProperty("seats");
        Assert.Equal(4, seats.GetArrayLength());
        foreach (var chair in expected.Seats)
        {
            var actual = seats[chair.Seat];
            Keys(actual, "seat concealedCount discards melds revealedTiles total tableTotal");
            AssertJsonValue(actual.GetProperty("seat"), chair.Seat);
            AssertJsonValue(actual.GetProperty("concealedCount"), chair.ConcealedCount);
            AssertJsonValue(actual.GetProperty("discards"), chair.Discards);
            AssertJsonValue(actual.GetProperty("revealedTiles"), chair.RevealedTiles);
            AssertJsonValue(actual.GetProperty("melds"), chair.Melds);
            AssertJsonValue(actual.GetProperty("total"), room.Totals[chair.Seat]);
            AssertJsonValue(actual.GetProperty("tableTotal"), room.TableTotals[chair.Seat]);
            visible.UnionWith(chair.Discards.Concat(chair.RevealedTiles)
                .Concat(chair.Melds.SelectMany(meld => meld.Tiles).OfType<string>()));
        }

        var allPrivate = Enumerable.Range(0, 4).Select(seat => ChangshaEngine.ViewSeat(game, seat))
            .SelectMany(view => view.Hand.Concat(view.KongReplacements ?? [])).ToArray();
        var hidden = allPrivate.Where(tile => !visible.Contains(tile.Face)).ToArray();
        Assert.NotEmpty(hidden);
        Assert.All(hidden, tile => Assert.DoesNotContain($"\"{tile.Face}\"", position.GetRawText()));
        Assert.All(allPrivate, tile => Assert.DoesNotContain(tile.TileId, watch.GetRawText()));
    }

    private static void AssertJsonValue<T>(JsonElement actual, T expected)
    {
        var value = JsonSerializer.SerializeToElement(expected, Wire.Json);
        Assert.True(JsonElement.DeepEquals(actual, value), $"Expected {value}; got {actual}");
    }

    private static Task<object?> MahjongState(Kestrel server, string id) => Sql(server, """
        SELECT json_array(Checkpoint, ExpiresAtTicks, (SELECT count(*) FROM Memberships),
            (SELECT count(*) FROM Receipts),
            (SELECT group_concat(Id || ':' || ExpiresAtTicks) FROM (SELECT Id, ExpiresAtTicks FROM Guests ORDER BY Id)),
            (SELECT ExpiresAtTicks FROM WatchLinks WHERE Kind=0 AND TableId=$id))
        FROM Rooms WHERE Id=$id
        """, ("$id", id));

    private static Kestrel Mounted(string mount = "/portal")
    {
        var server = new Kestrel(("TurnSeconds", 120), ("BotDelayMilliseconds", 5000))
            .WithSetting("BASE_URL", mount).WithSetting("GamePortal__Enabled", "true");
        return server.WithSetting("GamePortal__DataDirectory", Path.GetDirectoryName(Database(server))!);
    }

    private static async Task<User> Guest(Kestrel server, string mount, string name)
    {
        var user = new User(server, mount);
        await user.Guest(name);
        return user;
    }

    private static Task<JsonElement> CreateBoard(User user, string game, int players, bool bots = false) =>
        Post(user, Board, new { game, players, bots, variant = "standard" });

    private static Task<JsonElement> CreateSeated(User user, string api, int players, bool bots) =>
        Post(user, api + "/tables", new { players, bots });

    private static object Expected(JsonElement snapshot) =>
        new { roomId = snapshot.Text("roomId"), expectedRoomRevision = snapshot.RoomRevision() };

    private static async Task<string> Enable(User host, string game, string id)
    {
        var code = await SetLink(host, game, id, enabled: true);
        Assert.Matches("^[0-9a-f]{32}$", code!);
        return code!;
    }

    private static async Task<string?> SetLink(User host, string game, string id, bool enabled)
    {
        var reply = await Post(host, Link, new { game, tableId = id, enabled });
        Keys(reply, "code");
        return reply.GetProperty("code").GetString();
    }

    private static async Task<JsonElement> Watch(User viewer, string code, bool handoff = false)
    {
        var reply = await Post(viewer, Read, new { code });
        AssertWatchKeys(reply, handoff);
        Assert.DoesNotContain(code, reply.GetRawText());
        return reply;
    }

    private static async Task<JsonElement[]> PublicTables(User viewer)
    {
        var reply = await Json(viewer.Request(HttpMethod.Get, Public, includeOrigin: false));
        Keys(reply, "tables");
        var tables = reply.GetProperty("tables").EnumerateArray().ToArray();
        Assert.All(tables, table => Keys(table, "roomId hostName status occupiedSeats botSeats matchHands"));
        return tables;
    }

    private static void AssertPublicTable(JsonElement table, string id, string host, string status, int occupied,
        int bots, int hands) => Assert.Equal((id, host, status, occupied, bots, hands),
        (table.Text("roomId"), table.Text("hostName"), table.Text("status"), table.GetProperty("occupiedSeats").GetInt32(),
            table.GetProperty("botSeats").GetInt32(), table.GetProperty("matchHands").GetInt32()));

    private static async Task<JsonElement> PublicWatch(User viewer, string id, bool handoff = false)
    {
        var reply = await Json(viewer.Request(HttpMethod.Get, $"{Public}/{id}", includeOrigin: false));
        AssertWatchKeys(reply, handoff);
        return reply;
    }

    private static void AssertWatchKeys(JsonElement reply, bool handoff)
    {
        Keys(reply, "game revision status seats turnSeat position" + (handoff ? " takeBotRoomId" : ""));
        Assert.All(reply.GetProperty("seats").EnumerateArray(), seat => Keys(seat, "seat name bot occupied"));
    }

    private static void Keys(JsonElement value, string keys) => Assert.Equal(
        keys.Split(' ').Order(StringComparer.Ordinal), value.EnumerateObject().Select(field => field.Name).Order(StringComparer.Ordinal));

    private static JsonElement Position(JsonElement value) => value.GetProperty("position");
    private static long Revision(JsonElement value) => value.GetProperty("revision").GetInt64();
    private static Task<JsonElement> Post(User user, string path, object body) => Json(user.Request(HttpMethod.Post, path, body));

    private static async Task<JsonElement> Json(Task<HttpResponseMessage> pending)
    {
        using var response = await pending;
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl?.NoStore);
        Assert.False(response.Headers.Contains("Set-Cookie"));
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static Task UnavailablePublic(User user, string id) =>
        Unavailable(user.Request(HttpMethod.Get, $"{Public}/{id}", includeOrigin: false));

    private static Task Unavailable(User user, string path, object body) =>
        Unavailable(user.Request(HttpMethod.Post, path, body));

    private static async Task Unavailable(Task<HttpResponseMessage> pending)
    {
        using var response = await pending;
        Assert.True(response.Headers.CacheControl?.NoStore);
        Assert.False(response.Headers.Contains("Set-Cookie"));
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        var reply = await response.Content.ReadFromJsonAsync<JsonElement>();
        Keys(reply, "error");
        Keys(reply.GetProperty("error"), "code");
        Assert.Equal("watch_unavailable", reply.Error());
    }

    private static string Database(Kestrel server) => Path.Combine(server.DataDirectory, "portal", "mahjong.db");

    private static string DatabaseConnection(Kestrel server, SqliteOpenMode mode) => new SqliteConnectionStringBuilder
    {
        DataSource = Database(server), Mode = mode, Pooling = false, ForeignKeys = true
    }.ToString();

    private static async Task<object?> Sql(Kestrel server, string query, params (string Name, object Value)[] parameters)
    {
        await using var db = new SqliteConnection(DatabaseConnection(server, SqliteOpenMode.ReadWrite));
        await db.OpenAsync();
        await using var command = db.CreateCommand();
        command.CommandText = query;
        foreach (var (name, value) in parameters) command.Parameters.AddWithValue(name, value);
        return await command.ExecuteScalarAsync();
    }
}
