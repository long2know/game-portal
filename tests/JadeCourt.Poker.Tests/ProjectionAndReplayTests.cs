using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using static JadeCourt.Poker.HoldemActionKind;
using static JadeCourt.Poker.Tests.TableFixture;

namespace JadeCourt.Poker.Tests;

public sealed class ProjectionAndReplayTests
{
    [Fact]
    public void PlayerAndSpectatorProjectionsAreUnchangedByUnseenCards()
    {
        const string board = "2c 3c 7h 9s Jc";
        var firstDeck = Rig(0, board, "As Kd", "Qc Jd", "Ts Td");
        var secondDeck = Rig(0, board, "As Kd", "5d 6d", "8d 9d");
        var first = HoldemTable.CreateWithDeck([80, 80, 80], 5, 10, 0, firstDeck);
        var second = HoldemTable.CreateWithDeck([80, 80, 80], 5, 10, 0, secondDeck);
        Assert.Equal(Json(first.View(0)), Json(second.View(0)));
        Assert.Equal(Json(first.View()), Json(second.View()));
        Assert.Equal(HoldemBot.Decide(first.View(0)), HoldemBot.Decide(second.View(0)));
        Assert.Throws<ArgumentException>(() => HoldemBot.Decide(first.View()));
        Assert.Throws<ArgumentException>(() => HoldemBot.Decide(first.View(1)));
        Assert.Throws<ArgumentOutOfRangeException>(() => first.View(3));
        Assert.Equal("{}", JsonSerializer.Serialize(first));

        foreach (var table in new[] { first, second })
        {
            Assert.Empty(table.View().OwnCards);
            Assert.Null(table.View().LegalActions);
            Assert.Null(table.View().Result);
            Assert.Equal(Cards("As Kd"), table.View(0).OwnCards.AsEnumerable());
            Assert.NotNull(table.View(0).LegalActions);
            Assert.Null(table.View(1).LegalActions);
            Assert.Null(table.View(2).LegalActions);
            Play(table, 0, Call);
            Play(table, 1, Call);
            Play(table, 2, Check);
        }
        Assert.Equal(Cards("Qc Jd"), first.View(1).OwnCards.AsEnumerable());
        Assert.Equal(Cards("Ts Td"), first.View(2).OwnCards.AsEnumerable());
        Assert.Equal(Cards("5d 6d"), second.View(1).OwnCards.AsEnumerable());
        Assert.Equal(Cards("8d 9d"), second.View(2).OwnCards.AsEnumerable());
        Assert.Equal(Cards("2c 3c 7h"), first.View().Board.AsEnumerable());
        Assert.Equal(Json(first.View(0)), Json(second.View(0)));
        Assert.Equal(Json(first.View()), Json(second.View()));
    }

    [Fact]
    public void CheckpointReplaysAnActiveHandAndContinuesIdenticallyAcrossHands()
    {
        var deck = Rig(0, "2c 4d 7h 9s Jc", "As Ad", "Kd Qd", "Kh Ks", "3h 8h");
        var table = HoldemTable.CreateWithDeck([100, 100, 24, 100], 5, 10, 0, deck);
        Play(table, 3, Raise, 20);
        Play(table, 0, Call);
        Play(table, 1, Call);
        Play(table, 2, Raise, 24);
        var snapshot = Checkpoint(table);
        // Fingerprint of this hand's checkpoint before the seat-limit change.
        Assert.Equal("3D2719F29A33099A96C5C9001AF3515AA2095F5B17F87C1B2560F65A400F8ED1",
            Convert.ToHexString(SHA256.HashData(snapshot)));
        var revision = table.View().Revision;
        Reject(HoldemRejection.IllegalAction, () => table.Act(3, revision, new(Raise, 34)));
        Assert.Equal(snapshot, Checkpoint(table));

        var restored = Restore(snapshot);
        Assert.Equal(snapshot, Checkpoint(restored));
        MatchViews(table, restored);
        Assert.Null(restored.View(3).LegalActions!.Raise);
        foreach (var current in new[] { table, restored })
        {
            Play(current, 3, Call);
            Play(current, 0, Call);
            Play(current, 1, Call);
            Play(current, 1, Bet, 10);
            Play(current, 3, Fold);
            Play(current, 0, Raise, 20);
            Play(current, 1, Call);
            CheckDown(current);
        }
        var done = restored.View();
        Assert.Equal([96, 40], done.Result!.Pots.Select(p => p.Chips));
        Assert.Equal([192, 56, 0, 76], done.Seats.Select(s => s.Stack));
        MatchViews(table, restored);
        MatchViews(restored, Restore(Checkpoint(restored)));

        var nextDeck = StandardDeck().Reverse().ToArray();
        table.StartNextHandWithDeck(done.Revision, nextDeck);
        restored.StartNextHandWithDeck(done.Revision, nextDeck);
        Assert.Equal((1, 3, 0), (restored.View().ButtonSeat, restored.View().SmallBlindSeat,
            restored.View().BigBlindSeat));
        Assert.Equal(2, restored.View().HandNumber);
        Assert.Equal(done.Revision + 1, restored.View().Revision);
        Assert.Empty(restored.View(2).OwnCards);
        MatchViews(table, restored);
        MatchViews(restored, Restore(Checkpoint(restored)));
    }

    [Theory]
    [InlineData(7)]
    [InlineData(8)]
    public void HighSeatsKeepTheirCardsAndSidePotsAcrossReplayAndButtonRotation(int players)
    {
        const string board = "2c 4d 7h 9s Jc";
        string[] middleHands = ["3c 8c", "5d 6d", "Th Td", "9c Qh", "2s 6s"];
        string[] hands = ["Ks Qd", .. middleHands.Take(players - 3), "Kh Kd", "As Ad"];
        int[] stacks = [.. Enumerable.Repeat(100, players - 1), 25];
        var shortSeat = players - 1;
        var button = shortSeat - 1;
        var deck = Rig(button, board, hands);
        var table = HoldemTable.CreateWithDeck(stacks, 5, 10, button, deck);
        var opening = table.View();
        Assert.Equal((button, shortSeat, 0), (opening.ButtonSeat, opening.SmallBlindSeat, opening.BigBlindSeat));
        Assert.Equal(2 * players, opening.Seats.SelectMany(s => table.View(s.Seat).OwnCards).Distinct().Count());
        foreach (var seat in opening.Seats)
            Assert.Equal(Cards(hands[seat.Seat]), table.View(seat.Seat).OwnCards.AsEnumerable());

        for (var seat = 1; seat < button; seat++)
            Play(table, seat, Fold);
        Play(table, button, Raise, 20);
        Play(table, shortSeat, Raise, 25);
        var saved = Checkpoint(table);
        var restored = Restore(saved);
        Assert.Equal(saved, Checkpoint(restored));
        MatchViews(table, restored);

        foreach (var current in new[] { table, restored })
        {
            Play(current, 0, Call);
            Assert.Null(current.View(button).LegalActions!.Raise);
            Play(current, button, Call);
            Play(current, 0, Bet, 10);
            Play(current, button, Call);
            CheckDown(current);
        }

        var final = restored.View();
        var result = Assert.IsType<HoldemHandResult>(final.Result);
        Assert.Equal(HoldemEndReason.Showdown, result.Reason);
        Assert.Equal(Cards(board), final.Board.AsEnumerable());
        Assert.Equal([shortSeat, 0, button], result.ShowdownHands.Select(h => h.Seat));
        Assert.Equal([75, 20], result.Pots.Select(p => p.Chips));
        Assert.Equal(new HoldemAward(shortSeat, 75), Assert.Single(result.Pots[0].Awards));
        Assert.Equal(new HoldemAward(button, 20), Assert.Single(result.Pots[1].Awards));
        Conserves(final, stacks.Sum());
        MatchViews(table, restored);

        var settledCheckpoint = Checkpoint(restored);
        var settled = Restore(settledCheckpoint);
        Assert.Equal(settledCheckpoint, Checkpoint(settled));
        MatchViews(restored, settled);
        settled.StartNextHandWithDeck(final.Revision, deck);
        var next = settled.View();
        Assert.Equal((shortSeat, 0, 1), (next.ButtonSeat, next.SmallBlindSeat, next.BigBlindSeat));
        Assert.Equal(2, next.HandNumber);
        Assert.Equal(final.Revision + 1, next.Revision);
        Assert.Null(next.Result);
        Conserves(next, stacks.Sum());
    }

    [Fact]
    public void InvalidCheckpointFrameCannotBeRestored()
    {
        var bytes = Checkpoint(New([100, 100]));
        Assert.Throws<InvalidDataException>(() => Restore(bytes[..^1]));
        var frame = JsonNode.Parse(bytes)!.AsObject();
        frame["Version"] = 2;
        Assert.Throws<InvalidDataException>(() => Restore(Encode(frame)));
        frame["Version"] = 1;
        frame["Digest"] = Convert.ToBase64String(new byte[32]);
        Assert.Throws<InvalidDataException>(() => Restore(Encode(frame)));
    }

    [Theory]
    [InlineData("invalid-balance")]
    [InlineData("duplicate-card")]
    [InlineData("bad-revision")]
    [InlineData("out-of-turn-action")]
    [InlineData("invalid-action")]
    [InlineData("missing-action-field")]
    public void ReplayValidatesCheckpointContentsEvenWithAValidChecksum(string corruption)
    {
        var table = New([100, 100]);
        Play(table, 0, Call);
        var frame = JsonNode.Parse(Checkpoint(table))!.AsObject();
        var payload = JsonNode.Parse(Convert.FromBase64String(frame["Payload"]!.GetValue<string>()))!.AsObject();
        switch (corruption)
        {
            case "invalid-balance":
                payload["Stacks"]![0] = -1;
                break;
            case "duplicate-card":
                var deck = Convert.FromBase64String(payload["Deck"]!.GetValue<string>());
                deck[1] = deck[0];
                payload["Deck"] = Convert.ToBase64String(deck);
                break;
            case "bad-revision":
                payload["Revision"] = 100;
                break;
            case "out-of-turn-action":
                payload["Actions"]![0]!["Seat"] = 1;
                break;
            case "invalid-action":
                payload["Actions"]![0]!["To"] = 1;
                break;
            case "missing-action-field":
                Assert.True(payload["Actions"]![0]!.AsObject().Remove("Seat"));
                break;
        }
        var forgedPayload = Encode(payload);
        frame["Payload"] = Convert.ToBase64String(forgedPayload);
        frame["Digest"] = Convert.ToBase64String(SHA256.HashData(forgedPayload));
        Assert.Throws<InvalidDataException>(() => Restore(Encode(frame)));
    }

    private static void MatchViews(HoldemTable expected, HoldemTable actual)
    {
        var spectator = expected.View();
        Assert.Equal(Json(spectator), Json(actual.View()));
        foreach (var player in spectator.Seats)
            Assert.Equal(Json(expected.View(player.Seat)), Json(actual.View(player.Seat)));
    }

    private static string Json(HoldemView view) => JsonSerializer.Serialize(view);
    private static byte[] Encode(JsonObject json) => Encoding.UTF8.GetBytes(json.ToJsonString());
}
