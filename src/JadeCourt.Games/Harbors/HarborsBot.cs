using static JadeCourt.Games.Harbors.HarborsGame;

namespace JadeCourt.Games.Harbors;

internal static class HarborsBot
{
    private const int RouteHorizon = 3;
    private const int RollHorizon = 8 * SeatCount;
    private const int NoProject = RollHorizon + 1;
    private const int DiceOutcomes = 36;
    private const int ForecastTradeCost = 3;

    internal static HarborsAction Choose(HarborsPosition view)
    {
        var seat = view.TurnSeat ?? throw new InvalidDataException("Jade Harbors bot has no active turn.");
        var legal = view.LegalActions;
        if (legal.CanRoll) return new(HarborsActionKind.Roll);

        var at = HarborsBoard.RoutesAtSite;
        var ownPips = new int[ResourceKinds];
        var sitePips = new int[view.Nodes.Length, ResourceKinds];
        foreach (var tile in view.Tiles)
        {
            if (tile is not { Resource: int kind, Number: int number } || number == 7) continue;
            var weight = 6 - Math.Abs(7 - number);
            foreach (var node in tile.NodeIds)
            {
                sitePips[node, kind] += weight;
                if (view.Nodes[node].Seat == seat) ownPips[kind] += weight * view.Nodes[node].Level;
            }
        }

        if (legal.Upgrades.Length != 0) return new(HarborsActionKind.Upgrade, legal.Upgrades.MaxBy(SiteValue));
        if (legal.Piers.Length != 0) return new(HarborsActionKind.BuildPier, legal.Piers.MaxBy(SiteValue));

        var anchors = new bool[view.Nodes.Length];
        var futureSites = new bool[view.Nodes.Length];
        var upgradeGoal = false;
        foreach (var node in view.Nodes)
        {
            anchors[node.Id] = node.Seat == seat || node.Seat is null && at[node.Id].Any(edge => view.Routes[edge].Seat == seat);
            futureSites[node.Id] = node.Seat is null && at[node.Id].All(edge => view.Nodes[Other(edge, node.Id)].Seat is null);
            upgradeGoal |= node.Seat == seat && node.Level == 1;
        }

        if (view.Phase == "placeRoute" && legal.Routes.Length != 0)
            return new(HarborsActionKind.BuildRoute, legal.Routes.MaxBy(OpeningRouteValue));
        if (!legal.CanEndTurn) throw new InvalidDataException("Jade Harbors bot has no legal action.");
        if (legal.Routes.Length == 0 && legal.Trades.Length == 0) return new(HarborsActionKind.EndTurn);

        // Extra routes can only raise a pier's price, so prefer the nearest site, then its production.
        Span<int> distances = stackalloc int[view.Nodes.Length];
        Span<int> firstRoutes = stackalloc int[view.Nodes.Length];
        MapRouteDistances(distances, firstRoutes);
        var pier = -1;
        var pierRank = (RouteHorizon + 1, 0);
        foreach (var node in view.Nodes)
        {
            if (!futureSites[node.Id] || distances[node.Id] < 0) continue;
            var rank = (distances[node.Id], -SiteValue(node.Id));
            if (rank.CompareTo(pierRank) < 0) (pier, pierRank) = (node.Id, rank);
        }

        Span<int> pierProject = stackalloc int[ResourceKinds];
        if (pier < 0) pierProject = [];
        else
            for (var kind = 0; kind < ResourceKinds; kind++)
                pierProject[kind] = PierCost[kind] + distances[pier] * RouteCost[kind];

        var horizon = Math.Min(RollHorizon, MaxTurns - view.Turn);
        var bestRolls = ProjectRolls(view.OwnResources, pierProject, NoProject);
        if (bestRolls == 0 && pier >= 0 && distances[pier] > 0 && legal.Routes.Contains(firstRoutes[pier]))
            return new(HarborsActionKind.BuildRoute, firstRoutes[pier]);

        var choice = new HarborsAction(HarborsActionKind.EndTurn);
        Span<int> exchanged = stackalloc int[ResourceKinds];
        foreach (var trade in legal.Trades)
        {
            view.OwnResources.CopyTo(exchanged);
            exchanged[trade.Give] -= trade.Cost;
            exchanged[trade.Take]++;
            var rolls = ProjectRolls(exchanged, pierProject, bestRolls);
            if (rolls >= bestRolls) continue;
            bestRolls = rolls;
            choice = new(HarborsActionKind.Trade, Give: trade.Give, Take: trade.Take);
        }
        return choice;

        int ProjectRolls(ReadOnlySpan<int> hand, ReadOnlySpan<int> pierCost, int best)
        {
            if (upgradeGoal) best = ExpectedRolls(hand, UpgradeCost, ownPips, horizon, best);
            if (!pierCost.IsEmpty) best = ExpectedRolls(hand, pierCost, ownPips, horizon, best);
            return best;
        }

        int Other(int edge, int node) => view.Routes[edge].A == node ? view.Routes[edge].B : view.Routes[edge].A;

        int SiteValue(int node)
        {
            var score = 0;
            for (var kind = 0; kind < ResourceKinds; kind++)
            {
                var weight = sitePips[node, kind];
                if (weight != 0) score += 12 + weight * (8 + 30 / (4 + ownPips[kind]));
            }
            return score;
        }

        int OpeningRouteValue(int edge)
        {
            Span<int> distance = stackalloc int[view.Nodes.Length];
            MapRouteDistances(distance, [], edge);
            var best = int.MinValue;
            for (var node = 0; node < distance.Length; node++)
                if (futureSites[node] && distance[node] > 0)
                    best = Math.Max(best, SiteValue(node) - 25 * (distance[node] - 1));
            return best;
        }

        void MapRouteDistances(Span<int> distance, Span<int> firstRoute, int? openingRoute = null)
        {
            Span<int> queue = stackalloc int[view.Nodes.Length];
            distance.Fill(-1);
            var tail = 0;
            foreach (var node in view.Nodes)
            {
                if (!anchors[node.Id]) continue;
                distance[node.Id] = 0;
                if (openingRoute is null) queue[tail++] = node.Id;
            }
            if (openingRoute is int edge)
            {
                var route = view.Routes[edge];
                if (anchors[route.A] == anchors[route.B]) return;
                var first = anchors[route.A] ? route.B : route.A;
                if (view.Nodes[first].Seat is not null) return;
                distance[first] = 1;
                queue[tail++] = first;
            }

            for (var head = 0; head < tail; head++)
            {
                var node = queue[head];
                if (distance[node] == RouteHorizon) continue;
                foreach (var next in at[node])
                {
                    if (view.Routes[next].Seat is not null) continue;
                    var end = Other(next, node);
                    if (distance[end] >= 0 || view.Nodes[end].Seat is not null) continue;
                    queue[tail++] = end;
                    distance[end] = distance[node] + 1;
                    if (!firstRoute.IsEmpty) firstRoute[end] = distance[node] == 0 ? next : firstRoute[node];
                }
            }
        }
    }

    private static int ExpectedRolls(ReadOnlySpan<int> hand, ReadOnlySpan<int> cost, ReadOnlySpan<int> pips,
        int horizon, int best)
    {
        // Forecast whole materials from mean income. One standard exchange per future turn may cover shortages.
        var completedExchanges = 0;
        for (var rolls = 0; rolls <= horizon && rolls < best; rolls += SeatCount)
        {
            var missing = 0;
            var availableExchanges = 0;
            for (var kind = 0; kind < ResourceKinds; kind++)
            {
                var forecast = Math.Min(ResourceLimit, hand[kind] + rolls * pips[kind] / DiceOutcomes);
                var spare = forecast - cost[kind];
                if (spare < 0) missing -= spare;
                else availableExchanges += spare / ForecastTradeCost;
            }
            if (rolls > 0) completedExchanges = Math.Min(availableExchanges, completedExchanges + 1);
            if (missing <= completedExchanges) return rolls;
        }
        return best;
    }
}
