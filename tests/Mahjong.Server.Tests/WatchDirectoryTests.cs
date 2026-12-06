using System.Net;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Mahjong.Server.Tests;

public sealed partial class WatchTests
{
    [Fact]
    public async Task GroupedDirectoryListsEverySharedEngineByCatalogSlugWithoutReadingCheckpoints()
    {
        const string mount = "/game-portal";
        await using var server = Mounted(mount);
        await server.StartAsync();
        var host = await Guest(server, mount, "Directory host");
        var member = await Guest(server, mount, "Hidden in directory");
        var viewer = new User(server, mount);
        var expected = new Dictionary<string, (string Id, int Seats)>(StringComparer.Ordinal);
        foreach (var (game, variant) in new (string, string)[]
        {
            ("chess", "standard"), ("go", "9x9"), ("reversi", "standard"), ("checkers", "english"),
            ("chinese-checkers", "standard"), ("xiangqi", "standard"), ("gomoku", "freestyle")
        })
        {
            var table = await Post(host, Board, new { game, variant, players = 2, bots = false, visibility = "public" });
            expected.Add(game, (table.Text("id"), 2));
        }
        foreach (var (game, adapter, players) in new (string, string, int)[]
        {
            ("holdem", "poker", 2), ("word-tiles", "words", 2), ("farkle", "farkle", 2), ("backgammon", "backgammon", 2),
            ("big-two", "big-two", 4), ("koi-koi", "koi-koi", 2), ("jade-harbors", "jade-harbors", 3), ("conquest", "conquest", 2),
            ("pool", "pool", 4), ("craps", "craps", 12)
        })
        {
            var table = await Post(host, $"/api/{adapter}/tables", new { players, bots = false, visibility = "public" });
            expected.Add(game, (table.Text("id"), players));
        }
        var privateBoard = await CreateBoard(host, "chess", 2);
        var privateSeated = await CreateSeated(host, "/api/words", 2, bots: false);
        await UnavailablePublic(viewer, $"chess/{privateBoard.Text("id")}");
        await UnavailablePublic(viewer, $"word-tiles/{privateSeated.Text("id")}");
        await UnavailablePublic(viewer, $"poker/{expected["holdem"].Id}");
        await UnavailablePublic(viewer, $"words/{expected["word-tiles"].Id}");

        var extra = await Post(host, Board, new { game = "go", variant = "19x19", players = 2, bots = true, visibility = "public" });
        var extraId = extra.Text("id");
        // A corrupt saved position fails on selection, but must not prevent discovery of any table.
        await Sql(server, "UPDATE BoardTables SET Checkpoint=$checkpoint WHERE Id=$id",
            ("$checkpoint", new string('x', 600_001)), ("$id", extraId));
        await BoardTableTests.Error(await viewer.Request(HttpMethod.Get, $"{Public}/go/{extraId}", includeOrigin: false),
            HttpStatusCode.InternalServerError, "engine_unavailable");

        var directory = await GroupedTables(viewer);
        Assert.Equal(expected.Keys.Order(StringComparer.Ordinal), directory.Select(group => group.Text("game")));
        foreach (var group in directory)
        {
            var game = group.Text("game");
            var (tableId, seats) = expected[game];
            var rows = group.GetProperty("tables").EnumerateArray().ToArray();
            if (game == "go")
            {
                Assert.Equal(new[] { tableId, extraId }.Order(StringComparer.Ordinal), rows.Select(row => row.Text("tableId")));
                AssertDirectoryRow(Assert.Single(rows, row => row.Text("tableId") == extraId),
                    extraId, "Directory host", "playing", occupied: 2, total: 2, bots: 1, join: null);
            }
            else Assert.Single(rows);
            AssertDirectoryRow(Assert.Single(rows, row => row.Text("tableId") == tableId),
                tableId, "Directory host", "waiting", occupied: 1, total: seats, bots: 0, join: "seat");
            var wait = await PublicWatch(viewer, $"{game}/{tableId}");
            Assert.Equal(game, wait.Text("game"));
            Assert.Equal("waiting", wait.Text("status"));
            Assert.Equal(JsonValueKind.Null, Position(wait).ValueKind);
            Assert.Equal(seats, wait.GetProperty("seats").GetArrayLength());
        }

        var holdemId = expected["holdem"].Id;
        var playing = await Post(member, "/api/poker/join", new { tableId = holdemId });
        var watch = await PublicWatch(viewer, $"holdem/{holdemId}");
        Assert.Equal((holdemId, "playing", Revision(playing)), (playing.Text("id"), watch.Text("status"), Revision(watch)));
        Assert.Equal(2, Position(playing).GetProperty("ownCards").GetArrayLength());
        Keys(Position(watch), "handNumber buttonSeat street potChips matchWinnerSeat board seats");
        Assert.All(Position(watch).GetProperty("seats").EnumerateArray(),
            seat => Keys(seat, "seat stack streetCommitted handCommitted dealtIn folded isAllIn"));
        var holdem = Assert.Single(await GroupedTables(viewer), group => group.Text("game") == "holdem");
        AssertDirectoryRow(Assert.Single(holdem.GetProperty("tables").EnumerateArray()), holdemId,
            "Directory host", "playing", occupied: 2, total: 2, bots: 0, join: null);
        Assert.Empty(await PublicTables(viewer));
        using var unmounted = await new User(server).Request(HttpMethod.Get, "/api/watch/directory", includeOrigin: false);
        Assert.Equal(HttpStatusCode.NotFound, unmounted.StatusCode);
        Assert.Empty(viewer.Cookies.GetAllCookies());
    }

    [Theory]
    [InlineData("chinese-checkers", "/api/board", true)]
    [InlineData("conquest", "/api/conquest", false)]
    [InlineData("pool", "/api/pool", false)]
    [InlineData("craps", "/api/craps", false)]
    public async Task PublicJoinChecksExactWaitingTableAndHostAcrossHandoffsAndOneRemainingSeat(
        string game, string api, bool board)
    {
        const string mount = "/portal";
        await using var server = Mounted(mount);
        await server.StartAsync();
        var host = await Guest(server, mount, "Former host");
        var first = await Guest(server, mount, "Earliest remaining");
        var promoted = await Guest(server, mount, "Promoted host");
        var newcomer = await Guest(server, mount, "Lowest seat");
        var contenders = new[] { await Guest(server, mount, "One"), await Guest(server, mount, "Two") };
        var viewer = new User(server, mount);
        var create = api + "/tables";
        var join = api + "/join";
        object Setup(string? visibility) => board ? new { game, variant = "standard", players = 4, bots = false, visibility }
            : new { players = 4, bots = false, visibility };
        object Join(string id) => board ? new { game, tableId = id } : new { tableId = id };
        await BoardTableTests.Error(await host.Request(HttpMethod.Post, create, Setup(null)),
            HttpStatusCode.BadRequest, "invalid_request");
        await BoardTableTests.Error(await host.Request(HttpMethod.Post, create, Setup("Public")),
            HttpStatusCode.BadRequest, "invalid_request");
        var secret = await Post(host, create, Setup("invite"));
        var privateId = secret.Text("id");
        await BoardTableTests.Error(await first.Request(HttpMethod.Post, join, Join(privateId)),
            HttpStatusCode.NotFound, "room_not_found");
        Assert.Empty(await GroupedTables(viewer));
        var privateJoined = await Post(first, join, new { invite = secret.Text("invite").ToUpperInvariant() });
        Assert.Equal(privateId, privateJoined.Text("id"));

        var waiting = await Post(host, create, Setup("public"));
        var id = waiting.Text("id");
        var path = $"{create}/{id}";
        await BoardTableTests.Error(await viewer.Request(HttpMethod.Post, join, Join(id)),
            HttpStatusCode.Unauthorized, "not_authenticated");
        await BoardTableTests.Error(await first.Request(HttpMethod.Post, join, Join(id), includeOrigin: false),
            HttpStatusCode.Forbidden, "forbidden");
        foreach (var invalid in new object[] { new { tableId = id, invite = waiting.Text("invite") }, Join(new string('F', 32)),
            board ? new { tableId = id } : new { game, tableId = id }, new { game, invite = waiting.Text("invite") } })
            await BoardTableTests.Error(await first.Request(HttpMethod.Post, join, invalid),
                HttpStatusCode.BadRequest, "invalid_request");
        await BoardTableTests.Error(await (board
                ? first.Request(HttpMethod.Post, join, new { game = "chess", tableId = id })
                : first.Request(HttpMethod.Post, "/api/poker/join", new { tableId = id })),
            HttpStatusCode.NotFound, "room_not_found");
        await UnavailablePublic(viewer, $"chess/{id}");
        await UnavailablePublic(viewer, $"{game}/malformed-id");

        var seatOne = await Post(first, join, Join(id));
        var seatTwo = await Post(promoted, join, Join(id));
        Assert.Equal((id, 1, 1L), (seatOne.Text("id"), seatOne.GetProperty("seat").GetInt32(), Revision(seatOne)));
        Assert.Equal((id, 2, 2L), (seatTwo.Text("id"), seatTwo.GetProperty("seat").GetInt32(), Revision(seatTwo)));
        await BoardTableTests.Error(await host.Request(HttpMethod.Post, path + "/exit", new { revision = 1, nextHostSeat = 2 }),
            HttpStatusCode.Conflict, "stale_room");
        Assert.Equal(3L, Revision(await Post(host, path + "/exit", new { revision = 2, nextHostSeat = 2 })));
        AssertDirectoryRow(await OnlyDirectoryRow(viewer), id, "Promoted host", "waiting",
            occupied: 2, total: 4, bots: 0, join: "seat");
        var rejoin = await Post(first, join, Join(id));
        Assert.Equal((1, 2, 3L), (rejoin.GetProperty("seat").GetInt32(), rejoin.GetProperty("hostSeat").GetInt32(), Revision(rejoin)));
        var watch = await PublicWatch(viewer, $"{game}/{id}");
        Assert.False(watch.GetProperty("seats")[0].GetProperty("occupied").GetBoolean());
        Assert.Equal("Promoted host", watch.GetProperty("seats")[2].Text("name"));

        Assert.Equal(0, (await Post(newcomer, join, Join(id))).GetProperty("seat").GetInt32());
        var responses = await Task.WhenAll(contenders.Select(user => user.Request(HttpMethod.Post, join, Join(id))));
        var joined = await Json(Task.FromResult(Assert.Single(responses, response => response.StatusCode == HttpStatusCode.OK)));
        await BoardTableTests.Error(Assert.Single(responses, response => response.StatusCode != HttpStatusCode.OK),
            HttpStatusCode.NotFound, "room_not_found");
        Assert.Equal((id, "playing", 3, 5L), (joined.Text("id"), joined.Text("status"), joined.GetProperty("seat").GetInt32(), Revision(joined)));
        AssertDirectoryRow(await OnlyDirectoryRow(viewer), id, "Promoted host", "playing",
            occupied: 4, total: 4, bots: 0, join: null);

        Assert.Equal(6L, Revision(await Post(promoted, path + "/exit", new { revision = 5 })));
        AssertDirectoryRow(await OnlyDirectoryRow(viewer), id, "Earliest remaining", "playing",
            occupied: 4, total: 4, bots: 1, join: null);
        await BoardTableTests.Error(await promoted.Request(HttpMethod.Post, join, Join(id)),
            HttpStatusCode.NotFound, "room_not_found");
        Assert.True((await PublicWatch(viewer, $"{game}/{id}")).GetProperty("seats")[2].GetProperty("bot").GetBoolean());

        var staleId = (await Post(host, create, Setup("public"))).Text("id");
        var storage = board ? "BoardTables" : "SeatedTables";
        await Sql(server, $"UPDATE {storage} SET ExpiresAtTicks=1 WHERE Id=$id", ("$id", staleId));
        await BoardTableTests.Error(await promoted.Request(HttpMethod.Post, join, Join(staleId)),
            HttpStatusCode.NotFound, "room_not_found");
        await UnavailablePublic(viewer, $"{game}/{staleId}");
        Assert.Equal(id, (await OnlyDirectoryRow(viewer)).Text("tableId"));
        await Post(first, path + "/leave", new { revision = 6 });
        await UnavailablePublic(viewer, $"{game}/{id}");
        Assert.Empty(await GroupedTables(viewer));
    }

    [Fact]
    public async Task DirectoryMigrationKeepsExistingTableIdsPrivateAndBothLegacyInvitesPlayable()
    {
        const string mount = "/portal";
        await using var server = Mounted(mount);
        Directory.CreateDirectory(Path.GetDirectoryName(Database(server))!);
        var savedPlayer = Guid.NewGuid();
        var boardId = Guid.NewGuid().ToString("N");
        var seatedId = Guid.NewGuid().ToString("N");
        var boardInvite = Guid.NewGuid().ToString("N");
        var seatedInvite = Guid.NewGuid().ToString("N");
        var now = DateTimeOffset.UtcNow;
        var expires = now.AddHours(1).UtcTicks;
        await using (var old = new MahjongDb(new DbContextOptionsBuilder<MahjongDb>()
            .UseSqlite(DatabaseConnection(server, SqliteOpenMode.ReadWriteCreate)).Options))
        {
            await old.Database.GetService<IMigrator>().MigrateAsync("20261202061000_PlayerStats");
            old.Guests.Add(new() { Id = savedPlayer, DisplayName = "Pre-upgrade host", ExpiresAtTicks = expires });
            await old.SaveChangesAsync();
            await old.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO BoardTables (Id, Game, Variant, Players, Bots, InviteCode, Revision, ExpiresAtTicks)
                VALUES ({boardId}, 'chess', 'standard', 2, 0, {boardInvite}, 0, {expires});
                INSERT INTO BoardMemberships (TableId, Seat, GuestId, JoinedAtTicks)
                VALUES ({boardId}, 0, {savedPlayer}, {now.UtcTicks});
                INSERT INTO SeatedTables (Id, Game, Status, Players, Bots, InviteCode, Revision, ExpiresAtTicks)
                VALUES ({seatedId}, 'words', 'waiting', 2, 0, {seatedInvite}, 0, {expires});
                INSERT INTO SeatedMemberships (TableId, Seat, GuestId, JoinedAtTicks)
                VALUES ({seatedId}, 0, {savedPlayer}, {now.UtcTicks});
                """);
        }

        await server.StartAsync();
        var viewer = new User(server, mount);
        var entrant = await Guest(server, mount, "New member");
        Assert.Empty(await GroupedTables(viewer));
        await UnavailablePublic(viewer, $"chess/{boardId}");
        await UnavailablePublic(viewer, $"word-tiles/{seatedId}");
        await BoardTableTests.Error(await entrant.Request(HttpMethod.Post, "/api/board/join", new { game = "chess", tableId = boardId }),
            HttpStatusCode.NotFound, "room_not_found");
        await BoardTableTests.Error(await entrant.Request(HttpMethod.Post, "/api/words/join", new { tableId = seatedId }),
            HttpStatusCode.NotFound, "room_not_found");
        var chess = await Post(entrant, "/api/board/join", new { invite = boardInvite });
        var words = await Post(entrant, "/api/words/join", new { invite = seatedInvite });
        Assert.Equal((boardId, "playing", "Pre-upgrade host"),
            (chess.Text("id"), chess.Text("status"), chess.GetProperty("seats")[0].Text("name")));
        Assert.Equal((seatedId, "playing", "Pre-upgrade host"),
            (words.Text("id"), words.Text("status"), words.GetProperty("seats")[0].Text("name")));
        Assert.False(words.TryGetProperty("variant", out _));
        var wordSave = Assert.Single((await Json(entrant.Request(HttpMethod.Get, "/api/saves"))).GetProperty("saves")
            .EnumerateArray(), save => save.Text("game") == "word-tiles");
        Assert.Equal(JsonValueKind.Null, wordSave.GetProperty("variant").ValueKind);
        Assert.Empty(await GroupedTables(viewer));
    }

    private static async Task<JsonElement[]> GroupedTables(User viewer)
    {
        var reply = await Json(viewer.Request(HttpMethod.Get, "/api/watch/directory", includeOrigin: false));
        Keys(reply, "groups");
        var groups = reply.GetProperty("groups").EnumerateArray().ToArray();
        Assert.All(groups, group => Keys(group, "game tables"));
        return groups;
    }

    private static async Task<JsonElement> OnlyDirectoryRow(User viewer) =>
        Assert.Single(Assert.Single(await GroupedTables(viewer)).GetProperty("tables").EnumerateArray());

    private static void AssertDirectoryRow(JsonElement row, string id, string host, string status, int occupied,
        int total, int bots, string? join, int? hands = null)
    {
        Keys(row, "tableId hostName status occupiedSeats totalSeats botSeats join" + (hands.HasValue ? " matchHands" : ""));
        Assert.Equal((id, host, status, occupied, total, bots, join),
            (row.Text("tableId"), row.Text("hostName"), row.Text("status"), row.GetProperty("occupiedSeats").GetInt32(),
                row.GetProperty("totalSeats").GetInt32(), row.GetProperty("botSeats").GetInt32(), row.Text("join")));
        if (hands.HasValue) Assert.Equal(hands.Value, row.GetProperty("matchHands").GetInt32());
    }
}
