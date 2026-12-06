namespace JadeCourt.Games.Pool;

public readonly record struct PoolShot(double Angle, double Power, double? CueX = null, double? CueY = null, int? Pocket = null);
public readonly record struct PoolBall(int Id, double X, double Y, bool Pocketed);
public sealed record PoolSeat(int Seat, int Side, string? Group);
public sealed record PoolMotion(int FrameMs, PoolBall[][] Frames);
public sealed record PoolView(string Variant, int? TurnSeat, PoolSeat[] Seats, bool BallInHand, PoolBall[] Balls,
    int? TargetBall, int[] Winners, bool Finished, int ShotNumber, string? Foul, PoolMotion? Motion);

internal sealed record PoolState(string Variant, int Players, int Seed, int? TurnSide, int[] SideSeats, int? SolidSide,
    bool BallInHand, PoolBall[] Balls, int? WinningSide, int ShotNumber, string? Foul, PoolReplay? Motion)
{
    internal int? TurnSeat => TurnSide is int side ? SideSeats[side] : null;
}

public static class PoolGame
{
    private const string Game = "pool";
    private const string Eight = "eight-ball";
    private const string Nine = "nine-ball";
    private const string Solids = "solids";
    private const string Stripes = "stripes";
    private const string Scratch = "scratch";
    private const string NoContact = "no_contact";
    private const string WrongFirst = "wrong_first";
    private const string NoRail = "no_rail";
    private const int CheckpointLimit = 16_384;

    public static string Start(string variant, int players, int seed)
    {
        if (variant is not (Eight or Nine)) throw new ArgumentException("Unknown Pool variant.", nameof(variant));
        if (players is < 1 or > 4) throw new ArgumentOutOfRangeException(nameof(players));
        return Save(new(variant, players, seed, 0, players == 1 ? [0] : [0, 1], null, false,
            Rack(variant, seed), null, 0, null, null));
    }

    public static PoolView View(string checkpoint)
    {
        var state = Load(checkpoint);
        var seats = Enumerable.Range(0, state.Players).Select(seat => new PoolSeat(seat, seat % 2, Group(state, seat % 2))).ToArray();
        return new(state.Variant, state.TurnSeat, seats, state.BallInHand, state.Balls, Target(state),
            seats.Where(seat => seat.Side == state.WinningSide).Select(seat => seat.Seat).ToArray(),
            state.TurnSide is null, state.ShotNumber, state.Foul, state.Motion?.View(state.Balls));
    }

    public static PoolShot Bot(string checkpoint)
    {
        var view = View(checkpoint);
        return view.TurnSeat is int seat ? PoolBot.Choose(view, seat) : throw new ArgumentException("The rack is finished.");
    }

    public static string Shoot(string checkpoint, int seat, PoolShot shot, CancellationToken stop = default)
    {
        var state = Load(checkpoint);
        if (state.TurnSide is not int side || state.TurnSeat != seat)
            throw new ArgumentException("That seat is not up.", nameof(seat));
        if (state.ShotNumber == int.MaxValue)
            throw new ArgumentException("The Pool shot count is exhausted.", nameof(checkpoint));
        var target = Target(state);
        var nine = state.Variant == Nine;
        var onEight = !nine && target == 8;
        if (!(shot.Angle >= 0 && shot.Angle < Math.Tau) || !(shot.Power > 0 && shot.Power <= 1)
            || (onEight ? shot.Pocket is not (>= 0 and < PoolTable.PocketCount) : shot.Pocket.HasValue)
            || shot.CueX.HasValue != shot.CueY.HasValue || (shot.CueX.HasValue && !state.BallInHand))
            throw new ArgumentException("Invalid Pool shot.", nameof(shot));
        stop.ThrowIfCancellationRequested();

        var cue = PoolTable.Position(state.Balls[0]);
        if (state.BallInHand)
        {
            cue = shot.CueX is double x ? new(x, shot.CueY!.Value) : PoolTable.FindSpot(state.Balls, 0);
            if (!PoolTable.CanPlace(state.Balls, 0, cue))
                throw new ArgumentException("Invalid cue placement.", nameof(shot));
            state.Balls[0] = new(0, cue.X, cue.Y, false);
        }

        var result = PoolPhysics.Run(state.Balls, shot, stop);
        var group = Group(state, side);
        var foul = result.Balls[0].Pocketed ? Scratch
            : result.FirstHit is not int hit ? NoContact
            : !LegalFirst(nine, target, group, hit) ? WrongFirst
            : !result.RailAfterContact && !result.Pots.Any(pot => pot.Id != 0) ? NoRail
            : null;

        var breaking = state.ShotNumber == 0;
        var rackBall = nine ? 9 : 8;
        var rackDrop = result.Pots.FindIndex(pot => pot.Id == rackBall);
        var respot = rackDrop >= 0 && (nine ? foul is not null : breaking);
        var finished = rackDrop >= 0 && !respot;
        int? winningSide = null;
        if (finished)
        {
            if (nine || (foul is null && onEight && shot.Pocket == result.Pots[rackDrop].Pocket))
                winningSide = side;
            else if (state.Players > 1)
                winningSide = 1 - side;
        }
        else if (respot)
        {
            var spot = PoolTable.FindSpot(result.Balls, rackBall);
            result.Balls[rackBall] = new(rackBall, spot.X, spot.Y, false);
        }

        var solidSide = state.SolidSide;
        if (!nine && !breaking && !finished && foul is null && solidSide is null)
        {
            foreach (var pot in result.Pots)
            {
                if (!IsGroupBall(pot.Id)) continue;
                solidSide = pot.Id < 8 ? side : 1 - side;
                break;
            }
        }

        var retains = foul is null && result.Pots.Any(pot => pot.Id != 0 &&
            (nine || (IsGroupBall(pot.Id) && (group is null || InGroup(group, pot.Id)))));
        int? nextSide = null;
        if (!finished)
        {
            nextSide = side;
            if (!retains && state.Players > 1)
            {
                state.SideSeats[side] = seat + 2 < state.Players ? seat + 2 : side;
                nextSide = 1 - side;
            }
        }
        stop.ThrowIfCancellationRequested();
        return Save(state with
        {
            TurnSide = nextSide, WinningSide = winningSide, SolidSide = solidSide,
            BallInHand = !finished && foul is not null, Foul = foul, Balls = result.Balls,
            ShotNumber = state.ShotNumber + 1, Motion = PoolReplay.Sample(result.Samples, respot)
        });
    }

    internal static bool LegalFirst(bool nine, int? target, string? group, int id) =>
        nine || target == 8 ? id == target : IsGroupBall(id) && (group is null || InGroup(group, id));

    private static bool IsGroupBall(int id) => id is >= 1 and <= 15 and not 8;
    private static bool InGroup(string group, int id) => group == Solids ? id is >= 1 and <= 7 : id is >= 9 and <= 15;
    private static string? Group(PoolState state, int side) => state.SolidSide is int solid ? (solid == side ? Solids : Stripes) : null;

    private static int? Target(PoolState state)
    {
        if (state.TurnSide is not int side) return null;
        if (state.Variant == Nine) return state.Balls.First(ball => ball.Id != 0 && !ball.Pocketed).Id;
        var group = Group(state, side);
        return state.Balls.Any(ball => !ball.Pocketed && (group is null ? IsGroupBall(ball.Id) : InGroup(group, ball.Id))) ? null : 8;
    }

    private static PoolBall[] Rack(string variant, int seed)
    {
        var nine = variant == Nine;
        var balls = new PoolBall[nine ? 10 : 16];
        balls[0] = new(0, PoolTable.Head.X, PoolTable.Head.Y, false);
        int[] rows = nine ? [1, 2, 3, 2, 1] : [1, 2, 3, 4, 5];
        var ids = Enumerable.Range(1, balls.Length - 1).Where(id => id != (nine ? 9 : 8) && (!nine || id != 1)).ToArray();
        var random = unchecked((uint)seed);
        for (var i = ids.Length - 1; i > 0; i--)
        {
            random = unchecked(random * 1_664_525u + 1_013_904_223u);
            var j = (int)(((ulong)random * (uint)(i + 1)) >> 32);
            (ids[i], ids[j]) = (ids[j], ids[i]);
        }
        const double spacing = PoolTable.Diameter + .0005;
        var layout = new int[balls.Length - 1];
        var index = 0;
        for (var slot = 0; slot < layout.Length; slot++)
            layout[slot] = slot == 4 ? (nine ? 9 : 8) : slot == 0 && nine ? 1 : ids[index++];
        if (!nine && (layout[10] < 8) == (layout[14] < 8))
        {
            var other = Array.FindIndex(layout, id => id != 8 && (id < 8) != (layout[10] < 8));
            (layout[other], layout[14]) = (layout[14], layout[other]);
        }
        index = 0;
        for (var row = 0; row < rows.Length; row++)
            for (var column = 0; column < rows[row]; column++)
            {
                var id = layout[index++];
                balls[id] = new(id, PoolTable.Foot.X + row * spacing * Math.Sqrt(3) / 2,
                    .5 + spacing * (column - (rows[row] - 1) / 2.0), false);
            }
        return balls;
    }

    private static string Save(PoolState state) => CheckpointCodec.Save(Game, state, CheckpointLimit);

    private static PoolState Load(string checkpoint)
    {
        var state = CheckpointCodec.Load<PoolState>(Game, checkpoint, CheckpointLimit);
        return IsValid(state) ? state : throw new InvalidDataException("Invalid Pool state.");
    }

    private static bool IsValid(PoolState state)
    {
        if (state.Variant is not (Eight or Nine) || state.Players is < 1 or > 4 || state.ShotNumber < 0
            || state.Foul is not (null or Scratch or NoContact or WrongFirst or NoRail)
            || state.SolidSide is < 0 or > 1 || (state.Variant == Nine && state.SolidSide.HasValue))
            return false;
        var sides = Math.Min(2, state.Players);
        var live = state.TurnSide.HasValue;
        var nine = state.Variant == Nine;
        var rackBall = nine ? 9 : 8;
        if (state.SideSeats is null || state.SideSeats.Length != sides
            || state.TurnSide is < 0 || state.TurnSide >= sides || state.WinningSide is < 0 || state.WinningSide >= sides
            || (live ? state.WinningSide.HasValue : sides == 2 && state.WinningSide is null)
            || state.BallInHand != (live && state.Foul is not null)
            || state.Balls is null || state.Balls.Length != (nine ? 10 : 16)
            || !PoolTable.ValidLayout(state.Balls, PoolTable.PositionTolerance)
            || state.Balls[rackBall].Pocketed == live || state.Balls[0].Pocketed != (state.Foul == Scratch))
            return false;
        if ((!live && (nine ? state.Foul is not null || !state.WinningSide.HasValue : state.ShotNumber < 2))
            || (state.SolidSide.HasValue && (state.ShotNumber <= 1 || !state.Balls.Any(ball => IsGroupBall(ball.Id) && ball.Pocketed))))
            return false;
        for (var side = 0; side < sides; side++)
            if (state.SideSeats[side] < 0 || state.SideSeats[side] >= state.Players || state.SideSeats[side] % 2 != side)
                return false;
        if (state.ShotNumber == 0)
            return state.TurnSide == 0 && state.SideSeats[0] == 0 && (sides == 1 || state.SideSeats[1] == 1) && state.Foul is null
                && state.Motion is null && state.Balls.SequenceEqual(Rack(state.Variant, state.Seed));
        var canRespot = nine ? state.Foul is not null : state.ShotNumber == 1;
        return state.Motion is not null && state.Motion.IsValid(state.Balls, rackBall, canRespot);
    }
}
