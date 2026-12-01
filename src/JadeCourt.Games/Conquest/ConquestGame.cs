using System.Collections.Immutable;
using System.Numerics;
using static JadeCourt.Games.Conquest.ConquestMap;

namespace JadeCourt.Games.Conquest;

public static partial class ConquestGame
{
    public const int MinPlayers = 2, MaxPlayers = 6;

    private const int MaxTurns = 120;
    private const int BattleHistoryLimit = 16;
    private const int MaxDice = 3;
    private const int MaxBotSteps = MaxTurns * 9;
    private enum Stage { Deploy = 1, Attack, Occupy, Fortify, Conquered, TurnLimit }
    private readonly record struct Holding(int Seat, int Troops);
    private sealed record State(int Players, Stage Phase, int TurnSeat, int Turn, int Reinforcements,
        ImmutableArray<Holding> Holdings, ImmutableArray<ConquestBattle> RecentBattles, string RandomKey, int BattleCursor);

    private static readonly ConquestLegalActions NoActions = new([], [], null, [], false, false);

    public static string Start(int players, int? seed = null, CancellationToken stop = default)
    {
        if (players is < MinPlayers or > MaxPlayers) throw new ArgumentOutOfRangeException(nameof(players));
        stop.ThrowIfCancellationRequested();
        var key = ConquestRandom.KeyFor(seed);
        var holdings = Deal(players, key);
        return Save(new(players, Stage.Deploy, 0, 1, Draft(holdings, 0), holdings, [], Convert.ToHexString(key), 0));
    }

    public static ConquestPosition View(string checkpoint, int viewer, bool playing = true) =>
        Project(Load(checkpoint), viewer, playing);

    public static string Apply(string checkpoint, int seat, ConquestAction action) =>
        Save(Apply(Load(checkpoint), seat, action));

    public static string PlayBotsUntil(string checkpoint, Predicate<int> isHuman, CancellationToken stop = default)
    {
        ArgumentNullException.ThrowIfNull(isHuman);
        stop.ThrowIfCancellationRequested();
        var state = Load(checkpoint);
        var steps = 0;
        while (!Finished(state) && !isHuman(state.TurnSeat))
        {
            stop.ThrowIfCancellationRequested();
            if (steps++ >= MaxBotSteps)
                throw new InvalidOperationException("Conquest bot play exceeded the turn budget.");
            var seat = state.TurnSeat;
            var action = ConquestBot.Choose(Project(state, seat, playing: true));
            try
            {
                state = Apply(state, seat, action);
            }
            catch (ConquestRejectedException exception)
            {
                throw new InvalidOperationException("Conquest bot chose an illegal action.", exception);
            }
        }
        stop.ThrowIfCancellationRequested();
        return steps == 0 ? checkpoint : Save(state);
    }

    private static State Apply(State state, int seat, ConquestAction action)
    {
        if (Finished(state)) throw new ConquestRejectedException(ConquestRejection.Finished);
        if (state.TurnSeat != seat) throw new ConquestRejectedException(ConquestRejection.NotYourTurn);

        switch (state.Phase, action)
        {
            case (Stage.Deploy, { Kind: ConquestActionKind.Deploy, From: null, To: int to, Count: > 0 and int count })
                when Owns(state, to) && count <= state.Reinforcements:
                var remaining = state.Reinforcements - count;
                return state with
                {
                    Holdings = state.Holdings.SetItem(to, new(seat, state.Holdings[to].Troops + count)),
                    Reinforcements = remaining,
                    Phase = remaining == 0 ? Stage.Attack : Stage.Deploy
                };
            case (Stage.Attack, { Kind: ConquestActionKind.Attack, From: int from, To: int to, Count: > 0 and int count })
                when count <= AttackMax(state, from, to):
                return Attack(state, from, to, count);
            case (Stage.Attack, { Kind: ConquestActionKind.EndAttack, From: null, To: null, Count: null }):
                return state with { Phase = Stage.Fortify };
            case (Stage.Occupy, { Kind: ConquestActionKind.Occupy, From: null, To: null, Count: > 0 and int count })
                when count <= Occupation(state).Max:
                var last = state.RecentBattles[^1];
                var occupied = Move(state, last.From, last.To, count);
                return occupied with
                {
                    Phase = occupied.Holdings.All(holding => holding.Seat == seat) ? Stage.Conquered : Stage.Attack
                };
            case (Stage.Fortify, { Kind: ConquestActionKind.Fortify, From: int from, To: int to, Count: > 0 and int count })
                when Owns(state, from) && Owns(state, to) && from != to && count < state.Holdings[from].Troops
                    && (ConnectedHoldings(state, from) & (1u << to)) != 0:
                return FinishTurn(Move(state, from, to, count));
            case (Stage.Fortify, { Kind: ConquestActionKind.EndTurn, From: null, To: null, Count: null }):
                return FinishTurn(state);
            default:
                throw new ConquestRejectedException(ConquestRejection.IllegalAction);
        }
    }

    private static State Attack(State state, int from, int to, int count)
    {
        var attacker = state.Holdings[from];
        var defender = state.Holdings[to];
        var cursor = state.BattleCursor + 1;
        ConquestRandom.RollBattle(Convert.FromHexString(state.RandomKey), cursor, count, Math.Min(MaxDice, defender.Troops),
            out var attackDice, out var defenseDice);
        var (attackerLosses, defenderLosses) = Losses(attackDice, defenseDice);
        var captured = defender.Troops == defenderLosses;
        var history = state.RecentBattles.Length == BattleHistoryLimit ? state.RecentBattles.RemoveAt(0) : state.RecentBattles;
        return state with
        {
            Phase = captured ? Stage.Occupy : Stage.Attack,
            BattleCursor = cursor,
            RecentBattles = history.Add(new(state.Turn, from, to, attacker.Seat, defender.Seat, attackDice, defenseDice,
                attackerLosses, defenderLosses, captured)),
            Holdings = state.Holdings.SetItem(from, attacker with { Troops = attacker.Troops - attackerLosses })
                .SetItem(to, new(captured ? attacker.Seat : defender.Seat, defender.Troops - defenderLosses))
        };
    }

    private static (int Attacker, int Defender) Losses(ImmutableArray<int> attackDice, ImmutableArray<int> defenseDice)
    {
        var compared = Math.Min(attackDice.Length, defenseDice.Length);
        var defender = 0;
        for (var i = 0; i < compared; i++)
            if (attackDice[i] > defenseDice[i]) defender++;
        return (compared - defender, defender);
    }

    private static int InitialTroops(int players) => 45 - 5 * (players - 1);

    private static ImmutableArray<Holding> Deal(int players, ReadOnlySpan<byte> key)
    {
        Span<int> order = stackalloc int[TerritoryCount];
        for (var i = 0; i < order.Length; i++) order[i] = i;
        ulong draw = 0;
        for (var i = order.Length - 1; i > 0; i--)
        {
            var j = ConquestRandom.Below(key, 0, ref draw, (uint)(i + 1));
            (order[i], order[j]) = (order[j], order[i]);
        }

        var holdings = ImmutableArray.CreateBuilder<Holding>(TerritoryCount);
        holdings.Count = TerritoryCount;
        for (var i = 0; i < order.Length; i++)
        {
            var seat = i % players;
            var sites = (TerritoryCount + players - 1 - seat) / players;
            var extra = InitialTroops(players) - sites;
            holdings[order[i]] = new(seat, 1 + extra / sites + (i / players < extra % sites ? 1 : 0));
        }
        return holdings.MoveToImmutable();
    }

    private static int Draft(ImmutableArray<Holding> holdings, int seat)
    {
        var sites = 0;
        var bonus = 0;
        for (var start = 0; start < TerritoryCount; start += RegionSize)
        {
            var owned = 0;
            foreach (var holding in holdings.AsSpan(start, RegionSize))
                if (holding.Seat == seat) owned++;
            sites += owned;
            if (owned == RegionSize) bonus += RegionBonus;
        }
        return Math.Max(3, sites / 3) + bonus;
    }

    private static bool Finished(State state) => state.Phase is Stage.Conquered or Stage.TurnLimit;
    private static bool IsSite(int id) => (uint)id < TerritoryCount;
    private static bool Owns(State state, int id) => IsSite(id) && state.Holdings[id].Seat == state.TurnSeat;

    private static State Move(State state, int from, int to, int count) => state with
    {
        Holdings = state.Holdings.SetItem(from, new(state.TurnSeat, state.Holdings[from].Troops - count))
            .SetItem(to, new(state.TurnSeat, state.Holdings[to].Troops + count))
    };

    private static State FinishTurn(State state)
    {
        if (state.Turn == MaxTurns) return state with { Phase = Stage.TurnLimit };
        uint living = 0;
        foreach (var holding in state.Holdings) living |= 1u << holding.Seat;
        var next = NextLivingSeat(living, state.TurnSeat, state.Players);
        return state with { Phase = Stage.Deploy, Turn = state.Turn + 1, TurnSeat = next, Reinforcements = Draft(state.Holdings, next) };
    }

    private static int NextLivingSeat(uint living, int after, int players)
    {
        do { after = (after + 1) % players; }
        while ((living & (1u << after)) == 0);
        return after;
    }

    private static int AttackMax(State state, int from, int to) =>
        Owns(state, from) && IsSite(to) && !Owns(state, to) && Sites[from].Neighbors.Contains(to)
            ? Math.Min(MaxDice, state.Holdings[from].Troops - 1) : 0;

    private static ConquestTransfer Occupation(State state)
    {
        var last = state.RecentBattles[^1];
        return new(last.From, last.To, state.Holdings[last.From].Troops - 1);
    }

    private static uint ConnectedHoldings(State state, int from)
    {
        uint visited = 0, frontier = 1u << from;
        while (frontier != 0)
        {
            var id = BitOperations.TrailingZeroCount(frontier);
            var bit = 1u << id;
            frontier ^= bit;
            visited |= bit;
            foreach (var neighbor in Sites[id].Neighbors)
                if (Owns(state, neighbor)) frontier |= (1u << neighbor) & ~visited;
        }
        return visited;
    }

    private static ConquestPosition Project(State state, int viewer, bool playing)
    {
        int? turnSeat = playing && !Finished(state) ? state.TurnSeat : null;
        var territories = ImmutableArray.CreateBuilder<ConquestTerritory>(TerritoryCount);
        for (var id = 0; id < TerritoryCount; id++)
        {
            var site = Sites[id];
            var holding = state.Holdings[id];
            territories.Add(new(id, site.Name, id / RegionSize, site.X, site.Y, holding.Seat, holding.Troops, site.Neighbors));
        }
        var seats = ImmutableArray.CreateBuilder<ConquestSeat>(state.Players);
        for (var seat = 0; seat < state.Players; seat++)
        {
            var sites = 0;
            var troops = 0;
            foreach (var holding in state.Holdings)
            {
                if (holding.Seat != seat) continue;
                sites++;
                troops += holding.Troops;
            }
            seats.Add(new(seat, sites, troops, sites == 0));
        }

        var phase = state.Phase switch
        {
            Stage.Deploy => "deploy", Stage.Attack => "attack", Stage.Occupy => "occupy", Stage.Fortify => "fortify",
            Stage.Conquered or Stage.TurnLimit => "finished",
            _ => throw new InvalidOperationException("Unknown Conquest phase.")
        };
        var reason = state.Phase switch { Stage.Conquered => "conquest", Stage.TurnLimit => "turnLimit", _ => null };
        int? winner = null;
        if (state.Phase == Stage.Conquered)
            winner = state.TurnSeat;
        else if (state.Phase == Stage.TurnLimit)
        {
            var best = seats.Max(seat => seat.Territories);
            if (seats.Count(seat => seat.Territories == best) == 1) winner = seats.First(seat => seat.Territories == best).Seat;
        }
        return new(phase, turnSeat, state.Turn, winner, reason, Regions, territories.MoveToImmutable(),
            seats.MoveToImmutable(), state.Reinforcements, state.RecentBattles, turnSeat == viewer ? LegalActions(state) : NoActions);
    }

    private static ConquestLegalActions LegalActions(State state)
    {
        switch (state.Phase)
        {
            case Stage.Deploy:
                var deploys = ImmutableArray.CreateBuilder<ConquestDeploy>();
                for (var to = 0; to < TerritoryCount; to++)
                    if (Owns(state, to)) deploys.Add(new(to, state.Reinforcements));
                return NoActions with { Deploy = deploys.ToImmutable() };
            case Stage.Attack:
                var attacks = ImmutableArray.CreateBuilder<ConquestTransfer>();
                for (var from = 0; from < TerritoryCount; from++)
                    foreach (var to in Sites[from].Neighbors)
                        if (AttackMax(state, from, to) is > 0 and var max) attacks.Add(new(from, to, max));
                return NoActions with { Attacks = attacks.ToImmutable(), CanEndAttack = true };
            case Stage.Occupy:
                return NoActions with { Occupy = Occupation(state) };
            case Stage.Fortify:
                var fortifies = ImmutableArray.CreateBuilder<ConquestTransfer>();
                for (var from = 0; from < TerritoryCount; from++)
                {
                    if (!Owns(state, from) || state.Holdings[from].Troops <= 1) continue;
                    var destinations = ConnectedHoldings(state, from) & ~(1u << from);
                    while (destinations != 0)
                    {
                        var to = BitOperations.TrailingZeroCount(destinations);
                        fortifies.Add(new(from, to, state.Holdings[from].Troops - 1));
                        destinations ^= 1u << to;
                    }
                }
                return NoActions with { Fortifies = fortifies.ToImmutable(), CanEndTurn = true };
            default:
                return NoActions;
        }
    }
}
