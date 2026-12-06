namespace JadeCourt.Games.Pool;

internal readonly record struct PoolPoint(double X, double Y)
{
    internal double LengthSquared => Dot(this);
    internal double Length => Math.Sqrt(LengthSquared);
    internal double Dot(PoolPoint other) => X * other.X + Y * other.Y;
    internal PoolPoint Unit => this * (1 / Length);
    internal static PoolPoint Direction(double angle) => new(Math.Cos(angle), Math.Sin(angle));
    public static PoolPoint operator +(PoolPoint a, PoolPoint b) => new(a.X + b.X, a.Y + b.Y);
    public static PoolPoint operator -(PoolPoint a, PoolPoint b) => new(a.X - b.X, a.Y - b.Y);
    public static PoolPoint operator *(PoolPoint p, double scale) => new(p.X * scale, p.Y * scale);
}

internal static class PoolTable
{
    internal const double Width = 2;
    internal const double Height = 1;
    internal const double Radius = .022;
    internal const double Diameter = 2 * Radius;
    internal const double PocketRadius = .063;
    internal const int PocketCount = 6;
    internal const double PositionTolerance = 1e-8;
    private const double PlacementClearance = 1e-6;
    internal static readonly PoolPoint Head = new(.48, .5);
    internal static readonly PoolPoint Foot = new(1.46, .5);
    private static readonly PoolPoint[] PocketCenters = [new(0, 0), new(1, 0), new(2, 0), new(0, 1), new(1, 1), new(2, 1)];

    internal static PoolPoint Pocket(int id) => PocketCenters[id];
    internal static PoolPoint Position(PoolBall ball) => new(ball.X, ball.Y);

    internal static bool Playable(PoolPoint p, double tolerance = 0)
    {
        if (!(p.X >= Radius - tolerance && p.X <= Width - Radius + tolerance
            && p.Y >= Radius - tolerance && p.Y <= Height - Radius + tolerance))
            return false;
        var opening = PocketRadius - tolerance;
        foreach (var pocket in PocketCenters)
            if ((p - pocket).LengthSquared < opening * opening) return false;
        return true;
    }

    internal static bool CanPlace(PoolBall[] balls, int id, PoolPoint p)
    {
        if (!Playable(p, -PlacementClearance)) return false;
        const double spacing = Diameter + PlacementClearance;
        foreach (var ball in balls)
            if (ball.Id != id && !ball.Pocketed && (p - Position(ball)).LengthSquared < spacing * spacing)
                return false;
        return true;
    }

    internal static PoolPoint FindSpot(PoolBall[] balls, int id)
    {
        var primary = id == 0 ? Head : Foot;
        if (CanPlace(balls, id, primary)) return primary;
        if (id != 0)
        {
            for (var n = 1; n <= 31; n++)
            {
                var p = Foot + new PoolPoint(n * .046, 0);
                if (CanPlace(balls, id, p)) return p;
            }
            for (var n = 1; n <= 31; n++)
            {
                var p = Foot - new PoolPoint(n * .046, 0);
                if (CanPlace(balls, id, p)) return p;
            }
        }
        for (var x = 1; x < 20; x++)
            for (var y = 1; y < 10; y++)
            {
                var p = new PoolPoint(x / 10.0, y / 10.0);
                if (CanPlace(balls, id, p)) return p;
            }
        throw new InvalidDataException("No clear Pool spot.");
    }

    internal static bool ValidLayout(PoolBall[] balls, double tolerance)
    {
        var spacing = Diameter - tolerance;
        for (var i = 0; i < balls.Length; i++)
        {
            var ball = balls[i];
            var position = Position(ball);
            if (ball.Id != i) return false;
            if (ball.Pocketed)
            {
                if (!PocketCenters.Contains(position)) return false;
                continue;
            }
            if (!Playable(position, tolerance)) return false;
            for (var j = 0; j < i; j++)
                if (!balls[j].Pocketed && (position - Position(balls[j])).LengthSquared < spacing * spacing)
                    return false;
        }
        return true;
    }
}
