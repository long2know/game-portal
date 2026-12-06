using System.Security.Cryptography;
using System.Text.Json;
using JadeCourt.Games.Pool;
using Mahjong.Server.Stats;

namespace Mahjong.Server.Seated;

internal static class PoolRules
{
    public static readonly SeatedRules Game = new("pool", 1, 4, Start, View, Advance,
        new("eight-ball", "nine-ball"), GuardCompute: true);

    public static void Map(WebApplication app) => SeatedApi.Map<PoolShot>(app, Game, ReadAction, Act);

    private static SeatedTurn Start(int players, int seat, IReadOnlySet<int> humans, string? variant, CancellationToken stop)
    {
        stop.ThrowIfCancellationRequested();
        if (variant is null || !Game.Variants!.Contains(variant)) throw new InvalidDataException();
        return Advance(PoolGame.Start(variant, players, RandomNumberGenerator.GetInt32(int.MaxValue)), seat, humans, stop);
    }

    private static object View(string checkpoint, int seat, bool playing)
    {
        var view = PoolGame.View(checkpoint);
        return playing ? view : view with { TurnSeat = null };
    }

    private static SeatedTurn Act(string checkpoint, int seat, IReadOnlySet<int> humans, PoolShot action, CancellationToken stop)
    {
        stop.ThrowIfCancellationRequested();
        var before = PoolGame.View(checkpoint);
        if (before.TurnSeat != seat) throw new PortalFault(400, "not_your_turn");
        try { checkpoint = PoolGame.Shoot(checkpoint, seat, action, stop); }
        catch (ArgumentException) { throw new PortalFault(400, "illegal_action"); }

        var shot = PoolGame.View(checkpoint);
        var motion = shot.Motion ?? throw new InvalidDataException();
        var advanced = Advance(checkpoint, shot, humans, stop);
        return advanced with { ActionMotion = new { fromShotNumber = before.ShotNumber, motion.FrameMs, motion.Frames } };
    }

    private static SeatedTurn Advance(string checkpoint, int seat, IReadOnlySet<int> humans, CancellationToken stop) =>
        Advance(checkpoint, PoolGame.View(checkpoint), humans, stop);

    private static SeatedTurn Advance(string checkpoint, PoolView view, IReadOnlySet<int> humans, CancellationToken stop)
    {
        // Retaining the turn removes a ball; up to three inning endings reach any human.
        // At most 14 (eight-ball) or 8 (nine-ball) such balls can be used up.
        var maxShots = view.Variant == "eight-ball" ? 17 : 11;
        for (var shots = 0; view.TurnSeat is { } bot && !humans.Contains(bot); shots++)
        {
            stop.ThrowIfCancellationRequested();
            if (shots >= maxShots) throw new InvalidDataException();
            try { checkpoint = PoolGame.Shoot(checkpoint, bot, PoolGame.Bot(checkpoint), stop); }
            catch (ArgumentException) { throw new InvalidDataException(); }
            view = PoolGame.View(checkpoint);
        }

        StatsResult? result = view.Finished
            ? new(view.Winners, view.Seats.Length == 1 && view.Winners.Length == 0 ? [0] : null)
            : null;
        return new(checkpoint, view, result);
    }

    private static bool ReadAction(JsonElement body, out PoolShot action)
    {
        action = default!;
        if (!Wire.Fields(body, "kind", "angle", "power", "cueX", "cueY", "pocket") || body.Get("kind").AsString() != "shoot"
            || !Number(body.Get("angle"), out var angle) || angle is < 0 or >= Math.Tau
            || !Number(body.Get("power"), out var power) || power is <= 0 or > 1
            || !OptionalNumber(body.Get("cueX"), out var x) || !OptionalNumber(body.Get("cueY"), out var y)
            || x.HasValue != y.HasValue)
            return false;

        int? pocket = null;
        var field = body.Get("pocket");
        if (field.ValueKind != JsonValueKind.Undefined)
        {
            if (!field.Int(out var chosen) || chosen is < 0 or > 5) return false;
            pocket = chosen;
        }
        action = new(angle, power, x, y, pocket);
        return true;
    }

    private static bool OptionalNumber(JsonElement field, out double? value)
    {
        value = null;
        if (field.ValueKind == JsonValueKind.Undefined) return true;
        if (!Number(field, out var number)) return false;
        value = number;
        return true;
    }

    private static bool Number(JsonElement field, out double value)
    {
        value = 0;
        return field.ValueKind == JsonValueKind.Number && field.TryGetDouble(out value) && double.IsFinite(value);
    }
}
