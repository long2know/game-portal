namespace JadeCourt.Games.Craps;

public sealed record CrapsBet(string Kind, int? Amount = null);

public sealed record CrapsSeat(int Seat, int Stack, string? Bet, int Stake, bool Decided);

public sealed record CrapsSeatResult(
    int Seat, string? Bet, int Stake, string Outcome, int Returned, int Net, int Stack);

public sealed record CrapsRoundResult(
    int Round, int Shooter, int RollNumber, int[] Dice, int Total, int? Point, string Outcome, string Reason,
    CrapsSeatResult[] Seats);

public sealed record CrapsView(
    string Phase, int Round, int TotalRounds, int Shooter, int? TurnSeat, int? Point, int[] Dice, int RollNumber,
    CrapsSeat[] Seats, int[] Winners, CrapsRoundResult? LastResult);
