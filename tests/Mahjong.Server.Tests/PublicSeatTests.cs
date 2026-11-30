using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Mahjong.Rules;
using Microsoft.Data.Sqlite;

namespace Mahjong.Server.Tests;

public sealed class PublicSeatTests
{
    [Fact]
    public async Task WaitingHostCanPublishInPlaceAndTheirOldShareLinkStopsAdmittingGuests()
    {
        const string mount = "/game-portal";
        await using var server = Mounted(mount);
        await server.StartAsync();
        var owner = await Guest(server, mount, "Private host");
        var peer = await Guest(server, mount, "Remaining member");
        var outsider = await Guest(server, mount, "New player");
        using var host = await owner.Connect();
        using var member = await peer.Connect();
        using var observer = await outsider.Connect();
        var waiting = await Create(host, "invite", 4, bots: false, ChangshaEngine.TwoTileKongProfile);
        var roomId = waiting.Text("roomId");
        var inviteCode = waiting.Private().Text("inviteCode");
        Assert.False(string.IsNullOrEmpty(inviteCode));
        Assert.Empty(await List(outsider));
        NoMetadata(await observer.Command("joinRoom", new { roomId }), "room_not_found");
        (await member.Command("joinRoom", new { inviteCode })).Ok();
        waiting = await Ready(host, host, await host.Snapshot());
        waiting = await Ready(host, member, waiting);
        var expectedRoomRevision = waiting.RoomRevision();
        var publish = new { roomId, expectedRoomRevision };
        await member.Snapshot(s => s.RoomRevision() == expectedRoomRevision);

        NoMetadata(await observer.Command("makePublic", publish), "room_not_found");
        using (var unattached = await owner.Connect())
            NoMetadata(await unattached.Command("makePublic", publish), "invalid_state");
        foreach (var malformed in new object[] { new { roomId }, new { roomId, expectedRoomRevision, visibility = "public" } })
            NoMetadata(await host.Command("makePublic", malformed), "invalid_request");
        Assert.Equal("forbidden", (await member.Command("makePublic", publish)).Error());
        Assert.Null((await member.Snapshot()).Private().Text("inviteCode"));
        Assert.Equal("stale_room",
            (await host.Command("makePublic", publish with { expectedRoomRevision = expectedRoomRevision - 1 })).Error());
        Assert.Equal(inviteCode, (await host.Snapshot()).Private().Text("inviteCode"));
        Assert.Empty(await List(outsider));

        var requestId = Guid.NewGuid();
        var ack = await host.Command("makePublic", publish, requestId);
        ack.Ok();
        Assert.Equal(expectedRoomRevision + 1, ack.RoomRevision());
        Assert.Equal(waiting.GameRevision(), ack.GameRevision());
        var published = await host.Snapshot();
        Assert.Equal(roomId, published.Text("roomId"));
        AssertRosterOnly(waiting, published, [0, 0, 0, 0]);
        Assert.Equal(waiting.At("room", "seats").GetRawText(), published.At("room", "seats").GetRawText());
        Assert.Equal(waiting.At("room", "nextDealerSeat").GetRawText(), published.At("room", "nextDealerSeat").GetRawText());
        Assert.Equal("public", published.At("room", "visibility").GetString());
        Assert.Null(published.Private().Text("inviteCode"));
        var memberView = await member.Snapshot();
        Assert.Equal(ack.RoomRevision(), memberView.RoomRevision());
        Assert.Equal("public", memberView.At("room", "visibility").GetString());
        Assert.Null(memberView.Private().Text("inviteCode"));
        AssertRow(Assert.Single(await List(outsider)), roomId, "waiting", "Private host", occupied: 2, bots: 0,
            rulesVersion: ChangshaEngine.TwoTileKongProfile);

        Assert.Equal(ack.GetRawText(), (await host.Command("makePublic", publish, requestId)).GetRawText());
        Assert.Equal(ack.RoomRevision(), (await host.Snapshot()).RoomRevision());
        NoMetadata(await host.Command("makePublic", Revision(published), requestId), "request_conflict");
        Assert.Equal("invalid_state", (await host.Command("makePublic", Revision(published))).Error());
        Assert.Equal(ack.RoomRevision(), (await host.Snapshot()).RoomRevision());
        NoMetadata(await observer.Command("joinRoom", new { inviteCode }), "room_not_found");
        NoMetadata(await observer.Sync(roomId), "room_not_found");
        Assert.Null((await outsider.Guest()).Text("resumeRoomId"));
        await NoSnapshot(observer);

        (await observer.Command("joinRoom", new { roomId })).Ok();
        var joined = await observer.Snapshot();
        Assert.Equal(2, Seat(joined));
        Assert.Null(joined.Private().Text("inviteCode"));
        (await host.Command("leaveRoom", Revision(joined))).Ok();
        var transferred = await member.Snapshot(s => s.Chair(0).Text("kind") == "open");
        Assert.Equal(1, transferred.At("room", "hostSeat").GetInt32());
        Assert.Equal("waiting", transferred.Status());
        Assert.Null(transferred.Private().Text("inviteCode"));
        Assert.Null((await owner.Guest()).Text("resumeRoomId"));
        Assert.Empty(await Saves(owner));
        AssertRow(Assert.Single(await List(outsider)), roomId, "waiting", "Remaining member", occupied: 2, bots: 0,
            rulesVersion: ChangshaEngine.TwoTileKongProfile);
    }

    [Fact]
    public async Task LivePublicationKeepsThePausedHandAndEnablesBotAdmissionAcrossRecovery()
    {
        const string mount = "/portal";
        const string profile = ChangshaEngine.TwoTileKongProfile;
        await using var server = Mounted(mount);
        await server.StartAsync();
        var owner = await Guest(server, mount, "Playing host");
        var outsider = await Guest(server, mount, "Applicant");
        using var host = await owner.Connect();
        using var observer = await outsider.Connect();
        var playing = await StartWithProfile(host, "invite", 4, profile);
        var roomId = playing.Text("roomId");
        var inviteCode = playing.Private().Text("inviteCode");
        var paused = await Pause(host, playing);
        Assert.Empty(await List(outsider));
        NoMetadata(await observer.Command("joinRoom", new { roomId, takeBot = true }), "room_not_found");

        var publish = Revision(paused);
        var requestId = Guid.NewGuid();
        var lease = host.Lease;
        var ack = await host.Command("makePublic", publish, requestId);
        ack.Ok();
        var published = await host.Snapshot();
        AssertRosterOnly(paused, published, [0, 0, 0, 0]);
        Assert.Equal(paused.At("self", "hand").GetRawText(), published.At("self", "hand").GetRawText());
        Assert.Equal(profile, published.At("room", "rulesVersion").GetString());
        Assert.Equal("public", published.At("room", "visibility").GetString());
        Assert.Null(published.Private().Text("inviteCode"));
        AssertRow(Assert.Single(await List(outsider)), roomId, "playing", "Playing host", occupied: 4, bots: 3, profile);
        NoMetadata(await observer.Command("joinRoom", new { inviteCode }), "room_not_found");
        NoMetadata(await observer.Command("joinRoom", new { roomId }), "invalid_state");
        NoMetadata(await observer.Sync(roomId), "room_not_found");

        await server.StopAsync();
        await server.StartAsync();
        using var resumedHost = await owner.Connect();
        using var resumedObserver = await outsider.Connect();
        var recovered = await Sync(resumedHost, roomId);
        Assert.Equal(published.RoomRevision(), recovered.RoomRevision());
        Assert.Equal(published.GameRevision(), recovered.GameRevision());
        Assert.Equal(published.GetProperty("room").GetRawText(), recovered.GetProperty("room").GetRawText());
        Assert.Equal(published.Table().GetRawText(), recovered.Table().GetRawText());
        Assert.Equal(published.Private().GetRawText(), recovered.Private().GetRawText());
        Assert.Equal(ack.GetRawText(), (await resumedHost.Command("makePublic", publish, requestId, lease)).GetRawText());
        Assert.Equal(published.RoomRevision(), (await resumedHost.Snapshot()).RoomRevision());
        AssertRow(Assert.Single(await List(outsider)), roomId, "playing", "Playing host", occupied: 4, bots: 3, profile);
        NoMetadata(await resumedObserver.Command("joinRoom", new { inviteCode }), "room_not_found");
        var admitted = await TakeBot(resumedObserver, roomId);
        Assert.Equal(1, Seat(admitted));
        Assert.Equal(published.Table().GetRawText(), admitted.Table().GetRawText());
        Assert.Equal(published.GameRevision(), admitted.GameRevision());
        Assert.Empty(TileIds(recovered).Intersect(TileIds(admitted)));
        Assert.Null(admitted.Private().Text("inviteCode"));
        Assert.Equal(roomId, (await outsider.Guest()).Text("resumeRoomId"));
    }

    [Fact]
    public async Task PortalWaitingDiscoveryKeepsTheOldOpenSeatIntentAndAllowsFullBotTakeovers()
    {
        const string mount = "/portal";
        await using var server = Mounted(mount);
        await server.StartAsync();
        using (var anonymous = await new User(server, mount).Request(HttpMethod.Get, "/api/rooms"))
        {
            Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);
            Assert.True(anonymous.Headers.CacheControl?.NoStore);
            Assert.Equal("not_authenticated", (await anonymous.Content.ReadFromJsonAsync<JsonElement>()).Error());
        }
        var hostUser = await Guest(server, mount, "Public host");
        var memberUser = await Guest(server, mount, "Existing member");
        var newcomerUser = await Guest(server, mount, "New member");
        var privateUser = await Guest(server, mount, "Private host");
        var expiringUser = await Guest(server, mount, "Expiring host");
        using var host = await hostUser.Connect();
        using var member = await memberUser.Connect();
        using var newcomer = await newcomerUser.Connect();
        using var privateHost = await privateUser.Connect();
        using var expiring = await expiringUser.Connect();
        var waiting = await Create(host, "public", 4, bots: false);
        var roomId = waiting.Text("roomId");
        var privateRoom = await Create(privateHost, "invite", 4, bots: true);
        var expiredId = (await Create(expiring, "public", 1, bots: false)).Text("roomId");
        Assert.Equal(new[] { roomId, expiredId }.Order(StringComparer.Ordinal),
            (await List(newcomerUser)).Select(row => row.Text("roomId")));
        await Sql(server, "UPDATE Rooms SET ExpiresAtTicks=1 WHERE Id=$id", ("$id", expiredId));
        const string savedState = "SELECT Checkpoint || ':' || ExpiresAtTicks FROM Rooms WHERE Id=$id";
        var untouched = await Sql(server, savedState, ("$id", roomId));
        AssertRow(Assert.Single(await List(newcomerUser)), roomId, "waiting", "Public host", occupied: 1, bots: 0);
        Assert.Equal(untouched, await Sql(server, savedState, ("$id", roomId)));
        Assert.Equal(1L, await Sql(server, "SELECT ExpiresAtTicks FROM Rooms WHERE Id=$id", ("$id", expiredId)));

        var inviteCode = privateRoom.Private().Text("inviteCode");
        foreach (var payload in new object[]
        {
            new { inviteCode, takeBot = true }, new { inviteCode, takeBot = false },
            new { roomId, inviteCode, takeBot = true }, new { roomId, takeBot = 1 },
            new { roomId, takeBot = (bool?)null }
        })
            NoMetadata(await newcomer.Command("joinRoom", payload), "invalid_request");
        NoMetadata(await newcomer.Command("joinRoom", new { roomId = privateRoom.Text("roomId"), takeBot = true }),
            "room_not_found");
        NoMetadata(await newcomer.Command("joinRoom", new { roomId = expiredId, takeBot = true }), "room_not_found");

        (await host.Command("setBot", new { roomId, expectedRoomRevision = waiting.RoomRevision(), seat = 1, enabled = true })).Ok();
        waiting = await host.Snapshot();
        NoMetadata(await newcomer.Command("joinRoom", new { roomId, takeBot = true }), "invalid_state");
        var oldJoinId = Guid.NewGuid();
        var oldJoined = await member.Command("joinRoom", new { roomId }, oldJoinId);
        oldJoined.Ok();
        Assert.Equal(2, Seat(await member.Snapshot()));
        await AssertOldFingerprint(server, oldJoinId, "joinRoom", roomId);
        Assert.Equal(oldJoined.GetRawText(), (await member.Command("joinRoom", new { roomId, takeBot = false }, oldJoinId)).GetRawText());
        Assert.Equal(2, Seat(await member.Snapshot()));
        NoMetadata(await member.Command("joinRoom", new { roomId, takeBot = true }, oldJoinId), "request_conflict");

        waiting = await host.Snapshot();
        Assert.Equal("invalid_state", (await host.Command("leaveRoom", new Handoff(roomId, waiting.RoomRevision()))).Error());
        Assert.Equal(waiting.RoomRevision(), (await host.Snapshot()).RoomRevision());
        (await host.Command("setBot", new { roomId, expectedRoomRevision = waiting.RoomRevision(), seat = 3, enabled = true })).Ok();
        waiting = await host.Snapshot();
        waiting = await Ready(host, host, waiting);
        waiting = await Ready(host, member, waiting);
        using (var response = await hostUser.Request(HttpMethod.Patch, "/api/profile", new { displayName = "Renamed host" }))
            response.EnsureSuccessStatusCode();
        waiting = await host.Snapshot();
        (await host.Command("chat", new { roomId, text = "Not in discovery" })).Ok();
        waiting = await host.Snapshot();
        AssertRow(Assert.Single(await List(newcomerUser)), roomId, "waiting", "Renamed host", occupied: 4, bots: 2);

        NoMetadata(await newcomer.Command("joinRoom", new { roomId }), "room_full");
        NoMetadata(await member.Command("joinRoom", new { roomId, takeBot = true }), "already_seated");
        var joined = await TakeBot(newcomer, roomId);
        Assert.Equal(1, Seat(joined));
        Assert.Equal(waiting.RoomRevision() + 1, joined.RoomRevision());
        Assert.Equal(waiting.GameRevision(), joined.GameRevision());
        Assert.False(joined.Chair(0).GetProperty("ready").GetBoolean());
        Assert.False(joined.Chair(2).GetProperty("ready").GetBoolean());
        Assert.Equal("bot", joined.Chair(3).Text("kind"));
        Assert.Equal(roomId, (await newcomerUser.Guest()).Text("resumeRoomId"));
        AssertRow(Assert.Single(await List(newcomerUser)), roomId, "waiting", "Renamed host", occupied: 4, bots: 1);
        NoMetadata(await privateHost.Command("joinRoom", new { roomId, takeBot = true }), "already_seated");
        Assert.Equal(privateRoom.Text("roomId"), (await privateUser.Guest()).Text("resumeRoomId"));
    }

    [Fact]
    public async Task ConcurrentLiveTakeoversCommitOneHumanPerBotAndNeverOfferTheAllHumanRoom()
    {
        const string mount = "/game-portal";
        await using var server = Mounted(mount);
        await server.StartAsync();
        var owner = await Guest(server, mount, "Public dealer");
        using var host = await owner.Connect();
        var playing = await Start(host, "public", 1);
        var roomId = playing.Text("roomId");
        var paused = await Pause(host, playing);
        var users = new User[4];
        var peers = new List<Client>();
        try
        {
            for (var index = 0; index < users.Length; index++)
            {
                users[index] = await Guest(server, mount, $"Applicant {index}");
                peers.Add(await users[index].Connect());
            }
            AssertRow(Assert.Single(await List(users[0])), roomId, "playing", "Public dealer", occupied: 4, bots: 3);
            NoMetadata(await peers[0].Command("joinRoom", new { roomId, takeBot = false }), "invalid_state");
            NoMetadata(await peers[0].Sync(roomId), "room_not_found");
            var replies = await Task.WhenAll(peers.Select(candidate => candidate.Command("joinRoom",
                new { roomId, takeBot = true })));
            var winners = Enumerable.Range(0, peers.Count).Where(index => replies[index].Text("status") == "ok")
                .OrderBy(index => replies[index].RoomRevision()).ToArray();
            Assert.Equal(3, winners.Length);
            var loser = Assert.Single(Enumerable.Range(0, peers.Count).Except(winners));
            NoMetadata(replies[loser], "room_full");
            var projectedTiles = new HashSet<string>();
            for (var seat = 1; seat <= winners.Length; seat++)
            {
                var index = winners[seat - 1];
                var reply = replies[index];
                Assert.Equal(paused.RoomRevision() + seat, reply.RoomRevision());
                Assert.Equal(paused.GameRevision(), reply.GameRevision());
                var admitted = await peers[index].Snapshot(s => s.RoomRevision() == reply.RoomRevision());
                Assert.Equal(seat, Seat(admitted));
                Assert.Equal(paused.Table().GetRawText(), admitted.Table().GetRawText());
                Assert.All(TileIds(admitted), id => Assert.True(projectedTiles.Add(id)));
                Assert.Equal(roomId, (await users[index].Guest()).Text("resumeRoomId"));
            }
            var filled = await host.Snapshot(s => s.RoomRevision() == paused.RoomRevision() + 3);
            Assert.All(filled.At("room", "seats").EnumerateArray(), chair => Assert.Equal("human", chair.Text("kind")));
            var member = peers[winners[0]];
            (await member.Command("leaveRoom", new { roomId, expectedRoomRevision = filled.RoomRevision() })).Ok();
            var detached = await host.Snapshot(s => !s.Connected(1));
            Assert.Equal("human", detached.Chair(1).Text("kind"));
            Assert.Equal(roomId, (await users[winners[0]].Guest()).Text("resumeRoomId"));
            Assert.Empty(await List(users[loser]));
            await NoSnapshot(peers[loser]);
            NoMetadata(await peers[loser].Command("joinRoom", new { roomId, takeBot = true }), "room_full");
            Assert.Null((await users[loser].Guest()).Text("resumeRoomId"));
            await NoSnapshot(peers[loser]);
            var hostLeft = await host.Command("leaveRoom", new Handoff(roomId, detached.RoomRevision()));
            hostLeft.Ok();
            var transferred = await peers[winners[1]].Snapshot(s => s.RoomRevision() == hostLeft.RoomRevision());
            Assert.Equal(1, transferred.At("room", "hostSeat").GetInt32());
            Assert.False(transferred.Connected(1));
            AssertRow(Assert.Single(await List(users[loser])), roomId, "playing", $"Applicant {winners[0]}", occupied: 4, bots: 1);
            await NoSnapshot(peers[loser]);
        }
        finally
        {
            foreach (var peer in peers) peer.Dispose();
        }
    }

    [Theory]
    [InlineData(ChangshaEngine.Profile)]
    [InlineData(ChangshaEngine.TwoTileKongProfile)]
    public async Task PausedKongTakeoverAndBothHandoffsPreserveTheGameAndRecoverTheirReceipts(string profile)
    {
        const string mount = "/portal";
        const int delay = 1000;
        var twoTile = profile == ChangshaEngine.TwoTileKongProfile;
        await using var server = Mounted(mount, delay: delay);
        await server.StartAsync();
        var hostUser = await Guest(server, mount, "First host");
        var memberUser = await Guest(server, mount, "Remaining member");
        var newcomerUser = await Guest(server, mount, "New player");
        using var firstHost = await hostUser.Connect();
        using var firstMember = await memberUser.Connect();
        var roomId = (await StartWithProfile(firstHost, "public", 4, twoTile ? profile : null, firstMember)).Text("roomId");

        await server.StopAsync();
        var turn = DealForTurn(2, 2, seed: 369045, profile);
        var rolled = Apply(turn, 2, ChangshaEngine.ViewSeat(turn, 2).LegalOptions.Single(option => option.Kind == "gang"));
        await Seed(server, roomId, rolled, room =>
        {
            room.NextBotGameTime = rolled.AdvancedAtGameTime.AddSeconds(20);
            room.Totals = [-6, 2, 7, -3];
            new[] { 9, -3, 7, -13 }.CopyTo(room.TableTotals, 0);
        });
        await server.StartAsync();
        using var host = await hostUser.Connect();
        using var member = await memberUser.Connect();
        using var newcomer = await newcomerUser.Connect();
        var playing = await Sync(host, roomId);
        await Sync(member, roomId);
        var paused = await Pause(host, playing);
        var memberBefore = await member.Snapshot(s => s.RoomRevision() == paused.RoomRevision());
        var rolledDetails = paused.At("game", "kongRoll");
        Assert.Equal(2, rolledDetails.GetProperty("seat").GetInt32());
        Assert.Equal(new[] { 4, 1 }, rolledDetails.GetProperty("dice").EnumerateArray().Select(die => die.GetInt32()));
        Assert.Equal(1, rolledDetails.GetProperty("lowerDie").GetInt32());
        string[] rollFields = twoTile ? ["dice", "lowerDie", "seat", "stackCount", "stackMethod"] : ["dice", "lowerDie", "seat"];
        Assert.Equal(rollFields, rolledDetails.EnumerateObject().Select(field => field.Name).Order());
        AssertRow(Assert.Single(await List(newcomerUser)), roomId, "playing", "First host", occupied: 4, bots: 2,
            rulesVersion: twoTile ? profile : null);
        Assert.Equal(rolled.AdvancedAtGameTime.AddSeconds(20), (await ReadCheckpoint(server, roomId)).NextBotGameTime);

        var normalId = Guid.NewGuid();
        var ordinary = await member.Command("leaveRoom", Revision(paused), normalId);
        ordinary.Ok();
        await NoSnapshot(member);
        var reserved = await host.Snapshot(s => !s.Connected(1));
        Assert.Equal(paused.RoomRevision(), reserved.RoomRevision());
        Assert.Equal("human", reserved.Chair(1).Text("kind"));
        Assert.Equal(new[] { 9, -3, 7, -13 }, TableTotals(reserved));
        Assert.Equal(roomId, (await memberUser.Guest()).Text("resumeRoomId"));
        await AssertOldFingerprint(server, normalId, "leaveRoom", roomId, paused.RoomRevision());
        Assert.Equal(memberBefore.Private().GetRawText(), (await Sync(member, roomId)).Private().GetRawText());
        Assert.Equal(ordinary.GetRawText(), (await member.Command("leaveRoom",
            new { roomId, expectedRoomRevision = paused.RoomRevision(), replaceWithBot = false }, normalId)).GetRawText());
        await NoSnapshot(member);

        var admission = new { roomId, takeBot = true };
        var admissionId = Guid.NewGuid();
        var newcomerLease = newcomer.Lease;
        var admitted = await newcomer.Command("joinRoom", admission, admissionId);
        admitted.Ok();
        var joined = await newcomer.Snapshot();
        Assert.Equal(2, Seat(joined));
        AssertRosterOnly(paused, joined, [9, -3, 0, -13]);
        Assert.Equal("New player", joined.Chair(2).Text("displayName"));
        Assert.True(joined.Chair(0).GetProperty("ready").GetBoolean());
        Assert.True(joined.Chair(1).GetProperty("ready").GetBoolean());
        var expectedRack = ChangshaEngine.ViewSeat(rolled, 2).Hand.Select(tile => (tile.TileId, tile.Face));
        Assert.Equal(expectedRack, joined.At("self", "hand").EnumerateArray().Select(tile => (tile.Text("tileId"), tile.Text("face"))));
        Assert.Empty(joined.At("self", "legalOptions").EnumerateArray());
        Assert.Equal(twoTile, joined.Private().TryGetProperty("kongReplacements", out var replacements));
        if (twoTile)
            Assert.Equal(["d3", "d3"], replacements.EnumerateArray().Select(tile => tile.Text("face")));
        var replacementIds = twoTile ? replacements.EnumerateArray().Select(tile => tile.Text("tileId")).ToArray() : [];
        Assert.Equal(replacementIds.Length, replacementIds.Distinct().Count());
        var hostWithNewcomer = await host.Snapshot(s => s.RoomRevision() == joined.RoomRevision());
        Assert.Equal(paused.Private().GetRawText(), hostWithNewcomer.Private().GetRawText());
        Assert.False(hostWithNewcomer.Private().TryGetProperty("kongReplacements", out _));
        Assert.All(TileIds(joined).Concat(replacementIds), id => Assert.DoesNotContain(id, hostWithNewcomer.GetRawText()));
        Assert.All(TileIds(hostWithNewcomer).Concat(TileIds(memberBefore)), id => Assert.DoesNotContain(id, joined.GetRawText()));
        var afterTakeover = await ReadCheckpoint(server, roomId);
        Assert.Null(afterTakeover.NextBotGameTime);
        Assert.Equal(rolled.Window!.ClosesAt, afterTakeover.Game!.Window!.ClosesAt);

        var release = new Handoff(roomId, joined.RoomRevision());
        var stale = await newcomer.Command("leaveRoom", release with { expectedRoomRevision = release.expectedRoomRevision - 1 });
        Assert.Equal("stale_room", stale.Error());
        Assert.Equal(joined.RoomRevision(), stale.RoomRevision());
        Assert.Equal(joined.Private().GetRawText(), (await newcomer.Snapshot()).Private().GetRawText());
        var releaseId = Guid.NewGuid();
        var released = await newcomer.Command("leaveRoom", release, releaseId);
        released.Ok();
        var nonhostLeft = await host.Snapshot();
        AssertRosterOnly(joined, nonhostLeft, [9, -3, 0, -13]);
        Assert.Equal("Tallow", nonhostLeft.Chair(2).Text("displayName"));
        Assert.False(nonhostLeft.Connected(2));
        var checkpoint = await ReadCheckpoint(server, roomId);
        var scheduled = checkpoint.GameTime(checkpoint.PauseStartedUtc!.Value).AddMilliseconds(delay);
        Assert.Equal(scheduled, checkpoint.NextBotGameTime);
        await NoSnapshot(newcomer);

        var hostRelease = await host.Command("leaveRoom", new Handoff(roomId, nonhostLeft.RoomRevision()));
        hostRelease.Ok();
        var transferred = await member.Snapshot(s => s.RoomRevision() == hostRelease.RoomRevision());
        AssertRosterOnly(nonhostLeft, transferred, [0, -3, 0, -13]);
        Assert.Equal(1, transferred.At("room", "hostSeat").GetInt32());
        Assert.Equal("Maple", transferred.Chair(0).Text("displayName"));
        Assert.Equal(memberBefore.Private().GetRawText(), transferred.Private().GetRawText());
        await NoSnapshot(host);
        await NoSnapshot(newcomer);
        // Seat 0 is now the next available bot, not the newcomer's former seat 2.
        NoMetadata(await newcomer.Command("joinRoom", admission), "seat_released");
        NoMetadata(await newcomer.Sync(roomId), "room_not_found");
        Assert.Null((await hostUser.Guest()).Text("resumeRoomId"));
        Assert.Null((await newcomerUser.Guest()).Text("resumeRoomId"));
        Assert.Empty(await Saves(hostUser));
        Assert.Empty(await Saves(newcomerUser));
        Assert.Equal(roomId, Assert.Single(await Saves(memberUser)).Text("tableId"));
        AssertRow(Assert.Single(await List(newcomerUser)), roomId, "playing", "Remaining member", occupied: 4, bots: 3,
            rulesVersion: twoTile ? profile : null);
        Assert.Equal(1L, await Sql(server, "SELECT count(*) FROM Memberships WHERE RoomId=$id", ("$id", roomId)));

        await server.StopAsync();
        server.WithSetting("Mahjong__Testing__BotDelayMilliseconds", "5000");
        await server.StartAsync();
        using var remaining = await memberUser.Connect();
        using var returned = await newcomerUser.Connect();
        Assert.Equal(released.GetRawText(), (await returned.Command("leaveRoom", release, releaseId, newcomerLease)).GetRawText());
        await NoSnapshot(returned);
        NoMetadata(await returned.Command("leaveRoom", Revision(joined), releaseId, newcomerLease), "request_conflict");
        Assert.Equal(admitted.GetRawText(), (await returned.Command("joinRoom", admission, admissionId, newcomerLease)).GetRawText());
        await NoSnapshot(returned);
        NoMetadata(await returned.Command("joinRoom", admission), "seat_released");
        var recovered = await Sync(remaining, roomId);
        Assert.Equal(transferred.RoomRevision(), recovered.RoomRevision());
        Assert.Equal(transferred.GameRevision(), recovered.GameRevision());
        Assert.Equal(transferred.Table().GetRawText(), recovered.Table().GetRawText());
        Assert.Equal(transferred.Private().GetRawText(), recovered.Private().GetRawText());
        Assert.All(replacementIds, id => Assert.DoesNotContain(id, recovered.GetRawText()));
        Assert.Equal(scheduled, (await ReadCheckpoint(server, roomId)).NextBotGameTime);
        Assert.DoesNotContain("releasedGuests", recovered.GetRawText());

        var resumed = await Resume(remaining, recovered);
        var deadline = resumed.Window().GetProperty("deadlineUtc").GetDateTimeOffset();
        var botDueUtc = scheduled + (deadline - rolled.Window.ClosesAt);
        var processed = await remaining.Snapshot(s => s.GameRevision() > resumed.GameRevision());
        Assert.Equal(resumed.GameRevision() + 1, processed.GameRevision());
        Assert.True(processed.GetProperty("serverTimeUtc").GetDateTimeOffset() >= botDueUtc);
        var forcedDiscard = ChangshaEngine.ViewSeat(rolled, 2).LegalOptions
            .Single(option => option.Kind == (twoTile ? "discardKong" : "discard"));
        Assert.Equal(forcedDiscard.Faces,
            processed.At("game", "seats")[2].GetProperty("discards").EnumerateArray().Select(tile => tile.GetString()));
        await NoSnapshot(returned);
    }

    [Theory]
    [InlineData(1, "complete")]
    [InlineData(4, "betweenHands")]
    public async Task AClaimWithOtherLegalBotsRetainsItsPendingTimeAndNeverReopensADecidedOption(int hands, string terminal)
    {
        const string mount = "/game-portal";
        await using var server = Mounted(mount, delay: 1000);
        await server.StartAsync();
        var owner = await Guest(server, mount, "Dealer");
        var guest = await Guest(server, mount, "Taking a claim");
        using var first = await owner.Connect();
        var roomId = (await Start(first, "public", hands)).Text("roomId");

        await server.StopAsync();
        var turn = DealForTurn(1, 0, seed: 218119);
        var claim = Apply(turn, 0, ChangshaEngine.ViewSeat(turn, 0).LegalOptions.First(option =>
            option.Kind == "discard" && option.Faces[0] == "b7"));
        var persistedDue = claim.AdvancedAtGameTime.AddSeconds(20);
        await Seed(server, roomId, claim, room => room.NextBotGameTime = persistedDue);
        await server.StartAsync();
        using var host = await owner.Connect();
        using var member = await guest.Connect();
        var original = await Sync(host, roomId);
        var joined = await TakeBot(member, roomId);
        AssertRosterOnly(original, joined, [0, 0, 0, 0]);
        Assert.Equal(persistedDue, (await ReadCheckpoint(server, roomId)).NextBotGameTime);
        Assert.Contains(joined.At("self", "legalOptions").EnumerateArray(), option => option.Text("kind") == "chi");
        var pass = Assert.Single(joined.At("self", "legalOptions").EnumerateArray(), option => option.Text("kind") == "pass");
        (await member.Command("choose", Choice(joined, pass))).Ok();
        var decided = await member.Snapshot();
        Assert.Equal(joined.GameRevision() + 1, decided.GameRevision());
        Assert.Equal(joined.Window().GetRawText(), decided.Window().GetRawText());
        Assert.Empty(decided.At("self", "legalOptions").EnumerateArray());
        var pending = (await ReadCheckpoint(server, roomId)).NextBotGameTime;
        Assert.NotNull(pending);
        var handoff = await member.Command("leaveRoom", new Handoff(roomId, decided.RoomRevision()));
        handoff.Ok();
        var released = await host.Snapshot(s => s.RoomRevision() == handoff.RoomRevision());
        AssertRosterOnly(decided, released, [0, 0, 0, 0]);
        var saved = await ReadCheckpoint(server, roomId);
        Assert.Equal(pending, saved.NextBotGameTime);
        Assert.Empty(ChangshaEngine.ViewSeat(saved.Game!, 1).LegalOptions);
        await NoSnapshot(member);
        var settled = await host.Snapshot(s => s.Status() == terminal);
        Assert.Equal(2, Assert.Single(settled.At("game", "settlement").GetProperty("winners").EnumerateArray())
            .GetProperty("seat").GetInt32());
        Assert.Empty(await List(guest));
        NoMetadata(await member.Command("joinRoom", new { roomId, takeBot = true }), "invalid_state");
        await NoSnapshot(member);
    }

    [Theory]
    [InlineData("/mahjong", false)]
    [InlineData("/game-portal", true)]
    public async Task ExposedInspectionExtendsOnlyTheOwnedTurnAndKeepsTheOriginalChoiceAfterRecovery(string mount, bool portal)
    {
        await using var server = Mounted(mount, portal);
        await server.StartAsync();
        var hostUser = await Guest(server, mount, "Claimant");
        var turnUser = await Guest(server, mount, "Dealer");
        var outsider = await Guest(server, mount, "Unseated");
        using var first = await hostUser.Connect();
        using var second = await turnUser.Connect();
        var roomId = (await Start(first, "invite", 4, second)).Text("roomId");

        await server.StopAsync();
        var turn = DealForTurn(1, 1, seed: 218119);
        // Keep a saved not-yet-due schedule to detect accidental rescheduling by the grant.
        var savedBotTime = turn.Window!.ClosesAt.AddSeconds(10);
        await Seed(server, roomId, turn, room => room.NextBotGameTime = savedBotTime);
        await server.StartAsync();
        using var host = await hostUser.Connect();
        using var player = await turnUser.Connect();
        await Sync(host, roomId);
        var initial = await Sync(player, roomId);
        var observer = await host.Snapshot(s => s.Connected(1));
        Assert.Equal(1, Seat(initial));
        Assert.Equal(0, Seat(observer));
        Assert.True(initial.At("self", "inspectionGraceAvailable").GetBoolean());
        Assert.DoesNotContain("\"inspectionGraceAvailable\"", observer.GetRawText());
        Assert.Null(initial.Private().Text("inviteCode"));
        Assert.Empty(TileIds(initial).Intersect(TileIds(observer)));
        var intent = Inspection(initial);

        using var stranger = await outsider.Connect();
        NoMetadata(await stranger.Command("inspectExposed", intent), "room_not_found");
        using var unattached = await turnUser.Connect();
        NoMetadata(await unattached.Command("inspectExposed", intent, lease: player.Lease), "invalid_state");
        NoMetadata(await player.Command("inspectExposed", new
        {
            intent.roomId, intent.windowId, intent.anchorGameRevision, optionId = "unexpected"
        }), "invalid_request");

        await RejectedInspection(host, observer, intent, "invalid_state");
        await RejectedInspection(player, initial, intent with { windowId = "wrong" }, "stale_window");
        await RejectedInspection(player, initial, intent with { anchorGameRevision = intent.anchorGameRevision + 1 },
            "stale_window");
        await Pause(host, initial);
        var paused = await player.Snapshot(s => s.At("room", "paused").GetBoolean());
        AssertNoInspection(paused);
        await RejectedInspection(player, paused, intent, "paused");
        var resumed = await Resume(host, paused);
        var original = await player.Snapshot(s => s.RoomRevision() == resumed.RoomRevision());
        Assert.True(original.At("self", "inspectionGraceAvailable").GetBoolean());

        var id = Guid.NewGuid();
        var originalLease = player.Lease;
        await player.Send(new { v = 1, type = "command", requestId = id, lease = originalLease, op = "inspectExposed", payload = intent });
        var grant = await player.Take();
        Assert.Equal("ack", grant.Text("type"));
        Assert.Equal(id, grant.GetProperty("requestId").GetGuid());
        grant.Ok();
        var extended = await player.Take();
        Assert.Equal("snapshot", extended.Text("type"));
        Assert.Equal(original.GameRevision() + 1, grant.GameRevision());
        Assert.Equal(original.RoomRevision(), grant.RoomRevision());
        Assert.Equal(grant.GameRevision(), extended.GameRevision());
        Assert.Equal(grant.RoomRevision(), extended.RoomRevision());
        Assert.Equal(intent, Inspection(extended));
        Assert.Equal(Deadline(original).AddSeconds(5), Deadline(extended));
        Assert.Equal(original.GetProperty("room").GetRawText(), extended.GetProperty("room").GetRawText());
        Assert.Equal(original.At("game", "seats").GetRawText(), extended.At("game", "seats").GetRawText());
        Assert.Equal(original.At("game", "settlement").GetRawText(), extended.At("game", "settlement").GetRawText());
        Assert.Equal(original.At("self", "legalOptions").GetRawText(), extended.At("self", "legalOptions").GetRawText());
        Assert.Equal(original.At("self", "hand").GetRawText(), extended.At("self", "hand").GetRawText());
        AssertNoInspection(extended);
        Assert.Equal(savedBotTime, (await ReadCheckpoint(server, roomId)).NextBotGameTime);
        var shared = await host.Snapshot(s => s.GameRevision() == extended.GameRevision());
        Assert.Equal(extended.Table().GetRawText(), shared.Table().GetRawText());
        AssertNoInspection(shared);

        await server.StopAsync();
        await server.StartAsync();
        using var returnedHost = await hostUser.Connect();
        await Sync(returnedHost, roomId);
        using var returned = await turnUser.Connect();
        var recovered = await Sync(returned, roomId);
        Assert.Equal(extended.Table().GetRawText(), recovered.Table().GetRawText());
        Assert.Equal(extended.Private().GetRawText(), recovered.Private().GetRawText());
        (await returned.Command("chat", new { roomId, text = "Reconnected" })).Ok();
        var current = await returned.Snapshot();
        Assert.Equal(extended.RoomRevision() + 1, current.RoomRevision());
        var replay = await returned.Command("inspectExposed", new
        {
            intent.anchorGameRevision, intent.windowId, intent.roomId
        }, id, originalLease);
        Assert.Equal(grant.GetRawText(), replay.GetRawText());
        var replayed = await returned.Snapshot();
        Assert.Equal(current.RoomRevision(), replayed.RoomRevision());
        Assert.Equal(extended.GameRevision(), replayed.GameRevision());
        Assert.Equal(extended.Table().GetRawText(), replayed.Table().GetRawText());
        AssertNoInspection(replayed);
        NoMetadata(await returned.Command("inspectExposed", intent with { windowId = "different" }, id, originalLease),
            "request_conflict");
        await RejectedInspection(returned, replayed, intent, "invalid_state");

        var discard = original.At("self", "legalOptions").EnumerateArray().First(option =>
            option.Text("kind") == "discard" && option.GetProperty("faces")[0].GetString() == "b7");
        (await returned.Command("choose", Choice(original, discard))).Ok();
        var claim = await returned.Snapshot();
        Assert.Equal(extended.GameRevision() + 1, claim.GameRevision());
        Assert.Equal("b7", Assert.Single(claim.At("game", "seats")[1].GetProperty("discards").EnumerateArray()).GetString());
        Assert.Equal("discard", claim.Window().Text("reason"));
        AssertNoInspection(claim);
        var claimant = await returnedHost.Snapshot(s => s.GameRevision() == claim.GameRevision());
        Assert.Contains(claimant.At("self", "legalOptions").EnumerateArray(), option => option.Text("kind") == "peng");
        AssertNoInspection(claimant);
        await RejectedInspection(returnedHost, claimant, Inspection(claimant), "invalid_state");
    }

    [Fact]
    public async Task ExposedInspectionTimeoutAfterRestartUsesTheExtendedCutoff()
    {
        const string mount = "/mahjong";
        await using var server = Mounted(mount, portal: false);
        await server.StartAsync();
        var owner = await Guest(server, mount, "Dealer");
        using var first = await owner.Connect();
        using var second = await (await Guest(server, mount, "Second")).Connect();
        using var third = await (await Guest(server, mount, "Third")).Connect();
        using var fourth = await (await Guest(server, mount, "Fourth")).Connect();
        var roomId = (await Start(first, "invite", 1, second, third, fourth)).Text("roomId");

        await server.StopAsync();
        var turn = DealForTurn(1, 0, seed: 1);
        await Seed(server, roomId, turn, room => room.NextBotGameTime = null);
        await server.StartAsync();
        using var host = await owner.Connect();
        var original = await Sync(host, roomId);
        var intent = Inspection(original);
        var drawn = original.At("self", "hand").EnumerateArray().Single(tile =>
            tile.Text("tileId") == original.At("self", "drawnTileId").GetString());
        (await host.Command("inspectExposed", intent)).Ok();
        var extended = await host.Snapshot();
        var extendedDeadline = Deadline(original).AddSeconds(5);
        Assert.Equal(extendedDeadline, Deadline(extended));

        await server.StopAsync();
        server.SetClockOffset((int)Math.Ceiling((extendedDeadline - DateTimeOffset.UtcNow).TotalSeconds));
        await server.StartAsync();
        using var returned = await owner.Connect();
        var expired = await Sync(returned, roomId);
        Assert.Equal(extended.GameRevision() + 1, expired.GameRevision());
        Assert.NotEqual(intent.windowId, expired.Window().Text("windowId"));
        Assert.Equal(drawn.Text("face"), Assert.Single(expired.At("game", "seats")[0].GetProperty("discards").EnumerateArray()).GetString());
        Assert.Equal(extendedDeadline, (await ReadCheckpoint(server, roomId)).Game!.AdvancedAtGameTime);
        AssertNoInspection(expired);
        await RejectedInspection(returned, expired, intent, "stale_window");
    }

    [Fact]
    public void ExposedInspectionFlagRequiresAnUnexpiredHumanAttachment()
    {
        var turn = DealForTurn(1, 0, seed: 1);
        var room = new RoomCheckpoint
        {
            Id = "inspection", Visibility = "public", HostSeat = 1, Status = "playing",
            Game = turn, GameRevision = 1, WindowAnchor = 1,
            Seats = [Chair.Human(Guid.NewGuid(), "Dealer"), Chair.Human(Guid.NewGuid(), "Host"), Chair.Bot(2), Chair.Bot(3)]
        };
        var deadline = turn.Window!.ClosesAt;
        var before = deadline.AddTicks(-1);
        Assert.True(Project(before, true).At("self", "inspectionGraceAvailable").GetBoolean());
        AssertNoInspection(Project(deadline, true));
        AssertNoInspection(Project(before, false));
        room.ReplaceChair(0, Chair.Bot(0));
        AssertNoInspection(Project(before, true));

        JsonElement Project(DateTimeOffset utc, bool connected) =>
            JsonSerializer.SerializeToElement(Projection.Snapshot(room, 0, utc, portalEnabled: false, _ => connected), Wire.Json);
    }

    [Theory]
    [InlineData("/portal", true)]
    [InlineData("/mahjong", false)]
    public async Task PrivateHandoffKeepsTheHandForDurableMembersAndStandaloneRejectsTheOptIns(string mount, bool portal)
    {
        await using var server = Mounted(mount, portal);
        await server.StartAsync();
        var owner = await Guest(server, mount, "Original host");
        var peer = await Guest(server, mount, "Reserved member");
        var outsider = await Guest(server, mount, "Outsider");
        using var host = await owner.Connect();
        using var member = await peer.Connect();
        using var observer = await outsider.Connect();
        var playing = await Start(host, portal ? "invite" : "public", 1, member);
        var roomId = playing.Text("roomId");
        var inviteCode = playing.Private().Text("inviteCode");
        var paused = await Pause(host, playing);
        var handoff = new Handoff(roomId, paused.RoomRevision());
        await member.Snapshot(s => s.RoomRevision() == paused.RoomRevision());
        foreach (var payload in new object[]
        {
            new { roomId, handoff.expectedRoomRevision, replaceWithBot = "true" },
            new { roomId, handoff.expectedRoomRevision, replaceWithBot = (bool?)null },
            new { roomId, handoff.expectedRoomRevision, replaceWithBot = true, abandon = true }
        })
            NoMetadata(await member.Command("leaveRoom", payload), "invalid_request");

        if (!portal)
        {
            NoMetadata(await host.Command("leaveRoom", handoff), "invalid_request");
            NoMetadata(await host.Command("makePublic", Revision(paused)), "invalid_request");
            NoMetadata(await observer.Command("joinRoom", new { roomId, takeBot = true }), "invalid_request");
            Assert.Empty(await List(outsider));
            Assert.Equal(roomId, (await owner.Guest()).Text("resumeRoomId"));
            await NoSnapshot(host);
            return;
        }

        using var unattached = await owner.Connect();
        NoMetadata(await unattached.Command("leaveRoom", handoff), "invalid_state");
        await NoSnapshot(unattached);
        var ordinary = await member.Command("leaveRoom", Revision(paused));
        ordinary.Ok();
        Assert.Equal("human", (await host.Snapshot(s => !s.Connected(1))).Chair(1).Text("kind"));
        var left = await host.Command("leaveRoom", handoff);
        left.Ok();
        await NoSnapshot(host);
        await NoSnapshot(member);
        Assert.Empty(await List(outsider));
        NoMetadata(await observer.Command("joinRoom", new { roomId, takeBot = true }), "room_not_found");
        NoMetadata(await observer.Command("joinRoom", new { inviteCode }), "invalid_state");
        NoMetadata(await observer.Sync(roomId), "room_not_found");
        await NoSnapshot(observer);
        Assert.Null((await owner.Guest()).Text("resumeRoomId"));
        Assert.Equal(roomId, (await peer.Guest()).Text("resumeRoomId"));
        var continued = await Sync(member, roomId);
        AssertRosterOnly(paused, continued, [0, 0, 0, 0]);
        Assert.Equal(1, continued.At("room", "hostSeat").GetInt32());
        Assert.Equal("bot", continued.Chair(0).Text("kind"));
        Assert.Equal(inviteCode, continued.Private().Text("inviteCode"));
        Assert.Equal("invalid_state", (await member.Command("leaveRoom", new Handoff(roomId, left.RoomRevision()))).Error());
    }

    [Theory]
    [InlineData("/portal", true, true)]
    [InlineData("/game-portal", true, false)]
    [InlineData("/mahjong", false, false)]
    public async Task HostChoiceTransfersTheExactSeatAndReceiptsNeverChangeIt(string mount, bool portal, bool live)
    {
        await using var server = Mounted(mount, portal);
        await server.StartAsync();
        var hostUser = await Guest(server, mount, "Leaving host");
        var firstUser = await Guest(server, mount, "Automatic successor");
        var chosenUser = await Guest(server, mount, "Chosen successor");
        using var host = await hostUser.Connect();
        using var first = await firstUser.Connect();
        using var chosen = await chosenUser.Connect();
        JsonElement before;
        if (live)
        {
            before = await Pause(host, await Start(host, "invite", 4, first, chosen));
        }
        else
        {
            var created = await Create(host, "invite", 4, bots: false);
            Assert.False(created.Private().TryGetProperty("defaultNextHostSeat", out _));
            var locator = new { inviteCode = created.Private().Text("inviteCode") };
            foreach (var member in new[] { first, chosen })
            {
                (await member.Command("joinRoom", locator)).Ok();
                await host.Snapshot();
            }
            before = await Sync(host, created.Text("roomId"));
        }

        var roomId = before.Text("roomId");
        var invite = before.Private().Text("inviteCode");
        var firstBefore = await Sync(first, roomId);
        var chosenBefore = await Sync(chosen, roomId);
        Assert.False(before.GetProperty("room").TryGetProperty("defaultNextHostSeat", out _));
        Assert.False(firstBefore.Private().TryGetProperty("defaultNextHostSeat", out _));
        Assert.False(chosenBefore.Private().TryGetProperty("defaultNextHostSeat", out _));
        Assert.Equal(1, Seat(firstBefore));
        Assert.Equal(2, Seat(chosenBefore));
        var selection = new
        {
            roomId, expectedRoomRevision = before.RoomRevision(), replaceWithBot = live, nextHostSeat = Seat(chosenBefore)
        };
        if (!portal)
        {
            Assert.False(before.Private().TryGetProperty("defaultNextHostSeat", out _));
            NoMetadata(await host.Command("leaveRoom", selection), "invalid_request");
            var unchanged = await Sync(host, roomId);
            Assert.Equal(before.RoomRevision(), unchanged.RoomRevision());
            Assert.Equal(0, unchanged.At("room", "hostSeat").GetInt32());
            Assert.Equal(roomId, (await hostUser.Guest()).Text("resumeRoomId"));
            return;
        }

        Assert.Equal(1, before.At("self", "defaultNextHostSeat").GetInt32());
        NoMetadata(await host.Command("makePublic", new { roomId, selection.expectedRoomRevision, selection.nextHostSeat }),
            "invalid_request");
        Assert.Equal("forbidden", (await first.Command("leaveRoom", selection)).Error());
        Assert.Equal("stale_room", (await host.Command("leaveRoom",
            selection with { expectedRoomRevision = selection.expectedRoomRevision - 1 })).Error());
        foreach (var target in new object?[] { null, "2", 1.5, -1, 4, 0, 3 })
            Assert.Equal("invalid_request", (await host.Command("leaveRoom", new
            {
                roomId, selection.expectedRoomRevision, selection.replaceWithBot, nextHostSeat = target
            })).Error());
        Assert.Equal("invalid_request", (await host.Command("leaveRoom", new
        {
            roomId, selection.expectedRoomRevision, selection.nextHostSeat, abandon = true
        })).Error());
        if (live)
        {
            Assert.Equal("invalid_request", (await host.Command("leaveRoom", selection with { replaceWithBot = false })).Error());
            var reserveId = Guid.NewGuid();
            var ordinary = await first.Command("leaveRoom", Revision(before), reserveId);
            ordinary.Ok();
            await AssertOldFingerprint(server, reserveId, "leaveRoom", roomId, before.RoomRevision());
            Assert.Equal(ordinary.GetRawText(), (await first.Command("leaveRoom", Revision(before), reserveId)).GetRawText());
            await NoSnapshot(first);
            var reserved = await host.Snapshot(s => !s.Connected(1));
            Assert.Equal(before.RoomRevision(), reserved.RoomRevision());
            Assert.Equal(1, reserved.At("self", "defaultNextHostSeat").GetInt32());
            Assert.Equal("human", reserved.Chair(1).Text("kind"));
        }
        var checkedHost = await Sync(host, roomId);
        Assert.Equal(before.RoomRevision(), checkedHost.RoomRevision());
        Assert.Equal(0, checkedHost.At("room", "hostSeat").GetInt32());
        Assert.Equal(before.Table().GetRawText(), checkedHost.Table().GetRawText());
        Assert.Equal(3L, await Sql(server, "SELECT count(*) FROM Memberships WHERE RoomId=$id", ("$id", roomId)));

        var requestId = Guid.NewGuid();
        var lease = host.Lease;
        var left = await host.Command("leaveRoom", selection, requestId);
        left.Ok();
        await NoSnapshot(host);
        var promoted = await chosen.Snapshot(s => s.RoomRevision() == before.RoomRevision() + 1);
        Assert.Equal(promoted.RoomRevision(), left.RoomRevision());
        AssertRosterOnly(before, promoted, [0, 0, 0, 0]);
        Assert.Equal(live ? "bot" : "open", promoted.Chair(0).Text("kind"));
        Assert.Equal("Automatic successor", promoted.Chair(1).Text("displayName"));
        Assert.Equal("Chosen successor", promoted.Chair(2).Text("displayName"));
        Assert.Equal(2, promoted.At("room", "hostSeat").GetInt32());
        Assert.Equal(1, promoted.At("self", "defaultNextHostSeat").GetInt32());
        Assert.Equal(invite, promoted.Private().Text("inviteCode"));
        Assert.True(JsonElement.DeepEquals(chosenBefore.At("self", "hand"), promoted.At("self", "hand")));
        Assert.Null((await hostUser.Guest()).Text("resumeRoomId"));
        NoMetadata(await host.Sync(roomId), "room_not_found");

        await server.StopAsync();
        await server.StartAsync();
        using var departed = await hostUser.Connect();
        using var oldDefault = await firstUser.Connect();
        using var successor = await chosenUser.Connect();
        Assert.Equal(left.GetRawText(), (await departed.Command("leaveRoom", selection, requestId, lease)).GetRawText());
        NoMetadata(await departed.Command("leaveRoom", selection with { nextHostSeat = 1 }, requestId, lease), "request_conflict");
        NoMetadata(await departed.Command("leaveRoom", new { roomId, selection.expectedRoomRevision, selection.replaceWithBot },
            requestId, lease), "request_conflict");
        Assert.Equal(left.GetRawText(), (await departed.Command("leaveRoom", selection, requestId, lease)).GetRawText());
        await NoSnapshot(departed);
        var recovered = await Sync(successor, roomId);
        await Sync(oldDefault, roomId);
        Assert.Equal(promoted.RoomRevision(), recovered.RoomRevision());
        Assert.Equal(promoted.Private().GetRawText(), recovered.Private().GetRawText());
        Assert.Equal(promoted.Table().GetRawText(), recovered.Table().GetRawText());
        Assert.Equal(2L, await Sql(server, "SELECT count(*) FROM Memberships WHERE RoomId=$id", ("$id", roomId)));
        Assert.Equal("forbidden", (await oldDefault.Command("makePublic", Revision(recovered))).Error());
        (await successor.Command("makePublic", Revision(recovered))).Ok();
        var published = await successor.Snapshot(s => s.GetProperty("room").Text("visibility") == "public");
        AssertRosterOnly(recovered, published, [0, 0, 0, 0]);
        Assert.Equal(2, published.At("room", "hostSeat").GetInt32());
        Assert.Null(published.Private().Text("inviteCode"));
    }

    [Theory]
    [InlineData(4, "betweenHands")]
    [InlineData(1, "complete")]
    public async Task LeavingASettledTablePreservesResultsAndOnlyAnOngoingMatchCanPublish(int hands, string status)
    {
            const string mount = "/portal";
            await using var server = Mounted(mount, delay: 50);
            await server.StartAsync();
            var owner = await Guest(server, mount, "Departing host");
            var peer = await Guest(server, mount, "New host");
            var outsider = await Guest(server, mount, "Applicant");
            using var firstHost = await owner.Connect();
            using var firstMember = await peer.Connect();
            var roomId = (await Start(firstHost, "invite", hands, firstMember)).Text("roomId");
            await server.StopAsync();
            await Seed(server, roomId, DealForTurn(1, 0, seed: 218119), _ => { });
            await server.StartAsync();

            using var host = await owner.Connect();
            using var member = await peer.Connect();
            using var observer = await outsider.Connect();
            var playing = await Sync(host, roomId);
            var inviteCode = playing.Private().Text("inviteCode");
            await Sync(member, roomId);
            var discard = Assert.Single(playing.At("self", "legalOptions").EnumerateArray(), option =>
                option.Text("kind") == "discard" && option.GetProperty("faces")[0].GetString() == "b7");
            (await host.Command("choose", Choice(playing, discard))).Ok();
            var response = await member.Snapshot(s => s.GameRevision() > playing.GameRevision());
            var pass = response.At("self", "legalOptions").EnumerateArray().FirstOrDefault(option => option.Text("kind") == "pass");
            if (pass.ValueKind != JsonValueKind.Undefined) (await member.Command("choose", Choice(response, pass))).Ok();
            var settled = await host.Snapshot(s => s.Status() == status);
            Assert.Equal(1, settled.At("self", "defaultNextHostSeat").GetInt32());
            var savedScore = TableTotals(settled).ToArray();
            Assert.NotEqual(0, savedScore[0]);
            await member.Snapshot(s => s.RoomRevision() == settled.RoomRevision());
            if (status == "complete")
            {
                Assert.Equal("invalid_state", (await host.Command("makePublic", Revision(settled))).Error());
                Assert.Equal(inviteCode, (await host.Snapshot()).Private().Text("inviteCode"));
                (await host.Command("leaveRoom", Revision(settled))).Ok();
                var finished = await member.Snapshot(s => s.Chair(0).Text("kind") == "open");
                AssertRosterOnly(settled, finished, [0, savedScore[1], savedScore[2], savedScore[3]]);
                Assert.Equal("complete", finished.Status());
                Assert.Equal(1, finished.At("room", "hostSeat").GetInt32());
                Assert.Empty(await Saves(owner));
                Assert.Empty(await List(outsider));
                return;
            }

            (await member.Command("leaveRoom", Revision(settled))).Ok();
            var reserved = await host.Snapshot(s => !s.Connected(1));
            Assert.Equal(settled.RoomRevision(), reserved.RoomRevision());
            Assert.Equal(roomId, (await peer.Guest()).Text("resumeRoomId"));

            var intent = new Handoff(roomId, reserved.RoomRevision());
            var requestId = Guid.NewGuid();
            var lease = host.Lease;
            var left = await host.Command("leaveRoom", intent, requestId);
            left.Ok();
            await NoSnapshot(host);
            Assert.Null((await owner.Guest()).Text("resumeRoomId"));
            Assert.Empty(await Saves(owner));
            NoMetadata(await host.Sync(roomId), "room_not_found");
            var transferred = await Sync(member, roomId);
            AssertRosterOnly(reserved, transferred, [0, savedScore[1], savedScore[2], savedScore[3]]);
            Assert.Equal(1, transferred.At("room", "hostSeat").GetInt32());
            Assert.Equal("bot", transferred.Chair(0).Text("kind"));
            Assert.Equal(inviteCode, transferred.Private().Text("inviteCode"));
            Assert.Equal("betweenHands", transferred.Status());
            NoMetadata(await observer.Command("joinRoom", new { roomId, takeBot = true }), "room_not_found");

            (await member.Command("makePublic", Revision(transferred))).Ok();
            var published = await member.Snapshot();
            AssertRosterOnly(transferred, published, [0, savedScore[1], savedScore[2], savedScore[3]]);
            Assert.Equal(1, published.At("room", "hostSeat").GetInt32());
            Assert.Equal("public", published.At("room", "visibility").GetString());
            Assert.Null(published.Private().Text("inviteCode"));
            Assert.Empty(await List(outsider));
            NoMetadata(await observer.Command("joinRoom", new { inviteCode }), "room_not_found");
            NoMetadata(await observer.Command("joinRoom", new { roomId, takeBot = true }), "invalid_state");
            Assert.Equal("invalid_state",
                (await member.Command("leaveRoom", new Handoff(roomId, published.RoomRevision()))).Error());
            await member.Snapshot();

            await server.StopAsync();
            await server.StartAsync();
            using var returned = await owner.Connect();
            using var successor = await peer.Connect();
            Assert.Equal(left.GetRawText(), (await returned.Command("leaveRoom", intent, requestId, lease)).GetRawText());
            await NoSnapshot(returned);
            NoMetadata(await returned.Sync(roomId), "room_not_found");
            Assert.Empty(await Saves(owner));
            var recovered = await Sync(successor, roomId);
            Assert.Equal(published.RoomRevision(), recovered.RoomRevision());
            Assert.Equal(published.GameRevision(), recovered.GameRevision());
            Assert.Equal(published.Table().GetRawText(), recovered.Table().GetRawText());
            (await successor.Command("nextHand", Revision(recovered))).Ok();
            var next = await successor.Snapshot(s => s.Status() == "playing");
            Assert.Equal(2, next.At("game", "handNumber").GetInt32());
            Assert.Equal(settled.At("game", "settlement").GetProperty("nextDealerSeat").GetInt32(),
                next.At("game", "dealerSeat").GetInt32());
            Assert.Equal(settled.At("game", "seats").EnumerateArray().Select(seat => seat.GetProperty("total").GetInt32()),
                next.At("game", "seats").EnumerateArray().Select(seat => seat.GetProperty("total").GetInt32()));
            Assert.Equal(TableTotals(published), TableTotals(next));
            AssertRow(Assert.Single(await List(outsider)), roomId, "playing", "New host", occupied: 4, bots: 3);
    }

    [Theory]
    [InlineData(1, "complete", "rematch", "waiting")]
    [InlineData(4, "betweenHands", "nextHand", "playing")]
    public async Task CappedHandBlocksNewTakeoversButCanFinishAndAdmitGuestsAgain(
        int hands, string terminal, string advance, string reopened)
    {
        const string mount = "/portal";
        await using var server = Mounted(mount, delay: 50);
        await server.StartAsync();
        var owner = await Guest(server, mount, "Dealer");
        var first = await Guest(server, mount, "First member");
        var second = await Guest(server, mount, "Second member");
        var third = await Guest(server, mount, "Third member");
        var outsider = await Guest(server, mount, "New applicant");
        using var originalHost = await owner.Connect();
        using var originalFirst = await first.Connect();
        using var originalSecond = await second.Connect();
        using var originalThird = await third.Connect();
        var roomId = (await Start(originalHost, "public", hands, originalFirst, originalSecond, originalThird)).Text("roomId");

        await server.StopAsync();
        var turn = DealForTurn(1, 0, seed: 218119);
        await Seed(server, roomId, turn, room => room.ReleasedGuests = Enumerable.Range(0, 31).Select(_ => Guid.NewGuid()).ToArray());
        await server.StartAsync();
        using var host = await owner.Connect();
        using var memberOne = await first.Connect();
        using var memberTwo = await second.Connect();
        using var memberThree = await third.Connect();
        using var joiner = await outsider.Connect();
        var playing = await Sync(host, roomId);
        await Sync(memberOne, roomId);
        await Sync(memberTwo, roomId);
        await Sync(memberThree, roomId);
        var snapshot = await Pause(host, playing);
        var admission = new { roomId, takeBot = true };
        foreach (var member in new[] { memberThree, memberTwo, memberOne })
        {
            var left = await member.Command("leaveRoom", new Handoff(roomId, snapshot.RoomRevision()));
            left.Ok();
            snapshot = await host.Snapshot(s => s.RoomRevision() == left.RoomRevision());
            Assert.Empty(await List(outsider));
            NoMetadata(await joiner.Command("joinRoom", admission), "room_full");
            NoMetadata(await member.Command("joinRoom", admission), "seat_released");
        }
        Assert.Equal(34, (await ReadCheckpoint(server, roomId)).ReleasedGuests!.Length);
        Assert.Equal("invalid_state", (await host.Command("leaveRoom", new Handoff(roomId, snapshot.RoomRevision()))).Error());
        snapshot = await Resume(host, snapshot);
        var discard = Assert.Single(snapshot.At("self", "legalOptions").EnumerateArray(), option =>
            option.Text("kind") == "discard" && option.GetProperty("faces")[0].GetString() == "b7");
        (await host.Command("choose", Choice(snapshot, discard))).Ok();
        snapshot = await host.Snapshot(s => s.Status() == terminal);
        Assert.Equal(2, Assert.Single(snapshot.At("game", "settlement").GetProperty("winners").EnumerateArray())
            .GetProperty("seat").GetInt32());
        Assert.Empty(await List(outsider));
        NoMetadata(await joiner.Command("joinRoom", admission), "invalid_state");
        Assert.Equal("invalid_state", (await host.Command("leaveRoom", new Handoff(roomId, snapshot.RoomRevision()))).Error());

        (await host.Command(advance, Revision(snapshot))).Ok();
        var next = await host.Snapshot(s => s.Status() == reopened);
        AssertRow(Assert.Single(await List(outsider)), roomId, reopened, "Dealer", occupied: 4, bots: 3);
        Assert.Null((await ReadCheckpoint(server, roomId)).ReleasedGuests);
        var rejoined = await TakeBot(memberOne, roomId);
        Assert.Equal(1, Seat(rejoined));
        Assert.Equal(next.Status(), rejoined.Status());
        Assert.Equal(roomId, (await first.Guest()).Text("resumeRoomId"));
    }

    private static Kestrel Mounted(string mount, bool portal = true, int delay = 5000)
    {
        var server = new Kestrel(("TurnSeconds", 120), ("ClaimSeconds", 30), ("BotDelayMilliseconds", delay))
            .WithSetting("BASE_URL", mount).WithSetting("Portal__Enabled", portal ? "true" : "false");
        return server.WithSetting("GamePortal__DataDirectory", server.DataDirectory);
    }

    private static async Task<User> Guest(Kestrel server, string mount, string name)
    {
        var user = new User(server, mount);
        await user.Guest(name);
        return user;
    }

    private static async Task<JsonElement> Create(Client host, string visibility, int matchHands, bool bots, string? profile = null)
    {
        object payload = profile is null ? new { visibility, matchHands, fillBots = bots }
            : new { visibility, matchHands, fillBots = bots, rulesVersion = profile };
        (await host.Command("createRoom", payload)).Ok();
        return await host.Snapshot();
    }

    private static Task<JsonElement> Start(Client host, string visibility, int hands, params Client[] members) =>
        StartWithProfile(host, visibility, hands, null, members);

    private static async Task<JsonElement> StartWithProfile(Client host, string visibility, int hands, string? profile,
        params Client[] members)
    {
        var current = await Create(host, visibility, hands, bots: members.Length == 0, profile);
        var roomId = current.Text("roomId");
        var inviteCode = current.Private().Text("inviteCode");
        foreach (var member in members)
        {
            object locator = visibility == "invite" ? new { inviteCode } : new { roomId };
            (await member.Command("joinRoom", locator)).Ok();
            current = await host.Snapshot();
        }
        for (var seat = members.Length + 1; members.Length > 0 && seat < 4; seat++)
        {
            (await host.Command("setBot", new { roomId, expectedRoomRevision = current.RoomRevision(), seat, enabled = true })).Ok();
            current = await host.Snapshot();
        }
        foreach (var human in members.Prepend(host))
            current = await Ready(host, human, current);
        (await host.Command("start", Revision(current))).Ok();
        return await host.Snapshot(s => s.Status() == "playing");
    }

    private static async Task<JsonElement> Ready(Client host, Client member, JsonElement snapshot)
    {
        (await member.Command("setReady", new { roomId = snapshot.Text("roomId"), expectedRoomRevision = snapshot.RoomRevision(),
            ready = true })).Ok();
        return await host.Snapshot();
    }

    private static async Task<JsonElement> Pause(Client host, JsonElement playing)
    {
        (await host.Command("setPaused", new { roomId = playing.Text("roomId"), expectedRoomRevision = playing.RoomRevision(),
            paused = true })).Ok();
        return await host.Snapshot(s => s.At("room", "paused").GetBoolean());
    }

    private static async Task<JsonElement> Resume(Client host, JsonElement paused)
    {
        (await host.Command("setPaused", new { roomId = paused.Text("roomId"), expectedRoomRevision = paused.RoomRevision(),
            paused = false })).Ok();
        return await host.Snapshot(s => !s.At("room", "paused").GetBoolean() && s.RoomRevision() == paused.RoomRevision() + 1);
    }

    private static async Task<JsonElement> Sync(Client actor, string roomId)
    {
        (await actor.Sync(roomId)).Ok();
        return await actor.Snapshot();
    }

    private static async Task<JsonElement> TakeBot(Client actor, string roomId, Guid? id = null)
    {
        var requestId = id ?? Guid.NewGuid();
        await actor.Send(new { v = 1, type = "command", requestId, lease = actor.Lease, op = "joinRoom",
            payload = new { roomId, takeBot = true } });
        var ack = await actor.Take();
        Assert.Equal("ack", ack.Text("type"));
        Assert.Equal(requestId, ack.GetProperty("requestId").GetGuid());
        ack.Ok();
        var snapshot = await actor.Take();
        Assert.Equal("snapshot", snapshot.Text("type"));
        Assert.Equal(roomId, snapshot.Text("roomId"));
        Assert.Equal(ack.RoomRevision(), snapshot.RoomRevision());
        Assert.Equal(ack.GameRevision(), snapshot.GameRevision());
        return snapshot;
    }

    private static object Revision(JsonElement snapshot) =>
        new { roomId = snapshot.Text("roomId"), expectedRoomRevision = snapshot.RoomRevision() };

    private static int Seat(JsonElement snapshot) => snapshot.Private().GetProperty("seat").GetInt32();

    private static IEnumerable<string> TileIds(JsonElement snapshot) =>
        snapshot.At("self", "hand").EnumerateArray().Select(tile => tile.Text("tileId"));

    private static IEnumerable<int> TableTotals(JsonElement snapshot) =>
        snapshot.At("room", "tableTotals").EnumerateArray().Select(score => score.GetInt32());

    private static void AssertRosterOnly(JsonElement before, JsonElement after, int[] scores)
    {
        Assert.Equal(before.RoomRevision() + 1, after.RoomRevision());
        Assert.Equal(before.GameRevision(), after.GameRevision());
        Assert.Equal(before.Table().GetRawText(), after.Table().GetRawText());
        Assert.Equal(before.At("room", "paused").GetRawText(), after.At("room", "paused").GetRawText());
        Assert.Equal(before.At("room", "autoResumeAtUtc").GetRawText(), after.At("room", "autoResumeAtUtc").GetRawText());
        Assert.Equal(scores, TableTotals(after));
    }

    private static void NoMetadata(JsonElement rejected, string code)
    {
        Assert.Equal("error", rejected.Text("status"));
        Assert.Equal(code, rejected.Error());
        foreach (var field in new[] { "roomId", "roomRevision", "gameRevision" })
            Assert.Equal(JsonValueKind.Null, rejected.GetProperty(field).ValueKind);
    }

    private static async Task NoSnapshot(Client actor)
    {
        await actor.Send(new { v = 1, type = "renewLease" });
        Assert.Equal("lease", (await actor.Take()).Text("type"));
    }

    private static async Task<JsonElement[]> List(User observer)
    {
        using var response = await observer.Request(HttpMethod.Get, "/api/rooms");
        response.EnsureSuccessStatusCode();
        Assert.True(response.Headers.CacheControl?.NoStore);
        var json = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("rooms", Assert.Single(json.EnumerateObject()).Name);
        return json.GetProperty("rooms").EnumerateArray().ToArray();
    }

    private static async Task<JsonElement[]> Saves(User observer)
    {
        using var response = await observer.Request(HttpMethod.Get, "/api/saves");
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("saves").EnumerateArray().ToArray();
    }

    private static void AssertRow(JsonElement row, string roomId, string status, string host, int occupied, int bots,
        string? rulesVersion = null)
    {
        string[] fields = ["botSeats", "hostName", "matchHands", "occupiedSeats", "roomId", "status"];
        Assert.Equal(rulesVersion is null ? fields : fields.Append("rulesVersion").Order(),
            row.EnumerateObject().Select(field => field.Name).Order());
        if (rulesVersion is not null) Assert.Equal(rulesVersion, row.Text("rulesVersion"));
        Assert.Equal(roomId, row.Text("roomId"));
        Assert.Equal(status, row.Text("status"));
        Assert.Equal(host, row.Text("hostName"));
        Assert.Equal(occupied, row.GetProperty("occupiedSeats").GetInt32());
        Assert.Equal(bots, row.GetProperty("botSeats").GetInt32());
    }

    private static async Task AssertOldFingerprint(Kestrel server, Guid request, string op, string roomId, long revision = 0)
    {
        // The pre-feature Intent serialized these fields, in this order, without either opt-in flag.
        var historical = JsonSerializer.SerializeToUtf8Bytes(new { op, roomId, inviteCode = (string?)null, visibility = (string?)null,
            matchHands = 0, flag = false, seat = 0, revision, windowId = (string?)null, optionId = (string?)null, text = (string?)null });
        Assert.Equal(Convert.ToHexString(SHA256.HashData(historical)), await Sql(server,
            "SELECT Fingerprint FROM Receipts WHERE RequestId=$id", ("$id", request)));
    }

    private sealed record Handoff(string roomId, long expectedRoomRevision, bool replaceWithBot = true);

    private static object Choice(JsonElement snapshot, JsonElement option) => new
    {
        roomId = snapshot.Text("roomId"), windowId = snapshot.Window().Text("windowId"),
        anchorGameRevision = snapshot.Window().GetProperty("anchorGameRevision").GetInt64(), optionId = option.Text("optionId")
    };

    private sealed record InspectionPayload(string roomId, string windowId, long anchorGameRevision);

    private static InspectionPayload Inspection(JsonElement snapshot) =>
        new(snapshot.Text("roomId"), snapshot.Window().Text("windowId"),
            snapshot.Window().GetProperty("anchorGameRevision").GetInt64());

    private static DateTimeOffset Deadline(JsonElement snapshot) => snapshot.Window().GetProperty("deadlineUtc").GetDateTimeOffset();

    private static void AssertNoInspection(JsonElement snapshot) =>
        Assert.False(snapshot.Private().TryGetProperty("inspectionGraceAvailable", out _));

    private static async Task RejectedInspection(Client client, JsonElement before, InspectionPayload intent, string code)
    {
        var rejected = await client.Command("inspectExposed", intent);
        Assert.Equal(code, rejected.Error());
        Assert.Equal(before.GameRevision(), rejected.GameRevision());
        Assert.Equal(before.RoomRevision(), rejected.RoomRevision());
        var after = await client.Snapshot();
        Assert.Equal(before.Table().GetRawText(), after.Table().GetRawText());
        Assert.Equal(before.Private().GetRawText(), after.Private().GetRawText());
    }

    private static GameState DealForTurn(int hand, int dealer, ulong seed, string profile = ChangshaEngine.Profile)
    {
        var game = ChangshaEngine.StartHand(new(hand, dealer, new(seed, 29), profile,
            TimeSpan.FromSeconds(120), TimeSpan.FromSeconds(30)), DateTimeOffset.UtcNow);
        if (game.Window is { Kind: DecisionKind.Opening } opening)
            foreach (var decision in opening.Decisions)
                game = Apply(game, decision.Seat,
                    ChangshaEngine.ViewSeat(game, decision.Seat).LegalOptions.Single(option => option.Kind == "pass"));
        return game;
    }

    private static GameState Apply(GameState game, int seat, LegalOption option)
    {
        var result = ChangshaEngine.Apply(game, new Choose(seat, game.Window!.Id, option.OptionId), game.AdvancedAtGameTime);
        Assert.Equal(MoveStatus.Accepted, result.Status);
        return result.State;
    }

    private static async Task Seed(Kestrel server, string roomId, GameState game, Action<RoomCheckpoint> edit)
    {
        var room = await ReadCheckpoint(server, roomId);
        room.Game = game;
        room.GameRevision += game.WindowNumber;
        room.WindowAnchor = room.GameRevision;
        edit(room);
        var row = new RoomRow { Id = roomId, Checkpoint = "" };
        room.Store(row);
        await Sql(server, "UPDATE Rooms SET Checkpoint=$checkpoint WHERE Id=$id", ("$id", roomId), ("$checkpoint", row.Checkpoint));
    }

    private static async Task<RoomCheckpoint> ReadCheckpoint(Kestrel server, string roomId) =>
        RoomCheckpoint.Read(roomId, Assert.IsType<string>(await Sql(server, "SELECT Checkpoint FROM Rooms WHERE Id=$id", ("$id", roomId))));

    private static async Task<object?> Sql(Kestrel server, string sql, params (string Name, object Value)[] parameters)
    {
        var connectionString = new SqliteConnectionStringBuilder
        {
            DataSource = Path.Combine(server.DataDirectory, "mahjong.db"), Mode = SqliteOpenMode.ReadWrite, Pooling = false
        };
        await using var database = new SqliteConnection(connectionString.ToString());
        await database.OpenAsync();
        await using var command = database.CreateCommand();
        command.CommandText = sql;
        foreach (var (name, value) in parameters) command.Parameters.AddWithValue(name, value);
        return await command.ExecuteScalarAsync();
    }
}
