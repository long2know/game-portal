using System.Text.Json;
using System.Text.Json.Nodes;
using JadeCourt.Games.Craps;

namespace JadeCourt.Games.Tests;

public sealed class CrapsTests
{
    [Theory]
    [InlineData(3, 4, "pass", "come-out-7-or-11", "win", 40, "loss", 0)]
    [InlineData(5, 6, "pass", "come-out-7-or-11", "win", 40, "loss", 0)]
    [InlineData(1, 1, "dont-pass", "come-out-2-or-3", "loss", 0, "win", 70)]
    [InlineData(1, 2, "dont-pass", "come-out-2-or-3", "loss", 0, "win", 70)]
    [InlineData(6, 6, "dont-pass-push", "come-out-12", "loss", 0, "push", 35)]
    public void ComeOutResolvesBothLinesAtEvenMoney(int die1, int die2, string outcome, string reason,
        string pass, int passReturn, string dontPass, int dontPassReturn)
    {
        var closed = ClosedWithBothLines();
        var committed = CrapsGame.View(closed);
        Assert.Equal("rolling", committed.Phase);
        Assert.Null(committed.TurnSeat);
        Assert.Empty(committed.Dice);
        Assert.Equal(new CrapsSeat(0, 80, "pass", 20, true), committed.Seats[0]);
        Assert.Equal(new CrapsSeat(1, 65, "dont-pass", 35, true), committed.Seats[1]);

        var next = CrapsGame.View(CrapsGame.Roll(closed, 1, die1, die2));
        Assert.Equal(("betting", 2, 0, (int?)0, 1), (next.Phase, next.Round, next.Shooter, next.TurnSeat, next.RollNumber));
        Assert.Equal(new[] { die1, die2 }, next.Dice);
        var result = Assert.IsType<CrapsRoundResult>(next.LastResult);
        Assert.Equal((1, 0, die1 + die2, outcome, reason), (result.Round, result.Shooter, result.Total, result.Outcome, result.Reason));
        Assert.Null(result.Point);
        Assert.Equal(new CrapsSeatResult(0, "pass", 20, pass, passReturn, passReturn - 20, 80 + passReturn), result.Seats[0]);
        Assert.Equal(new CrapsSeatResult(1, "dont-pass", 35, dontPass, dontPassReturn, dontPassReturn - 35, 65 + dontPassReturn), result.Seats[1]);
        Assert.Equal(new[] { 80 + passReturn, 65 + dontPassReturn }, next.Seats.Select(s => s.Stack));
        Assert.All(next.Seats, s => Assert.Equal((null, 0, false), (s.Bet, s.Stake, s.Decided)));
    }

    [Theory]
    [InlineData(1, 5, "point-made", 0, 120, 65)]
    [InlineData(1, 6, "seven-out", 1, 80, 135)]
    public void NeutralRollsKeepThePointAndOnlySevenOutMovesTheShooter(int die1, int die2, string reason,
        int nextShooter, int passStack, int dontPassStack)
    {
        var point = CrapsGame.Roll(ClosedWithBothLines(), 1, 3, 3);
        var view = CrapsGame.View(point);
        Assert.Equal(("rolling", (int?)6, 1), (view.Phase, view.Point, view.RollNumber));
        Assert.Null(view.LastResult);
        Assert.Throws<ArgumentException>(() => CrapsGame.Bet(point, 0, new("skip")));

        point = CrapsGame.Roll(point, 0, 6, 6);
        point = CrapsGame.Roll(point, 1, 5, 4);
        view = CrapsGame.View(point);
        Assert.Equal(("rolling", (int?)6, 3), (view.Phase, view.Point, view.RollNumber));
        Assert.Equal(new[] { 5, 4 }, view.Dice);
        Assert.Equal(new[] { 80, 65 }, view.Seats.Select(s => s.Stack));
        Assert.Null(view.LastResult);

        var settled = CrapsGame.Roll(point, 1, die1, die2);
        view = CrapsGame.View(settled);
        Assert.Equal(("betting", 2, nextShooter, (int?)nextShooter, 4),
            (view.Phase, view.Round, view.Shooter, view.TurnSeat, view.RollNumber));
        var result = Assert.IsType<CrapsRoundResult>(view.LastResult);
        Assert.Equal((1, 0, (int?)6, reason, 4), (result.Round, result.Shooter, result.Point, result.Reason, result.RollNumber));
        Assert.Equal(new[] { passStack, dontPassStack }, result.Seats.Select(s => s.Stack));
        Assert.Equal(new[] { passStack, dontPassStack }, view.Seats.Select(s => s.Stack));

        var nextBet = CrapsGame.Bet(settled, nextShooter, new("skip"));
        view = CrapsGame.View(nextBet);
        Assert.Null(view.Point);
        Assert.Equal(new[] { die1, die2 }, view.Dice);
        Assert.Equal(result.Reason, view.LastResult?.Reason);
        var nextClosed = CrapsGame.Bet(nextBet, 1 - nextShooter, new("skip"));
        view = CrapsGame.View(CrapsGame.Roll(nextClosed, 0, 2, 3));
        Assert.Equal((5, 5, 4), (view.Point!.Value, view.RollNumber, view.LastResult!.RollNumber));
        Assert.Equal(new[] { 2, 3 }, view.Dice);
        Assert.Equal(new[] { die1, die2 }, view.LastResult.Dice);
    }

    [Fact]
    public void ElevenBotsFollowTheClockwiseTurnAndTheOnlyHumanCanRollForABotShooter()
    {
        var game = CrapsGame.Start(12);
        foreach (var first in new[] { 0, 1 })
        {
            for (var offset = 0; offset < 12; offset++)
            {
                var seat = (first + offset) % 12;
                var view = CrapsGame.View(game);
                Assert.Equal(first, view.Shooter);
                Assert.Equal(seat, view.TurnSeat);
                Assert.False(view.Seats[seat].Decided);
                var bet = seat == 0 ? new("skip") : CrapsGame.Bot(game);
                if (seat != 0) Assert.Equal(bet, CrapsGame.Bot(game));
                game = CrapsGame.Bet(game, seat, bet);
                Assert.True(CrapsGame.View(game).Seats[seat].Decided);
            }

            var closed = CrapsGame.View(game);
            Assert.Equal("rolling", closed.Phase);
            Assert.Null(closed.TurnSeat);
            Assert.Contains(closed.Seats, seat => seat.Bet == "pass");
            Assert.Contains(closed.Seats, seat => seat.Bet == "dont-pass");
            game = CrapsGame.Roll(game, 0, 2, 2);
            game = CrapsGame.Roll(game, 0, 3, 4);
            var result = Assert.IsType<CrapsRoundResult>(CrapsGame.View(game).LastResult);
            Assert.Equal(first, result.Shooter);
            Assert.Equal("sit-out", result.Seats[0].Outcome);
        }
    }

    [Fact]
    public void BrokeShooterIsSkippedInBettingAndARoundWithNoBetsStillRolls()
    {
        var game = CrapsGame.Bet(CrapsGame.Start(2), 0, new("pass", 100));
        game = CrapsGame.Bet(game, 1, new("dont-pass", 100));
        game = CrapsGame.Roll(game, 1, 6, 6);
        var view = CrapsGame.View(game);
        Assert.Equal((0, (int?)1), (view.Shooter, view.TurnSeat));
        Assert.Equal(new CrapsSeat(0, 0, null, 0, true), view.Seats[0]);
        Assert.Equal(new CrapsSeat(1, 100, null, 0, false), view.Seats[1]);
        Assert.Throws<ArgumentException>(() => CrapsGame.Bet(game, 0, new("skip")));

        game = CrapsGame.Bet(game, 1, new("skip"));
        game = CrapsGame.Roll(game, 0, 5, 5);
        game = CrapsGame.Roll(game, 0, 1, 6);
        view = CrapsGame.View(game);
        Assert.Equal((3, 1, (int?)1), (view.Round, view.Shooter, view.TurnSeat));
        Assert.All(view.LastResult!.Seats, seat => Assert.Equal("sit-out", seat.Outcome));
        Assert.Equal(new[] { 0, 100 }, view.Seats.Select(s => s.Stack));
    }

    [Theory]
    [InlineData(1)]
    [InlineData(2)]
    public void ACompletelyBrokeTableFinishesOnlyAfterSettlement(int players)
    {
        var game = CrapsGame.Start(players);
        for (var seat = 0; seat < players; seat++)
            game = CrapsGame.Bet(game, seat, new("pass", 100));
        var committed = CrapsGame.View(game);
        Assert.Equal("rolling", committed.Phase);
        Assert.Empty(committed.Winners);
        Assert.All(committed.Seats, seat => Assert.Equal((0, 100), (seat.Stack, seat.Stake)));

        var final = CrapsGame.View(CrapsGame.Roll(game, 0, 1, 2));
        Assert.Equal(("finished", 1), (final.Phase, final.Round));
        Assert.Equal(Enumerable.Range(0, players), final.Winners);
        Assert.All(final.Seats, seat => Assert.Equal((0, 0), (seat.Stack, seat.Stake)));
    }

    [Fact]
    public void RoundTwelveFindsTiedLeadersAndRejectsLateActionsAfterLargeLegalStacks()
    {
        var game = CrapsGame.Start(12);
        for (var round = 1; round <= 12; round++)
        {
            var view = CrapsGame.View(game);
            Assert.Equal(("betting", round, round - 1), (view.Phase, view.Round, view.RollNumber));
            Assert.Empty(view.Winners);
            for (var seat = 0; seat < 12; seat++)
                game = CrapsGame.Bet(game, seat, round == 12 && seat is not (0 or 11)
                    ? new("skip") : new("pass", view.Seats[seat].Stack));
            game = CrapsGame.Roll(game, 11, 2, 5);
        }

        var final = CrapsGame.View(game);
        Assert.Equal(("finished", 12, 12), (final.Phase, final.Round, final.RollNumber));
        Assert.Null(final.TurnSeat);
        Assert.Equal(new[] { 0, 11 }, final.Winners);
        Assert.Equal(409_600, final.Seats[0].Stack);
        Assert.Equal(204_800, final.Seats[1].Stack);
        Assert.Equal(12, final.LastResult?.Round);
        Assert.Throws<ArgumentException>(() => CrapsGame.Bet(game, 0, new("skip")));
        Assert.Throws<ArgumentException>(() => CrapsGame.Roll(game, 0, 2, 5));
        Assert.Throws<ArgumentException>(() => CrapsGame.Bot(game));
    }

    [Fact]
    public void RejectsWrongPhaseSeatKindAmountAndDieFace()
    {
        Assert.Throws<ArgumentException>(() => CrapsGame.Start(0));
        Assert.Throws<ArgumentException>(() => CrapsGame.Start(13));
        var open = CrapsGame.Start(2);
        Assert.Throws<ArgumentException>(() => CrapsGame.Bet(open, 1, new("pass", 1)));
        Assert.Throws<ArgumentException>(() => CrapsGame.Bet(open, -1, new("pass", 1)));
        Assert.Throws<ArgumentException>(() => CrapsGame.Roll(open, 0, 3, 5));
        foreach (var bet in new CrapsBet[]
        {
            null!, new(null!, 1), new("Pass", 1), new("come", 1), new("pass"), new("dont-pass", 0),
            new("pass", -1), new("pass", 101), new("skip", 0)
        })
            Assert.Throws<ArgumentException>(() => CrapsGame.Bet(open, 0, bet));

        var nextSeat = CrapsGame.Bet(open, 0, new("pass", 1));
        Assert.Throws<ArgumentException>(() => CrapsGame.Bet(nextSeat, 0, new("skip")));
        var closed = CrapsGame.Bet(nextSeat, 1, new("skip"));
        Assert.Throws<ArgumentException>(() => CrapsGame.Bet(closed, 1, new("skip")));
        Assert.Throws<ArgumentException>(() => CrapsGame.Bot(closed));
        Assert.Throws<ArgumentException>(() => CrapsGame.Roll(closed, 2, 3, 5));
        Assert.Throws<ArgumentException>(() => CrapsGame.Roll(closed, 0, 0, 5));
        Assert.Throws<ArgumentException>(() => CrapsGame.Roll(closed, 0, 3, 7));
        Assert.Empty(CrapsGame.View(closed).Dice);
    }

    [Fact]
    public void WireSnapshotIsDetachedAndCheckpointReplayIsDeterministic()
    {
        var game = CrapsGame.Bet(CrapsGame.Start(2), 0, new("pass", 20));
        game = CrapsGame.Bet(game, 1, new("skip"));
        game = CrapsGame.Roll(game, 1, 2, 5);
        var snapshot = CrapsGame.View(game);
        var expected = JsonNode.Parse("""
            {"phase":"betting","round":2,"totalRounds":12,"shooter":0,"turnSeat":0,"point":null,
             "dice":[2,5],"rollNumber":1,
             "seats":[{"seat":0,"stack":120,"bet":null,"stake":0,"decided":false},
                      {"seat":1,"stack":100,"bet":null,"stake":0,"decided":false}],
             "winners":[],"lastResult":{"round":1,"shooter":0,"rollNumber":1,"dice":[2,5],"total":7,
             "point":null,"outcome":"pass","reason":"come-out-7-or-11","seats":[
               {"seat":0,"bet":"pass","stake":20,"outcome":"win","returned":40,"net":20,"stack":120},
               {"seat":1,"bet":null,"stake":0,"outcome":"sit-out","returned":0,"net":0,"stack":100}]}}
            """);
        var actual = JsonSerializer.SerializeToNode(snapshot, JsonSerializerOptions.Web);
        Assert.True(JsonNode.DeepEquals(expected, actual), actual?.ToJsonString());

        snapshot.Dice[0] = 0;
        Assert.Equal(2, snapshot.LastResult!.Dice[0]);
        snapshot.Seats[0] = new(0, 0, null, 0, false);
        snapshot.LastResult.Dice[1] = 0;
        snapshot.LastResult.Seats[0] = new(0, null, 0, "sit-out", 0, 0, 0);
        var reencoded = JsonNode.Parse(game)!.ToJsonString(new() { WriteIndented = true });
        Assert.True(JsonNode.DeepEquals(expected, JsonSerializer.SerializeToNode(CrapsGame.View(reencoded), JsonSerializerOptions.Web)));
        Assert.Equal(CrapsGame.Bot(game), CrapsGame.Bot(reencoded));
        var left = CrapsGame.Bet(game, 0, new("pass", 120));
        var right = CrapsGame.Bet(reencoded, 0, new("pass", 120));
        Assert.Equal(left, right);
        left = CrapsGame.Bet(left, 1, new("skip"));
        right = CrapsGame.Bet(right, 1, new("skip"));
        Assert.Equal(CrapsGame.Roll(left, 0, 2, 2), CrapsGame.Roll(right, 1, 2, 2));
    }

    [Fact]
    public void CorruptCheckpointsAreRejectedAcrossAllEntryPoints()
    {
        var game = CrapsGame.Roll(ClosedWithBothLines(), 0, 1, 6);
        var nextRound = CrapsGame.Bet(game, 0, new("skip"));
        foreach (var corrupt in new[]
        {
            "{}", "not JSON", new string(' ', 8193), game.Replace("\"Version\":1", "\"Version\":1,\"Version\":1"),
            Change(game, root => root["Version"] = 2),
            Change(game, root => root["Rounds"] = null),
            Change(game, root => root["Rounds"]![0]!["Bets"]![0]!["Amount"] = 101),
            Change(game, root => root["Rounds"]![0]!["Bets"]!.AsArray().RemoveAt(1)),
            Change(game, root => root["Rounds"]![0]!["Rolls"]!["Last"]!["Die1"] = 0),
            Change(game, root => root["Rounds"]![0]!["Rolls"]!["Last"]!["Die2"] = 5),
            Change(game, root => root["Rounds"]![0]!["Rolls"]!["Count"] = 2),
            Change(nextRound, root =>
            {
                var previousRoll = root["Rounds"]![0]!["Rolls"]!;
                previousRoll["First"]!["Die2"] = 3;
                previousRoll["Last"]!["Die2"] = 3;
            })
        })
        {
            Assert.Throws<InvalidDataException>(() => CrapsGame.View(corrupt));
            Assert.Throws<InvalidDataException>(() => CrapsGame.Bot(corrupt));
            Assert.Throws<InvalidDataException>(() => CrapsGame.Bet(corrupt, 0, new("skip")));
            Assert.Throws<InvalidDataException>(() => CrapsGame.Roll(corrupt, 0, 1, 6));
        }
    }

    [Fact]
    public void LongPointKeepsBoundedSavesAndNeverWrapsTheRollCounter()
    {
        var game = CrapsGame.Roll(ClosedWithBothLines(), 0, 2, 2);
        var length = game.Length;
        for (var roll = 0; roll < 128; roll++)
            game = CrapsGame.Roll(game, 1, 6, 6);
        var longPoint = CrapsGame.View(game);
        Assert.Equal(("rolling", (int?)4, 129), (longPoint.Phase, longPoint.Point, longPoint.RollNumber));
        Assert.InRange(game.Length, length, length + 2);

        var almostFull = Change(game, root => root["Rounds"]![0]!["Rolls"]!["Count"] = int.MaxValue - 1);
        var full = CrapsGame.Roll(almostFull, 1, 6, 6);
        var view = CrapsGame.View(full);
        Assert.Equal(("rolling", (int?)4, int.MaxValue), (view.Phase, view.Point, view.RollNumber));
        Assert.Null(view.LastResult);
        Assert.Throws<ArgumentException>(() => CrapsGame.Roll(full, 0, 1, 6));
    }

    private static string ClosedWithBothLines() =>
        CrapsGame.Bet(CrapsGame.Bet(CrapsGame.Start(2), 0, new("pass", 20)), 1, new("dont-pass", 35));

    private static string Change(string game, Action<JsonObject> change)
    {
        var root = JsonNode.Parse(game)!.AsObject();
        change(root);
        return root.ToJsonString();
    }
}
