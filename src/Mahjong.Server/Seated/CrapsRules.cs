using System.Security.Cryptography;
using System.Text.Json;
using JadeCourt.Games.Craps;

namespace Mahjong.Server.Seated;

internal static class CrapsRules
{
    public static readonly SeatedRules Game = new("craps", 1, 12, Start, View, Advance);

    public static void Map(WebApplication app) => SeatedApi.Map<CrapsBet>(app, Game, ReadAction, Act);

    private static SeatedTurn Start(int players, int seat, IReadOnlySet<int> humans, CancellationToken stop) =>
        Advance(CrapsGame.Start(players), seat, humans, stop);

    private static object View(string checkpoint, int seat, bool playing)
    {
        var view = CrapsGame.View(checkpoint);
        return playing ? view : view with { TurnSeat = null };
    }

    private static SeatedTurn Act(string checkpoint, int seat, IReadOnlySet<int> humans, CrapsBet action,
        CancellationToken stop)
    {
        stop.ThrowIfCancellationRequested();
        var view = CrapsGame.View(checkpoint);
        var rolling = action.Kind == "roll";
        if (view.Phase != (rolling ? "rolling" : "betting")) throw new PortalFault(400, "illegal_action");
        if (!rolling && view.TurnSeat != seat) throw new PortalFault(400, "not_your_turn");
        try
        {
            checkpoint = rolling
                ? CrapsGame.Roll(checkpoint, seat, RandomNumberGenerator.GetInt32(1, 7), RandomNumberGenerator.GetInt32(1, 7))
                : CrapsGame.Bet(checkpoint, seat, action);
        }
        catch (ArgumentException) { throw new PortalFault(400, "illegal_action"); }
        return Advance(checkpoint, seat, humans, stop);
    }

    private static SeatedTurn Advance(string checkpoint, int seat, IReadOnlySet<int> humans, CancellationToken stop)
    {
        stop.ThrowIfCancellationRequested();
        var view = CrapsGame.View(checkpoint);
        for (var bets = 0; view.TurnSeat is { } bettor && !humans.Contains(bettor); bets++)
        {
            stop.ThrowIfCancellationRequested();
            if (bets >= view.Seats.Length - humans.Count) throw new InvalidDataException();
            try { checkpoint = CrapsGame.Bet(checkpoint, bettor, CrapsGame.Bot(checkpoint)); }
            catch (ArgumentException) { throw new InvalidDataException(); }
            view = CrapsGame.View(checkpoint);
        }
        return new(checkpoint, view, view.Phase == "finished" ? new(view.Winners) : null);
    }

    private static bool ReadAction(JsonElement body, out CrapsBet action)
    {
        action = default!;
        var kind = body.Get("kind").AsString();
        switch (kind)
        {
            case "pass" or "dont-pass" when Wire.Fields(body, "kind", "amount")
                && body.Get("amount").Int(out var amount) && amount > 0:
                action = new(kind, amount);
                return true;
            case "skip" or "roll" when Wire.Fields(body, "kind"):
                action = new(kind);
                return true;
            default:
                return false;
        }
    }
}
