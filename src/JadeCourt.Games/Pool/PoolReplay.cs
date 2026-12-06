namespace JadeCourt.Games.Pool;

internal sealed record PoolReplay(int FrameMs, int[][] Samples)
{
    private const int Scale = 10_000;
    private const int MaxFrames = 40;
    private const int MaxFrameMs = ((PoolPhysics.MaxTicks + MaxFrames - 3) / (MaxFrames - 2)) * PoolPhysics.TickMs;

    internal static int[] Encode(PoolBall[] balls)
    {
        var points = new int[2 * balls.Length];
        for (var i = 0; i < balls.Length; i++)
        {
            var x = (int)Math.Round(balls[i].X * Scale);
            points[i * 2] = balls[i].Pocketed ? -1 - x : x;
            points[i * 2 + 1] = (int)Math.Round(balls[i].Y * Scale);
        }
        return points;
    }

    private static PoolBall[] Decode(int[] points)
    {
        var balls = new PoolBall[points.Length / 2];
        for (var i = 0; i < balls.Length; i++)
        {
            var x = points[i * 2];
            balls[i] = new(i, (x < 0 ? -1 - x : x) / (double)Scale, points[i * 2 + 1] / (double)Scale, x < 0);
        }
        return balls;
    }

    internal static PoolReplay Sample(List<int[]> ticks, bool respot)
    {
        var last = ticks.Count - 1;
        var slots = MaxFrames - (respot ? 2 : 1);
        var stride = (last + slots - 1) / slots;
        var samples = new List<int[]>(MaxFrames - 1);
        for (var tick = 0; tick < last; tick += stride)
            samples.Add(ticks[tick]);
        if (respot) samples.Add(ticks[last]);
        return new(stride * PoolPhysics.TickMs, samples.ToArray());
    }

    internal PoolMotion View(PoolBall[] terminal)
    {
        var frames = new PoolBall[Samples.Length + 1][];
        for (var i = 0; i < Samples.Length; i++) frames[i] = Decode(Samples[i]);
        frames[^1] = terminal.ToArray();
        return new(FrameMs, frames);
    }

    internal bool IsValid(PoolBall[] terminal, int rackBall, bool canRespot)
    {
        if (FrameMs is < PoolPhysics.TickMs or > MaxFrameMs || FrameMs % PoolPhysics.TickMs != 0
            || Samples is not { Length: > 0 and < MaxFrames })
            return false;
        PoolBall[]? last = null;
        foreach (var sample in Samples)
        {
            if (sample is null || sample.Length != terminal.Length * 2
                || sample.Any(point => point is < (-2 * Scale - 1) or > (2 * Scale)))
                return false;
            var frame = Decode(sample);
            if (!PoolTable.ValidLayout(frame, 2.0 / Scale)) return false;
            if (last is null ? frame[0].Pocketed || frame[rackBall].Pocketed : !Consistent(last, frame))
                return false;
            last = frame;
        }
        return Consistent(last!, terminal, canRespot ? rackBall : -1);
    }

    private static bool Consistent(PoolBall[] before, PoolBall[] after, int canRespot = -1)
    {
        for (var i = 0; i < before.Length; i++)
            if (before[i].Pocketed && before[i] != after[i] && (i != canRespot || after[i].Pocketed))
                return false;
        return true;
    }
}
