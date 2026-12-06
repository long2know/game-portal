using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using JadeCourt.Games.Pool;
using Mahjong.Rules;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Mahjong.Server.Tests;

public sealed class PlayerStatsTests
{
    private const string Mount = "/game-portal";
    private const string Session = "/api/account/session";
    private const string Stats = "/api/account/stats";
    private const string Visibility = Stats + "/visibility";
    private const string Wins = "/api/leaderboards?game=chess&metric=wins";
    private const string Elo = "/api/leaderboards?game=chess&metric=elo";
    private const string All = "/api/leaderboards/all";
    private const string Sudoku = "/api/solo/sudoku";
    private const string Solitaire = "/api/solo/solitaire";
    private const string Words = "/api/words";

    [AccountTestMail.LinuxFact]
    public async Task PrivateStatsAndAnonymousRankingsRespectOptInAndKeepHistoricElo()
    {
        await using var server = AccountTestMail.Configure(new Kestrel()
            .WithSetting("BASE_URL", Mount).WithSetting("GamePortal__Enabled", "true"));
        await server.StartAsync();
        var anonymous = new User(server, Mount);
        var guest = new User(server, Mount);
        await guest.Guest("Unregistered");
        await Fault(anonymous.Request(HttpMethod.Get, Stats), HttpStatusCode.Unauthorized, "not_authenticated");
        await Fault(guest.Request(HttpMethod.Get, Stats), HttpStatusCode.Forbidden, "account_required");
        await Fault(guest.Request(HttpMethod.Patch, Visibility, new { published = true }),
            HttpStatusCode.Forbidden, "account_required");
        guest.Cookies.Add(server.Address, new Cookie("jade_account", "expired-session", Mount));
        await Fault(guest.Request(HttpMethod.Get, Stats), HttpStatusCode.Unauthorized, "not_authenticated");

        const string aliasAddress = "rated-first@example.test";
        var alias = await Account(server, "hidden@sample.test", aliasAddress, publishStats: true);
        var second = await Account(server, "Second", "rated-second@example.test", publishStats: false);
        var third = await Account(server, "Third", "rated-third@example.test");
        var fourth = await Account(server, "Fourth", "rated-fourth@example.test");
        var initial = await Read(alias, Stats);
        Fields(initial, "published", "games", "chess");
        Assert.True(initial.GetProperty("published").GetBoolean());
        Assert.Empty(initial.GetProperty("games").EnumerateArray());
        CheckChess(initial, 1200, 0, null);
        await Fault(alias.Request(HttpMethod.Patch, Visibility, new { published = false }, includeOrigin: false),
            HttpStatusCode.Forbidden, "forbidden");
        await Fault(alias.Request(HttpMethod.Patch, Visibility, new { published = "false" }),
            HttpStatusCode.BadRequest, "invalid_request");
        await AssertNoPublicResults();
        foreach (var query in new[] { "game=poker&metric=wins", "game=mahjong&metric=elo", "game=chess&metric=activeSeconds",
            "game=go&game=chess", "game=lantern-run", "game=chess&playerId=test" })
            await Fault(anonymous.Request(HttpMethod.Get, "/api/leaderboards?" + query), HttpStatusCode.BadRequest, "invalid_request");

        var firstMatch = await StartRatedAsync(alias, third);
        Assert.Equal("playing", firstMatch.Text("status"));
        await AssertNoPublicResults();
        await ResignRatedAsync(third, firstMatch);
        await ResignRatedAsync(fourth, await StartRatedAsync(second, fourth));
        Score(await Read(alias, Stats), "chess", 1, 1, 1, 0, 0);
        Score(await Read(third, Stats), "chess", 1, 1, 0, 1, 0);
        CheckChess(await Read(alias, Stats), 1216, 1, 1);
        CheckChess(await Read(second, Stats), 1216, 1, null);
        Assert.Equal("Player", Assert.Single((await Read(anonymous, Wins)).GetProperty("players").EnumerateArray()).Text("displayName"));
        Assert.Equal("Player", Assert.Single((await Read(anonymous, Elo)).GetProperty("players").EnumerateArray()).Text("displayName"));
        foreach (var user in new[] { second, third, fourth }) await SetPublished(user, true);
        Assert.True((await Read(second, Session)).GetProperty("statsPublished").GetBoolean());
        var publicWins = await Read(anonymous, Wins);
        var publicElo = await Read(anonymous, Elo);
        Fields(publicWins, "game", "metric", "players");
        Assert.Equal(("chess", "wins"), (publicWins.Text("game"), publicWins.Text("metric")));
        Assert.Equal(("chess", "elo"), (publicElo.Text("game"), publicElo.Text("metric")));
        foreach (var (response, metric, scores, fields) in new[]
        {
            (publicWins, "wins", new long[] { 1, 1, 0, 0 }, new[] { "rank", "displayName", "played", "completed", "wins", "losses", "draws" }),
            (publicElo, "elo", new long[] { 1216, 1216, 1184, 1184 }, new[] { "rank", "displayName", "elo", "ratedGames" })
        })
        {
            var players = response.GetProperty("players").EnumerateArray().ToArray();
            Assert.Equal(new[] { "Fourth", "Player", "Second", "Third" }, players.Select(row => row.Text("displayName")).Order());
            Assert.Equal(new[] { 1, 1, 3, 3 }, players.Select(row => row.GetProperty("rank").GetInt32()));
            Assert.Equal(scores, players.Select(row => row.GetProperty(metric).GetInt64()));
            Assert.All(players, row => Fields(row, fields));
        }
        CheckChess(await Read(third, Stats), 1184, 1, 3);

        await server.StopAsync();
        server.SetClockOffset(65);
        await server.StartAsync();
        Assert.True(JsonElement.DeepEquals(publicWins, await Read(anonymous, Wins)));
        Assert.True(JsonElement.DeepEquals(publicElo, await Read(anonymous, Elo)));
        await SetPublished(alias, false);
        Assert.False((await Read(alias, Session)).GetProperty("statsPublished").GetBoolean());
        var returning = new User(server, Mount);
        var verified = await SignIn(server, returning, aliasAddress, publishStats: true);
        Assert.False(verified.GetProperty("statsPublished").GetBoolean());
        Assert.DoesNotContain((await Read(anonymous, Wins)).GetProperty("players").EnumerateArray(), row => row.Text("displayName") == "Player");
        Assert.DoesNotContain((await Read(anonymous, Elo)).GetProperty("players").EnumerateArray(), row => row.Text("displayName") == "Player");
        var privateAgain = await Read(returning, Stats);
        Assert.False(privateAgain.GetProperty("published").GetBoolean());
        Score(privateAgain, "chess", 1, 1, 1, 0, 0);
        CheckChess(privateAgain, 1216, 1, null);
        CheckChess(await Read(third, Stats), 1184, 1, 2);

        // Keep real account and Elo records, but restore the pre-statistics schema before upgrading.
        await server.StopAsync();
        await using (var db = new MahjongDb(new DbContextOptionsBuilder<MahjongDb>()
            .UseSqlite(Database(server)).Options))
            await db.GetService<IMigrator>().MigrateAsync("20261130202000_HostSeatOverrides");
        await server.StartAsync();
        var migrated = await Read(alias, Stats);
        Assert.False(migrated.GetProperty("published").GetBoolean());
        Assert.Empty(migrated.GetProperty("games").EnumerateArray());
        CheckChess(migrated, 1216, 1, null);
        await SetPublished(alias, true);
        Assert.Empty((await Read(anonymous, Wins)).GetProperty("players").EnumerateArray());
        var historic = Assert.Single((await Read(anonymous, Elo)).GetProperty("players").EnumerateArray());
        Assert.Equal(("Player", 1216, 1), (historic.Text("displayName"), historic.GetProperty("elo").GetInt32(),
            historic.GetProperty("ratedGames").GetInt32()));

        async Task AssertNoPublicResults()
        {
            Assert.Empty((await Read(anonymous, Wins)).GetProperty("players").EnumerateArray());
            Assert.Empty((await Read(anonymous, Elo)).GetProperty("players").EnumerateArray());
        }
    }

    [AccountTestMail.LinuxFact]
    public async Task AllRankingsMatchIndividualBoardsAndHideOptedOutResultsAcrossGames()
    {
        await using var server = AccountTestMail.Configure(new Kestrel()
            .WithSetting("BASE_URL", Mount).WithSetting("GamePortal__Enabled", "true"));
        await server.StartAsync();
        var anonymous = new User(server, Mount);
        using var unmounted = await new User(server).Request(HttpMethod.Get, All, includeOrigin: false);
        Assert.Equal(HttpStatusCode.NotFound, unmounted.StatusCode);
        await Fault(anonymous.Request(HttpMethod.Get, All + "?game=chess", includeOrigin: false),
            HttpStatusCode.BadRequest, "invalid_request");

        var winner = await Account(server, "hidden@sample.test", "rankings-winner@example.test", publishStats: true);
        var opponent = await Account(server, "Private player", "rankings-opponent@example.test");
        await ResignRatedAsync(opponent, await StartRatedAsync(winner, opponent));
        var puzzle = await Post(winner, Sudoku, new { variant = "easy" });
        while (!puzzle.At("position", "finished").GetBoolean())
            puzzle = await Post(winner, Sudoku + "/moves", new { revision = Revision(puzzle), action = new { kind = "hint" } });
        await Post(winner, Solitaire, new { variant = "draw-one" });

        var winRow = JsonSerializer.SerializeToElement(
            new { rank = 1, displayName = "Player", played = 1, completed = 1, wins = 1, losses = 0, draws = 0 });
        var populated = new[]
        {
            ("chess", "elo", Elo, JsonSerializer.SerializeToElement(
                new { rank = 1, displayName = "Player", elo = 1216, ratedGames = 1 })),
            ("chess", "wins", Wins, winRow),
            ("sudoku", "wins", "/api/leaderboards?game=sudoku", winRow)
        };
        var boards = await ReadAll();
        Assert.Equal(populated.Length, boards.Values.Count(board => board.GetProperty("players").GetArrayLength() > 0));
        foreach (var (game, metric, path, expected) in populated)
        {
            var board = boards[(game, metric)];
            var row = Assert.Single(board.GetProperty("players").EnumerateArray());
            Assert.True(JsonElement.DeepEquals(expected, row), $"Unexpected public row for {game}/{metric}.");
            Assert.True(JsonElement.DeepEquals(board, await Read(anonymous, path)), $"Grouped and single {game}/{metric} differ.");
        }

        await SetPublished(winner, false);
        Assert.All((await ReadAll()).Values, board => Assert.Empty(board.GetProperty("players").EnumerateArray()));
        foreach (var (_, _, path, _) in populated)
            Assert.Empty((await Read(anonymous, path)).GetProperty("players").EnumerateArray());
        Score(await Read(winner, Stats), "sudoku", 1, 1, 1, 0, 0);

        async Task<Dictionary<(string Game, string Metric), JsonElement>> ReadAll()
        {
            using var response = await anonymous.Request(HttpMethod.Get, All, includeOrigin: false);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.True(response.Headers.CacheControl?.NoStore);
            Assert.False(response.Headers.Contains("Set-Cookie"));
            var grouped = await response.Content.ReadFromJsonAsync<JsonElement>();
            Fields(grouped, "boards");
            var result = grouped.GetProperty("boards").EnumerateArray()
                .ToDictionary(board => (Game: board.Text("game"), Metric: board.Text("metric")));
            Assert.Equal(("chess", "elo"), Assert.Single(result.Keys, key => key.Metric != "wins"));
            Assert.Equal(new[] { "backgammon", "big-two", "checkers", "chess", "chinese-checkers", "conquest", "craps", "farkle", "go",
                "gomoku", "holdem", "jade-harbors", "koi-koi", "mahjong", "pool", "reversi", "solitaire", "sudoku", "word-tiles", "xiangqi" },
                result.Keys.Where(key => key.Metric == "wins").Select(key => key.Game).Order(StringComparer.Ordinal));
            Assert.All(result.Values, board => Fields(board, "game", "metric", "players"));
            return result;
        }
    }

    [AccountTestMail.LinuxFact]
    public async Task PoolPracticeLossRecordsACompletionAndAnUnfinishedCrapsRoundDoesNot()
    {
        await using var server = AccountTestMail.Configure(new Kestrel()
            .WithSetting("BASE_URL", Mount).WithSetting("GamePortal__Enabled", "true"));
        server.WithSetting("GamePortal__DataDirectory", server.DataDirectory);
        await server.StartAsync();
        var player = await Account(server, "Practice player", "felt-stats@example.test", publishStats: true);
        var pool = await Post(player, "/api/pool/tables", new { players = 1, bots = false });
        var poolId = pool.Text("id");
        var actions = "/api/pool/tables/" + poolId + "/actions";
        Score(await Read(player, Stats), "pool", 1, 0, 0, 0, 0);

        // Stage a real saved rack before a losing stroke without relying on the host's randomized rack.
        var checkpoint = PoolGame.Start("eight-ball", 1, 15);
        PoolShot losingShot = default;
        var finished = false;
        for (var turn = 0; turn < 120; turn++)
        {
            var shot = PoolGame.Bot(checkpoint);
            if (shot.Pocket is int pocket) shot = shot with { Pocket = (pocket + 1) % 6 };
            var next = PoolGame.Shoot(checkpoint, 0, shot);
            var view = PoolGame.View(next);
            if (view.Finished)
            {
                Assert.Empty(view.Winners);
                losingShot = shot;
                finished = true;
                break;
            }
            checkpoint = next;
        }
        Assert.True(finished, "The seeded practice setup must reach a losing stroke.");
        await server.StopAsync();
        await Sql(server, "UPDATE SeatedTables SET Checkpoint=$checkpoint WHERE Id=$id", ("$checkpoint", checkpoint), ("$id", poolId));
        await server.StartAsync();
        var action = new Dictionary<string, object>
        {
            ["kind"] = "shoot", ["angle"] = losingShot.Angle, ["power"] = losingShot.Power
        };
        if (losingShot.CueX is double x) action["cueX"] = x;
        if (losingShot.CueY is double y) action["cueY"] = y;
        if (losingShot.Pocket is int call) action["pocket"] = call;
        var lost = await Post(player, actions, new { revision = Revision(pool), action });
        Assert.Equal("finished", lost.Text("status"));
        Assert.Empty(lost.At("position", "winners").EnumerateArray());
        await Fault(player.Request(HttpMethod.Post, actions, new { revision = Revision(pool), action }), HttpStatusCode.Conflict, "stale_room");
        Score(await Read(player, Stats), "pool", 1, 1, 0, 1, 0);
        var viewer = new User(server, Mount);
        var row = Assert.Single((await Read(viewer, "/api/leaderboards?game=pool")).GetProperty("players").EnumerateArray());
        Assert.Equal(("Practice player", 1, 1), (row.Text("displayName"),
            row.GetProperty("completed").GetInt32(), row.GetProperty("losses").GetInt32()));

        var craps = await Post(player, "/api/craps/tables", new { players = 1, bots = false });
        var crapsPath = "/api/craps/tables/" + craps.Text("id");
        var bettingClosed = await Post(player, crapsPath + "/actions", new { revision = Revision(craps), action = new { kind = "skip" } });
        var rolled = await Post(player, crapsPath + "/actions", new { revision = Revision(bettingClosed), action = new { kind = "roll" } });
        Assert.Equal(1, rolled.At("position", "rollNumber").GetInt32());
        Score(await Read(player, Stats), "craps", 1, 0, 0, 0, 0);
        Assert.Empty((await Read(viewer, "/api/leaderboards?game=craps")).GetProperty("players").EnumerateArray());
    }

    [AccountTestMail.LinuxFact]
    public async Task SoloAdoptionAndRedealCountOnlyRealNewActivityAndOneSolve()
    {
        await using var server = AccountTestMail.Configure(new Kestrel()
            .WithSetting("BASE_URL", Mount).WithSetting("GamePortal__Enabled", "true"));
        await server.StartAsync();
        var user = new User(server, Mount);
        await user.Guest("Solo player");
        var table = await Post(user, Sudoku, new { variant = "easy" });
        table = await Hint(table);
        var original = await Post(user, Solitaire, new { variant = "draw-one" });
        var anonymous = new User(server, Mount);
        await SignIn(server, user, "adopted-solo@example.test");
        Assert.Empty((await Read(user, Stats)).GetProperty("games").EnumerateArray());
        await SetPublished(user, true);
        Assert.Empty((await Read(anonymous, "/api/leaderboards?game=sudoku")).GetProperty("players").EnumerateArray());

        table = await Hint(table);
        Assert.Equal(0, Score(await Read(user, Stats), "sudoku", 1, 0, 0, 0, 0));
        await server.StopAsync();
        await Task.Delay(TimeSpan.FromMilliseconds(1100));
        await server.StartAsync();
        table = await Hint(table);
        Assert.Equal(0, Score(await Read(user, Stats), "sudoku", 1, 0, 0, 0, 0));
        await Task.Delay(TimeSpan.FromMilliseconds(1100));
        table = await Hint(table);
        Assert.InRange(Score(await Read(user, Stats), "sudoku", 1, 0, 0, 0, 0), 1, 30);
        while (!table.At("position", "finished").GetBoolean()) table = await Hint(table);
        await Fault(user.Request(HttpMethod.Post, Sudoku + "/moves", new
        {
            revision = Revision(table) - 1, action = new { kind = "hint" }
        }), HttpStatusCode.Conflict, "stale_room");
        Score(await Read(user, Stats), "sudoku", 1, 1, 1, 0, 0);
        var winner = Assert.Single((await Read(anonymous, "/api/leaderboards?game=sudoku")).GetProperty("players").EnumerateArray());
        Assert.Equal(("Solo player", 1L), (winner.Text("displayName"), winner.GetProperty("wins").GetInt64()));

        var initial = await Post(user, Solitaire, new { variant = "draw-one" });
        var draw = new { kind = "draw" };
        await Fault(user.Request(HttpMethod.Post, Solitaire + "/moves", new { revision = Revision(original), action = draw }),
            HttpStatusCode.Conflict, "stale_room");
        await Post(user, Solitaire + "/moves", new { revision = Revision(initial), action = draw });
        await Post(user, Solitaire, new { variant = "draw-one" });
        Score(await Read(user, Stats), "solitaire", 2, 0, 0, 0, 0);
        Assert.Equal(1L, await Sql(server, "SELECT COUNT(*) FROM PlayerStatUnits"));

        Task<JsonElement> Hint(JsonElement before) =>
            Post(user, Sudoku + "/moves", new { revision = Revision(before), action = new { kind = "hint" } });
    }

    [AccountTestMail.LinuxFact]
    public async Task SeatedStartsAndTerminalBotRepliesUseRemainingMembersAndCatalogSlugs()
    {
        await using var server = AccountTestMail.Configure(new Kestrel()
            .WithSetting("BASE_URL", Mount).WithSetting("GamePortal__Enabled", "true"));
        await server.StartAsync();
        var host = await Account(server, "Opener", "opener@example.test");
        var member = await Account(server, "Responder", "responder@example.test");
        var waiting = await Post(host, Words + "/tables", new { players = 2, bots = false });
        Assert.Empty((await Read(host, Stats)).GetProperty("games").EnumerateArray());
        var table = await Post(member, Words + "/join", new { invite = waiting.Text("invite") });
        var path = Words + "/tables/" + table.Text("id");
        Score(await Read(host, Stats), "word-tiles", 1, 0, 0, 0, 0);
        Score(await Read(member, Stats), "word-tiles", 1, 0, 0, 0, 0);

        int[][] racks = [[12, 1, 84, 19, 73, 79, 103], [70, 41, 62, 57, 14, 10, 51]];
        await Sql(server, "UPDATE SeatedTables SET Checkpoint=$checkpoint WHERE Id=$id",
            ("$id", table.Text("id")), ("$checkpoint", JsonSerializer.Serialize(new
            {
                version = 3, turn = 0, racks, bag = Enumerable.Range(1, 104).Except(racks.SelectMany(rack => rack)),
                board = Array.Empty<int>(), scores = new[] { 0, 0 }, dryTurns = 0, last = (object?)null
            })));
        await Post(host, path + "/actions", new
        {
            revision = 1,
            action = new { kind = "place", placements = racks[0][..3].Select((id, column) => new { row = 7, column = column + 6, tileId = id }) }
        });
        var pass = new { kind = "pass" };
        await Post(member, path + "/actions", new { revision = 2, action = pass });
        await Post(host, path + "/actions", new { revision = 3, action = pass });
        // The departing human is replaced for the next turn. The bot may score or pass; the
        // remaining account drives the resulting checkpoint to a naturally finished game.
        await Post(member, path + "/exit", new { revision = 4 });
        table = await Read(host, path);
        for (var turn = 0; turn < 50 && table.Text("status") == "playing"; turn++)
            table = await Post(host, path + "/actions", new { revision = Revision(table), action = pass });
        Assert.Equal("finished", table.Text("status"));
        var winners = table.At("position", "winners").EnumerateArray().Select(e => e.GetInt32()).ToArray();
        Score(await Read(host, Stats), "word-tiles", 1, 1, winners.Contains(0) ? 1 : 0,
            winners.Contains(1) ? 1 : 0, winners.Length == 0 ? 1 : 0);
        Score(await Read(member, Stats), "word-tiles", 1, 0, 0, 0, 0);
        var poker = await Post(member, "/api/poker/tables", new { players = 2, bots = true });
        Score(await Read(member, Stats), "holdem", 1, 0, 0, 0, 0);
        await Post(member, "/api/poker/tables/" + poker.Text("id") + "/leave", new { revision = Revision(poker) });
        Score(await Read(member, Stats), "holdem", 1, 0, 0, 0, 0);
        Assert.Equal(0L, await Sql(server, "SELECT COUNT(*) FROM PlayerStatUnits"));
    }

    [AccountTestMail.LinuxFact]
    public Task LateMahjongTakeoverCanPlayAndWinTheHandButCannotScoreItsResult() =>
        CheckMahjongOwnershipAsync(Claimant.Late);

    [AccountTestMail.LinuxFact]
    public Task FullHandOwnerKeepsTheirSubmittedHuWhenTheyReserveTheSeat() =>
        CheckMahjongOwnershipAsync(Claimant.Reserved);

    [AccountTestMail.LinuxFact]
    public Task FullHandOwnerForfeitsTheResultWhenTheyHandTheirSeatToABot() =>
        CheckMahjongOwnershipAsync(Claimant.Released);

    [AccountTestMail.LinuxFact]
    public Task MahjongHandDealtBeforeStatsCanCountParticipationButNotAResult() =>
        CheckMahjongOwnershipAsync(Claimant.PreUpgrade);

    private enum Claimant { Late, Reserved, Released, PreUpgrade }

    private static async Task CheckMahjongOwnershipAsync(Claimant claimant)
    {
        await using var server = AccountTestMail.Configure(new Kestrel(("TurnSeconds", 120), ("ClaimSeconds", 30),
            ("BotDelayMilliseconds", 5000))
            .WithSetting("BASE_URL", Mount).WithSetting("GamePortal__Enabled", "true"));
        await server.StartAsync();
        var hostUser = await Account(server, "Dealer", "mahjong-dealer@example.test");
        var winningUser = await Account(server, "Claimant", "mahjong-claimant@example.test");
        var otherUser = new User(server, Mount);
        await otherUser.Guest("Second claimant");

        string roomId;
        using (var host = await hostUser.Connect())
        using (var other = await otherUser.Connect())
        using (var winning = await winningUser.Connect())
        {
            (await host.Command("createRoom", new { visibility = "public", matchHands = 1, fillBots = true })).Ok();
            var waiting = await host.Snapshot();
            roomId = waiting.Text("roomId");
            (await other.Command("joinRoom", new { roomId, takeBot = true })).Ok();
            var otherChair = await other.Snapshot();
            Assert.Equal(1, otherChair.At("self", "seat").GetInt32());
            if (claimant != Claimant.Late)
            {
                (await winning.Command("joinRoom", new { roomId, takeBot = true })).Ok();
                var wonChair = await winning.Snapshot();
                Assert.Equal(2, wonChair.At("self", "seat").GetInt32());
                await Ready(winning, wonChair);
                otherChair = await other.Snapshot(s => s.Chair(2).GetProperty("ready").GetBoolean());
            }
            await Ready(other, otherChair);
            waiting = await host.Snapshot(s => s.Chair(1).GetProperty("ready").GetBoolean());
            await Ready(host, waiting);
            waiting = await host.Snapshot(s => s.Chair(0).GetProperty("ready").GetBoolean());
            (await host.Command("start", ExpectedRoom(waiting))).Ok();
            Assert.Equal("playing", (await host.Snapshot()).Status());
        }

        await server.StopAsync();
        await SeedMahjongDiscardAsync(server, roomId);
        if (claimant == Claimant.PreUpgrade)
        {
            await using var db = new MahjongDb(new DbContextOptionsBuilder<MahjongDb>()
                .UseSqlite(Database(server)).Options);
            await db.GetService<IMigrator>().MigrateAsync("20261202060000_WatchLinks");
        }
        await server.StartAsync();

        await AssertPlayed(winningUser, claimant is Claimant.Late or Claimant.PreUpgrade ? 0 : 1);
        using var dealer = await hostUser.Connect();
        using var blocker = await otherUser.Connect();
        using var winner = await winningUser.Connect();
        var dealerTurn = await Sync(dealer, roomId);
        await Sync(blocker, roomId);
        if (claimant == Claimant.Late)
        {
            (await winner.Command("joinRoom", new { roomId, takeBot = true })).Ok();
            Assert.Equal(2, (await winner.Snapshot()).At("self", "seat").GetInt32());
            await AssertPlayed(winningUser, 0);
        }
        else await Sync(winner, roomId);

        (await dealer.Command("choose", Choice(dealerTurn, "discard", "b7"))).Ok();
        var window = await winner.Snapshot(s => s.Table().Text("phase") == "claim");
        var hu = Choice(window, "hu");
        var huId = Guid.NewGuid();
        var huLease = winner.Lease;
        var accepted = await winner.Command("choose", hu, huId);
        accepted.Ok();
        var pending = await winner.Snapshot(s => s.GameRevision() == accepted.GameRevision());
        Assert.Equal("claim", pending.Table().Text("phase"));
        Assert.Empty(pending.At("self", "legalOptions").EnumerateArray());
        await AssertPlayed(winningUser, 1);
        const string participation = """
            SELECT COUNT(*) FROM PlayerStatUnits
            WHERE Game='mahjong' AND Container=$room
                AND PlayerId=(SELECT Id FROM Guests WHERE DisplayName='Claimant')
            """;
        Assert.Equal(1L, await Sql(server, participation + " AND ActivitySegment IS NOT NULL", ("$room", roomId)));
        if (claimant is Claimant.Reserved or Claimant.Released)
        {
            (await winner.Command("leaveRoom", new { roomId, expectedRoomRevision = pending.RoomRevision(),
                replaceWithBot = claimant == Claimant.Released })).Ok();
            var departed = await dealer.Snapshot(s => !s.Connected(2) && s.GameRevision() == accepted.GameRevision());
            Assert.Equal(claimant == Claimant.Reserved ? "human" : "bot", departed.Chair(2).Text("kind"));
            if (claimant == Claimant.Reserved)
                Assert.Equal(1L, await Sql(server, participation + " AND ActivitySegment IS NULL AND ActivityTimestamp=0",
                    ("$room", roomId)));
            else Assert.Equal(0L, await Sql(server, participation, ("$room", roomId)));
        }

        await server.StopAsync();
        await server.StartAsync();
        using var restoredBlocker = await otherUser.Connect();
        var claim = await Sync(restoredBlocker, roomId);
        Assert.Equal("claim", claim.Table().Text("phase"));
        Assert.False(claim.Connected(2));
        (await restoredBlocker.Command("choose", Choice(claim, "pass"))).Ok();
        var finished = await restoredBlocker.Snapshot(s => s.Status() == "complete");
        Assert.Equal(2, Assert.Single(finished.At("game", "settlement").GetProperty("winners").EnumerateArray())
            .GetProperty("seat").GetInt32());
        var scored = claimant == Claimant.Reserved ? 1 : 0;
        var hostScored = claimant != Claimant.PreUpgrade ? 1 : 0;
        Score(await Read(winningUser, Stats), "mahjong", 1, scored, scored, 0, 0);
        Score(await Read(hostUser, Stats), "mahjong", 1, hostScored, 0, hostScored, 0);

        using var resumed = await winningUser.Connect();
        var replay = await resumed.Command("choose", hu, huId, huLease);
        Assert.Equal(accepted.GetRawText(), replay.GetRawText());
        if (claimant != Claimant.Released)
            Assert.Equal(finished.GameRevision(), (await Sync(resumed, roomId)).GameRevision());
        else Assert.Equal("room_not_found", (await resumed.Sync(roomId)).Error());
        Score(await Read(winningUser, Stats), "mahjong", 1, scored, scored, 0, 0);
        Assert.Equal(0L, await Sql(server, "SELECT COUNT(*) FROM PlayerStatUnits WHERE Game = 'mahjong'"));

        static async Task Ready(Client client, JsonElement snapshot) =>
            (await client.Command("setReady", new { roomId = snapshot.Text("roomId"),
                expectedRoomRevision = snapshot.RoomRevision(), ready = true })).Ok();

        static async Task AssertPlayed(User user, int expected)
        {
            var stats = await Read(user, Stats);
            if (expected == 0) Assert.Empty(stats.GetProperty("games").EnumerateArray());
            else Score(stats, "mahjong", expected, 0, 0, 0, 0);
        }
    }

    private static async Task SeedMahjongDiscardAsync(Kestrel server, string roomId)
    {
        var row = new RoomRow { Id = roomId, Checkpoint = Assert.IsType<string>(
            await Sql(server, "SELECT Checkpoint FROM Rooms WHERE Id=$room", ("$room", roomId))) };
        var room = RoomCheckpoint.Read(row);
        var dealt = Assert.IsType<GameState>(room.Game);
        // Use the known b7 → Hu position from the recovery tests, keeping the actual hand's
        // identity so the real deal-time enrollment is used when the fixture settles.
        var game = ChangshaEngine.StartHand(dealt.Start with { DealerSeat = 0, Seed = new(218119, 29) },
            DateTimeOffset.UtcNow);
        if (game.Window is { Kind: DecisionKind.Opening } opening)
            foreach (var decision in opening.Decisions)
            {
                var pass = ChangshaEngine.ViewSeat(game, decision.Seat).LegalOptions.Single(option => option.Kind == "pass");
                var move = ChangshaEngine.Apply(game, new Choose(decision.Seat, opening.Id, pass.OptionId), game.AdvancedAtGameTime);
                Assert.Equal(MoveStatus.Accepted, move.Status);
                game = move.State;
            }
        room.Game = game with { Start = game.Start with { Seed = dealt.Start.Seed } };
        room.WindowAnchor = room.GameRevision;
        room.NextBotGameTime = null;
        room.Store(row);
        await Sql(server, "UPDATE Rooms SET Checkpoint=$checkpoint WHERE Id=$room",
            ("$room", roomId), ("$checkpoint", row.Checkpoint));
    }

    private static async Task<JsonElement> Sync(Client client, string roomId)
    {
        (await client.Sync(roomId)).Ok();
        return await client.Snapshot();
    }

    private static object ExpectedRoom(JsonElement snapshot) =>
        new { roomId = snapshot.Text("roomId"), expectedRoomRevision = snapshot.RoomRevision() };

    private static object Choice(JsonElement snapshot, string kind, string? face = null)
    {
        var option = Assert.Single(snapshot.At("self", "legalOptions").EnumerateArray(), choice =>
            choice.Text("kind") == kind && (face is null || choice.GetProperty("faces")[0].GetString() == face));
        return new
        {
            roomId = snapshot.Text("roomId"), windowId = snapshot.Window().Text("windowId"),
            anchorGameRevision = snapshot.Window().GetProperty("anchorGameRevision").GetInt64(), optionId = option.Text("optionId")
        };
    }

    private static async Task<JsonElement> StartRatedAsync(User winner, User loser)
    {
        var waiting = await Post(winner, "/api/board/tables",
            new { game = "chess", variant = "standard", players = 2, bots = false, rated = true });
        return await Post(loser, "/api/board/join", new { invite = waiting.Text("invite"), acceptRated = true });
    }

    private static async Task ResignRatedAsync(User loser, JsonElement table)
    {
        var resigned = await Post(loser, "/api/board/tables/" + table.Text("id") + "/resign", new { revision = Revision(table) });
        Assert.Equal("resignation", resigned.At("result", "cause").GetString());
    }

    private static async Task SetPublished(User user, bool published)
    {
        var data = await Ok(user.Request(HttpMethod.Patch, Visibility, new { published }));
        Fields(data, "published");
        Assert.Equal(published, data.GetProperty("published").GetBoolean());
    }

    private static void CheckChess(JsonElement data, int elo, int ratedGames, int? rank)
    {
        var chess = data.GetProperty("chess");
        Fields(chess, "elo", "ratedGames", "rank");
        var actualRank = chess.GetProperty("rank");
        Assert.Equal((elo, ratedGames, rank), (chess.GetProperty("elo").GetInt32(),
            chess.GetProperty("ratedGames").GetInt32(), actualRank.ValueKind == JsonValueKind.Null ? null : (int?)actualRank.GetInt32()));
    }

    internal static long Score(JsonElement data, string game, int played, int completed, int wins, int losses, int draws)
    {
        var row = Assert.Single(data.GetProperty("games").EnumerateArray(), s => s.Text("game") == game);
        Fields(row, "game", "played", "completed", "wins", "losses", "draws", "activeSeconds");
        Assert.Equal(new long[] { played, completed, wins, losses, draws },
            new[] { "played", "completed", "wins", "losses", "draws" }.Select(k => row.GetProperty(k).GetInt64()));
        return row.GetProperty("activeSeconds").GetInt64();
    }

    private static async Task<User> Account(Kestrel server, string name, string email, bool? publishStats = null)
    {
        var user = new User(server, Mount);
        await user.Guest(name);
        var verified = await SignIn(server, user, email, publishStats);
        Assert.Equal(publishStats ?? false, verified.GetProperty("statsPublished").GetBoolean());
        return user;
    }

    internal static async Task<JsonElement> SignIn(Kestrel server, User user, string email, bool? publishStats = null)
    {
        using var request = await user.Request(HttpMethod.Post, "/api/account/code", new { email });
        Assert.Equal(HttpStatusCode.Accepted, request.StatusCode);
        var code = await AccountTestMail.TakeAsync(server, email);
        var verified = await Post(user, "/api/account/verify", publishStats is bool publish
            ? new { code, remember = true, publishStats = publish } : new { code, remember = true });
        Assert.Equal("account", verified.Text("kind"));
        return verified;
    }

    private static long Revision(JsonElement table) => table.GetProperty("revision").GetInt64();
    internal static Task<JsonElement> Read(User user, string path) => Ok(user.Request(HttpMethod.Get, path, includeOrigin: false));
    private static Task<JsonElement> Post(User user, string path, object body) => Ok(user.Request(HttpMethod.Post, path, body));

    private static async Task<JsonElement> Ok(Task<HttpResponseMessage> response)
    {
        using var result = await response;
        Assert.Equal(HttpStatusCode.OK, result.StatusCode);
        Assert.True(result.Headers.CacheControl?.NoStore);
        return await result.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static async Task Fault(Task<HttpResponseMessage> response, HttpStatusCode status, string code)
    {
        using var result = await response;
        Assert.Equal(status, result.StatusCode);
        Assert.True(result.Headers.CacheControl?.NoStore);
        var error = await result.Content.ReadFromJsonAsync<JsonElement>();
        Fields(error, "error");
        Fields(error.GetProperty("error"), "code");
        Assert.Equal(code, error.Error());
    }

    private static void Fields(JsonElement value, params string[] fields) =>
        Assert.Equal(fields.Order(StringComparer.Ordinal), value.EnumerateObject().Select(p => p.Name).Order(StringComparer.Ordinal));

    private static string Database(Kestrel server) => new SqliteConnectionStringBuilder
    {
        DataSource = Path.Combine(server.DataDirectory, "mahjong.db"), ForeignKeys = true, Pooling = false
    }.ConnectionString;

    internal static async Task<object?> Sql(Kestrel server, string sql, params (string Name, object Value)[] parameters)
    {
        await using var db = new SqliteConnection(Database(server));
        await db.OpenAsync();
        await using var command = db.CreateCommand();
        command.CommandText = sql;
        foreach (var (name, value) in parameters) command.Parameters.AddWithValue(name, value);
        return await command.ExecuteScalarAsync();
    }
}
