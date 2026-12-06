using System.Text.Json;
using System.Text.Json.Nodes;
using JadeCourt.Games.Pool;
using static JadeCourt.Games.Pool.PoolGame;

namespace JadeCourt.Games.Tests;

public sealed class PoolTests
{
    private const string Eight = "eight-ball";
    private const string Nine = "nine-ball";
    private const double Up = 3 * Math.PI / 2;

    [Theory]
    [InlineData(Eight, 16, 8)]
    [InlineData(Nine, 10, 9)]
    public void SeededRacksRehydrateAndAFullPowerBreakScattersTheRack(string variant, int count, int center)
    {
        var checkpoint = Start(variant, 4, int.MinValue);
        Assert.Equal(checkpoint, Start(variant, 4, int.MinValue));
        var initial = View(checkpoint);
        Assert.False(initial.Balls.SequenceEqual(View(Start(variant, 4, 278)).Balls));
        Assert.Equal(Enumerable.Range(0, count), initial.Balls.Select(ball => ball.Id));
        Assert.Equal(new[] { 0, 1, 0, 1 }, initial.Seats.Select(seat => seat.Side));
        var rows = initial.Balls.Skip(1).GroupBy(ball => ball.X).OrderBy(row => row.Key).ToArray();
        Assert.Equal(rows[2].Key, initial.Balls[center].X);
        Assert.Equal(.5, initial.Balls[center].Y);
        if (variant == Nine) Assert.Equal(1, Assert.Single(rows[0]).Id);
        else Assert.Single(rows[^1].OrderBy(ball => ball.Y).Where((_, i) => i is 0 or 4), ball => ball.Id < 8);

        var after = Shoot(checkpoint, 0, new(0, 1));
        Assert.Equal(after, Shoot(new string(checkpoint.AsSpan()), 0, new(0, 1)));
        var view = View(new string(after.AsSpan()));
        Assert.Null(view.Foul);
        Assert.Equal(1, view.ShotNumber);
        Assert.All(view.Seats, seat => Assert.Null(seat.Group));
        Assert.True(view.Balls.Skip(1).Count(ball => ball != initial.Balls[ball.Id]) > 2);
        var motion = AssertMotion(view);
        Assert.Equal(.48, motion.Frames[0][0].X);
        Assert.Contains(motion.Frames.Skip(1).SkipLast(1), frame => frame[0].X > .7);

        using var wire = JsonDocument.Parse(JsonSerializer.Serialize(view, JsonSerializerOptions.Web));
        Assert.Equal(new[] { "ballInHand", "balls", "finished", "foul", "motion", "seats", "shotNumber",
            "targetBall", "turnSeat", "variant", "winners" }, wire.RootElement.EnumerateObject().Select(p => p.Name).Order());
        Assert.Equal(motion.FrameMs, wire.RootElement.GetProperty("motion").GetProperty("frameMs").GetInt32());
    }

    [Fact]
    public void CutCollisionPreservesTheCueTangentAndTransfersNormalMotionToTheObject()
    {
        var table = Position(Nine, 2, [(0, .4, .48), (1, .53, .5), (9, 1.74, .81)]);
        var view = View(Shoot(table, 0, new(0, 1)));
        var motion = AssertMotion(view);
        var frame = Assert.IsType<PoolBall[]>(motion.Frames.FirstOrDefault(balls => balls[1].Y is > .52 and < .77
            && balls[1].X is > .56 and < 1.01 && balls[0].Y < .46));
        var cueImpactX = .53 - Math.Sqrt(.044 * .044 - .02 * .02);
        var tangentX = frame[0].X - cueImpactX;
        var tangentY = frame[0].Y - .48;
        Assert.True(tangentX > 0 && tangentY < 0);
        Assert.InRange(tangentX * (frame[1].X - .53) + tangentY * (frame[1].Y - .5), -.00008, .00008);
    }

    [Fact]
    public void MaximumSpeedDoesNotTunnelThroughANearTangentContactAndTouchingBallsCanSeparate()
    {
        var graze = Position(Nine, 2, [(0, .46, .48), (1, .512, .52398), (9, 1.64, .77)]);
        var view = View(Shoot(graze, 0, new(0, 1)));
        Assert.Null(view.Foul);
        Assert.Contains(AssertMotion(view).Frames, frame => frame[1].Y > .526);

        var separating = Position(Nine, 2, [(0, .45, .52), (1, .494, .52), (9, 1.77, .8)]);
        view = View(Shoot(separating, 0, new(Math.PI, .18)));
        Assert.Equal("no_contact", view.Foul);
        Assert.Equal(View(separating).Balls[1], view.Balls[1]);
    }

    [Fact]
    public void APreContactCushionDoesNotMakeASoftHitLegal()
    {
        var table = Position(Nine, 2, [(0, .13, .5), (1, .32, .5), (9, 1.5, .75)]);
        var soft = View(Shoot(table, 0, new(Math.PI, .30)));
        Assert.Contains(AssertMotion(soft).Frames, frame => frame[0].X < .1);
        Assert.True(soft.Balls[1].X > .34);
        Assert.Equal("no_rail", soft.Foul);
        Assert.True(soft.BallInHand);
        var firm = View(Shoot(table, 0, new(Math.PI, .9)));
        Assert.Null(firm.Foul);
        Assert.False(firm.Balls[1].Pocketed);
        Assert.False(firm.BallInHand);
        Assert.Equal(1, firm.TurnSeat);
    }

    [Fact]
    public void ScratchGivesTheNextShooterValidatedPlacementAndAClearFallbackWhenHeadSpotIsOccupied()
    {
        var table = Position(Nine, 2, [(0, 1, .28), (1, .48, .5), (9, 1.4, .4)]);
        var scratched = Shoot(table, 0, new(Up, .5));
        var view = View(new string(scratched.AsSpan()));
        Assert.Equal(new PoolBall(0, 1, 0, true), view.Balls[0]);
        Assert.Equal("scratch", view.Foul);
        Assert.True(view.BallInHand);
        Assert.Equal(1, view.TurnSeat);
        AssertMotion(view);
        Assert.Throws<ArgumentException>(() => Shoot(scratched, 0, new(0, .4)));
        Assert.Throws<ArgumentException>(() => Shoot(scratched, 1, new(0, .4, .7)));
        Assert.Throws<ArgumentException>(() => Shoot(scratched, 1, new(0, .4, double.NaN, .5)));
        Assert.Throws<ArgumentException>(() => Shoot(scratched, 1, new(0, .4, .011, .4)));
        Assert.Throws<ArgumentException>(() => Shoot(scratched, 1, new(0, .4, .04, .04)));
        Assert.Throws<ArgumentException>(() => Shoot(scratched, 1, new(0, .4, .48, .5)));

        var automatic = View(Shoot(scratched, 1, new(0, .01)));
        var placement = AssertMotion(automatic).Frames[0][0];
        Assert.False(placement.Pocketed);
        Assert.NotEqual((.48, .5), (placement.X, placement.Y));
        Assert.Equal("no_contact", automatic.Foul);
        var precise = View(Shoot(scratched, 1, new(0, .01, .7318, .5432)));
        Assert.Equal(new PoolBall(0, .7318, .5432, false), AssertMotion(precise).Frames[0][0]);
    }

    [Fact]
    public void NineBallCanBeWonByACombinationAndAWrongFirstNineIsRespottedClearOfOtherBalls()
    {
        var table = Position(Nine, 4, [(0, 1, .78), (1, 1, .51), (9, 1, .26)]);
        var win = View(Shoot(table, 0, new(Up, .55)));
        Assert.True(win.Finished);
        Assert.Null(win.TurnSeat);
        Assert.Null(win.TargetBall);
        Assert.Null(win.Foul);
        Assert.Equal(new[] { 0, 2 }, win.Winners);
        Assert.Equal(new PoolBall(9, 1, 0, true), win.Balls[9]);
        Assert.False(win.Balls[1].Pocketed);
        AssertMotion(win);

        table = Position(Nine, 3, [(0, 1, .75), (1, 1.46, .5), (9, 1, .28)]);
        var foul = View(Shoot(table, 0, new(Up, .55)));
        Assert.Equal("wrong_first", foul.Foul);
        Assert.True(foul.BallInHand);
        Assert.Equal(1, foul.TurnSeat);
        Assert.Equal(1, foul.TargetBall);
        Assert.Empty(foul.Winners);
        Assert.Equal(new PoolBall(9, 1.46 + .046, .5, false), foul.Balls[9]);
        Assert.Equal(new PoolBall(9, 1, 0, true), AssertMotion(foul).Frames[^2][9]);
    }

    [Fact]
    public void FirstLegalGroupPotAssignsPartnersAndOnlyAnOwnGroupPotRetainsAnEightBallInning()
    {
        var table = Position(Eight, 3, [(0, 1, .8), (1, 1, .25), (2, 1.66, .25), (8, 1.80, .45),
            (9, 1.55, .72), (10, .35, .25)]);
        var assigned = Shoot(table, 0, new(Up, .50));
        var view = View(assigned);
        Assert.Equal(new[] { "solids", "stripes", "solids" }, view.Seats.Select(seat => seat.Group));
        Assert.Null(view.TargetBall);
        Assert.Null(view.Foul);
        Assert.Equal(0, view.TurnSeat);
        Assert.True(view.Balls[1].Pocketed);
        var opponent = View(Shoot(assigned, 0, new(Aim(view.Balls[0], view.Balls[10]), .7)));
        Assert.Equal("wrong_first", opponent.Foul);
        Assert.Equal(1, opponent.TurnSeat);

        table = Position(Eight, 3, [(0, 1, .8), (2, 1, .57), (8, 1.62, .5), (9, 1, .32)], solidSide: 0);
        var combination = View(Shoot(table, 0, new(Up, .55)));
        Assert.True(combination.Balls[9].Pocketed);
        Assert.False(combination.Balls[2].Pocketed);
        Assert.Null(combination.Foul);
        Assert.Equal(1, combination.TurnSeat);
        Assert.Equal(8, combination.TargetBall);
    }

    [Theory]
    [InlineData(1, false, 0)]
    [InlineData(4, false, 1)]
    [InlineData(1, true, 1)]
    public void OnEightTheCallAndAFoulDecideWhichSideWins(int call, bool interveningStripe, int winnerSide)
    {
        var table = Position(Eight, 4, [(0, 1, .78), (8, 1, .26), (9, interveningStripe ? 1 : 1.55, .51)], solidSide: 0);
        Assert.Equal(8, View(table).TargetBall);
        Assert.Throws<ArgumentException>(() => Shoot(table, 0, new(Up, .55)));
        Assert.Throws<ArgumentException>(() => Shoot(table, 0, new(Up, .55, Pocket: 6)));
        var final = Shoot(table, 0, new(Up, .55, Pocket: call));
        var view = View(final);
        Assert.Equal(winnerSide == 0 ? new[] { 0, 2 } : new[] { 1, 3 }, view.Winners);
        Assert.True(view.Finished);
        Assert.Equal(new PoolBall(8, 1, 0, true), view.Balls[8]);
        Assert.Equal(interveningStripe ? "wrong_first" : null, view.Foul);
        Assert.Throws<ArgumentException>(() => Shoot(final, 0, new(Up, .55, Pocket: call)));
        Assert.Throws<ArgumentException>(() => Bot(final));
    }

    [Fact]
    public void EarlyEightEvenAfterLegalFirstContactEndsSoloPracticeWithoutAWinner()
    {
        var table = Position(Eight, 1, [(0, 1, .78), (1, 1, .51), (8, 1, .26), (9, 1.55, .3)], solidSide: 0);
        Assert.Null(View(table).TargetBall);
        Assert.Throws<ArgumentException>(() => Shoot(table, 0, new(Up, .55, Pocket: 1)));
        var view = View(Shoot(table, 0, new(Up, .55)));
        Assert.True(view.Finished);
        Assert.Null(view.TurnSeat);
        Assert.Empty(view.Winners);
        Assert.Null(view.Foul);
        Assert.True(view.Balls[8].Pocketed);
    }

    [Theory]
    [InlineData(1, 0, 0, 0, 0)]
    [InlineData(3, 1, 2, 1, 0)]
    [InlineData(4, 1, 2, 3, 0)]
    public void EndingAnInningAlternatesSidesAndRotatesOnlyTheOutgoingSide(int players, int a, int b, int c, int d)
    {
        var checkpoint = Start(Eight, players, 412);
        foreach (var next in new[] { a, b, c, d })
        {
            checkpoint = Shoot(checkpoint, View(checkpoint).TurnSeat!.Value, new(0, .01));
            var view = View(checkpoint);
            Assert.Equal(next, view.TurnSeat);
            Assert.Equal("no_contact", view.Foul);
            Assert.True(view.BallInHand);
        }
    }

    [Theory]
    [InlineData(Eight, 8, 1)]
    [InlineData(Nine, 1, null)]
    public void BotTakesARealPublicPotAndCallsTheEight(string variant, int id, int? call)
    {
        var table = Position(variant, 2, [(0, 1, .7), (id, 1, .27), (9, 1.55, .73)],
            solidSide: variant == Eight ? 0 : null, ballInHand: true);
        var shot = Bot(table);
        Assert.Equal(shot, Bot(Rewrite(table, state => state["Seed"] = int.MaxValue)));
        Assert.Equal(call, shot.Pocket);
        var result = View(Shoot(table, 0, shot));
        Assert.Null(result.Foul);
        Assert.True(result.Balls[id].Pocketed);
        if (variant == Eight) Assert.Equal(new[] { 0 }, result.Winners);
        else
        {
            Assert.Equal(0, result.TurnSeat);
            Assert.Equal(9, result.TargetBall);
        }
    }

    [Theory]
    [InlineData(Eight)]
    [InlineData(Nine)]
    public void BotsCanFinishASeededRackAcrossSavedShots(string variant)
    {
        var checkpoint = Start(variant, 2, 15);
        var view = View(checkpoint);
        for (var turn = 0; turn < 120 && !view.Finished; turn++)
        {
            checkpoint = Shoot(checkpoint, view.TurnSeat!.Value, Bot(checkpoint));
            view = View(checkpoint);
        }
        Assert.True(view.Finished, $"Rack still live after {view.ShotNumber} shots ({view.Foul}).");
        Assert.Single(view.Winners);
        Assert.True(view.Balls[variant == Eight ? 8 : 9].Pocketed);
        AssertMotion(view);
    }

    [Fact]
    public void AGroupBallOnTheBreakRetainsTheInningWithoutAssigningGroups()
    {
        var view = View(Shoot(Start(Eight, 2, 15), 0, new(.0225, 1)));
        Assert.Null(view.Foul);
        Assert.Contains(view.Balls, ball => ball.Id is not (0 or 8) && ball.Pocketed);
        Assert.Equal(0, view.TurnSeat);
        Assert.All(view.Seats, seat => Assert.Null(seat.Group));
    }

    [Fact]
    public void BadShotsAndCorruptCheckpointsAreRejectedAndCancelledShotsDoNotCommit()
    {
        Assert.Throws<ArgumentException>(() => Start("eight", 2, 1));
        Assert.ThrowsAny<ArgumentException>(() => Start(Nine, 5, 1));
        var table = Start(Nine, 2, 23);
        PoolShot[] invalid = [new(double.NaN, .5), new(Math.Tau, .5), new(-1, .5), new(0, 0), new(0, 1.01),
            new(0, double.PositiveInfinity), new(0, .5, .55, .55), new(0, .5, Pocket: 1)];
        foreach (var shot in invalid) Assert.Throws<ArgumentException>(() => Shoot(table, 0, shot));
        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();
        Assert.Throws<OperationCanceledException>(() => Shoot(table, 0, new(0, 1), cancellation.Token));
        Assert.Equal(0, View(table).ShotNumber);

        var envelope = JsonNode.Parse(table)!.AsObject();
        envelope["Version"] = 2;
        var wrongVersion = envelope.ToJsonString();
        var badRack = Rewrite(table, state => state["Balls"]![1]!["X"] = .48);
        var badSeat = Rewrite(table, state => state["SideSeats"]![0] = 1);
        var live = Shoot(table, 0, new(0, 1));
        var badFrame = Rewrite(live, state => state["Motion"]!["Samples"]![0]![0] = -60_000);
        var missingMotion = Rewrite(live, state => state["Motion"] = null);
        foreach (var corrupt in new[] { "{", wrongVersion, badRack, badSeat, badFrame, missingMotion, new string('x', 16_385) })
        {
            Assert.Throws<InvalidDataException>(() => View(corrupt));
            Assert.Throws<InvalidDataException>(() => Bot(corrupt));
            Assert.Throws<InvalidDataException>(() => Shoot(corrupt, 0, new(0, 1)));
        }
    }

    private static PoolMotion AssertMotion(PoolView view)
    {
        var motion = Assert.IsType<PoolMotion>(view.Motion);
        Assert.InRange(motion.Frames.Length, 2, 40);
        Assert.InRange(motion.FrameMs, 10, 130);
        Assert.All(motion.Frames, frame => Assert.Equal(view.Balls.Select(ball => ball.Id), frame.Select(ball => ball.Id)));
        Assert.Equal(view.Balls, motion.Frames[^1]);
        return motion;
    }

    private static string Position(string variant, int players, (int Id, double X, double Y)[] live, int? solidSide = null,
        bool ballInHand = false)
    {
        var initial = CheckpointCodec.Load<PoolState>("pool", Start(variant, players, 15), 16_384);
        var balls = initial.Balls.Select(ball => new PoolBall(ball.Id, 2, 1, true)).ToArray();
        foreach (var (id, x, y) in live) balls[id] = new(id, x, y, false);
        return CheckpointCodec.Save("pool", initial with
        {
            ShotNumber = 2, SolidSide = solidSide, Balls = balls, BallInHand = ballInHand,
            Foul = ballInHand ? "no_rail" : null, Motion = new(10, [PoolReplay.Encode(balls)])
        }, 16_384);
    }

    private static string Rewrite(string checkpoint, Action<JsonNode> edit)
    {
        var data = JsonNode.Parse(checkpoint)!;
        edit(data["State"]!);
        return data.ToJsonString();
    }

    private static double Aim(PoolBall from, PoolBall to)
    {
        var angle = Math.Atan2(to.Y - from.Y, to.X - from.X);
        return angle < 0 ? angle + Math.Tau : angle;
    }
}
