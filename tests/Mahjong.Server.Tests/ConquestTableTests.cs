using System.Net;
using System.Text;
using System.Text.Json;
using JadeCourt.Games.Conquest;
using Microsoft.Data.Sqlite;
using static Mahjong.Server.Tests.BoardTableTests;

namespace Mahjong.Server.Tests;

public sealed class ConquestTableTests
{
    private const string Api = "/api/conquest";

    [Fact]
    public async Task AttackCommitsOnceAndPendingOccupationSurvivesRestart()
    {
        const string mount = "/game-portal";
        await using var server = MountedServer(mount);
        await server.StartAsync();
        var host = await Enter(server, mount, "Host");
        var peer = await Enter(server, mount, "Peer");
        var started = await CreatePair(host, peer);
        var id = started.Text("id")!;
        var path = Api + "/tables/" + id;
        await RestoreCheckpoint(server, id, ConquestGame.Start(2, seed: 0));
        var table = await Read(host, path);
        var initial = AssertPosition(table, 0, defaultNextHost: 1);
        Assert.Equal("deploy", initial.Text("phase"));
        var draft = Rows(Legal(initial), "deploy").Single(choice => Number(choice, "to") == 1);
        Assert.Equal(4, Number(draft, "max"));
        table = await Act(host, path, table, new { kind = "deploy", to = 1, count = 4 });
        Assert.Equal("attack", Position(table).Text("phase"));
        Assert.Equal(Number(Territory(initial, 1), "troops") + 4, Number(Territory(Position(table), 1), "troops"));
        var attack = new { kind = "attack", from = 1, to = 0, count = 3 };
        var revision = Revision(table);

        await Error(await SendAction(peer, path, revision, attack), HttpStatusCode.BadRequest, "not_your_turn");
        await Error(await host.Request(HttpMethod.Post, path + "/actions", new { revision, action = attack },
            origin: "https://different-origin.invalid"), HttpStatusCode.Forbidden, "forbidden");
        await Error(await SendAction(host, path, revision, new { kind = "attack", from = 1, to = 0, count = 4 }),
            HttpStatusCode.BadRequest, "illegal_action");
        foreach (var malformed in new[]
        {
            """{"kind":"attack","from":1,"to":0,"count":3,"attackDice":[6,6,6]}""",
            """{"kind":"attack","from":1,"to":0,"count":3,"seed":0}""",
            """{"kind":"attack","from":1,"to":0,"count":3,"revision":0}""",
            """{"kind":"attack","from":1,"to":0,"count":3,"count":3}""",
            """{"kind":"attack","from":24,"to":0,"count":3}""",
            """{"kind":"attack","from":1,"to":0,"count":null}""",
            """{"kind":"attack","from":1,"to":0,"count":2166}""",
            """{"kind":"attack","from":1,"to":0,"count":1.5}""",
            """{"kind":"attack","from":1,"to":0,"count":0}""",
            """{"kind":"roll","from":1,"to":0,"count":3}""",
            """{"kind":"attack","from":1,"to":0,"count":3}""" + new string(' ', 4096),
            "null"
        })
        {
            using var content = new StringContent($$"""{"revision":{{revision}},"action":{{malformed}}}""",
                Encoding.UTF8, "application/json");
            await Error(await host.Request(HttpMethod.Post, path + "/actions", content),
                HttpStatusCode.BadRequest, "invalid_request");
        }
        Assert.True(JsonElement.DeepEquals(table, await Read(host, path)));

        table = await Act(host, path, table, attack);
        table = await Act(host, path, table, attack);
        revision = Revision(table);
        var attempts = await Task.WhenAll(SendAction(host, path, revision, attack), SendAction(host, path, revision, attack));
        var rolled = await Ok(Assert.Single(attempts, result => result.StatusCode == HttpStatusCode.OK));
        await Error(Assert.Single(attempts, result => result.StatusCode != HttpStatusCode.OK),
            HttpStatusCode.Conflict, "stale_room");
        Assert.Equal(revision + 1, Revision(rolled));
        var pending = AssertPosition(rolled, 0, defaultNextHost: 1);
        Assert.Equal("occupy", pending.Text("phase"));
        var occupation = Legal(pending).GetProperty("occupy");
        Assert.Equal((1, 0, 6), (Number(occupation, "from"), Number(occupation, "to"), Number(occupation, "max")));
        var battles = Rows(pending, "recentBattles").ToArray();
        Assert.Equal(3, battles.Length);
        Assert.True(JsonElement.DeepEquals(battles[0], Rows(Position(table), "recentBattles").First()));
        AssertBattle(battles[^1], 0, 1, 0, 3);
        Assert.True(Flag(battles[^1], "captured"));
        var observed = await Read(peer, path);
        Assert.Equal(Revision(rolled), Revision(observed));
        AssertSamePublic(pending, AssertPosition(observed, 1));
        Assert.True(JsonElement.DeepEquals(rolled, await Read(host, path)));

        await server.StopAsync();
        await server.StartAsync();
        await AssertSave(host, id, 2);
        await AssertSave(peer, id, 2);
        Assert.True(JsonElement.DeepEquals(rolled, await Read(host, path)));
        var occupied = await Act(host, path, rolled, new { kind = "occupy", count = 1 });
        Assert.Equal("attack", Position(occupied).Text("phase"));
        Assert.Equal(1, Number(Territory(Position(occupied), 0), "troops"));
        Assert.True(JsonElement.DeepEquals(pending.GetProperty("recentBattles"), Position(occupied).GetProperty("recentBattles")));
        await Error(await host.Request(HttpMethod.Post, path + "/next", new { revision = Revision(occupied) }),
            HttpStatusCode.NotFound, "invalid_request");

        await Exit(host, path, occupied);
        var sole = await Read(peer, path);
        Assert.True(Flag(sole.GetProperty("seats")[0], "bot"));
        Assert.Equal(1, Number(sole, "hostSeat"));
        var afterBot = AssertPosition(sole, 1);
        Assert.Equal(("deploy", 1, 2), (afterBot.Text("phase"), Number(afterBot, "turnSeat"), Number(afterBot, "turn")));
        var retained = Rows(afterBot, "recentBattles").Take(battles.Length).ToArray();
        Assert.Equal(battles.Length, retained.Length);
        Assert.All(battles.Zip(retained), pair => Assert.True(JsonElement.DeepEquals(pair.First, pair.Second)));
        var beforeExit = await Stored(server, id);
        await Exit(peer, path, sole);
        var afterExit = await Stored(server, id);
        Assert.Equal(("closed", "left", (string?)null), (afterExit.Status, afterExit.EndReason, afterExit.Invite));
        Assert.True(beforeExit.Checkpoint == afterExit.Checkpoint, "Last exit advanced the stored game.");
        await Error(await peer.Request(HttpMethod.Get, path), HttpStatusCode.NotFound, "room_not_found");
        await AssertNoSave(host);
        await AssertNoSave(peer);
    }

    [Fact]
    public async Task SixSeatLinksAndRecipientInvitePreserveTheExactTableThroughSelectedHostExit()
    {
        const string mount = "/portal";
        await using var server = MountedServer(mount);
        await server.StartAsync();
        var guests = new User[6];
        for (var seat = 0; seat < guests.Length; seat++)
            guests[seat] = await Enter(server, mount, $"Player {seat}");
        var host = guests[0];
        var chosen = guests[5];
        var outsider = await Enter(server, mount, "Outsider");
        foreach (var players in new[] { 1, 7 })
            await Error(await host.Request(HttpMethod.Post, Api + "/tables", new { players, bots = false }),
                HttpStatusCode.BadRequest, "invalid_request");
        await Error(await host.Request(HttpMethod.Post, Api + "/tables", new { players = 6, bots = true, seed = 0 }),
            HttpStatusCode.BadRequest, "invalid_request");

        var decoy = await Post(host, Api + "/tables", new { players = 6, bots = false });
        var waiting = await Post(host, Api + "/tables", new { players = 6, bots = false });
        var id = waiting.Text("id")!;
        var path = Api + "/tables/" + id;
        var invite = waiting.Text("invite");
        Assert.NotEqual(id, invite);
        Assert.Equal("waiting", waiting.Text("status"));
        Assert.Equal(JsonValueKind.Null, waiting.GetProperty("position").ValueKind);
        await Error(await new User(server, mount).Request(HttpMethod.Get, path), HttpStatusCode.Unauthorized, "not_authenticated");
        await Error(await outsider.Request(HttpMethod.Post, Api + "/join", new { invite = id }),
            HttpStatusCode.NotFound, "room_not_found");
        for (var seat = 1; seat < 5; seat++)
        {
            var joined = await Post(guests[seat], Api + "/join", new { invite });
            Assert.Equal((id, (long)seat, seat, "waiting"),
                (joined.Text("id"), Revision(joined), Number(joined, "seat"), joined.Text("status")));
        }
        const string social = "/api/social";
        await Post(chosen, social + "/presence", new { tabId = "chosen", active = true, busy = false, available = true });
        var presence = await Post(host, social + "/presence", new { tabId = "host", active = true, busy = true, available = true });
        var playerId = Assert.Single(Rows(presence, "players"), row => row.Text("displayName") == "Player 5").Text("id");
        var offer = await Post(host, social + "/invites", new { playerId, game = "conquest", tableId = id });
        var accept = social + "/invites/" + offer.Text("id") + "/accept";
        await Error(await outsider.Request(HttpMethod.Post, accept, new { }), HttpStatusCode.NotFound, "invite_unavailable");
        await Error(await chosen.Request(HttpMethod.Get, path), HttpStatusCode.NotFound, "room_not_found");
        var receipt = await Post(chosen, accept, new { });
        AssertFields(receipt, "game", "tableId");
        Assert.Equal(("conquest", id), (receipt.Text("game"), receipt.Text("tableId")));
        Assert.True(JsonElement.DeepEquals(receipt, await Post(chosen, accept, new { })));
        Assert.True(JsonElement.DeepEquals(decoy, await Read(host, Api + "/tables/" + decoy.Text("id"))));
        await Error(await outsider.Request(HttpMethod.Post, Api + "/join", new { invite }),
            HttpStatusCode.NotFound, "room_not_found");

        var table = await Read(host, path);
        Assert.Equal("playing", table.Text("status"));
        Assert.Equal(5, Revision(table));
        var initial = AssertPosition(table, 0, defaultNextHost: 1);
        Assert.Equal(Enumerable.Range(0, 6).Select(seat => $"Player {seat}"), Rows(table, "seats").Select(row => row.Text("name")));
        Assert.All(Rows(table, "seats"), row => Assert.True(Flag(row, "occupied") && !Flag(row, "bot")));
        await AssertSave(host, id, 6);
        await AssertSave(chosen, id, 6);
        await AssertNoSave(outsider);

        var turnSeat = Number(initial, "turnSeat");
        var actor = guests[turnSeat];
        table = await Read(actor, path);
        var deployed = Rows(Legal(Position(table)), "deploy").First(row => Rows(Territory(initial, Number(row, "to")), "neighbors")
            .Any(neighbor => Number(Territory(initial, neighbor.GetInt32()), "seat") != turnSeat));
        var source = Number(deployed, "to");
        table = await Act(actor, path, table, new { kind = "deploy", to = source, count = Number(deployed, "max") });
        var attack = Rows(Legal(Position(table)), "attacks").First(row => Number(row, "from") == source);
        var target = Number(attack, "to");
        var count = Number(attack, "max");
        table = await Act(actor, path, table, new { kind = "attack", from = source, to = target, count });
        AssertBattle(Assert.Single(Rows(Position(table), "recentBattles")), turnSeat, source, target, count);
        var bystander = turnSeat == 5 ? 1 : 5;
        AssertSamePublic(Position(table), AssertPosition(await Read(guests[bystander], path), bystander));
        if (turnSeat == 0)
        {
            if (Position(table).Text("phase") == "occupy")
                table = await Act(actor, path, table, new { kind = "occupy", count = 1 });
            table = await Act(actor, path, table, new { kind = "endAttack" });
            table = await Act(actor, path, table, new { kind = "endTurn" });
        }
        var activeSeat = Number(Position(table), "turnSeat");
        Assert.NotEqual(0, activeSeat);
        var active = guests[activeSeat];
        var before = await Read(active, path);
        await Exit(host, path, before, nextHostSeat: 5);
        var promoted = await Read(chosen, path);
        Assert.Equal(5, Number(promoted, "hostSeat"));
        Assert.Equal(1, Number(promoted, "defaultNextHostSeat"));
        Assert.True(Flag(promoted.GetProperty("seats")[0], "bot"));
        Assert.Equal(Revision(before) + 1, Revision(promoted));
        Assert.True(JsonElement.DeepEquals(Position(before), Position(await Read(active, path))));
        await Error(await host.Request(HttpMethod.Get, path), HttpStatusCode.NotFound, "room_not_found");
        await AssertSave(host, decoy.Text("id")!, 6);
        await AssertSave(chosen, id, 6);

        var closed = await Post(active, path + "/leave", new { revision = Revision(promoted) });
        Assert.Equal(("closed", "left"), (closed.Text("status"), closed.Text("endReason")));
        var terminal = AssertPosition(closed, activeSeat);
        Assert.True(JsonElement.DeepEquals(Position(before).GetProperty("territories"), terminal.GetProperty("territories")));
        Assert.True(JsonElement.DeepEquals(Position(before).GetProperty("recentBattles"), terminal.GetProperty("recentBattles")));
        await AssertNoSave(chosen);
    }

    [Fact]
    public async Task BattleHistoryKeepsItsNewestSixteenAndTurnLimitCommitsFinishedStatus()
    {
        const string mount = "/portal";
        var (checkpoint, actorSeat, source, target) = BeforeTurnLimitBattle();
        await using var server = MountedServer(mount);
        await server.StartAsync();
        var users = new[] { await Enter(server, mount, "Host"), await Enter(server, mount, "Peer") };
        var started = await CreatePair(users[0], users[1]);
        var id = started.Text("id")!;
        var path = Api + "/tables/" + id;
        await RestoreCheckpoint(server, id, checkpoint);
        var actor = users[actorSeat];
        var before = await Read(actor, path);
        var earlier = Rows(Position(before), "recentBattles").ToArray();
        Assert.Equal(Enumerable.Range(1, 16), earlier.Select(row => Number(row, "turn")));
        var table = await Act(actor, path, before, new { kind = "attack", from = source, to = target, count = 1 });
        var recent = Rows(Position(table), "recentBattles").ToArray();
        Assert.Equal(16, recent.Length);
        Assert.All(earlier.Skip(1).Zip(recent), pair => Assert.True(JsonElement.DeepEquals(pair.First, pair.Second)));
        Assert.Equal(120, Number(recent[^1], "turn"));
        AssertBattle(recent[^1], actorSeat, source, target, 1);
        if (Position(table).Text("phase") == "occupy")
            table = await Act(actor, path, table, new { kind = "occupy", count = 1 });
        table = await Act(actor, path, table, new { kind = "endAttack" });
        var fortifying = Position(table);
        var route = Rows(Legal(fortifying), "fortifies").First();
        var from = Number(route, "from");
        var to = Number(route, "to");
        var count = Number(route, "max");
        var finished = await Act(actor, path, table, new { kind = "fortify", from, to, count });
        Assert.Equal("finished", finished.Text("status"));
        var terminal = AssertPosition(finished, actorSeat);
        Assert.Equal(("finished", "turnLimit", 120), (terminal.Text("phase"), terminal.Text("endReason"), Number(terminal, "turn")));
        Assert.Equal(Number(Territory(fortifying, from), "troops") - count, Number(Territory(terminal, from), "troops"));
        Assert.Equal(Number(Territory(fortifying, to), "troops") + count, Number(Territory(terminal, to), "troops"));
        Assert.True(JsonElement.DeepEquals(finished, await Read(actor, path)));
        await Error(await SendAction(actor, path, Revision(finished), new { kind = "endTurn" }),
            HttpStatusCode.BadRequest, "game_finished");
        await AssertNoSave(users[0]);
        await AssertNoSave(users[1]);
    }

    private static (string Checkpoint, int Actor, int From, int To) BeforeTurnLimitBattle()
    {
        var checkpoint = ConquestGame.Start(2, seed: 0);
        for (var turn = 1; turn <= 120; turn++)
        {
            var actor = ConquestGame.View(checkpoint, 0).TurnSeat!.Value;
            var position = ConquestGame.View(checkpoint, actor);
            var deploy = position.LegalActions.Deploy.First(option => position.Territories[option.To].Neighbors
                .Any(neighbor => position.Territories[neighbor].Seat != actor));
            checkpoint = ConquestGame.Apply(checkpoint, actor, new(ConquestActionKind.Deploy, To: deploy.To, Count: deploy.Max));
            if (turn <= 16 || turn == 120)
            {
                var attack = ConquestGame.View(checkpoint, actor).LegalActions.Attacks.First(move => move.From == deploy.To);
                if (turn == 120) return (checkpoint, actor, attack.From, attack.To);
                checkpoint = ConquestGame.Apply(checkpoint, actor, new(ConquestActionKind.Attack, attack.From, attack.To, 1));
                if (ConquestGame.View(checkpoint, actor).Phase == "occupy")
                    checkpoint = ConquestGame.Apply(checkpoint, actor, new(ConquestActionKind.Occupy, Count: 1));
            }
            checkpoint = ConquestGame.Apply(checkpoint, actor, new(ConquestActionKind.EndAttack));
            checkpoint = ConquestGame.Apply(checkpoint, actor, new(ConquestActionKind.EndTurn));
        }
        throw new InvalidOperationException("Did not reach the turn limit.");
    }

    private static JsonElement AssertPosition(JsonElement table, int viewer, int? defaultNextHost = null)
    {
        SeatedExitTests.AssertTableFields(table, defaultNextHost);
        Assert.Equal(viewer, Number(table, "seat"));
        Assert.Null(table.Text("invite"));
        Assert.All(Rows(table, "seats"), row => AssertFields(row, "seat", "name", "bot", "occupied"));
        var position = Position(table);
        AssertFields(position, "phase", "turnSeat", "turn", "winnerSeat", "endReason", "regions", "territories",
            "seats", "reinforcements", "recentBattles", "legalActions");
        Assert.All(Rows(position, "regions"), row => AssertFields(row, "id", "name", "bonus"));
        var territories = Rows(position, "territories").ToArray();
        Assert.Equal(Enumerable.Range(0, 24), territories.Select(row => Number(row, "id")).Order());
        Assert.All(territories, row => AssertFields(row, "id", "name", "region", "x", "y", "seat", "troops", "neighbors"));
        Assert.All(Rows(position, "seats"), row => AssertFields(row, "seat", "territories", "troops", "eliminated"));
        Assert.InRange(Rows(position, "recentBattles").Count(), 0, 16);
        var legal = Legal(position);
        AssertFields(legal, "deploy", "attacks", "occupy", "fortifies", "canEndAttack", "canEndTurn");
        Assert.All(Rows(legal, "deploy"), row => AssertFields(row, "to", "max"));
        foreach (var key in new[] { "attacks", "fortifies" })
            Assert.All(Rows(legal, key), row => AssertFields(row, "from", "to", "max"));
        if (legal.GetProperty("occupy") is { ValueKind: JsonValueKind.Object } occupy)
            AssertFields(occupy, "from", "to", "max");
        var turnSeat = position.GetProperty("turnSeat");
        if (table.Text("status") != "playing") Assert.Equal(JsonValueKind.Null, turnSeat.ValueKind);
        if (turnSeat.ValueKind != JsonValueKind.Number || turnSeat.GetInt32() != viewer)
        {
            foreach (var key in new[] { "deploy", "attacks", "fortifies" }) Assert.Empty(Rows(legal, key));
            Assert.Equal(JsonValueKind.Null, legal.GetProperty("occupy").ValueKind);
            Assert.False(Flag(legal, "canEndAttack"));
            Assert.False(Flag(legal, "canEndTurn"));
        }
        return position;
    }

    private static void AssertBattle(JsonElement battle, int seat, int from, int to, int count)
    {
        AssertFields(battle, "turn", "from", "to", "attackerSeat", "defenderSeat", "attackDice", "defenseDice",
            "attackerLosses", "defenderLosses", "captured");
        Assert.Equal((seat, from, to), (Number(battle, "attackerSeat"), Number(battle, "from"), Number(battle, "to")));
        Assert.NotEqual(seat, Number(battle, "defenderSeat"));
        var attacks = Rows(battle, "attackDice").ToArray();
        var defenses = Rows(battle, "defenseDice").ToArray();
        Assert.Equal(count, attacks.Length);
        Assert.InRange(defenses.Length, 1, 3);
        Assert.All(attacks.Concat(defenses), die => Assert.InRange(die.GetInt32(), 1, 6));
        Assert.Equal(Math.Min(count, defenses.Length), Number(battle, "attackerLosses") + Number(battle, "defenderLosses"));
    }

    private static void AssertSamePublic(JsonElement expected, JsonElement another)
    {
        foreach (var field in expected.EnumerateObject().Where(field => field.Name != "legalActions"))
            Assert.True(JsonElement.DeepEquals(field.Value, another.GetProperty(field.Name)), $"Mismatched public {field.Name}.");
    }

    private static async Task AssertSave(User user, string id, int players)
    {
        Assert.Equal(id, (await Read(user, Api + "/resume")).Text("tableId"));
        var save = Assert.Single(Rows(await Read(user, "/api/saves"), "saves"));
        AssertFields(save, "game", "tableId", "variant", "players", "botDifficulty", "canStartFresh");
        Assert.Equal(("conquest", id, players, false), (save.Text("game"), save.Text("tableId"), Number(save, "players"),
            Flag(save, "canStartFresh")));
        Assert.Null(save.Text("variant"));
        Assert.Null(save.Text("botDifficulty"));
    }

    private static async Task AssertNoSave(User user)
    {
        Assert.Null((await Read(user, Api + "/resume")).Text("tableId"));
        Assert.Empty(Rows(await Read(user, "/api/saves"), "saves"));
    }

    private static Kestrel MountedServer(string mount)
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

    private static async Task<JsonElement> CreatePair(User host, User peer)
    {
        var waiting = await Post(host, Api + "/tables", new { players = 2, bots = false });
        return await Post(peer, Api + "/join", new { invite = waiting.Text("invite") });
    }

    private static SqliteConnection Store(Kestrel server) => new(new SqliteConnectionStringBuilder
    {
        DataSource = Path.Combine(server.DataDirectory, "portal", "mahjong.db"), Mode = SqliteOpenMode.ReadWrite, Pooling = false
    }.ToString());

    private static async Task RestoreCheckpoint(Kestrel server, string id, string checkpoint)
    {
        await server.StopAsync();
        await using (var db = Store(server))
        {
            await db.OpenAsync();
            await using var update = db.CreateCommand();
            update.CommandText = "UPDATE SeatedTables SET Checkpoint=$checkpoint WHERE Id=$id AND Game='conquest'";
            update.Parameters.AddWithValue("$checkpoint", checkpoint);
            update.Parameters.AddWithValue("$id", id);
            Assert.Equal(1, await update.ExecuteNonQueryAsync());
        }
        await server.StartAsync();
    }

    private static async Task<(string Status, string Checkpoint, string? EndReason, string? Invite)> Stored(Kestrel server, string id)
    {
        await using var db = Store(server);
        await db.OpenAsync();
        await using var command = db.CreateCommand();
        command.CommandText = "SELECT Status,Checkpoint,EndReason,InviteCode FROM SeatedTables WHERE Id=$id AND Game='conquest'";
        command.Parameters.AddWithValue("$id", id);
        await using var row = await command.ExecuteReaderAsync();
        Assert.True(await row.ReadAsync());
        return (row.GetString(0), row.GetString(1), row.IsDBNull(2) ? null : row.GetString(2), row.IsDBNull(3) ? null : row.GetString(3));
    }

    private static async Task Exit(User user, string path, JsonElement table, int? nextHostSeat = null)
    {
        var revision = Revision(table);
        object body = nextHostSeat is { } seat ? new { revision, nextHostSeat = seat } : new { revision };
        var receipt = await Post(user, path + "/exit", body);
        AssertFields(receipt, "revision");
        Assert.Equal(revision + 1, Revision(receipt));
    }

    private static async Task<JsonElement> Act(User user, string path, JsonElement table, object action)
    {
        var revision = Revision(table);
        var result = await Ok(await SendAction(user, path, revision, action));
        Assert.Equal(revision + 1, Revision(result));
        return result;
    }

    private static Task<HttpResponseMessage> SendAction(User user, string path, long revision, object action) =>
        user.Request(HttpMethod.Post, path + "/actions", new { revision, action });

    private static async Task<JsonElement> Post(User user, string path, object body) => await Ok(await user.Request(HttpMethod.Post, path, body));
    private static async Task<JsonElement> Read(User user, string path) => await Ok(await user.Request(HttpMethod.Get, path));
    private static JsonElement Position(JsonElement table) => table.GetProperty("position");
    private static JsonElement Legal(JsonElement position) => position.GetProperty("legalActions");
    private static JsonElement Territory(JsonElement position, int id) => Rows(position, "territories").Single(row => Number(row, "id") == id);
    private static JsonElement.ArrayEnumerator Rows(JsonElement node, string key) => node.GetProperty(key).EnumerateArray();
    private static int Number(JsonElement node, string key) => node.GetProperty(key).GetInt32();
    private static bool Flag(JsonElement node, string key) => node.GetProperty(key).GetBoolean();
    private static long Revision(JsonElement table) => table.GetProperty("revision").GetInt64();
    private static void AssertFields(JsonElement source, params string[] exact) =>
        Assert.Equal(exact.Order(StringComparer.Ordinal), source.EnumerateObject().Select(field => field.Name).Order(StringComparer.Ordinal));
}
