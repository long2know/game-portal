using System.Buffers.Binary;
using System.Security.Cryptography;
using Mahjong.Server.Accounts;
using Mahjong.Server.Board;
using Microsoft.EntityFrameworkCore;

namespace Mahjong.Server.Stats;

internal sealed class PlayerGameStatsRow
{
    public Guid PlayerId { get; init; }
    public required string Game { get; init; }
    public long Played { get; set; }
    public long Completed { get; set; }
    public long Wins { get; set; }
    public long Losses { get; set; }
    public long Draws { get; set; }
    public long ActiveTicks { get; set; }
}

internal sealed class PlayerStatUnitRow
{
    public required string Game { get; init; }
    public required string Container { get; init; }
    public required string Unit { get; init; }
    public Guid PlayerId { get; init; }
    public bool ResultEligible { get; init; }
    public Guid? ActivitySegment { get; set; }
    public long ActivityTimestamp { get; set; }
}

internal sealed class PublishedPlayerStatsRow
{
    public Guid PlayerId { get; init; }
}

internal readonly record struct StatsUnit(string Game, string Container, string Unit)
{
    public static StatsUnit Table(string game, string id) => new(game, id, "");

    public static StatsUnit Seated(string game, string id) => Table(game switch
    {
        "poker" => "holdem", "words" => "word-tiles", _ => game
    }, id);

    public static StatsUnit Solo(string game, string deal) => new(game, "", deal);
}

internal sealed record StatsResult(int[] Winners, int[]? Losers = null)
{
    public static StatsResult FromWinner(int? winner) => new(winner is { } seat ? [seat] : []);
}

internal static class PlayerStats
{
    private static readonly Guid ProcessSalt = Guid.NewGuid();
    private static readonly TimeSpan ActivityLimit = TimeSpan.FromMinutes(2);

    public static void Configure(ModelBuilder builder)
    {
        builder.Entity<PlayerGameStatsRow>(stats =>
        {
            stats.ToTable("PlayerGameStats");
            stats.HasKey(s => new { s.PlayerId, s.Game });
            stats.HasOne<AccountProfileRow>().WithMany().HasForeignKey(s => s.PlayerId);
            stats.HasIndex(s => new { s.Game, s.Wins, s.PlayerId }, "IX_PlayerGameStats_Game_Wins_PlayerId")
                .IsDescending(false, true, false).HasFilter("\"Completed\" > 0");
        });
        builder.Entity<PlayerStatUnitRow>(unit =>
        {
            unit.ToTable("PlayerStatUnits");
            unit.HasKey(s => new { s.Game, s.Container, s.Unit, s.PlayerId });
            unit.HasOne<AccountProfileRow>().WithMany().HasForeignKey(s => s.PlayerId);
            unit.HasIndex(s => s.PlayerId);
        });
        builder.Entity<PublishedPlayerStatsRow>(visibility =>
        {
            visibility.ToTable("PublishedPlayerStats");
            visibility.HasKey(s => s.PlayerId);
            visibility.Property(s => s.PlayerId).ValueGeneratedNever();
            visibility.HasOne<AccountProfileRow>().WithOne().HasForeignKey<PublishedPlayerStatsRow>(s => s.PlayerId);
        });
        builder.Entity<ChessRatingRow>().HasIndex(r => new { r.Elo, r.PlayerId }, "IX_ChessRatings_Elo_PlayerId")
            .IsDescending(true, false).HasFilter("\"RatedGames\" > 0");
    }

    // Call these helpers in the checkpoint writer transaction or, for Mahjong, its serialized writer lane.
    // The active checkpoint/receipt is the terminal idempotency boundary, so completed units need no archive.
    public static async Task StartAsync(MahjongDb db, StatsUnit unit, Guid[] players, CancellationToken stop = default)
    {
        var verified = await db.AccountProfiles.Where(a => players.Contains(a.PlayerId))
            .Select(a => a.PlayerId).ToArrayAsync(stop);
        foreach (var player in verified)
            await EnrollAsync(db, unit, player, resultEligible: true, stop);
    }

    public static async Task ActionAsync(MahjongDb db, StatsUnit unit, Guid player, Guid? sessionSegment,
        TimeProvider time, CancellationToken stop = default, long pauseSegment = 0, bool enrollForResult = true)
    {
        if (sessionSegment is not { } scope) return;
        var participation = await EnrollAsync(db, unit, player, enrollForResult, stop);
        var timestamp = time.GetTimestamp();
        var segment = MakeSegment(scope, pauseSegment);
        if (participation.ActivitySegment == segment)
        {
            var elapsed = time.GetElapsedTime(participation.ActivityTimestamp, timestamp);
            if (elapsed > TimeSpan.Zero && elapsed <= ActivityLimit)
                (await TotalsAsync(db, unit.Game, player, stop)).ActiveTicks += elapsed.Ticks;
        }
        participation.ActivitySegment = segment;
        participation.ActivityTimestamp = timestamp;
    }

    public static async Task FinishAsync(MahjongDb db, StatsUnit unit, StatsResult result,
        IEnumerable<(int Seat, Guid Player)> roster, CancellationToken stop = default)
    {
        foreach (var (seat, player) in roster)
        {
            var participation = await FindAsync(db, unit, player, stop);
            if (participation is null) continue;
            if (participation.ResultEligible)
            {
                var totals = await TotalsAsync(db, unit.Game, player, stop);
                totals.Completed++;
                if (result.Winners.Contains(seat)) totals.Wins++;
                else if (result.Losers?.Contains(seat) == true) totals.Losses++;
                else if (result.Winners.Length == 0) totals.Draws++;
                else if (result.Losers is null) totals.Losses++;
            }
            db.PlayerStatUnits.Remove(participation);
        }
    }

    public static async Task LeaveAsync(MahjongDb db, StatsUnit unit, Guid player, CancellationToken stop = default,
        bool reserve = false)
    {
        if (await FindAsync(db, unit, player, stop) is not { } participation) return;
        if (!reserve) db.PlayerStatUnits.Remove(participation);
        else
        {
            participation.ActivitySegment = null;
            participation.ActivityTimestamp = 0;
        }
    }

    public static async Task RetireAsync(MahjongDb db, StatsUnit unit, CancellationToken stop = default) =>
        db.PlayerStatUnits.RemoveRange(await db.PlayerStatUnits.Where(r => r.Game == unit.Game
            && r.Container == unit.Container && r.Unit == unit.Unit).ToArrayAsync(stop));

    // Board/seated expiry is pruned first in this transaction. Room expiry also deletes its checkpoint.
    // Solo saves replace their prior active unit in place and the account FK handles profile deletion.
    public static Task PruneAsync(MahjongDb db) =>
        db.PlayerStatUnits.Where(u => u.Container != "" && (u.Game == "mahjong"
            ? !db.Rooms.Any(r => r.Id == u.Container)
            : !db.BoardTables.Any(t => t.Id == u.Container) && !db.SeatedTables.Any(t => t.Id == u.Container)))
            .ExecuteDeleteAsync();

    private static async Task<PlayerStatUnitRow> EnrollAsync(MahjongDb db, StatsUnit unit, Guid player, bool resultEligible,
        CancellationToken stop)
    {
        if (await FindAsync(db, unit, player, stop) is { } existing) return existing;
        var participation = new PlayerStatUnitRow
        {
            Game = unit.Game, Container = unit.Container, Unit = unit.Unit, PlayerId = player, ResultEligible = resultEligible
        };
        db.PlayerStatUnits.Add(participation);
        (await TotalsAsync(db, unit.Game, player, stop)).Played++;
        return participation;
    }

    private static ValueTask<PlayerStatUnitRow?> FindAsync(MahjongDb db, StatsUnit unit, Guid player, CancellationToken stop) =>
        db.PlayerStatUnits.FindAsync([unit.Game, unit.Container, unit.Unit, player], stop);

    private static async Task<PlayerGameStatsRow> TotalsAsync(MahjongDb db, string game, Guid player, CancellationToken stop) =>
        await db.PlayerGameStats.FindAsync([player, game], stop)
        ?? db.PlayerGameStats.Add(new() { PlayerId = player, Game = game }).Entity;

    private static Guid MakeSegment(Guid scope, long pause)
    {
        // A stored anchor cannot bridge a process, account session, WebSocket seat attachment or pause.
        // Keep only an opaque digest, not a credential identifier.
        Span<byte> input = stackalloc byte[40];
        ProcessSalt.TryWriteBytes(input);
        scope.TryWriteBytes(input[16..]);
        BinaryPrimitives.WriteInt64LittleEndian(input[32..], pause);
        Span<byte> hash = stackalloc byte[32];
        SHA256.HashData(input, hash);
        return new Guid(hash[..16]);
    }
}
