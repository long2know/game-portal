namespace JadeCourt.Games.Pool;

internal sealed record PoolResolution(PoolBall[] Balls, int? FirstHit, bool RailAfterContact,
    List<(int Id, int Pocket)> Pots, List<int[]> Samples);

internal static class PoolPhysics
{
    internal const double Speed = 3.6;
    internal const double ClothDrag = .78;
    internal const int TickMs = 10;
    internal const int MaxTicks = 480;
    internal const double CushionRestitution = .78;
    private const double TickSeconds = TickMs / 1000.0;
    private const int MaxEvents = 4_096;

    private enum Event { Pocket, Contact, Cushion, End }
    private readonly record struct Impact(double Time, Event Kind, int Ball, int Other);

    private struct Body(PoolBall ball)
    {
        internal PoolPoint Position = PoolTable.Position(ball);
        internal PoolPoint Velocity;
        internal bool Pocketed = ball.Pocketed;
    }

    internal static PoolResolution Run(PoolBall[] layout, PoolShot shot, CancellationToken stop)
    {
        var bodies = Array.ConvertAll(layout, ball => new Body(ball));
        bodies[0].Velocity = PoolPoint.Direction(shot.Angle) * (shot.Power * Speed);
        var samples = new List<int[]> { PoolReplay.Encode(layout) };
        var pots = new List<(int Id, int Pocket)>(layout.Length);
        var frame = new PoolBall[layout.Length];
        int? firstHit = null;
        var railAfterContact = false;
        var events = 0;
        var moving = true;
        for (var tick = 0; tick < MaxTicks && moving && events < MaxEvents; tick++)
        {
            var remaining = TickSeconds;
            while (remaining > 0 && events < MaxEvents)
            {
                stop.ThrowIfCancellationRequested();
                var next = Earliest(bodies, remaining);
                for (var i = 0; i < bodies.Length; i++)
                    bodies[i].Position += bodies[i].Velocity * next.Time;
                remaining -= next.Time;
                if (next.Kind == Event.End) break;
                events++;
                ref var a = ref bodies[next.Ball];
                switch (next.Kind)
                {
                    case Event.Pocket:
                        a.Position = PoolTable.Pocket(next.Other);
                        a.Velocity = default;
                        a.Pocketed = true;
                        pots.Add((next.Ball, next.Other));
                        break;
                    case Event.Contact:
                        ref var b = ref bodies[next.Other];
                        if (ExchangeNormal(ref a.Velocity, ref b.Velocity, (b.Position - a.Position).Unit) && next.Ball == 0)
                            firstHit ??= next.Other;
                        break;
                    case Event.Cushion:
                        Bounce(ref a, next.Other);
                        railAfterContact |= firstHit.HasValue;
                        break;
                }
            }
            moving = false;
            for (var i = 0; i < bodies.Length; i++)
            {
                ref var body = ref bodies[i];
                var speed = body.Velocity.Length;
                body.Velocity = speed <= ClothDrag * TickSeconds ? default
                    : body.Velocity * (1 - ClothDrag * TickSeconds / speed);
                moving |= body.Velocity != default;
            }
            CopyLayout(bodies, frame);
            samples.Add(PoolReplay.Encode(frame));
        }
        return new(frame, firstHit, railAfterContact, pots, samples);
    }

    private static void CopyLayout(Body[] bodies, PoolBall[] layout)
    {
        for (var i = 0; i < layout.Length; i++)
        {
            var body = bodies[i];
            var p = body.Position;
            if (!body.Pocketed)
                p = new(Math.Clamp(p.X, PoolTable.Radius, PoolTable.Width - PoolTable.Radius),
                    Math.Clamp(p.Y, PoolTable.Radius, PoolTable.Height - PoolTable.Radius));
            layout[i] = new(i, p.X, p.Y, body.Pocketed);
        }
    }

    private static Impact Earliest(Body[] bodies, double remaining)
    {
        var next = new Impact(remaining, Event.End, 0, 0);
        for (var i = 0; i < bodies.Length; i++)
        {
            ref var a = ref bodies[i];
            if (a.Pocketed) continue;
            if (a.Velocity != default)
            {
                for (var p = 0; p < PoolTable.PocketCount; p++)
                    Offer(CircleTime(a.Position - PoolTable.Pocket(p), a.Velocity, PoolTable.PocketRadius), Event.Pocket, i, p);
                for (var rail = 0; rail < 4; rail++)
                    Offer(RailTime(a.Position, a.Velocity, rail), Event.Cushion, i, rail);
            }
            for (var j = i + 1; j < bodies.Length; j++)
            {
                ref var b = ref bodies[j];
                if (!b.Pocketed && a.Velocity != b.Velocity)
                    Offer(CircleTime(a.Position - b.Position, a.Velocity - b.Velocity, PoolTable.Diameter), Event.Contact, i, j);
            }
        }
        return next;

        void Offer(double time, Event kind, int ball, int other)
        {
            if (time < next.Time || (time == next.Time && kind < next.Kind))
                next = new(time, kind, ball, other);
        }
    }

    internal static double CircleTime(PoolPoint offset, PoolPoint velocity, double radius)
    {
        var toward = offset.Dot(velocity);
        if (toward >= 0) return double.PositiveInfinity;
        var gap = offset.LengthSquared - radius * radius;
        if (gap <= 0) return 0;
        var discriminant = toward * toward - velocity.LengthSquared * gap;
        return discriminant > 0 ? gap / (Math.Sqrt(discriminant) - toward) : double.PositiveInfinity;
    }

    internal static double RailTime(PoolPoint p, PoolPoint v, int rail) => rail switch
    {
        0 when v.X < 0 => Math.Max(0, (PoolTable.Radius - p.X) / v.X),
        1 when v.X > 0 => Math.Max(0, (PoolTable.Width - PoolTable.Radius - p.X) / v.X),
        2 when v.Y < 0 => Math.Max(0, (PoolTable.Radius - p.Y) / v.Y),
        3 when v.Y > 0 => Math.Max(0, (PoolTable.Height - PoolTable.Radius - p.Y) / v.Y),
        _ => double.PositiveInfinity
    };

    private static void Bounce(ref Body ball, int rail)
    {
        var p = ball.Position;
        var v = ball.Velocity;
        ball.Position = rail switch
        {
            0 => p with { X = PoolTable.Radius },
            1 => p with { X = PoolTable.Width - PoolTable.Radius },
            2 => p with { Y = PoolTable.Radius },
            _ => p with { Y = PoolTable.Height - PoolTable.Radius }
        };
        ball.Velocity = rail < 2 ? v with { X = -v.X * CushionRestitution } : v with { Y = -v.Y * CushionRestitution };
    }

    // Adapted from Pooltool's Apache-2.0 frictionless elastic resolver: signed 2-D projection
    // replaces the relative-angle calculation; only approaching contacts transfer momentum.
    // Source and changes: scripts/licenses/Pooltool-NOTICE.txt.
    private static bool ExchangeNormal(ref PoolPoint a, ref PoolPoint b, PoolPoint normal)
    {
        var speed = (a - b).Dot(normal);
        if (speed <= 0) return false;
        var normalTransfer = normal * speed;
        a -= normalTransfer;
        b += normalTransfer;
        return true;
    }
}
