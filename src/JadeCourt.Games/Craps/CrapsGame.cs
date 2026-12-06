using System.Text.Json;
using System.Text.Json.Serialization;

namespace JadeCourt.Games.Craps;

public static class CrapsGame
{
    private const int Version = 1;
    private const int MaxCheckpointLength = 8192;
    private const int MaxSeats = 12;
    private const int MatchRounds = 12;
    private const int StartingChips = 100;
    private const string Betting = "betting";
    private const string Rolling = "rolling";
    private const string Finished = "finished";
    private const string Pass = "pass";
    private const string DontPass = "dont-pass";
    private const string DontPassPush = "dont-pass-push";
    private const string Skip = "skip";

    private static readonly JsonSerializerOptions SaveFormat = new()
    {
        RespectRequiredConstructorParameters = true,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        AllowDuplicateProperties = false,
        MaxDepth = 8
    };

    // Replay the round summaries instead of trusting persisted balances, turns, or payouts.
    // Only the come-out and latest dice affect a round; intervening rolls were all non-settling.
    private sealed record Checkpoint(int Version, int Players, RoundLog[] Rounds);
    private sealed record RoundLog(Decision[] Bets, RollLog? Rolls);
    private sealed record Decision(string Kind, int? Amount);
    private sealed record RollLog(int Count, DicePair First, DicePair Last);
    private sealed record DicePair(int Die1, int Die2)
    {
        internal int Total => Die1 + Die2;
        internal bool IsValid => Die1 is >= 1 and <= 6 && Die2 is >= 1 and <= 6;
        internal int[] View() => [Die1, Die2];
    }

    private enum Settlement { Natural, Craps, Twelve, PointMade, SevenOut }

    public static string Start(int players)
    {
        if (players is < 1 or > MaxSeats)
            throw new ArgumentException("Craps requires one to twelve seated players.", nameof(players));
        return Save(new(Version, players, []));
    }

    public static CrapsView View(string checkpoint) => Restore(checkpoint).View;

    public static string Bet(string checkpoint, int seat, CrapsBet bet)
    {
        var (saved, view) = Restore(checkpoint);
        RequireSeat(seat, saved.Players);
        if (view.Phase != Betting)
            throw new ArgumentException("Betting is not open.");
        if (view.TurnSeat != seat)
            throw new ArgumentException("This seat is not the current bettor.", nameof(seat));
        if (bet is null || !LegalBet(bet.Kind, bet.Amount, view.Seats[seat].Stack))
            throw new ArgumentException("Choose a line within the available stack, or skip without an amount.", nameof(bet));

        var round = RoundAt(saved, view.Round);
        return SaveRound(saved, view.Round, round with { Bets = [.. round.Bets, new(bet.Kind, bet.Amount)] });
    }

    public static string Roll(string checkpoint, int seat, int die1, int die2)
    {
        var (saved, view) = Restore(checkpoint);
        RequireSeat(seat, saved.Players);
        if (view.Phase != Rolling)
            throw new ArgumentException("A roll requires closed betting in an unfinished match.");
        var dice = new DicePair(die1, die2);
        if (!dice.IsValid)
            throw new ArgumentException("Each die must be between one and six.");
        if (view.RollNumber == int.MaxValue)
            throw new ArgumentException("The match roll counter is exhausted.");

        var round = RoundAt(saved, view.Round);
        var rolls = round.Rolls is { } prior
            ? prior with { Count = prior.Count + 1, Last = dice }
            : new RollLog(1, dice, dice);
        return SaveRound(saved, view.Round, round with { Rolls = rolls });
    }

    public static CrapsBet Bot(string checkpoint)
    {
        var view = View(checkpoint);
        if (view.TurnSeat is not { } seat)
            throw new ArgumentException("A bot can only decide for an open betting turn.");

        var choice = view.Round + seat;
        return choice % 5 == 0 ? new(Skip) : new(choice % 2 == 0 ? Pass : DontPass, Math.Min(5, view.Seats[seat].Stack));
    }

    private static bool LegalBet(string? kind, int? amount, int stack) => kind switch
    {
        Pass or DontPass => amount is int stake && stake >= 1 && stake <= stack,
        Skip => amount is null,
        _ => false
    };

    private static void RequireSeat(int seat, int players)
    {
        if (seat < 0 || seat >= players)
            throw new ArgumentException("This seat is not at the table.", nameof(seat));
    }

    private static RoundLog RoundAt(Checkpoint saved, int round) =>
        round <= saved.Rounds.Length ? saved.Rounds[round - 1] : new([], null);

    private static string SaveRound(Checkpoint saved, int round, RoundLog log)
    {
        if (round > saved.Rounds.Length)
            return Save(saved with { Rounds = [.. saved.Rounds, log] });
        saved.Rounds[round - 1] = log;
        return Save(saved);
    }

    private static string Save(Checkpoint saved) => JsonSerializer.Serialize(saved, SaveFormat);

    private static (Checkpoint Save, CrapsView View) Restore(string checkpoint)
    {
        if (checkpoint is not { Length: > 0 and <= MaxCheckpointLength }) throw InvalidCheckpoint();
        try
        {
            var saved = JsonSerializer.Deserialize<Checkpoint>(checkpoint, SaveFormat);
            if (saved is not { Version: Version, Players: >= 1 and <= MaxSeats, Rounds.Length: <= MatchRounds })
                throw InvalidCheckpoint();
            return (saved, Replay(saved));
        }
        catch (JsonException ex) { throw new InvalidDataException("Invalid Craps checkpoint.", ex); }
    }

    private static InvalidDataException InvalidCheckpoint() => new("Invalid Craps checkpoint.");

    private static CrapsView Replay(Checkpoint saved)
    {
        var stacks = Enumerable.Repeat(StartingChips, saved.Players).ToArray();
        var shooter = 0;
        var rollNumber = 0;
        int[] dice = [];
        CrapsRoundResult? lastResult = null;

        for (var round = 1; round <= MatchRounds; round++)
        {
            var log = RoundAt(saved, round);
            if (log?.Bets is not { } bets || bets.Length > stacks.Length
                || (round <= saved.Rounds.Length && bets.Length == 0))
                throw InvalidCheckpoint();

            var (seats, turnSeat) = ReplayBets(bets, stacks, shooter);
            if (log.Rolls is not { } rolls)
            {
                if (round < saved.Rounds.Length) throw InvalidCheckpoint();
                return new(turnSeat is null ? Rolling : Betting, round, MatchRounds, shooter, turnSeat, null,
                    dice, rollNumber, seats, [], lastResult);
            }

            if (turnSeat is not null || rolls.Count < 1 || rolls.Count > int.MaxValue - rollNumber
                || rolls.First is not { IsValid: true } || rolls.Last is not { IsValid: true }
                || (rolls.Count == 1 && rolls.First != rolls.Last))
                throw InvalidCheckpoint();

            rollNumber += rolls.Count;
            dice = rolls.Last.View();
            var settlement = Resolve(rolls, out var point);
            if (settlement is null)
            {
                if (round < saved.Rounds.Length) throw InvalidCheckpoint();
                return new(Rolling, round, MatchRounds, shooter, null, point, dice, rollNumber, seats, [], lastResult);
            }

            lastResult = Pay(settlement.Value, seats, rolls.Last, round, shooter, rollNumber, point);
            stacks = lastResult.Seats.Select(seat => seat.Stack).ToArray();
            var high = stacks.Max();
            if (round == MatchRounds || high == 0)
            {
                if (round < saved.Rounds.Length) throw InvalidCheckpoint();
                var finalSeats = stacks.Select((stack, seat) => new CrapsSeat(seat, stack, null, 0, true)).ToArray();
                var winners = Enumerable.Range(0, stacks.Length).Where(seat => stacks[seat] == high).ToArray();
                return new(Finished, round, MatchRounds, shooter, null, null, dice, rollNumber, finalSeats, winners, lastResult);
            }

            if (settlement == Settlement.SevenOut) shooter = (shooter + 1) % stacks.Length;
        }

        throw InvalidCheckpoint();
    }

    private static (CrapsSeat[] Seats, int? Turn) ReplayBets(Decision[] bets, int[] stacks, int shooter)
    {
        var seats = new CrapsSeat[stacks.Length];
        var next = 0;
        int? turn = null;
        for (var offset = 0; offset < stacks.Length; offset++)
        {
            var seat = (shooter + offset) % stacks.Length;
            var stack = stacks[seat];
            if (stack == 0)
                seats[seat] = new(seat, 0, null, 0, true);
            else if (next == bets.Length)
            {
                turn ??= seat;
                seats[seat] = new(seat, stack, null, 0, false);
            }
            else
            {
                var bet = bets[next++];
                if (bet is null || !LegalBet(bet.Kind, bet.Amount, stack)) throw InvalidCheckpoint();
                var stake = bet.Amount.GetValueOrDefault();
                seats[seat] = new(seat, stack - stake, bet.Kind == Skip ? null : bet.Kind, stake, true);
            }
        }

        if (next != bets.Length) throw InvalidCheckpoint();
        return (seats, turn);
    }

    private static Settlement? Resolve(RollLog rolls, out int? point)
    {
        point = null;
        switch (rolls.First.Total)
        {
            case 4 or 5 or 6 or 8 or 9 or 10:
                point = rolls.First.Total;
                if (rolls.Count == 1) return null;
                if (rolls.Last.Total == point) return Settlement.PointMade;
                return rolls.Last.Total == 7 ? Settlement.SevenOut : null;
            default:
                if (rolls.Count != 1) throw InvalidCheckpoint();
                return rolls.First.Total switch
                {
                    7 or 11 => Settlement.Natural,
                    2 or 3 => Settlement.Craps,
                    12 => Settlement.Twelve,
                    _ => throw InvalidCheckpoint()
                };
        }
    }

    private static CrapsRoundResult Pay(Settlement settlement, CrapsSeat[] seats, DicePair dice, int round,
        int shooter, int rollNumber, int? point)
    {
        var (outcome, reason) = settlement switch
        {
            Settlement.Natural => (Pass, "come-out-7-or-11"),
            Settlement.Craps => (DontPass, "come-out-2-or-3"),
            Settlement.Twelve => (DontPassPush, "come-out-12"),
            Settlement.PointMade => (Pass, "point-made"),
            Settlement.SevenOut => (DontPass, "seven-out"),
            _ => throw InvalidCheckpoint()
        };
        var results = seats.Select(seat =>
        {
            var (result, returned) = seat.Bet switch
            {
                null => ("sit-out", 0),
                DontPass when outcome == DontPassPush => ("push", seat.Stake),
                var line when line == outcome => ("win", 2 * seat.Stake),
                _ => ("loss", 0)
            };
            return new CrapsSeatResult(seat.Seat, seat.Bet, seat.Stake, result, returned, returned - seat.Stake,
                seat.Stack + returned);
        }).ToArray();
        return new(round, shooter, rollNumber, dice.View(), dice.Total, point, outcome, reason, results);
    }
}
