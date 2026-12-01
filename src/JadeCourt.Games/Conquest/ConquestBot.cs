namespace JadeCourt.Games.Conquest;

internal static class ConquestBot
{
    internal static ConquestAction Choose(ConquestPosition view)
    {
        var legal = view.LegalActions;
        var board = view.Territories;
        if (!legal.Deploy.IsEmpty)
        {
            var placement = legal.Deploy.MaxBy(choice =>
            {
                var site = board[choice.To];
                var rivals = site.Neighbors.Where(id => board[id].Seat != site.Seat).ToArray();
                return rivals.Length == 0 ? int.MinValue
                    : 2 * Math.Min(32, site.Troops) - rivals.Min(id => board[id].Troops) + rivals.Length;
            });
            return new(ConquestActionKind.Deploy, To: placement.To, Count: placement.Max);
        }

        if (legal.Occupy is ConquestTransfer occupy)
        {
            var behind = Pressure(view, occupy.From);
            var ahead = Pressure(view, occupy.To);
            var count = ahead == 0 ? 1 : behind == 0 ? occupy.Max
                : Math.Clamp((occupy.Max + 1 + ahead - behind) / 2, 1, occupy.Max);
            return new(ConquestActionKind.Occupy, Count: count);
        }

        if (legal.CanEndAttack)
        {
            if (view.RecentBattles.Count(battle => battle.Turn == view.Turn) < 3)
            {
                var target = legal.Attacks.Where(choice =>
                {
                    var defenders = board[choice.To].Troops;
                    var reserve = Math.Clamp((Pressure(view, choice.From, choice.To) - 3) / 2, 0, 5);
                    return choice.Max >= (defenders == 1 ? 2 : 3)
                        && board[choice.From].Troops >= defenders + 3 + reserve;
                }).OrderByDescending(choice =>
                {
                    var from = board[choice.From];
                    var to = board[choice.To];
                    var regionHoldings = board.Count(site => site.Region == to.Region && site.Seat == from.Seat);
                    return 4 * (from.Troops - to.Troops) - to.Troops + 3 * regionHoldings;
                }).FirstOrDefault();
                if (target.Max > 0) return new(ConquestActionKind.Attack, target.From, target.To, target.Max);
            }
            return new(ConquestActionKind.EndAttack);
        }

        if (legal.CanEndTurn)
        {
            var choice = legal.Fortifies.Where(move => Pressure(view, move.From) == 0 && Pressure(view, move.To) > 0)
                .OrderByDescending(move => 3 * move.Max + Math.Min(12, Pressure(view, move.To)) - Math.Min(24, board[move.To].Troops))
                .FirstOrDefault();
            return choice.Max > 0 ? new(ConquestActionKind.Fortify, choice.From, choice.To, choice.Max) : new(ConquestActionKind.EndTurn);
        }

        throw new InvalidOperationException("Conquest bot has no legal action.");
    }

    private static int Pressure(ConquestPosition view, int id, int? except = null)
    {
        var site = view.Territories[id];
        var threat = 0;
        foreach (var neighbor in site.Neighbors)
        {
            var other = view.Territories[neighbor];
            if (neighbor != except && other.Seat != site.Seat) threat = Math.Max(threat, other.Troops);
        }
        return threat;
    }
}
