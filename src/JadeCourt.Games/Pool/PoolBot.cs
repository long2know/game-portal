namespace JadeCourt.Games.Pool;

internal static class PoolBot
{
    private static readonly double[] PlacementDistances = [.24, .12, .36, .51];
    private static readonly double[] ContactOffsets = [0, -.45, .45, -.85, .85];

    internal static PoolShot Choose(PoolView view, int seat)
    {
        var balls = view.Balls;
        var nine = view.Variant == "nine-ball";
        var target = view.TargetBall;
        var group = view.Seats[seat].Group;
        var legal = balls.Where(ball => !ball.Pocketed && PoolGame.LegalFirst(nine, target, group, ball.Id)).ToArray();
        var cue = view.BallInHand ? PoolTable.FindSpot(balls, 0) : PoolTable.Position(balls[0]);
        var call = !nine && target == 8;
        if (view.ShotNumber == 0)
            return Shot(cue, PoolTable.Position(legal.MinBy(ball => ball.X)) - cue, 1, null, false);

        PoolShot? best = null;
        var bestCost = double.PositiveInfinity;
        foreach (var ball in legal)
        {
            var position = PoolTable.Position(ball);
            for (var p = 0; p < PoolTable.PocketCount; p++)
            {
                var line = PoolTable.Pocket(p) - position;
                var direction = line.Unit;
                var travel = line.Length - PoolTable.PocketRadius;
                if (travel > RailDistance(position, direction)
                    || ObjectOnLine(balls, position, direction, travel, ball.Id))
                    continue;
                var ghost = position - direction * PoolTable.Diameter;
                if (!PoolTable.Playable(ghost)) continue;
                foreach (var placement in PotPlacements(ghost, direction))
                {
                    var approach = ghost - placement;
                    if (approach.LengthSquared < 1e-12) continue;
                    var aim = approach.Unit;
                    var cut = aim.Dot(direction);
                    if (cut < .35 || RailDistance(placement, aim) < approach.Length
                        || PocketOnLine(placement, aim, approach.Length)
                        || ObjectOnLine(balls, placement, aim, approach.Length, ball.Id))
                        continue;
                    var equivalentTravel = approach.Length + travel / (cut * cut);
                    var power = (Math.Sqrt(2 * PoolPhysics.ClothDrag * equivalentTravel) * 1.12 + .10) / PoolPhysics.Speed;
                    if (power > 1) continue;
                    var cost = equivalentTravel + 2 * (1 - cut);
                    var tangent = aim - direction * cut;
                    if (tangent.LengthSquared > 1e-12 && PocketOnLine(ghost, tangent.Unit, equivalentTravel * tangent.LengthSquared))
                        cost += 2;
                    Consider(placement, aim, Math.Max(.28, power), call ? p : null, cost);
                }
            }
        }
        if (best.HasValue) return best.Value;

        foreach (var ball in legal)
        {
            var position = PoolTable.Position(ball);
            var called = call ? NearestPocket(position) : (int?)null;
            foreach (var placement in SafetyPlacements(position))
            {
                var line = position - placement;
                var angle = Math.Atan2(line.Y, line.X);
                var cone = Math.Asin(Math.Min(1, PoolTable.Diameter / line.Length));
                foreach (var offset in ContactOffsets)
                {
                    var aim = PoolPoint.Direction(angle + offset * cone);
                    if (FirstContact(balls, placement, aim, ball.Id, out var travel))
                        Consider(placement, aim, 1, called, travel + Math.Abs(offset));
                }
            }
        }
        if (best.HasValue) return best.Value;

        foreach (var ball in legal)
        {
            var position = PoolTable.Position(ball);
            for (var rail = 0; rail < 4; rail++)
            {
                var mirror = rail switch
                {
                    0 => position with { X = Mirror(position.X, PoolTable.Radius) },
                    1 => position with { X = Mirror(position.X, PoolTable.Width - PoolTable.Radius) },
                    2 => position with { Y = Mirror(position.Y, PoolTable.Radius) },
                    _ => position with { Y = Mirror(position.Y, PoolTable.Height - PoolTable.Radius) }
                };
                var aim = (mirror - cue).Unit;
                var bank = PoolPhysics.RailTime(cue, aim, rail);
                if (!(bank > 0 && bank <= RailDistance(cue, aim)) || PocketOnLine(cue, aim, bank)
                    || ObjectOnLine(balls, cue, aim, bank, -1))
                    continue;
                var reflected = rail < 2 ? aim with { X = -aim.X * PoolPhysics.CushionRestitution }
                    : aim with { Y = -aim.Y * PoolPhysics.CushionRestitution };
                if (FirstContact(balls, cue + aim * bank, reflected.Unit, ball.Id, out var travel))
                    Consider(cue, aim, 1, call ? NearestPocket(position) : null, bank + travel);
            }
        }
        var fallback = PoolTable.Position(legal.MinBy(ball => (PoolTable.Position(ball) - cue).LengthSquared));
        return best ?? Shot(cue, fallback - cue, 1, call ? NearestPocket(fallback) : null, view.BallInHand);

        void Consider(PoolPoint placement, PoolPoint aim, double power, int? pocket, double cost)
        {
            if (cost >= bestCost) return;
            bestCost = cost;
            best = Shot(placement, aim, power, pocket, view.BallInHand);
        }

        IEnumerable<PoolPoint> PotPlacements(PoolPoint ghost, PoolPoint direction)
        {
            yield return cue;
            if (!view.BallInHand) yield break;
            foreach (var distance in PlacementDistances)
            {
                var placement = ghost - direction * distance;
                if (PoolTable.CanPlace(balls, 0, placement)) yield return placement;
            }
        }

        IEnumerable<PoolPoint> SafetyPlacements(PoolPoint position)
        {
            yield return cue;
            if (!view.BallInHand) yield break;
            for (var i = 0; i < 8; i++)
            {
                var placement = position + PoolPoint.Direction(i * Math.Tau / 8) * .24;
                if (PoolTable.CanPlace(balls, 0, placement)) yield return placement;
            }
        }
    }

    private static bool FirstContact(PoolBall[] balls, PoolPoint start, PoolPoint direction, int expected, out double travel)
    {
        travel = PoolPhysics.CircleTime(start - PoolTable.Position(balls[expected]), direction, PoolTable.Diameter);
        return double.IsFinite(travel) && travel <= RailDistance(start, direction)
            && !PocketOnLine(start, direction, travel)
            && !ObjectOnLine(balls, start, direction, travel, expected);
    }

    private static double Mirror(double position, double rail) => rail - (position - rail) / PoolPhysics.CushionRestitution;

    private static bool ObjectOnLine(PoolBall[] balls, PoolPoint start, PoolPoint direction, double travel, int exclude)
    {
        foreach (var ball in balls)
            if (ball.Id != 0 && ball.Id != exclude && !ball.Pocketed
                && PoolPhysics.CircleTime(start - PoolTable.Position(ball), direction, PoolTable.Diameter + .0001) <= travel)
                return true;
        return false;
    }

    private static bool PocketOnLine(PoolPoint start, PoolPoint direction, double travel)
    {
        for (var pocket = 0; pocket < PoolTable.PocketCount; pocket++)
            if (PoolPhysics.CircleTime(start - PoolTable.Pocket(pocket), direction, PoolTable.PocketRadius) <= travel)
                return true;
        return false;
    }

    private static double RailDistance(PoolPoint start, PoolPoint direction)
    {
        var distance = double.PositiveInfinity;
        for (var rail = 0; rail < 4; rail++) distance = Math.Min(distance, PoolPhysics.RailTime(start, direction, rail));
        return distance;
    }

    private static int NearestPocket(PoolPoint position) =>
        Enumerable.Range(0, PoolTable.PocketCount).MinBy(pocket => (position - PoolTable.Pocket(pocket)).LengthSquared);

    private static PoolShot Shot(PoolPoint cue, PoolPoint aim, double power, int? pocket, bool place)
    {
        var angle = Math.Atan2(aim.Y, aim.X);
        if (angle < 0) angle += Math.Tau;
        if (angle == Math.Tau) angle = 0;
        return new(angle, power, place ? cue.X : null, place ? cue.Y : null, pocket);
    }
}
