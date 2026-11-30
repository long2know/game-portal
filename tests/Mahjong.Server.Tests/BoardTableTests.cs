using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using JadeCourt.Chess;
using JadeCourt.Games;
using Microsoft.Data.Sqlite;

namespace Mahjong.Server.Tests;

public sealed class BoardTableTests
{
    private const string Api = "/portal/api/board";

    [Fact]
    public async Task PrivateInviteAndRevisionCommitSurviveRestartWithoutReplacingOtherTables()
    {
        await using var server = PortalServer();
        await server.StartAsync();
        var catalog = await Catalog(new User(server));
        Assert.Equal(new[] { "checkers", "chess", "chinese-checkers", "go", "gomoku", "reversi", "xiangqi" },
            catalog.Select(g => g.Text("id")).Order(StringComparer.Ordinal));
        var reversi = Definition(catalog, "reversi");
        var host = await Guest(server, "Host");
        var peer = await Guest(server, "Friend");
        var stranger = await Guest(server, "Stranger");

        var waiting = await Create(host, reversi, 2);
        var id = waiting.Text("id");
        var invite = waiting.Text("invite");
        var table = Api + "/tables/" + id;
        Assert.Equal("waiting", waiting.Text("status"));
        Assert.Equal(0, Revision(waiting));
        Assert.Equal(JsonValueKind.Null, waiting.GetProperty("position").ValueKind);
        AssertNoMotion(waiting);
        Assert.Matches("^[a-f0-9]{32}$", invite);
        Assert.NotEqual(id, invite);
        Assert.Equal("Host", waiting.GetProperty("seats")[0].Text("name"));
        Assert.False(waiting.GetProperty("seats")[1].GetProperty("occupied").GetBoolean());

        await Error(await new User(server).Request(HttpMethod.Get, table), HttpStatusCode.Unauthorized, "not_authenticated");
        await Error(await stranger.Request(HttpMethod.Get, table), HttpStatusCode.NotFound, "room_not_found");
        await Error(await stranger.Request(HttpMethod.Post, table + "/moves", new { revision = 0, moveId = "guess" }),
            HttpStatusCode.NotFound, "room_not_found");
        await Error(await peer.Request(HttpMethod.Post, Api + "/join", new { invite = id }),
            HttpStatusCode.NotFound, "room_not_found");
        Assert.Null(await Resume(stranger, "reversi"));

        var request = new { invite };
        var joined = await Ok(await peer.Request(HttpMethod.Post, Api + "/join", request));
        Assert.Equal("playing", joined.Text("status"));
        Assert.Equal(1, Revision(joined));
        Assert.Equal(1, joined.GetProperty("seat").GetInt32());
        Assert.Equal("Friend", joined.GetProperty("seats")[1].Text("name"));
        Assert.Null(joined.Text("invite"));
        AssertNoMotion(joined);
        Assert.Equal(joined.GetRawText(), (await Ok(await peer.Request(HttpMethod.Post, Api + "/join", request))).GetRawText());
        await Error(await stranger.Request(HttpMethod.Post, Api + "/join", request), HttpStatusCode.NotFound, "room_not_found");
        Assert.Equal(id, await Resume(peer, "reversi"));

        var moves = Position(joined).GetProperty("moves").EnumerateArray().Take(2).Select(move => move.Text("id")).ToArray();
        Assert.Equal(2, moves.Length);
        await Error(await peer.Request(HttpMethod.Post, table + "/moves", new { revision = 1, moveId = moves[0] }),
            HttpStatusCode.BadRequest, "not_your_turn");
        await Error(await host.Request(HttpMethod.Post, table + "/moves", new { revision = 1, moveId = "illegal" }),
            HttpStatusCode.BadRequest, "illegal_move");
        Assert.Equal(Position(joined).GetRawText(), Position(await Ok(await host.Request(HttpMethod.Get, table))).GetRawText());

        var attempts = await Task.WhenAll(moves.Select(moveId =>
            host.Request(HttpMethod.Post, table + "/moves", new { revision = 1, moveId })));
        var success = Assert.Single(attempts, response => response.StatusCode == HttpStatusCode.OK);
        var committed = await Ok(success);
        await Error(Assert.Single(attempts, response => response != success), HttpStatusCode.Conflict, "stale_room");
        var winningMove = moves[Array.IndexOf(attempts, success)];
        Assert.Equal(winningMove, Position(committed).At("lastMove", "id").GetString());
        var step = Assert.Single(AssertTurnMotion(joined, committed));
        Assert.True(JsonElement.DeepEquals(LegalMove(joined, winningMove), step.GetProperty("move")));
        AssertNoMotion(await Ok(await peer.Request(HttpMethod.Post, Api + "/join", request)));
        Assert.Equal(new[] { "bot", "name", "occupied", "seat" },
            committed.GetProperty("seats")[0].EnumerateObject().Select(p => p.Name).Order(StringComparer.Ordinal));
        Assert.False(committed.TryGetProperty("checkpoint", out _));

        var newer = await Create(host, reversi, 2);
        Assert.NotEqual(id, newer.Text("id"));
        Assert.Equal(newer.Text("id"), await Resume(host, "reversi"));
        Assert.Equal(id, await Resume(peer, "reversi"));
        await Ok(await host.Request(HttpMethod.Patch, "/portal/api/profile", new { displayName = "Renamed Host" }));

        await server.StopAsync();
        server.SetClockOffset(90_000);
        await server.StartAsync();
        var recovered = await Ok(await host.Request(HttpMethod.Get, table));
        AssertNoMotion(recovered);
        Assert.Equal(Revision(committed), Revision(recovered));
        Assert.Equal(Position(committed).GetRawText(), Position(recovered).GetRawText());
        Assert.Equal("Renamed Host", recovered.GetProperty("seats")[0].Text("name"));
        Assert.Equal(id, await Resume(host, "reversi"));
        await Error(await host.Request(HttpMethod.Get, Api + "/tables/" + newer.Text("id")),
            HttpStatusCode.NotFound, "room_not_found");
        await Error(await host.Request(HttpMethod.Post, table + "/moves", new { revision = 1, moveId = moves[0] }),
            HttpStatusCode.Conflict, "stale_room");
    }

    [Fact]
    public async Task ReversiMoveReturnsBothFlipsInOrderWithoutReplayingThemOnRead()
    {
        await using var server = PortalServer();
        await server.StartAsync();
        var guest = await Guest(server, "Black");
        var before = await Create(guest, Definition(await Catalog(guest), "reversi"), 2, true);
        AssertNoMotion(before);

        var path = Api + "/tables/" + before.Text("id");
        const string moveId = "r2c3";
        var committed = await Ok(await guest.Request(HttpMethod.Post, path + "/moves",
            new { revision = Revision(before), moveId }));
        var steps = AssertTurnMotion(before, committed);
        Assert.Collection(steps,
            human =>
            {
                Assert.True(JsonElement.DeepEquals(LegalMove(before, moveId), human.GetProperty("move")));
                AssertDiscs(human, ("r2c3", 0), ("r3c3", 0));
            },
            bot =>
            {
                Assert.Equal("r2c2", bot.At("move", "id").GetString());
                Assert.True(JsonElement.DeepEquals(Position(committed).GetProperty("lastMove"), bot.GetProperty("move")));
                AssertDiscs(bot, ("r2c2", 1), ("r3c3", 1));
            });

        Assert.Equal(before.Text("id"), await Resume(guest, "reversi"));
        var read = await Ok(await guest.Request(HttpMethod.Get, path));
        AssertNoMotion(read);
        Assert.Equal(Revision(committed), Revision(read));
        Assert.True(JsonElement.DeepEquals(Position(committed), Position(read)));
    }

    [Theory]
    [InlineData("xiangqi", "standard", 10, 9, 44, "e4", "e5", "soldier")]
    [InlineData("gomoku", "freestyle", 15, 15, 225, null, "r7c7", "stone")]
    public async Task NewBoardBotTablesCommitBothPliesAndResumeAfterRestart(
        string game, string variant, int rows, int columns, int legalCount, string? from, string to, string piece)
    {
        await using var server = PortalServer();
        await server.StartAsync();
        var guest = await Guest(server, "Host");
        var definition = Definition(await Catalog(guest), game);
        Assert.Equal(2, Assert.Single(definition.GetProperty("playerCounts").EnumerateArray()).GetInt32());
        Assert.Equal(variant, Assert.Single(definition.GetProperty("variants").EnumerateArray()).Text("id"));

        var before = await Create(guest, definition, 2, bots: true);
        var opened = Position(before);
        Assert.Equal((game, variant, "playing"), (before.Text("game"), before.Text("variant"), before.Text("status")));
        Assert.Equal(0, before.GetProperty("seat").GetInt32());
        Assert.Equal(0, opened.GetProperty("turn").GetInt32());
        Assert.Equal((rows, columns), (opened.GetProperty("rows").GetInt32(), opened.GetProperty("columns").GetInt32()));
        Assert.Collection(before.GetProperty("seats").EnumerateArray(),
            human => Assert.False(human.GetProperty("bot").GetBoolean()),
            bot => Assert.True(bot.GetProperty("bot").GetBoolean()));
        var cells = Cells(before).ToDictionary(cell => cell.Text("id"), StringComparer.Ordinal);
        Assert.Equal(rows * columns, cells.Count);
        if (from is not null)
        {
            foreach (var (cellId, row, owner) in new[] { ("e1", rows - 1, 0), ("e10", 0, 1) })
            {
                var general = cells[cellId];
                Assert.Equal((row, 4, owner, "general"), (general.GetProperty("row").GetInt32(),
                    general.GetProperty("column").GetInt32(), general.GetProperty("owner").GetInt32(), general.Text("piece")));
            }
        }
        else
            Assert.All(cells.Values, cell => Assert.Equal(JsonValueKind.Null, cell.GetProperty("owner").ValueKind));

        var moves = opened.GetProperty("moves");
        Assert.Equal(legalCount, moves.GetArrayLength());
        var humanMove = Assert.Single(moves.EnumerateArray(), move => move.Text("from") == from && move.Text("to") == to);
        var revision = Revision(before);
        var id = before.Text("id");
        var path = Api + "/tables/" + id;
        await Error(await guest.Request(HttpMethod.Post, path + "/moves", new { revision, moveId = "pass" }),
            HttpStatusCode.BadRequest, "illegal_move");
        var moveId = humanMove.Text("id");
        var committed = await Ok(await guest.Request(HttpMethod.Post, path + "/moves", new { revision, moveId }));
        var result = Position(committed);
        Assert.Equal(0, result.GetProperty("turn").GetInt32());
        var botMove = result.GetProperty("lastMove");
        var engine = BoardGames.Find(game)!;
        var afterHuman = engine.Apply(engine.Start(variant, 2), moveId);
        Assert.Equal(engine.SelectBotMove(afterHuman), botMove.Text("id"));
        Assert.Collection(AssertTurnMotion(before, committed),
            human => AssertLanding(human, humanMove, 0, piece),
            bot => AssertLanding(bot, botMove, 1, botMove.Text("from") is string origin ? cells[origin].Text("piece") : piece));

        await AssertSaved();
        await server.StopAsync();
        await server.StartAsync();
        await AssertSaved();

        async Task AssertSaved()
        {
            Assert.Equal(id, await Resume(guest, game));
            var read = await Ok(await guest.Request(HttpMethod.Get, path));
            AssertNoMotion(read);
            Assert.Equal(Revision(committed), Revision(read));
            Assert.True(JsonElement.DeepEquals(result, Position(read)));
        }

        static void AssertLanding(JsonElement step, JsonElement move, int owner, string piece)
        {
            Assert.True(JsonElement.DeepEquals(move, step.GetProperty("move")));
            var landing = Assert.Single(step.GetProperty("changes").EnumerateArray(), cell => cell.Text("id") == move.Text("to"));
            Assert.Equal((owner, piece), (landing.GetProperty("owner").GetInt32(), landing.Text("piece")));
        }
    }

    [Fact]
    public async Task LeavingRevokesInvitesAndRacesMovesWithoutLosingTheCommittedBoard()
    {
        await using var server = PortalServer();
        await server.StartAsync();
        var host = await Guest(server, "Host");
        var peer = await Guest(server, "Peer");
        var stranger = await Guest(server, "Stranger");
        var reversi = Definition(await Catalog(host), "reversi");
        var waiting = await Create(host, reversi, 2);
        var waitingPath = Api + "/tables/" + waiting.Text("id");
        var exit = waitingPath + "/leave";
        await Error(await stranger.Request(HttpMethod.Post, exit, new { revision = 0 }),
            HttpStatusCode.NotFound, "room_not_found");
        await Error(await host.Request(HttpMethod.Post, exit, new { revision = 0 }, origin: "https://another.example"),
            HttpStatusCode.Forbidden, "forbidden");
        await Error(await host.Request(HttpMethod.Post, exit, new { revision = 0, seat = 1 }),
            HttpStatusCode.BadRequest, "invalid_request");
        var closed = await Ok(await host.Request(HttpMethod.Post, exit, new { revision = 0 }));
        AssertClosed(closed, 0, 1);
        Assert.Equal(JsonValueKind.Null, Position(closed).ValueKind);
        Assert.Null(await Resume(host, "reversi"));
        await Error(await peer.Request(HttpMethod.Post, Api + "/join", new { invite = waiting.Text("invite") }),
            HttpStatusCode.NotFound, "room_not_found");
        await Error(await host.Request(HttpMethod.Post, Api + "/join", new { invite = waiting.Text("invite") }),
            HttpStatusCode.NotFound, "room_not_found");

        var created = await Create(host, reversi, 2);
        var path = Api + "/tables/" + created.Text("id");
        var playing = await Ok(await peer.Request(HttpMethod.Post, Api + "/join", new { invite = created.Text("invite") }));
        var revision = Revision(playing);
        var moveId = Position(playing).GetProperty("moves")[0].Text("id");
        var attempts = await Task.WhenAll(
            host.Request(HttpMethod.Post, path + "/moves", new { revision, moveId }),
            peer.Request(HttpMethod.Post, path + "/leave", new { revision }));
        var committed = await Ok(Assert.Single(attempts, response => response.IsSuccessStatusCode));
        await Error(Assert.Single(attempts, response => !response.IsSuccessStatusCode), HttpStatusCode.Conflict, "stale_room");
        Assert.Equal(revision + 1, Revision(committed));
        closed = committed.Text("status") == "closed" ? committed : await Ok(await peer.Request(
            HttpMethod.Post, path + "/leave", new { revision = Revision(committed) }));
        AssertClosed(closed, 1, Revision(committed) + (committed.Text("status") == "closed" ? 0 : 1));
        Assert.True(JsonElement.DeepEquals(Position(committed).GetProperty("cells"), Position(closed).GetProperty("cells")));
        Assert.Equal(JsonValueKind.Null, Position(closed).GetProperty("turn").ValueKind);
        Assert.Empty(Position(closed).GetProperty("moves").EnumerateArray());
        var current = await Ok(await host.Request(HttpMethod.Get, path));
        AssertClosed(current, 1, Revision(closed));
        Assert.Equal(0, current.GetProperty("seat").GetInt32());
        Assert.Null(await Resume(peer, "reversi"));
        Assert.Null(await Resume(host, "reversi"));
        await Error(await host.Request(HttpMethod.Post, path + "/moves", new { revision = Revision(closed), moveId }),
            HttpStatusCode.BadRequest, "room_closed");
    }

    [Fact]
    public async Task ChessExitReplacesTheHostInPlaceAndOnlyTheLastHumanClosesTheTable()
    {
        await using var server = PortalServer();
        await server.StartAsync();
        var host = await Guest(server, "White");
        var peer = await Guest(server, "Black");
        var stranger = await Guest(server, "Observer");
        var definition = Definition(await Catalog(host), "chess");
        var older = await Create(host, definition, 2, bots: true);
        var waiting = await Create(host, definition, 2);
        var id = waiting.Text("id");
        var path = Api + "/tables/" + id;
        var invite = new { invite = waiting.Text("invite") };
        var played = await Ok(peer.Request(HttpMethod.Post, Api + "/join", invite));
        Assert.Equal(0, played.GetProperty("hostSeat").GetInt32());
        var chess = new ChessGame();
        var checkpoint = chess.Start("standard", 2);
        foreach (var (actor, moveId) in new[] { (host, "e2e4"), (peer, "e7e5") })
        {
            played = await Ok(actor.Request(HttpMethod.Post, path + "/moves", new { revision = Revision(played), moveId }));
            checkpoint = chess.Apply(checkpoint, moveId);
        }

        var revision = Revision(played);
        Assert.Equal(0, Position(played).GetProperty("turn").GetInt32());
        var exitPath = path + "/exit";
        await Error(await new User(server).Request(HttpMethod.Post, exitPath, new { revision }),
            HttpStatusCode.Unauthorized, "not_authenticated");
        await Error(await host.Request(HttpMethod.Post, exitPath, new { revision }, origin: "https://another.example"),
            HttpStatusCode.Forbidden, "forbidden");
        await Error(await host.Request(HttpMethod.Post, exitPath, new { revision, seat = 1 }),
            HttpStatusCode.BadRequest, "invalid_request");
        await Error(await host.Request(HttpMethod.Post, exitPath, new { revision = revision - 1 }),
            HttpStatusCode.Conflict, "stale_room");
        await Error(await stranger.Request(HttpMethod.Post, exitPath, new { revision }),
            HttpStatusCode.NotFound, "room_not_found");
        Assert.Equal(id, await Resume(host, "chess"));
        AssertExit(await Ok(host.Request(HttpMethod.Post, exitPath, new { revision })), revision + 1);
        await Error(await host.Request(HttpMethod.Get, path), HttpStatusCode.NotFound, "room_not_found");
        await Error(await host.Request(HttpMethod.Post, exitPath, new { revision = revision + 1 }),
            HttpStatusCode.NotFound, "room_not_found");
        await Error(await host.Request(HttpMethod.Post, Api + "/join", invite), HttpStatusCode.NotFound, "room_not_found");
        Assert.Equal(older.Text("id"), await Resume(host, "chess"));
        Assert.True(JsonElement.DeepEquals(older, await Ok(host.Request(HttpMethod.Get, Api + "/tables/" + older.Text("id")))));
        var hostSaves = (await Ok(host.Request(HttpMethod.Get, "/portal/api/saves"))).GetProperty("saves").EnumerateArray();
        Assert.Equal(older.Text("id"), Assert.Single(hostSaves).Text("tableId"));

        await server.StopAsync();
        await server.StartAsync();
        var continued = await Ok(peer.Request(HttpMethod.Get, path));
        Assert.Equal(id, continued.Text("id"));
        Assert.Equal(revision + 1, Revision(continued));
        Assert.Equal(1, continued.GetProperty("seat").GetInt32());
        Assert.Equal(1, continued.GetProperty("hostSeat").GetInt32());
        Assert.Equal("Black", continued.GetProperty("seats")[1].Text("name"));
        Assert.False(continued.GetProperty("seats")[1].GetProperty("bot").GetBoolean());
        Assert.True(continued.GetProperty("seats")[0].GetProperty("bot").GetBoolean());
        Assert.True(continued.GetProperty("seats")[0].GetProperty("occupied").GetBoolean());
        Assert.NotEqual("White", continued.GetProperty("seats")[0].Text("name"));
        Assert.Equal("standard", continued.Text("botDifficulty"));
        Assert.Null(continued.Text("invite"));
        Assert.False(continued.TryGetProperty("result", out _));
        AssertNoMotion(continued);
        var peerSave = Assert.Single((await Ok(peer.Request(HttpMethod.Get, "/portal/api/saves")))
            .GetProperty("saves").EnumerateArray());
        Assert.Equal(id, peerSave.Text("tableId"));
        Assert.False(peerSave.GetProperty("canStartFresh").GetBoolean());

        checkpoint = chess.Apply(checkpoint, chess.SelectBotMove(checkpoint));
        AssertPosition(continued, chess.View(checkpoint));
        var blackMove = Position(continued).GetProperty("moves")[0].Text("id")!;
        await Error(await host.Request(HttpMethod.Post, path + "/moves", new { revision = Revision(continued), moveId = blackMove }),
            HttpStatusCode.NotFound, "room_not_found");
        var moved = await Ok(peer.Request(HttpMethod.Post, path + "/moves", new { revision = Revision(continued), moveId = blackMove }));
        var steps = AssertTurnMotion(continued, moved);
        Assert.Equal(2, steps.Length);
        Assert.Equal(blackMove, steps[0].At("move", "id").GetString());
        checkpoint = chess.Apply(checkpoint, blackMove);
        var botMove = chess.SelectBotMove(checkpoint);
        Assert.Equal(botMove, steps[1].At("move", "id").GetString());
        checkpoint = chess.Apply(checkpoint, botMove);
        AssertPosition(moved, chess.View(checkpoint));

        AssertExit(await Ok(peer.Request(HttpMethod.Post, exitPath, new { revision = Revision(moved) })), Revision(moved) + 1);
        await Error(await peer.Request(HttpMethod.Get, path), HttpStatusCode.NotFound, "room_not_found");
        Assert.Null(await Resume(peer, "chess"));
        Assert.Empty((await Ok(peer.Request(HttpMethod.Get, "/portal/api/saves"))).GetProperty("saves").EnumerateArray());

        await server.StopAsync();
        await using var db = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = Path.Combine(server.DataDirectory, "mahjong.db"), Mode = SqliteOpenMode.ReadOnly, Pooling = false
        }.ToString());
        await db.OpenAsync();
        using var command = db.CreateCommand();
        command.CommandText = """
            SELECT EndReason, EndedBySeat, InviteCode, Checkpoint, Revision,
                (SELECT COUNT(*) FROM BoardMemberships WHERE TableId = $id)
            FROM BoardTables WHERE Id = $id
            """;
        command.Parameters.AddWithValue("$id", id!);
        using var row = await command.ExecuteReaderAsync();
        Assert.True(await row.ReadAsync());
        Assert.Equal("left", row.GetString(0));
        Assert.Equal(1, row.GetInt32(1));
        Assert.True(row.IsDBNull(2));
        Assert.Equal(checkpoint, row.GetString(3));
        Assert.Empty(chess.View(row.GetString(3)).Winners);
        Assert.Equal(Revision(moved) + 1, row.GetInt64(4));
        Assert.Equal(0L, row.GetInt64(5));
    }

    [Fact]
    public async Task WaitingExitReopensTheLowestSeatAndKeepsTheSuccessorHostAfterLaterJoins()
    {
        await using var server = PortalServer();
        await server.StartAsync();
        var host = await Guest(server, "Host");
        var successor = await Guest(server, "Successor");
        var newcomer = await Guest(server, "Newcomer");
        var final = await Guest(server, "Last");
        var definition = Definition(await Catalog(host), "chinese-checkers");
        var waiting = await Create(host, definition, 3);
        var id = waiting.Text("id");
        var path = Api + "/tables/" + id;
        var link = new { invite = waiting.Text("invite") };
        var joined = await Ok(successor.Request(HttpMethod.Post, Api + "/join", link));
        Assert.Equal(0, joined.GetProperty("hostSeat").GetInt32());

        // A lower-numbered replacement joining while the wall clock is behind must not become host.
        await server.StopAsync();
        server.SetClockOffset(-60);
        await server.StartAsync();
        AssertExit(await Ok(host.Request(HttpMethod.Post, path + "/exit", new { revision = Revision(joined) })), Revision(joined) + 1);
        await Error(await host.Request(HttpMethod.Get, path), HttpStatusCode.NotFound, "room_not_found");
        var hole = await Ok(successor.Request(HttpMethod.Get, path));
        Assert.Equal("waiting", hole.Text("status"));
        Assert.Equal(link.invite, hole.Text("invite"));
        Assert.Equal(1, hole.GetProperty("hostSeat").GetInt32());
        Assert.Equal(JsonValueKind.Null, Position(hole).ValueKind);
        Assert.False(hole.GetProperty("seats")[0].GetProperty("occupied").GetBoolean());
        Assert.False(hole.GetProperty("seats")[0].GetProperty("bot").GetBoolean());
        var replacement = await Ok(newcomer.Request(HttpMethod.Post, Api + "/join", link));
        Assert.Equal(0, replacement.GetProperty("seat").GetInt32());
        Assert.Equal(1, replacement.GetProperty("hostSeat").GetInt32());
        Assert.Equal(Revision(hole) + 1, Revision(replacement));
        Assert.Equal("waiting", replacement.Text("status"));
        var live = await Ok(final.Request(HttpMethod.Post, Api + "/join", link));
        Assert.Equal("playing", live.Text("status"));
        Assert.Equal(2, live.GetProperty("seat").GetInt32());
        Assert.Equal(1, live.GetProperty("hostSeat").GetInt32());
        Assert.Equal(0, Position(live).GetProperty("turn").GetInt32());

        for (var index = 1; index < 32; index++)
            await Create(successor, definition, 3);
        await Error(await successor.Request(HttpMethod.Post, Api + "/tables",
            new { game = "chinese-checkers", variant = "standard", players = 3, bots = false }),
            HttpStatusCode.TooManyRequests, "table_limit");

        AssertExit(await Ok(successor.Request(HttpMethod.Post, path + "/exit", new { revision = Revision(live) })), Revision(live) + 1);
        var afterExit = await Ok(newcomer.Request(HttpMethod.Get, path));
        Assert.Equal(0, afterExit.GetProperty("hostSeat").GetInt32());
        Assert.True(afterExit.GetProperty("seats")[1].GetProperty("bot").GetBoolean());
        Assert.True(JsonElement.DeepEquals(Position(live), Position(afterExit)));
        var moveId = Position(afterExit).GetProperty("moves")[0].Text("id");
        var afterReply = await Ok(newcomer.Request(HttpMethod.Post, path + "/moves", new { revision = Revision(afterExit), moveId }));
        Assert.Equal(2, AssertTurnMotion(afterExit, afterReply).Length);
        Assert.Equal(2, Position(afterReply).GetProperty("turn").GetInt32());
    }

    [Fact]
    public async Task HostChoiceSurvivesRestartAndRejoinAndCanBeReplacedDuringPlay()
    {
        await using var server = PortalServer();
        await server.StartAsync();
        var host = await Guest(server, "Host");
        var oldest = await Guest(server, "Automatic successor");
        var former = await Guest(server, "Former candidate");
        var chosen = await Guest(server, "Chosen successor");
        var last = await Guest(server, "Last");
        var definition = Definition(await Catalog(host), "chinese-checkers");
        var waiting = await Create(host, definition, 4);
        var path = Api + "/tables/" + waiting.Text("id");
        var link = new { invite = waiting.Text("invite") };
        Assert.False(waiting.TryGetProperty("defaultNextHostSeat", out _));
        await Join(oldest);
        var formerJoined = await Join(former);
        AssertExit(await Ok(former.Request(HttpMethod.Post, path + "/exit", new { revision = Revision(formerJoined) })),
            Revision(formerJoined) + 1);
        var chosenJoined = await Join(chosen);
        Assert.Equal(2, Seat(chosenJoined));
        Assert.False(chosenJoined.TryGetProperty("defaultNextHostSeat", out _));
        var before = await ReadTable(host);
        var revision = Revision(before);
        Assert.Equal(1, before.GetProperty("defaultNextHostSeat").GetInt32());

        await Error(await host.Request(HttpMethod.Post, path + "/exit", new { revision = Revision(formerJoined), nextHostSeat = 2 }),
            HttpStatusCode.Conflict, "stale_room");
        foreach (var target in new object?[] { null, "2", 1.5, -1, 4, 0, 3 })
            await Error(await host.Request(HttpMethod.Post, path + "/exit", new { revision, nextHostSeat = target }),
                HttpStatusCode.BadRequest, "invalid_request");
        await Error(await oldest.Request(HttpMethod.Post, path + "/exit", new { revision, nextHostSeat = 2 }),
            HttpStatusCode.Forbidden, "forbidden");
        foreach (var legacy in new[] { "leave", "resign" })
            await Error(await host.Request(HttpMethod.Post, path + "/" + legacy, new { revision, nextHostSeat = 2 }),
                HttpStatusCode.BadRequest, "invalid_request");
        Assert.True(JsonElement.DeepEquals(before, await ReadTable(host)));

        await Choose(host, revision, 2);
        await Error(await host.Request(HttpMethod.Get, path), HttpStatusCode.NotFound, "room_not_found");
        Assert.Null(await Resume(host, "chinese-checkers"));
        var promoted = await ReadTable(chosen);
        Assert.Equal(revision + 1, Revision(promoted));
        Assert.Equal(2, HostSeat(promoted));
        Assert.Equal(1, promoted.GetProperty("defaultNextHostSeat").GetInt32());
        Assert.Equal(link.invite, promoted.Text("invite"));
        Assert.Equal("waiting", promoted.Text("status"));
        Assert.False(promoted.GetProperty("seats")[0].GetProperty("occupied").GetBoolean());
        Assert.True(JsonElement.DeepEquals(before.GetProperty("seats")[1], promoted.GetProperty("seats")[1]));
        Assert.True(JsonElement.DeepEquals(before.GetProperty("seats")[2], promoted.GetProperty("seats")[2]));

        await server.StopAsync();
        server.SetClockOffset(-60);
        await server.StartAsync();
        Assert.True(JsonElement.DeepEquals(promoted, await ReadTable(chosen)));
        var returned = await Join(host);
        Assert.Equal(0, Seat(returned));
        Assert.Equal(2, HostSeat(returned));
        Assert.False(returned.TryGetProperty("defaultNextHostSeat", out _));
        var live = await Join(last);
        Assert.Equal("playing", live.Text("status"));
        Assert.Equal(2, HostSeat(live));
        var moveId = Position(live).GetProperty("moves")[0].Text("id");
        var moved = await Ok(host.Request(HttpMethod.Post, path + "/moves", new { revision = Revision(live), moveId }));
        Assert.Equal(1, Position(moved).GetProperty("turn").GetInt32());

        for (var index = 0; index < 31; index++)
            await Create(chosen, definition, 4);
        await Error(await chosen.Request(HttpMethod.Post, Api + "/tables",
            new { game = "chinese-checkers", variant = "standard", players = 4, bots = false }),
            HttpStatusCode.TooManyRequests, "table_limit");

        AssertExit(await Ok(last.Request(HttpMethod.Post, path + "/exit", new { revision = Revision(moved) })),
            Revision(moved) + 1);
        var afterNonhost = await ReadTable(chosen);
        Assert.Equal(2, HostSeat(afterNonhost));
        Assert.Equal(1, afterNonhost.GetProperty("defaultNextHostSeat").GetInt32());
        Assert.True(JsonElement.DeepEquals(Position(moved), Position(afterNonhost)));
        await Error(await chosen.Request(HttpMethod.Post, path + "/exit", new { revision = Revision(afterNonhost), nextHostSeat = 3 }),
            HttpStatusCode.BadRequest, "invalid_request");
        Assert.True(JsonElement.DeepEquals(afterNonhost, await ReadTable(chosen)));

        await Choose(chosen, Revision(afterNonhost), 0);
        var next = await ReadTable(host);
        Assert.Equal(0, HostSeat(next));
        Assert.Equal(1, next.GetProperty("defaultNextHostSeat").GetInt32());
        Assert.True(next.GetProperty("seats")[2].GetProperty("bot").GetBoolean());
        Assert.True(JsonElement.DeepEquals(Position(moved), Position(next)));
        await Error(await chosen.Request(HttpMethod.Get, path), HttpStatusCode.NotFound, "room_not_found");
        AssertExit(await Ok(host.Request(HttpMethod.Post, path + "/exit", new { revision = Revision(next) })), Revision(next) + 1);
        var automatic = await ReadTable(oldest);
        Assert.Equal(1, HostSeat(automatic));
        Assert.False(automatic.TryGetProperty("defaultNextHostSeat", out _));
        Assert.True(JsonElement.DeepEquals(Position(moved), Position(automatic)));

        Task<JsonElement> Join(User user) => Ok(user.Request(HttpMethod.Post, Api + "/join", link));
        Task<JsonElement> ReadTable(User user) => Ok(user.Request(HttpMethod.Get, path));
        async Task Choose(User user, long displayedRevision, int nextHostSeat) =>
            AssertExit(await Ok(user.Request(HttpMethod.Post, path + "/exit", new { revision = displayedRevision, nextHostSeat })),
                displayedRevision + 1);
        static int Seat(JsonElement table) => table.GetProperty("seat").GetInt32();
        static int HostSeat(JsonElement table) => table.GetProperty("hostSeat").GetInt32();
    }

    [Fact]
    public async Task ChessResignationOutOfTurnPreservesFinalPositionAndCannotBeReplayedOrReopened()
    {
        await using var server = PortalServer();
        await server.StartAsync();
        var white = await Guest(server, "White");
        var black = await Guest(server, "Black");
        var stranger = await Guest(server, "Observer");
        var waiting = await Create(white, Definition(await Catalog(white), "chess"), 2);
        var path = Api + "/tables/" + waiting.Text("id");
        await Error(await white.Request(HttpMethod.Post, path + "/resign", new { revision = 0 }),
            HttpStatusCode.BadRequest, "room_not_started");
        var live = await Ok(await black.Request(HttpMethod.Post, Api + "/join", new { invite = waiting.Text("invite") }));
        await Error(await black.Request(HttpMethod.Post, path + "/leave", new { revision = Revision(live) }),
            HttpStatusCode.BadRequest, "resign_required");
        await Error(await stranger.Request(HttpMethod.Post, path + "/resign", new { revision = Revision(live) }),
            HttpStatusCode.NotFound, "room_not_found");
        var moved = await Ok(await white.Request(HttpMethod.Post, path + "/moves",
            new { revision = Revision(live), moveId = "e2e4" }));
        Assert.Equal(1, Position(moved).GetProperty("turn").GetInt32());
        await Error(await white.Request(HttpMethod.Post, path + "/resign", new { revision = Revision(live) }),
            HttpStatusCode.Conflict, "stale_room");
        var resigned = await Ok(await white.Request(HttpMethod.Post, path + "/resign", new { revision = Revision(moved) }));
        Assert.Equal("finished", resigned.Text("status"));
        Assert.Equal(Revision(moved) + 1, Revision(resigned));
        Assert.Equal("resignation", resigned.At("result", "cause").GetString());
        Assert.Equal(0, resigned.At("result", "loserSeat").GetInt32());
        Assert.Equal(1, resigned.At("result", "winnerSeat").GetInt32());
        Assert.Equal(1, Assert.Single(Position(resigned).GetProperty("winners").EnumerateArray()).GetInt32());
        Assert.True(JsonElement.DeepEquals(Position(moved).GetProperty("cells"), Position(resigned).GetProperty("cells")));
        Assert.Null(resigned.Text("invite"));
        Assert.Equal(JsonValueKind.Null, Position(resigned).GetProperty("turn").ValueKind);
        Assert.Empty(Position(resigned).GetProperty("moves").EnumerateArray());
        AssertNoMotion(resigned);
        Assert.False(resigned.TryGetProperty("checkpoint", out _));
        Assert.Null(await Resume(white, "chess"));
        Assert.Null(await Resume(black, "chess"));
        await Error(await black.Request(HttpMethod.Post, Api + "/join", new { invite = waiting.Text("invite") }),
            HttpStatusCode.NotFound, "room_not_found");

        await server.StopAsync();
        await server.StartAsync();
        var recovered = await Ok(await black.Request(HttpMethod.Get, path));
        AssertNoMotion(recovered);
        Assert.True(JsonElement.DeepEquals(resigned.GetProperty("result"), recovered.GetProperty("result")));
        Assert.True(JsonElement.DeepEquals(Position(resigned), Position(recovered)));
        foreach (var operation in new[] { "leave", "resign", "moves" })
        {
            object body = operation == "moves" ? new { revision = Revision(recovered), moveId = "e7e5" }
                : new { revision = Revision(recovered) };
            await Error(await black.Request(HttpMethod.Post, path + "/" + operation, body),
                HttpStatusCode.BadRequest, "game_finished");
        }
    }

    [Fact]
    public async Task LeavingCannotReplaceAnEngineResult()
    {
        await using var server = PortalServer();
        await server.StartAsync();
        var black = await Guest(server, "Black");
        var peer = await Guest(server, "White");
        var waiting = await Create(black, Definition(await Catalog(black), "go"), 2);
        var path = Api + "/tables/" + waiting.Text("id");
        var played = await Ok(await peer.Request(HttpMethod.Post, Api + "/join", new { invite = waiting.Text("invite") }));
        played = await Ok(await black.Request(HttpMethod.Post, path + "/moves", new { revision = Revision(played), moveId = "pass" }));
        played = await Ok(await peer.Request(HttpMethod.Post, path + "/moves", new { revision = Revision(played), moveId = "pass" }));
        Assert.Equal("finished", played.Text("status"));
        await Error(await black.Request(HttpMethod.Post, path + "/leave", new { revision = Revision(played) }),
            HttpStatusCode.BadRequest, "game_finished");
        await Error(await black.Request(HttpMethod.Post, path + "/exit", new { revision = Revision(played) }),
            HttpStatusCode.BadRequest, "game_finished");
        Assert.False((await Ok(black.Request(HttpMethod.Get, path))).TryGetProperty("defaultNextHostSeat", out _));
        var read = await Ok(await peer.Request(HttpMethod.Get, path));
        Assert.Equal(Revision(played), Revision(read));
        Assert.True(JsonElement.DeepEquals(Position(played), Position(read)));
        Assert.False(read.TryGetProperty("endReason", out _));
    }

    [Fact]
    public async Task GoPassIsAnAcceptedPlyWithNoChangedCells()
    {
        await using var server = PortalServer();
        await server.StartAsync();
        var guest = await Guest(server, "Black");
        var before = await Create(guest, Definition(await Catalog(guest), "go"), 2, true);
        var path = Api + "/tables/" + before.Text("id");
        var committed = await Ok(await guest.Request(HttpMethod.Post, path + "/moves",
            new { revision = Revision(before), moveId = "pass" }));

        Assert.Collection(AssertTurnMotion(before, committed),
            pass =>
            {
                Assert.True(JsonElement.DeepEquals(LegalMove(before, "pass"), pass.GetProperty("move")));
                Assert.Empty(pass.GetProperty("changes").EnumerateArray());
            },
            bot =>
            {
                var placed = Assert.Single(bot.GetProperty("changes").EnumerateArray());
                Assert.Equal(bot.At("move", "to").GetString(), placed.Text("id"));
                Assert.Equal(1, placed.GetProperty("owner").GetInt32());
            });
    }

    [Fact]
    public async Task ChessBotCommitsAReplyWhileMalformedRequestsDoNotCreateTables()
    {
        await using var server = PortalServer()
            .WithSetting("Portal__StockfishPath", Path.Combine(AppContext.BaseDirectory, "absent-stockfish"));
        await server.StartAsync();
        var guest = await Guest(server, "White");
        const string start = """{"game":"chess","variant":"standard","players":2,"bots":true}""";
        using var oversized = new ChunkedJson(start + new string(' ', 4096));
        await Error(await guest.Request(HttpMethod.Post, Api + "/tables", oversized), HttpStatusCode.BadRequest, "invalid_request");
        await Error(await guest.Request(HttpMethod.Post, Api + "/tables", new
        {
            game = "chess", variant = "standard", players = 6, bots = true
        }), HttpStatusCode.BadRequest, "invalid_request");
        using var duplicate = new StringContent(start.Insert(start.Length - 1, ",\"bots\":false"), Encoding.UTF8, "application/json");
        await Error(await guest.Request(HttpMethod.Post, Api + "/tables", duplicate), HttpStatusCode.BadRequest, "invalid_request");
        Assert.Null(await Resume(guest, "chess"));

        var chess = Definition(await Catalog(guest), "chess");
        var solo = await Create(guest, chess, 2, true);
        Assert.Equal("playing", solo.Text("status"));
        Assert.Null(solo.Text("invite"));
        Assert.True(solo.GetProperty("seats")[1].GetProperty("bot").GetBoolean());
        Assert.True(solo.GetProperty("seats")[1].GetProperty("occupied").GetBoolean());
        Assert.Contains(Position(solo).GetProperty("moves").EnumerateArray(), move => move.Text("id") == "e2e4");

        var path = Api + "/tables/" + solo.Text("id");
        var played = await Ok(await guest.Request(HttpMethod.Post, path + "/moves", new { revision = 0, moveId = "e2e4" }));
        var position = Position(played);
        Assert.Equal(0, position.GetProperty("turn").GetInt32());
        var botMove = position.GetProperty("lastMove");
        Assert.NotEqual("e2e4", botMove.Text("id"));
        Assert.Collection(AssertTurnMotion(solo, played),
            human => Assert.True(JsonElement.DeepEquals(LegalMove(solo, "e2e4"), human.GetProperty("move"))),
            bot => Assert.True(JsonElement.DeepEquals(botMove, bot.GetProperty("move"))));
        var pieces = position.GetProperty("cells").EnumerateArray().ToArray();
        Assert.Equal(0, Assert.Single(pieces, cell => cell.Text("id") == "e4").GetProperty("owner").GetInt32());
        Assert.Equal(1, Assert.Single(pieces, cell => cell.Text("id") == botMove.Text("to")).GetProperty("owner").GetInt32());
        Assert.Equal(position.GetRawText(), Position(await Ok(await guest.Request(HttpMethod.Get, path))).GetRawText());
    }

    [Fact]
    public async Task ChessBotPresetSurvivesRestartAndIsUsedForTheCommittedBotMove()
    {
        await using var server = PortalServer();
        await server.StartAsync();
        var catalogWithoutEngine = await Ok(await new User(server).Request(HttpMethod.Get, Api + "/games?game=chess"));
        Assert.Empty(catalogWithoutEngine.GetProperty("chessBotLevels").EnumerateArray());
        var guest = await Guest(server, "White");
        var catalog = await Catalog(guest);
        foreach (var (game, bots, difficulty) in new (string, bool, object?)[]
        {
            ("chess", true, null), ("chess", true, 2), ("chess", true, "Hard"), ("chess", true, "expert"),
            ("chess", false, "standard"), ("reversi", true, "easy")
        })
            await Error(await guest.Request(HttpMethod.Post, Api + "/tables", new
            {
                game, variant = Definition(catalog, game).GetProperty("variants")[0].Text("id"),
                players = 2, bots, botDifficulty = difficulty
            }), HttpStatusCode.BadRequest, "invalid_request");
        Assert.Null(await Resume(guest, "chess"));
        Assert.Null(await Resume(guest, "reversi"));

        var chess = Definition(catalog, "chess");
        foreach (var table in new[] { await Create(guest, chess, 2), await Create(guest, Definition(catalog, "reversi"), 2, true) })
            Assert.False(table.TryGetProperty("botDifficulty", out _));
        var created = new Dictionary<string, JsonElement>
        {
            ["standard"] = await Create(guest, chess, 2, true)
        };
        foreach (var preset in new[] { "easy", "hard" })
            created[preset] = await Ok(await guest.Request(HttpMethod.Post, Api + "/tables",
                new { game = "chess", variant = "standard", players = 2, bots = true, botDifficulty = preset }));
        foreach (var (preset, table) in created)
            Assert.Equal(preset, table.Text("botDifficulty"));

        await server.StopAsync();
        await server.StartAsync();
        var fallback = new ChessGame();
        var beforeBot = fallback.Apply(fallback.Start("standard", 2), "e2e4");
        Assert.NotEqual(fallback.SelectBotMove(beforeBot, "easy"), fallback.SelectBotMove(beforeBot, "standard"));
        foreach (var (preset, table) in created)
        {
            var path = Api + "/tables/" + table.Text("id");
            var read = await Ok(await guest.Request(HttpMethod.Get, path));
            Assert.Equal(preset, read.Text("botDifficulty"));
            var committed = await Ok(await guest.Request(HttpMethod.Post, path + "/moves",
                new { revision = Revision(read), moveId = "e2e4" }));
            Assert.Equal(preset, committed.Text("botDifficulty"));
            var reply = AssertTurnMotion(read, committed)[1];
            Assert.Equal(fallback.SelectBotMove(beforeBot, preset), reply.At("move", "id").GetString());
        }
    }

    [LinuxUciTheory]
    [InlineData("/portal", 1320, 3190, false)]
    [InlineData("/game-portal", 1401, 1999, true)]
    public async Task ChessCatalogOffersOnlyAdvertisedEloTargetsWithoutOpeningAGuest(
        string mount, int minimum, int maximum, bool standardOnly)
    {
        await using var server = new Kestrel().WithSetting("BASE_URL", mount).WithSetting("Portal__Enabled", "true");
        server.WithSetting("GamePortal__DataDirectory", server.DataDirectory);
        Directory.CreateDirectory(server.DataDirectory);
        var engine = Path.Combine(server.DataDirectory, "catalog-uci.sh");
        await File.WriteAllTextAsync(engine, $$"""
            #!/bin/sh
            printf '%s\n' "$$" >> "$0.probes"
            IFS= read -r line && [ "$line" = uci ] || exit 1
            printf 'option name UCI_LimitStrength type check default false\n'
            printf 'option name UCI_Elo type spin default 1650 min {{minimum}} max {{maximum}}\nuciok\n'
            IFS= read -r line && [ "$line" = quit ]
            """);
        if (OperatingSystem.IsLinux())
            File.SetUnixFileMode(engine, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        server.WithSetting("Portal__StockfishPath", engine);
        await server.StartAsync();

        var anonymous = new User(server, mount);
        const string catalogPath = "/api/board/games";
        var regular = await Ok(await anonymous.Request(HttpMethod.Get, catalogPath));
        Assert.False(regular.TryGetProperty("chessBotLevels", out _));
        Assert.False(File.Exists(engine + ".probes"));

        var chessResponse = await anonymous.Request(HttpMethod.Get, catalogPath + "?game=chess");
        Assert.False(chessResponse.Headers.Contains("Set-Cookie"));
        var chess = await Ok(chessResponse);
        Assert.True(JsonElement.DeepEquals(regular.GetProperty("games"), chess.GetProperty("games")));
        var expected = new[] { ("easy", 1_320, 1_499, 1_400), ("standard", 1_500, 1_799, 1_650), ("hard", 1_800, 2_200, 2_000) };
        var levels = chess.GetProperty("chessBotLevels").EnumerateArray();
        Assert.Equal(standardOnly ? expected.Skip(1).Take(1) : expected,
            levels.Select(level => (level.Text("id"), level.GetProperty("minElo").GetInt32(),
                level.GetProperty("maxElo").GetInt32(), level.GetProperty("targetElo").GetInt32())));

        var repeated = await Ok(await anonymous.Request(HttpMethod.Get, catalogPath + "?game=chess"));
        Assert.True(JsonElement.DeepEquals(chess, repeated));
        Assert.Single(await File.ReadAllLinesAsync(engine + ".probes"));
    }

    private sealed class LinuxUciTheoryAttribute : TheoryAttribute
    {
        public LinuxUciTheoryAttribute()
        {
            if (!OperatingSystem.IsLinux())
                Skip = "Uses a Linux UCI executable fixture.";
        }
    }

    [Fact]
    public async Task SixSeatsCanPollAtBrowserCadenceWithoutSharingTheProxyAddressQuota()
    {
        await using var server = PortalServer();
        await server.StartAsync();
        var guests = await Task.WhenAll(Enumerable.Range(0, 6).Select(i => Guest(server, $"Guest {i}")));
        var definition = Definition(await Catalog(guests[0]), "chinese-checkers");
        var created = await Create(guests[0], definition, 6);
        var invite = created.Text("invite");
        var joins = await Task.WhenAll(guests.Skip(1).Select(guest => Ok(guest.Request(HttpMethod.Post, Api + "/join", new { invite }))));
        Assert.Equal(Enumerable.Range(1, 5), joins.Select(t => t.GetProperty("seat").GetInt32()).Order());
        Assert.Single(joins, t => t.Text("status") == "playing");

        var path = Api + "/tables/" + created.Text("id");
        await Task.WhenAll(guests.Select(async (guest, index) =>
        {
            for (var poll = 0; poll < 30; poll++)
            {
                var table = await Ok(await guest.Request(HttpMethod.Get, path));
                Assert.Equal("playing", table.Text("status"));
                Assert.Equal(5, Revision(table));
                Assert.Equal($"Guest {index}", table.GetProperty("seats")[table.GetProperty("seat").GetInt32()].Text("name"));
            }
        }));
    }

    internal static Kestrel PortalServer() => new Kestrel().WithSetting("BASE_URL", "/portal")
        .WithSetting("Portal__Enabled", "true");

    internal static async Task<User> Guest(Kestrel server, string name)
    {
        var guest = new User(server);
        var profile = await Ok(await guest.Request(HttpMethod.Post, "/portal/api/guest", new { displayName = name }));
        Assert.Equal(name, profile.Text("displayName"));
        return guest;
    }

    private static async Task<JsonElement[]> Catalog(User guest) =>
        (await Ok(await guest.Request(HttpMethod.Get, Api + "/games"))).GetProperty("games").EnumerateArray().ToArray();

    private static JsonElement Definition(JsonElement[] games, string id) => Assert.Single(games, game => game.Text("id") == id);

    private static Task<JsonElement> Create(User guest, JsonElement definition, int players, bool bots = false) =>
        Ok(guest.Request(HttpMethod.Post, Api + "/tables", new
        {
            game = definition.Text("id"), variant = definition.GetProperty("variants")[0].Text("id"), players, bots
        }));

    private static async Task<string?> Resume(User guest, string game)
    {
        var response = await Ok(await guest.Request(HttpMethod.Get, Api + "/resume?game=" + game));
        AssertNoMotion(response);
        return response.Text("tableId");
    }

    private static JsonElement Position(JsonElement table) => table.GetProperty("position");
    private static long Revision(JsonElement table) => table.GetProperty("revision").GetInt64();
    private static JsonElement.ArrayEnumerator Cells(JsonElement table) => Position(table).GetProperty("cells").EnumerateArray();
    private static JsonElement LegalMove(JsonElement table, string id) =>
        Assert.Single(Position(table).GetProperty("moves").EnumerateArray(), move => move.Text("id") == id);

    private static void AssertNoMotion(JsonElement response) =>
        Assert.DoesNotContain("turnMotion", response.EnumerateObject().Select(property => property.Name));

    private static void AssertExit(JsonElement response, long revision)
    {
        Assert.Equal("revision", Assert.Single(response.EnumerateObject()).Name);
        Assert.Equal(revision, Revision(response));
    }

    private static void AssertPosition(JsonElement table, GamePosition expected)
    {
        Assert.Equal(expected.Status, table.Text("status"));
        Assert.Equal(expected.Turn, Position(table).GetProperty("turn").GetInt32());
        Assert.Equal(expected.LastMove?.Id, Position(table).At("lastMove", "id").GetString());
        Assert.Equal<(string, int?, string?)>(expected.Cells.Select(cell => (cell.Id, cell.Owner, cell.Piece)),
            Cells(table).Select(cell => (cell.Text("id"), cell.GetProperty("owner") is { ValueKind: JsonValueKind.Number } owner
                ? (int?)owner.GetInt32() : null, cell.GetProperty("piece").GetString())));
    }

    private static void AssertClosed(JsonElement table, int seat, long revision)
    {
        Assert.Equal("closed", table.Text("status"));
        Assert.Equal("left", table.Text("endReason"));
        Assert.Equal(seat, table.GetProperty("endedBySeat").GetInt32());
        Assert.Equal(revision, Revision(table));
        Assert.Null(table.Text("invite"));
        AssertNoMotion(table);
    }

    private static JsonElement[] AssertTurnMotion(JsonElement before, JsonElement committed)
    {
        Assert.True(committed.TryGetProperty("turnMotion", out var motion), "The committed move is missing turnMotion.");
        Assert.Equal(Revision(before), motion.GetProperty("fromRevision").GetInt64());
        Assert.Equal(Revision(before) + 1, Revision(committed));
        var steps = motion.GetProperty("steps").EnumerateArray().ToArray();
        var replay = Cells(before).ToDictionary(cell => cell.Text("id"), StringComparer.Ordinal);
        foreach (var step in steps)
        foreach (var cell in step.GetProperty("changes").EnumerateArray())
            replay[cell.Text("id")] = cell;
        var final = Cells(committed).ToArray();
        Assert.Equal(final.Length, replay.Count);
        Assert.All(final, cell =>
        {
            var id = cell.Text("id");
            Assert.True(JsonElement.DeepEquals(cell, replay[id]), $"Replayed cell {id} differs from the committed board.");
        });
        return steps;
    }

    private static void AssertDiscs(JsonElement step, params (string Id, int Owner)[] expected)
    {
        var changes = step.GetProperty("changes").EnumerateArray().ToArray();
        Assert.Equal(expected.OrderBy(cell => cell.Id, StringComparer.Ordinal),
            changes.Select(cell => (Id: cell.Text("id"), Owner: cell.GetProperty("owner").GetInt32()))
                .OrderBy(cell => cell.Id, StringComparer.Ordinal));
        Assert.All(changes, cell => Assert.Equal("disc", cell.Text("piece")));
    }

    private static async Task<JsonElement> Ok(Task<HttpResponseMessage> response) => await Ok(await response);

    internal static async Task<JsonElement> Ok(HttpResponseMessage response)
    {
        using (response)
        {
            var body = await response.Content.ReadAsStringAsync();
            Assert.True(response.IsSuccessStatusCode, $"HTTP {(int)response.StatusCode}: {body}");
            Assert.True(response.Headers.CacheControl?.NoStore);
            return JsonSerializer.Deserialize<JsonElement>(body);
        }
    }

    internal static async Task Error(HttpResponseMessage response, HttpStatusCode status, string code)
    {
        using (response)
        {
            Assert.Equal(status, response.StatusCode);
            var body = await response.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal(code, body.Error());
            AssertNoMotion(body);
        }
    }

    private sealed class ChunkedJson : HttpContent
    {
        private readonly byte[] _content;

        public ChunkedJson(string json)
        {
            _content = Encoding.UTF8.GetBytes(json);
            Headers.ContentType = new("application/json");
        }

        protected override Task SerializeToStreamAsync(Stream stream, TransportContext? context) =>
            stream.WriteAsync(_content).AsTask();

        protected override bool TryComputeLength(out long length)
        {
            length = 0;
            return false;
        }
    }
}
