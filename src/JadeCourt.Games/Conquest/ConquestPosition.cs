using System.Collections.Immutable;

namespace JadeCourt.Games.Conquest;

public enum ConquestActionKind { Deploy = 1, Attack, Occupy, EndAttack, Fortify, EndTurn }
public readonly record struct ConquestAction(ConquestActionKind Kind, int? From = null, int? To = null, int? Count = null);

public enum ConquestRejection { IllegalAction, NotYourTurn, Finished }
public sealed class ConquestRejectedException(ConquestRejection reason) : Exception(reason.ToString())
{
    public ConquestRejection Reason { get; } = reason;
}

public readonly record struct ConquestRegion(int Id, string Name, int Bonus);
public readonly record struct ConquestTerritory(int Id, string Name, int Region, int X, int Y, int Seat, int Troops,
    ImmutableArray<int> Neighbors);
public readonly record struct ConquestSeat(int Seat, int Territories, int Troops, bool Eliminated);
public readonly record struct ConquestDeploy(int To, int Max);
public readonly record struct ConquestTransfer(int From, int To, int Max);
public readonly record struct ConquestBattle(int Turn, int From, int To, int AttackerSeat, int DefenderSeat,
    ImmutableArray<int> AttackDice, ImmutableArray<int> DefenseDice, int AttackerLosses, int DefenderLosses, bool Captured);
public sealed record ConquestLegalActions(ImmutableArray<ConquestDeploy> Deploy, ImmutableArray<ConquestTransfer> Attacks,
    ConquestTransfer? Occupy, ImmutableArray<ConquestTransfer> Fortifies, bool CanEndAttack, bool CanEndTurn);
public sealed record ConquestPosition(string Phase, int? TurnSeat, int Turn, int? WinnerSeat, string? EndReason,
    ImmutableArray<ConquestRegion> Regions, ImmutableArray<ConquestTerritory> Territories, ImmutableArray<ConquestSeat> Seats,
    int Reinforcements, ImmutableArray<ConquestBattle> RecentBattles, ConquestLegalActions LegalActions);
