using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Data.Sqlite;

namespace Mahjong.Server.Tests;

public sealed class RatedChessTests
{
    private const string Mount = "/game-portal";
    private const string Board = "/api/board";
    private const string Invites = "/api/social/invites";
    private const string RatingPath = Board + "/chess/rating";

    [AccountTestMail.LinuxFact]
    public async Task ShareAdmitsOnlyVerifiedConsentingHumansAndCheckmateCommitsExactlyOnce()
    {
        await using var server = Portal();
        await server.StartAsync();
        var white = await Account(server, "White", "white@example.test");
        var black = await Account(server, "Black", "black@example.test");
        var guest = await Guest(server, "Guest");
        await Fault(new User(server, Mount).Request(HttpMethod.Get, RatingPath), HttpStatusCode.Unauthorized, "not_authenticated");
        var pruned = await Guest(server, "Pruned");
        await Sql(server, "DELETE FROM Guests WHERE DisplayName = $id", "Pruned");
        await Fault(pruned.Request(HttpMethod.Get, RatingPath), HttpStatusCode.Unauthorized, "not_authenticated");
        await Fault(guest.Request(HttpMethod.Get, RatingPath), HttpStatusCode.Forbidden, "account_required");
        await Rating(white, 1200, 0);
        await Rating(black, 1200, 0);
        await Fault(Post(guest, Board + "/tables", new { game = "chess", variant = "standard", players = 2, bots = false, rated = true }),
            HttpStatusCode.Forbidden, "account_required");
        foreach (var invalid in new object[]
        {
            new { game = "reversi", variant = "standard", players = 2, bots = false, rated = true },
            new { game = "chess", variant = "standard", players = 2, bots = true, rated = true },
            new { game = "chess", variant = "standard", players = 2, bots = false, botDifficulty = "easy", rated = true },
            new { game = "chess", variant = "standard", players = 2, bots = false, rated = "true" }
        })
            await Fault(Post(white, Board + "/tables", invalid), HttpStatusCode.BadRequest, "invalid_request");

        var waiting = await Create(white, rated: true);
        var invite = waiting.Text("invite");
        var path = TablePath(waiting);
        Assert.True(waiting.GetProperty("rated").GetBoolean());
        Assert.Equal("waiting", waiting.Text("status"));
        Assert.Equal(0, Revision(waiting));
        Assert.True(JsonElement.DeepEquals(waiting, await Ok(Post(white, Board + "/join", new { invite }))));
        await Fault(Post(guest, Board + "/join", new { invite = waiting.Text("id"), acceptRated = true }),
            HttpStatusCode.NotFound, "room_not_found");
        await Fault(Post(guest, Board + "/join", new { invite, acceptRated = true }), HttpStatusCode.Forbidden, "account_required");
        await Fault(Post(black, Board + "/join", new { invite }), HttpStatusCode.Conflict, "rated_confirmation_required");
        await Fault(Post(black, Board + "/join", new { invite, acceptRated = (bool?)null }),
            HttpStatusCode.BadRequest, "invalid_request");
        Assert.True(JsonElement.DeepEquals(waiting, await Read(white, path)));

        var playing = await Ok(Post(black, Board + "/join", new { invite, acceptRated = true }));
        RatedTable(playing, "playing", 1);
        Assert.False(playing.TryGetProperty("ratingResult", out _));
        Assert.True(JsonElement.DeepEquals(playing, await Ok(Post(black, Board + "/join", new { invite }))));
        foreach (var operation in new[] { "exit", "leave" })
            await Fault(Post(white, path + "/" + operation, new { revision = 1 }), HttpStatusCode.BadRequest, "resign_required");
        var liveHost = await Read(white, path);
        RatedTable(liveHost, "playing", 1);
        await Fault(Post(white, path + "/exit", new { revision = 1, nextHostSeat = 1 }), HttpStatusCode.BadRequest, "resign_required");
        Assert.True(JsonElement.DeepEquals(liveHost, await Read(white, path)));
        Assert.True(JsonElement.DeepEquals(playing, await Read(black, path)));

        await Ok(Move(white, path, 1, "f2f3"));
        await Ok(Move(black, path, 2, "e7e5"));
        await Ok(Move(white, path, 3, "g2g4"));
        var before = await Read(black, path);
        await Sql(server, """
            CREATE TRIGGER RejectSecondChessRating BEFORE INSERT ON ChessRatings
            WHEN (SELECT count(*) FROM ChessRatings) > 0
            BEGIN SELECT RAISE(ABORT, 'synthetic second rating write failure'); END
            """);
        await Fault(Move(black, path, 4, "d8h4"), HttpStatusCode.TooManyRequests, "busy");
        Assert.True(JsonElement.DeepEquals(before, await Read(black, path)));
        Assert.Equal(0, await Number(server, "SELECT count(*) FROM ChessRatings"));
        Assert.Equal(0, await Number(server, "SELECT count(*) FROM ChessRatingResults"));
        PlayerStatsTests.Score(await Read(black, "/api/account/stats"), "chess", 1, 0, 0, 0, 0);
        await Sql(server, "DROP TRIGGER RejectSecondChessRating");

        var responses = await Task.WhenAll(Move(black, path, 4, "d8h4"), Move(black, path, 4, "d8h4"));
        using var first = responses[0];
        using var second = responses[1];
        var finished = await Ok(Task.FromResult(Assert.Single(responses, r => r.StatusCode == HttpStatusCode.OK)));
        await Fault(Task.FromResult(Assert.Single(responses, r => r.StatusCode != HttpStatusCode.OK)),
            HttpStatusCode.Conflict, "stale_room");
        RatedTable(finished, "finished", 5, "turnMotion", "ratingResult");
        Assert.Equal(1, Assert.Single(finished.At("position", "winners").EnumerateArray()).GetInt32());
        Assert.Equal(4, finished.At("turnMotion", "fromRevision").GetInt64());
        var step = Assert.Single(finished.At("turnMotion", "steps").EnumerateArray());
        Assert.Equal("d8h4", step.At("move", "id").GetString());
        var receipt = Result(finished, "checkmate", 1, 1200, 1200, -16);
        await Rating(white, 1184, 1);
        await Rating(black, 1216, 1);
        PlayerStatsTests.Score(await Read(white, "/api/account/stats"), "chess", 1, 1, 0, 1, 0);
        PlayerStatsTests.Score(await Read(black, "/api/account/stats"), "chess", 1, 1, 1, 0, 0);
        Assert.Equal(1, await Number(server, "SELECT count(*) FROM ChessRatingResults WHERE TableId = $id", waiting.Text("id")));
        await Fault(guest.Request(HttpMethod.Get, path), HttpStatusCode.NotFound, "room_not_found");

        await server.StopAsync();
        await server.StartAsync();
        var restored = await Read(white, path);
        RatedTable(restored, "finished", 5, "ratingResult");
        Assert.True(JsonElement.DeepEquals(receipt, restored.GetProperty("ratingResult")));
        Assert.False(restored.TryGetProperty("turnMotion", out _));
        Assert.True(JsonElement.DeepEquals(restored, await Ok(Post(white, Board + "/join", new { invite }))));
        await Fault(Move(black, path, 4, "d8h4"), HttpStatusCode.Conflict, "stale_room");
        await Rating(white, 1184, 1);
        await Rating(black, 1216, 1);
    }

    [AccountTestMail.LinuxFact]
    public async Task PublicRatedChessNeedsDistinctConsentingAccountsAndKeepsOnlyTheFinalWatch()
    {
        await using var server = Portal();
        await server.StartAsync();
        var white = await Account(server, "Public White", "public-white@example.test");
        var black = await Account(server, "Public Black", "public-black@example.test");
        var guest = await Guest(server, "Guest");
        var viewer = new User(server, Mount);
        const string directory = "/api/watch/directory";
        const string join = Board + "/join";
        var waiting = await Ok(Post(white, Board + "/tables", new
        {
            game = "chess", variant = "standard", players = 2, bots = false, rated = true, visibility = "public"
        }));
        var tableId = waiting.Text("id");
        var target = new { game = "chess", tableId };
        var consent = new { game = "chess", tableId, acceptRated = true };
        var group = Assert.Single((await Read(viewer, directory)).GetProperty("groups").EnumerateArray());
        Assert.Equal("chess", group.Text("game"));
        var hint = Assert.Single(group.GetProperty("tables").EnumerateArray());
        Assert.Equal((tableId, "Public White", "rated"), (hint.Text("tableId"), hint.Text("hostName"), hint.Text("join")));
        await Fault(Post(guest, join, consent), HttpStatusCode.Forbidden, "account_required");
        await Fault(Post(black, join, target), HttpStatusCode.Conflict, "rated_confirmation_required");
        await Fault(Post(black, join, new { game = "chess", tableId, acceptRated = false }),
            HttpStatusCode.Conflict, "rated_confirmation_required");
        Assert.True(JsonElement.DeepEquals(waiting, await Ok(Post(white, join, consent))));
        Assert.True(JsonElement.DeepEquals(waiting, await Read(white, TablePath(waiting))));

        var playing = await Ok(Post(black, join, consent));
        RatedTable(playing, "playing", 1);
        Assert.Equal(1, playing.GetProperty("seat").GetInt32());
        Assert.True(JsonElement.DeepEquals(playing, await Ok(Post(black, join, target))));
        hint = Assert.Single(Assert.Single((await Read(viewer, directory)).GetProperty("groups").EnumerateArray())
            .GetProperty("tables").EnumerateArray());
        Assert.Equal((tableId, "playing", null), (hint.Text("tableId"), hint.Text("status"), hint.Text("join")));

        var path = TablePath(waiting);
        await Ok(Move(white, path, 1, "f2f3"));
        await Ok(Move(black, path, 2, "e7e5"));
        await Ok(Move(white, path, 3, "g2g4"));
        var finished = await Ok(Move(black, path, 4, "d8h4"));
        RatedTable(finished, "finished", 5, "turnMotion", "ratingResult");
        Assert.Empty((await Read(viewer, directory)).GetProperty("groups").EnumerateArray());
        var watchPath = $"/api/watch/public/chess/{tableId}";
        var watch = await Read(viewer, watchPath);
        Fields(watch, "game", "revision", "status", "seats", "turnSeat", "position");
        Fields(watch.GetProperty("position"), "rows", "columns", "cells", "winners", "scores");
        Assert.Equal(("chess", "finished", Revision(finished)), (watch.Text("game"), watch.Text("status"), Revision(watch)));
        Assert.Equal(1, Assert.Single(watch.At("position", "winners").EnumerateArray()).GetInt32());
        Assert.True(JsonElement.DeepEquals(finished.At("position", "cells"), watch.At("position", "cells")));

        await server.StopAsync();
        await server.StartAsync();
        Assert.Empty((await Read(viewer, directory)).GetProperty("groups").EnumerateArray());
        Assert.True(JsonElement.DeepEquals(watch, await Read(viewer, watchPath)));
        Assert.Empty(viewer.Cookies.GetAllCookies());
    }

    [AccountTestMail.LinuxFact]
    public async Task RatedSocialConsentIsRecipientBoundAndCommittedAcceptCanReplayWithoutBody()
    {
        await using var server = Portal();
        await server.StartAsync();
        var host = await Account(server, "Host", "host@example.test");
        var black = await Account(server, "Account", "account@example.test");
        var guest = await Guest(server, "Guest");
        var outsider = await Guest(server, "Other");
        await Pulse(black);
        await Pulse(guest);
        await Pulse(outsider);
        var players = await Pulse(host, busy: true);
        var waiting = await Create(host, rated: true);
        var guestInvite = await Offer(host, players, "Guest", waiting.Text("id"));
        var accountInvite = await Offer(host, players, "Account", waiting.Text("id"));
        var projected = Assert.Single((await Pulse(black)).GetProperty("incoming").EnumerateArray());
        Fields(projected, "id", "game", "displayName", "expiresAtUtc", "rated");
        Assert.Equal((accountInvite, "chess", "Host", true),
            (projected.Text("id"), projected.Text("game"), projected.Text("displayName"), projected.GetProperty("rated").GetBoolean()));
        Assert.All((await Pulse(host, busy: true)).GetProperty("outgoing").EnumerateArray(),
            item => Assert.True(item.GetProperty("rated").GetBoolean()));
        Assert.Empty((await Pulse(outsider)).GetProperty("incoming").EnumerateArray());
        await Fault(Accept(guest, accountInvite, new { acceptRated = true }), HttpStatusCode.NotFound, "invite_unavailable");
        await Fault(Accept(guest, guestInvite, new { acceptRated = true }), HttpStatusCode.Forbidden, "account_required");
        await Fault(Accept(black, accountInvite), HttpStatusCode.Conflict, "rated_confirmation_required");
        await Fault(Accept(black, accountInvite, new { acceptRated = false }), HttpStatusCode.Conflict, "rated_confirmation_required");
        await Fault(Accept(black, accountInvite, new { acceptRated = "true" }), HttpStatusCode.BadRequest, "invalid_request");
        await Pulse(black, busy: true);
        await Fault(Accept(black, accountInvite, new { acceptRated = true }), HttpStatusCode.Conflict, "already_seated");
        Assert.True(JsonElement.DeepEquals(waiting, await Read(host, TablePath(waiting))));
        Assert.Equal(0, await Number(server, "SELECT count(*) FROM SocialInvites WHERE Accepted = 1"));
        await Pulse(black);

        var joined = await Ok(Accept(black, accountInvite, new { acceptRated = true }));
        Fields(joined, "game", "tableId");
        Assert.Equal(("chess", waiting.Text("id")), (joined.Text("game"), joined.Text("tableId")));
        var table = await Read(black, TablePath(waiting));
        RatedTable(table, "playing", 1);
        Assert.Equal(1, await Number(server, "SELECT Accepted FROM SocialInvites WHERE Id = $id", accountInvite));
        var casual = await Create(host, rated: false);
        await Fault(Accept(guest, guestInvite, new { acceptRated = true }), HttpStatusCode.NotFound, "invite_unavailable");
        Assert.Empty((await Pulse(black)).GetProperty("incoming").EnumerateArray());

        var casualInvite = await Offer(host, await Pulse(host, busy: true), "Guest", casual.Text("id"));
        var casualView = Assert.Single((await Pulse(guest)).GetProperty("incoming").EnumerateArray(),
            item => item.Text("id") == casualInvite);
        Fields(casualView, "id", "game", "displayName", "expiresAtUtc");
        Assert.Equal(casual.Text("id"), (await Ok(Accept(guest, casualInvite))).Text("tableId"));
        Assert.False((await Read(guest, TablePath(casual))).TryGetProperty("rated", out _));
        var guestResigned = await Ok(Post(guest, TablePath(casual) + "/resign", new { revision = 1 }));
        Assert.False(guestResigned.TryGetProperty("ratingResult", out _));

        await server.StopAsync();
        await server.StartAsync();
        Assert.True(JsonElement.DeepEquals(joined, await Ok(Accept(black, accountInvite))));
        Assert.True(JsonElement.DeepEquals(table, await Read(black, TablePath(waiting))));
        await Fault(Accept(guest, accountInvite), HttpStatusCode.NotFound, "invite_unavailable");
        await Rating(host, 1200, 0);
        await Rating(black, 1200, 0);
    }

    [AccountTestMail.LinuxFact]
    public async Task ResignationAndDrawUseCurrentRatingsButCasualPlayAndUnfinishedExpiryDoNot()
    {
        await using var server = Portal();
        await server.StartAsync();
        var white = await Account(server, "White", "white@example.test");
        var black = await Account(server, "Black", "black@example.test");
        var cancelled = await Create(white, rated: true);
        Fields(await Ok(Post(white, TablePath(cancelled) + "/exit", new { revision = 0 })), "revision");
        await Fault(Post(black, Board + "/join", new { invite = cancelled.Text("invite"), acceptRated = true }),
            HttpStatusCode.NotFound, "room_not_found");
        var waiting = await Create(white, rated: true);
        var closed = await Ok(Post(white, TablePath(waiting) + "/leave", new { revision = 0 }));
        Assert.Equal("closed", closed.Text("status"));
        Assert.False(closed.TryGetProperty("ratingResult", out _));
        await Rating(white, 1200, 0);

        var resigned = await Start(white, black, rated: true);
        var path = TablePath(resigned);
        var finished = await Ok(Post(black, path + "/resign", new { revision = 1 }));
        RatedTable(finished, "finished", 2, "result", "ratingResult");
        Assert.Equal(1, finished.At("result", "loserSeat").GetInt32());
        Assert.Equal(0, finished.At("result", "winnerSeat").GetInt32());
        var receipt = Result(finished, "resignation", 0, 1200, 1200, 16);
        Assert.True(JsonElement.DeepEquals(receipt, (await Read(white, path)).GetProperty("ratingResult")));
        await Fault(Post(black, path + "/resign", new { revision = 1 }), HttpStatusCode.Conflict, "stale_room");
        await Rating(white, 1216, 1);
        await Rating(black, 1184, 1);

        var drawn = await Start(white, black, rated: true);
        path = TablePath(drawn);
        string[] repetition = ["g1f3", "g8f6", "f3g1", "f6g8", "g1f3", "g8f6", "f3g1", "f6g8"];
        var step = drawn;
        for (var ply = 0; ply < repetition.Length; ply++)
            step = await Ok(Move(ply % 2 == 0 ? white : black, path, Revision(step), repetition[ply]));
        RatedTable(step, "finished", 9, "turnMotion", "ratingResult");
        Assert.Empty(step.At("position", "winners").EnumerateArray());
        Result(step, "draw", null, 1216, 1184, -1);
        await Rating(white, 1215, 2);
        await Rating(black, 1185, 2);
        PlayerStatsTests.Score(await Read(white, "/api/account/stats"), "chess", 2, 2, 1, 0, 1);
        PlayerStatsTests.Score(await Read(black, "/api/account/stats"), "chess", 2, 2, 0, 1, 1);

        var casual = await Start(white, black, rated: false);
        path = TablePath(casual);
        Assert.False(casual.TryGetProperty("rated", out _));
        Fields(await Ok(Post(white, path + "/exit", new { revision = 1 })), "revision");
        var bot = await Read(black, path);
        Assert.True(bot.GetProperty("seats")[0].GetProperty("bot").GetBoolean());
        Assert.Equal("standard", bot.Text("botDifficulty"));
        var casualFinal = await Ok(Post(black, path + "/resign", new { revision = 2 }));
        Assert.False(casualFinal.TryGetProperty("ratingResult", out _));

        var botTable = await Ok(Post(white, Board + "/tables", new
        {
            game = "chess", variant = "standard", players = 2, bots = true, botDifficulty = "easy"
        }));
        Assert.Equal("easy", botTable.Text("botDifficulty"));
        Assert.False((await Ok(Post(white, TablePath(botTable) + "/resign", new { revision = 0 })))
            .TryGetProperty("ratingResult", out _));
        var unfinished = await Start(white, black, rated: true);
        await Ok(Post(black, "/api/account/sign-out", new { }));
        RatedTable(await Read(white, TablePath(unfinished)), "playing", 1);
        await black.Guest("Signed out");
        await Fault(black.Request(HttpMethod.Get, RatingPath), HttpStatusCode.Forbidden, "account_required");
        await Fault(black.Request(HttpMethod.Get, TablePath(unfinished)), HttpStatusCode.NotFound, "room_not_found");
        await server.StopAsync();
        server.SetClockOffset(65);
        await server.StartAsync();
        await SignIn(server, black, "black@example.test");
        Assert.True(JsonElement.DeepEquals(unfinished, await Read(black, TablePath(unfinished))));
        await Rating(black, 1185, 2);
        await server.StopAsync();
        await Sql(server, "UPDATE BoardTables SET ExpiresAtTicks = 0");
        await server.StartAsync();
        Assert.Equal(0, await Number(server, "SELECT count(*) FROM BoardTables"));
        Assert.Equal(2, await Number(server, "SELECT count(*) FROM ChessRatingResults"));
        Assert.Equal(0, await Number(server, "SELECT count(*) FROM ChessRatingResults WHERE TableId = $id", unfinished.Text("id")));
        await Rating(white, 1215, 2);
        await Rating(black, 1185, 2);
    }

    private static Kestrel Portal() => AccountTestMail.Configure(new Kestrel()
        .WithSetting("GamePortal__Enabled", "true").WithSetting("BASE_URL", Mount));

    private static async Task<User> Guest(Kestrel server, string name)
    {
        var user = new User(server, Mount);
        await user.Guest(name);
        return user;
    }

    private static async Task<User> Account(Kestrel server, string name, string email)
    {
        var user = await Guest(server, name);
        await SignIn(server, user, email);
        return user;
    }

    private static async Task SignIn(Kestrel server, User user, string email)
    {
        using var requested = await Post(user, "/api/account/code", new { email });
        Assert.Equal(HttpStatusCode.Accepted, requested.StatusCode);
        var code = await AccountTestMail.TakeAsync(server, email);
        var verified = await Ok(Post(user, "/api/account/verify", new { code, remember = true }));
        Assert.Equal("account", verified.Text("kind"));
    }

    private static Task<JsonElement> Create(User user, bool rated) =>
        Ok(Post(user, Board + "/tables", new { game = "chess", variant = "standard", players = 2, bots = false, rated }));

    private static async Task<JsonElement> Start(User white, User black, bool rated)
    {
        var waiting = await Create(white, rated);
        var invite = waiting.Text("invite");
        object body = rated ? new { invite, acceptRated = true } : new { invite };
        return await Ok(Post(black, Board + "/join", body));
    }

    private static string TablePath(JsonElement table) => Board + "/tables/" + table.Text("id");
    private static long Revision(JsonElement table) => table.GetProperty("revision").GetInt64();
    private static Task<HttpResponseMessage> Move(User user, string path, long revision, string moveId) =>
        Post(user, path + "/moves", new { revision, moveId });

    private static Task<JsonElement> Pulse(User user, bool busy = false) =>
        Ok(Post(user, "/api/social/presence", new { tabId = "rated-chess", active = true, busy, available = true }));

    private static async Task<string> Offer(User host, JsonElement presence, string name, string tableId)
    {
        var player = Assert.Single(presence.GetProperty("players").EnumerateArray(), p => p.Text("displayName") == name);
        var offered = await Ok(Post(host, Invites, new { playerId = player.Text("id"), game = "chess", tableId }));
        Fields(offered, "id");
        return offered.Text("id");
    }

    private static Task<HttpResponseMessage> Accept(User user, string id, object? body = null) =>
        Post(user, Invites + "/" + id + "/accept", body);

    private static void RatedTable(JsonElement table, string status, long revision, params string[] optionalFields)
    {
        Fields(table, ["id", "game", "variant", "revision", "status", "seat", "hostSeat", "invite", "seats", "position",
            "rated", .. optionalFields]);
        Assert.Equal(status, table.Text("status"));
        Assert.Equal(revision, Revision(table));
        Assert.True(table.GetProperty("rated").GetBoolean());
        Assert.Equal(JsonValueKind.Null, table.GetProperty("invite").ValueKind);
        Assert.False(table.TryGetProperty("botDifficulty", out _));
        Assert.Equal(2, table.GetProperty("seats").GetArrayLength());
        Assert.All(table.GetProperty("seats").EnumerateArray(), seat =>
        {
            Fields(seat, "seat", "name", "bot", "occupied");
            Assert.False(seat.GetProperty("bot").GetBoolean());
            Assert.True(seat.GetProperty("occupied").GetBoolean());
        });
    }

    private static JsonElement Result(JsonElement table, string cause, int? winner, int whiteBefore, int blackBefore, int delta)
    {
        var result = table.GetProperty("ratingResult");
        Fields(result, "cause", "winnerSeat", "changes");
        Assert.Equal(cause, result.Text("cause"));
        var wireWinner = result.GetProperty("winnerSeat");
        Assert.Equal(winner, wireWinner.ValueKind == JsonValueKind.Null ? (int?)null : wireWinner.GetInt32());
        var changes = result.GetProperty("changes");
        Assert.Equal(2, changes.GetArrayLength());
        foreach (var (seat, before, change) in new[] { (0, whiteBefore, delta), (1, blackBefore, -delta) })
        {
            var value = changes[seat];
            Fields(value, "seat", "before", "after", "delta");
            Assert.Equal((seat, before, before + change, change), (value.GetProperty("seat").GetInt32(),
                value.GetProperty("before").GetInt32(), value.GetProperty("after").GetInt32(), value.GetProperty("delta").GetInt32()));
        }
        return result;
    }

    private static async Task Rating(User user, int elo, int ratedGames)
    {
        var rating = await Read(user, RatingPath);
        Fields(rating, "elo", "ratedGames");
        Assert.Equal((elo, ratedGames), (rating.GetProperty("elo").GetInt32(), rating.GetProperty("ratedGames").GetInt32()));
    }

    private static void Fields(JsonElement value, params string[] fields) =>
        Assert.Equal(fields.Order(StringComparer.Ordinal), value.EnumerateObject().Select(p => p.Name).Order(StringComparer.Ordinal));

    private static Task<HttpResponseMessage> Post(User user, string path, object? body) => user.Request(HttpMethod.Post, path, body);
    private static Task<JsonElement> Read(User user, string path) => Ok(user.Request(HttpMethod.Get, path));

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

    private static async Task<long> Number(Kestrel server, string sql, string? id = null) =>
        Assert.IsType<long>(await Sql(server, sql, id));

    private static async Task<object?> Sql(Kestrel server, string sql, string? id = null)
    {
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = Path.Combine(server.DataDirectory, "mahjong.db"), Pooling = false
        }.ConnectionString);
        await connection.OpenAsync();
        await using var command = connection.CreateCommand();
        command.CommandText = sql;
        if (id is not null) command.Parameters.AddWithValue("$id", id);
        return await command.ExecuteScalarAsync();
    }
}
