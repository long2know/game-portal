using System.Text.Json;
using Mahjong.Server.Stats;
using JadeCourt.Games.Conquest;

namespace Mahjong.Server.Seated;

internal static class ConquestRules
{
    private const int TerritoryCount = 24;
    private const int MaxCount = 2165; // Total starting troops plus at most 17 reinforcements on each of 120 turns.
    public static readonly SeatedRules Game = new("conquest", ConquestGame.MinPlayers, ConquestGame.MaxPlayers, Start, View, Advance);

    public static void Map(WebApplication app) => SeatedApi.Map<ConquestAction>(app, Game, ReadAction, Act);

    private static SeatedTurn Start(int players, int seat, IReadOnlySet<int> humans, CancellationToken stop) =>
        Advance(ConquestGame.Start(players, stop: stop), seat, humans, stop);

    private static object View(string checkpoint, int seat, bool playing) => ConquestGame.View(checkpoint, seat, playing);

    private static SeatedTurn Act(string checkpoint, int seat, IReadOnlySet<int> humans, ConquestAction action, CancellationToken stop)
    {
        try { checkpoint = ConquestGame.Apply(checkpoint, seat, action); }
        catch (ConquestRejectedException rejected)
        {
            throw new PortalFault(400, rejected.Reason switch
            {
                ConquestRejection.IllegalAction => "illegal_action",
                ConquestRejection.NotYourTurn => "not_your_turn",
                ConquestRejection.Finished => "game_finished",
                _ => throw new InvalidDataException("Unknown Conquest rejection.", rejected)
            });
        }
        return Advance(checkpoint, seat, humans, stop);
    }

    private static SeatedTurn Advance(string checkpoint, int seat, IReadOnlySet<int> humans, CancellationToken stop)
    {
        checkpoint = ConquestGame.PlayBotsUntil(checkpoint, humans.Contains, stop);
        var view = ConquestGame.View(checkpoint, seat);
        return new(checkpoint, view, view.Phase == "finished" ? StatsResult.FromWinner(view.WinnerSeat) : null);
    }

    private static bool ReadAction(JsonElement body, out ConquestAction action)
    {
        action = default;
        var kind = body.Get("kind").AsString() switch
        {
            "deploy" => ConquestActionKind.Deploy,
            "attack" => ConquestActionKind.Attack,
            "occupy" => ConquestActionKind.Occupy,
            "endAttack" => ConquestActionKind.EndAttack,
            "fortify" => ConquestActionKind.Fortify,
            "endTurn" => ConquestActionKind.EndTurn,
            _ => (ConquestActionKind?)null
        };
        switch (kind)
        {
            case ConquestActionKind.Deploy when Wire.Fields(body, "kind", "to", "count")
                && Territory(body, "to", out var destination) && Count(body, out var reinforcements):
                action = new(kind.Value, To: destination, Count: reinforcements);
                return true;
            case ConquestActionKind.Attack or ConquestActionKind.Fortify when Wire.Fields(body, "kind", "from", "to", "count")
                && Territory(body, "from", out var from) && Territory(body, "to", out var to) && Count(body, out var count):
                action = new(kind.Value, from, to, count);
                return true;
            case ConquestActionKind.Occupy when Wire.Fields(body, "kind", "count") && Count(body, out var troops):
                action = new(kind.Value, Count: troops);
                return true;
            case ConquestActionKind.EndAttack or ConquestActionKind.EndTurn when Wire.Fields(body, "kind"):
                action = new(kind.Value);
                return true;
            default:
                return false;
        }
    }

    private static bool Territory(JsonElement body, string key, out int id) =>
        body.Get(key).Int(out id) && id is >= 0 and < TerritoryCount;

    private static bool Count(JsonElement body, out int count) =>
        body.Get("count").Int(out count) && count is > 0 and <= MaxCount;
}
