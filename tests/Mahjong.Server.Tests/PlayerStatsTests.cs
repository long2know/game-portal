using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Mahjong.Server.Tests;

public sealed class PlayerStatsTests
{
    private const string Mount = "/game-portal";
    private const string Stats = "/api/account/stats";
    private const string Visibility = Stats + "/visibility";
    private const string Wins = "/api/leaderboards?game=chess&metric=wins";
    private const string Elo = "/api/leaderboards?game=chess&metric=elo";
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

        var alias = await Account(server, "hidden@sample.test", "rated-first@example.test");
        var second = await Account(server, "Second", "rated-second@example.test");
        var third = await Account(server, "Third", "rated-third@example.test");
        var fourth = await Account(server, "Fourth", "rated-fourth@example.test");
        var initial = await Read(alias, Stats);
        Fields(initial, "published", "games", "chess");
        Assert.False(initial.GetProperty("published").GetBoolean());
        Assert.Empty(initial.GetProperty("games").EnumerateArray());
        CheckChess(initial, 1200, 0, null);
        await Fault(alias.Request(HttpMethod.Patch, Visibility, new { published = true }, includeOrigin: false),
            HttpStatusCode.Forbidden, "forbidden");
        await Fault(alias.Request(HttpMethod.Patch, Visibility, new { published = "true" }),
            HttpStatusCode.BadRequest, "invalid_request");
        await SetPublished(alias, true);
        CheckChess(await Read(alias, Stats), 1200, 0, null);
        Assert.Empty((await Read(anonymous, Elo)).GetProperty("players").EnumerateArray());
        foreach (var query in new[] { "game=poker&metric=wins", "game=mahjong&metric=elo", "game=chess&metric=activeSeconds",
            "game=go&game=chess", "game=lantern-run", "game=chess&playerId=test" })
            await Fault(anonymous.Request(HttpMethod.Get, "/api/leaderboards?" + query), HttpStatusCode.BadRequest, "invalid_request");

        await ResignRatedAsync(alias, third);
        await ResignRatedAsync(second, fourth);
        Score(await Read(alias, Stats), "chess", 1, 1, 1, 0, 0);
        Score(await Read(third, Stats), "chess", 1, 1, 0, 1, 0);
        CheckChess(await Read(alias, Stats), 1216, 1, 1);
        CheckChess(await Read(second, Stats), 1216, 1, null);
        Assert.Equal("Player", Assert.Single((await Read(anonymous, Wins)).GetProperty("players").EnumerateArray()).Text("displayName"));
        foreach (var user in new[] { second, third, fourth }) await SetPublished(user, true);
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
        await server.StartAsync();
        Assert.True(JsonElement.DeepEquals(publicWins, await Read(anonymous, Wins)));
        Assert.True(JsonElement.DeepEquals(publicElo, await Read(anonymous, Elo)));
        await SetPublished(alias, false);
        Assert.DoesNotContain((await Read(anonymous, Wins)).GetProperty("players").EnumerateArray(), row => row.Text("displayName") == "Player");
        Assert.DoesNotContain((await Read(anonymous, Elo)).GetProperty("players").EnumerateArray(), row => row.Text("displayName") == "Player");
        CheckChess(await Read(alias, Stats), 1216, 1, null);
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

    private static async Task ResignRatedAsync(User winner, User loser)
    {
        var waiting = await Post(winner, "/api/board/tables",
            new { game = "chess", variant = "standard", players = 2, bots = false, rated = true });
        var table = await Post(loser, "/api/board/join", new { invite = waiting.Text("invite"), acceptRated = true });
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

    private static async Task<User> Account(Kestrel server, string name, string email)
    {
        var user = new User(server, Mount);
        await user.Guest(name);
        await SignIn(server, user, email);
        return user;
    }

    internal static async Task SignIn(Kestrel server, User user, string email)
    {
        using var request = await user.Request(HttpMethod.Post, "/api/account/code", new { email });
        Assert.Equal(HttpStatusCode.Accepted, request.StatusCode);
        var code = await AccountTestMail.TakeAsync(server, email);
        Assert.Equal("account", (await Post(user, "/api/account/verify", new { code, remember = true })).Text("kind"));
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
