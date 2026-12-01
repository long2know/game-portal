using System.Collections.Immutable;
using System.Numerics;
using static JadeCourt.Games.Conquest.ConquestMap;

namespace JadeCourt.Games.Conquest;

public static partial class ConquestGame
{
    private const int CheckpointLimit = 8_192;
    private const int MaxDraft = (TerritoryCount - 1) / 3 + (TerritoryCount / RegionSize - 1) * RegionBonus;
    private const string GameId = "conquest";

    private static string Save(State state) => CheckpointCodec.Save(GameId, state, CheckpointLimit);

    private static State Load(string checkpoint)
    {
        var state = CheckpointCodec.Load<State>(GameId, checkpoint, CheckpointLimit);
        if (!Valid(state) || checkpoint != Save(state))
            throw new InvalidDataException("Invalid or noncanonical Conquest checkpoint.");
        return state;
    }

    private static bool Valid(State state)
    {
        if (state.Players is < MinPlayers or > MaxPlayers || state.Turn is < 1 or > MaxTurns
            || (uint)state.TurnSeat >= state.Players || (state.Turn == 1 && state.TurnSeat != 0)
            || state.Phase is < Stage.Deploy or > Stage.TurnLimit
            || state.Holdings.IsDefault || state.Holdings.Length != TerritoryCount
            || state.RecentBattles.IsDefault || state.BattleCursor < 0
            || state.RecentBattles.Length != Math.Min(state.BattleCursor, BattleHistoryLimit)
            || state.RandomKey is not { Length: ConquestRandom.KeySize * 2 } || !state.RandomKey.All(char.IsAsciiHexDigitUpper))
            return false;

        var initialTotal = state.Players * InitialTroops(state.Players);
        var maxTroops = initialTotal + state.Turn * MaxDraft;
        if (state.BattleCursor > maxTroops) return false;

        Span<int> owners = stackalloc int[TerritoryCount];
        uint living = 0;
        var emptySite = -1;
        var deployed = 0;
        for (var site = 0; site < TerritoryCount; site++)
        {
            var holding = state.Holdings[site];
            if ((uint)holding.Seat >= state.Players || holding.Troops < 0 || holding.Troops > maxTroops) return false;
            owners[site] = holding.Seat;
            living |= 1u << holding.Seat;
            deployed += holding.Troops;
            if (holding.Troops != 0) continue;
            if (emptySite >= 0) return false;
            emptySite = site;
        }

        if ((living & (1u << state.TurnSeat)) == 0) return false;
        var solo = living == (1u << state.TurnSeat);
        if (state.Phase == Stage.Deploy)
        {
            if (solo || state.Reinforcements <= 0 || state.Reinforcements > Draft(state.Holdings, state.TurnSeat)
                || !state.RecentBattles.IsEmpty && state.RecentBattles[^1].Turn == state.Turn)
                return false;
        }
        else if (state.Reinforcements != 0) return false;

        if (state.Phase != Stage.Occupy && (emptySite != -1 || solo != (state.Phase == Stage.Conquered))) return false;
        if (state.Phase == Stage.TurnLimit && state.Turn != MaxTurns) return false;

        var key = Convert.FromHexString(state.RandomKey);
        var oldestCursor = state.BattleCursor - state.RecentBattles.Length;
        var knownLosses = 0;
        var newerTurn = state.Turn;
        var newerSeat = state.TurnSeat;
        // Rewind the public suffix to check that each battle fits the saved ownership.
        for (var i = state.RecentBattles.Length - 1; i >= 0; i--)
        {
            var battle = state.RecentBattles[i];
            if (!ValidBattle(battle, state.Players, key, oldestCursor + i + 1)
                || owners[battle.From] != battle.AttackerSeat
                || owners[battle.To] != (battle.Captured ? battle.AttackerSeat : battle.DefenderSeat)
                || !ValidTurnOrder(owners, state.Players, battle, newerTurn, newerSeat))
                return false;

            owners[battle.To] = battle.DefenderSeat;
            knownLosses += battle.AttackerLosses + battle.DefenderLosses;
            newerTurn = battle.Turn;
            newerSeat = battle.AttackerSeat;
        }

        var mustBeCapture = state.Phase is Stage.Occupy or Stage.Conquered;
        var latestThisTurn = !state.RecentBattles.IsEmpty && state.RecentBattles[^1].Turn == state.Turn;
        if (mustBeCapture && !latestThisTurn) return false;
        if (latestThisTurn && state.Phase != Stage.TurnLimit)
        {
            var last = state.RecentBattles[^1];
            if (mustBeCapture && !last.Captured) return false;
            var source = state.Holdings[last.From].Troops;
            var target = state.Holdings[last.To].Troops;
            if (state.Phase == Stage.Occupy && (emptySite != last.To || source <= 1)) return false;
            var attackers = source + last.AttackerLosses + (last.Captured ? target : 0);
            var defenders = last.DefenderLosses + (last.Captured ? 0 : target);
            if (last.AttackDice.Length >= attackers || last.DefenseDice.Length != Math.Min(MaxDice, defenders)) return false;
        }

        var minTroops = initialTotal + 3 * state.Turn;
        if (oldestCursor == 0 || state.Turn == 1)
        {
            var opening = Deal(state.Players, key);
            var openingDraft = Draft(opening, 0);
            minTroops += openingDraft - 3;
            maxTroops += openingDraft - MaxDraft;
            if (oldestCursor == 0)
            {
                if (newerSeat != (newerTurn - 1) % state.Players) return false;
                for (var site = 0; site < TerritoryCount; site++)
                    if (owners[site] != opening[site].Seat) return false;
            }

            if (state.BattleCursor == 0 && state.Turn == 1)
                for (var site = 0; site < TerritoryCount; site++)
                    if (state.Holdings[site].Seat == 0 ? state.Holdings[site].Troops < opening[site].Troops
                        : state.Holdings[site].Troops != opening[site].Troops)
                        return false;
        }
        // Even when the older log has rolled off, each earlier battle caused one to three losses.
        var accountedTroops = deployed + state.Reinforcements + knownLosses;
        return accountedTroops + oldestCursor <= maxTroops && accountedTroops + MaxDice * oldestCursor >= minTroops;
    }

    private static bool ValidTurnOrder(ReadOnlySpan<int> owners, int players, ConquestBattle battle, int newerTurn, int newerSeat)
    {
        if (battle.Turn > newerTurn) return false;
        if (battle.Turn == newerTurn) return battle.AttackerSeat == newerSeat;

        uint living = 0;
        foreach (var seat in owners) living |= 1u << seat;
        var count = BitOperations.PopCount(living);
        if (count < 2) return false;
        var expected = battle.AttackerSeat;
        // No other battle (and thus no elimination) occurred between these two turns.
        for (var advance = (newerTurn - battle.Turn) % count; advance > 0; advance--)
            expected = NextLivingSeat(living, expected, players);
        return newerSeat == expected;
    }

    private static bool ValidBattle(ConquestBattle battle, int players, ReadOnlySpan<byte> key, int cursor)
    {
        if (battle.Turn is < 1 or > MaxTurns || !IsSite(battle.From) || !IsSite(battle.To)
            || !Sites[battle.From].Neighbors.Contains(battle.To) || (uint)battle.AttackerSeat >= players
            || (uint)battle.DefenderSeat >= players || battle.AttackerSeat == battle.DefenderSeat
            || battle.AttackDice.IsDefault || battle.AttackDice.Length is < 1 or > MaxDice
            || battle.DefenseDice.IsDefault || battle.DefenseDice.Length is < 1 or > MaxDice)
            return false;

        ConquestRandom.RollBattle(key, cursor, battle.AttackDice.Length, battle.DefenseDice.Length,
            out ImmutableArray<int> attackDice, out ImmutableArray<int> defenseDice);
        var (attackerLosses, defenderLosses) = Losses(attackDice, defenseDice);
        return battle.AttackDice.AsSpan().SequenceEqual(attackDice.AsSpan())
            && battle.DefenseDice.AsSpan().SequenceEqual(defenseDice.AsSpan())
            && battle.AttackerLosses == attackerLosses && battle.DefenderLosses == defenderLosses
            && (battle.Captured ? defenderLosses == defenseDice.Length : defenderLosses < defenseDice.Length || defenseDice.Length == MaxDice);
    }
}
