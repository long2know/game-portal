using JadeCourt.Chess;
using Microsoft.EntityFrameworkCore;

namespace Mahjong.Server.Board;

internal sealed record ChessRating(int Elo, int RatedGames);
internal sealed record ChessRatingChange(int Seat, int Before, int After, int Delta);
internal sealed record ChessRatingResult(string Cause, int? WinnerSeat, ChessRatingChange[] Changes);

internal sealed class ChessRatingRow
{
    public Guid PlayerId { get; init; }
    public int Elo { get; set; } = ChessElo.InitialRating;
    public int RatedGames { get; set; }
}

internal sealed class ChessRatingResultRow
{
    public required string TableId { get; init; }
    public required string Cause { get; init; }
    public int? WinnerSeat { get; init; }
    public int WhiteBefore { get; init; }
    public int BlackBefore { get; init; }
    public int WhiteDelta { get; init; }
}

internal static class ChessRatings
{
    public static async Task<ChessRating> ForPlayerAsync(MahjongDb db, Guid playerId, CancellationToken stop) =>
        await db.Set<ChessRatingRow>().AsNoTracking().Where(r => r.PlayerId == playerId)
            .Select(r => new ChessRating(r.Elo, r.RatedGames)).SingleOrDefaultAsync(stop)
        ?? new(ChessElo.InitialRating, 0);

    public static async Task<ChessRatingResult> ForTableAsync(MahjongDb db, string tableId, CancellationToken stop) =>
        Project(await db.Set<ChessRatingResultRow>().FindAsync([tableId], stop)
            ?? throw new InvalidDataException("A finished rated Chess table is missing its rating receipt."));

    // Called after the terminal table CAS, in the same writer transaction.
    public static async Task<ChessRatingResult> RecordAsync(MahjongDb db, BoardTableRow table,
        string cause, int? winnerSeat, CancellationToken stop)
    {
        if (table.Members is not { Count: 2 }
            || table.Members.SingleOrDefault(m => m.Seat == 0) is not { } white
            || table.Members.SingleOrDefault(m => m.Seat == 1) is not { } black
            || white.GuestId == black.GuestId)
            throw new InvalidDataException("A rated Chess table requires two distinct participants.");

        var ratings = db.Set<ChessRatingRow>();
        var whiteRating = await ratings.FindAsync([white.GuestId], stop)
            ?? ratings.Add(new() { PlayerId = white.GuestId }).Entity;
        var blackRating = await ratings.FindAsync([black.GuestId], stop)
            ?? ratings.Add(new() { PlayerId = black.GuestId }).Entity;
        var delta = ChessElo.WhiteDelta(whiteRating.Elo, blackRating.Elo, winnerSeat);
        var receipt = new ChessRatingResultRow
        {
            TableId = table.Id, Cause = cause, WinnerSeat = winnerSeat,
            WhiteBefore = whiteRating.Elo, BlackBefore = blackRating.Elo, WhiteDelta = delta
        };
        whiteRating.Elo += delta;
        blackRating.Elo -= delta;
        whiteRating.RatedGames++;
        blackRating.RatedGames++;
        db.Add(receipt);
        await db.SaveChangesAsync(stop);
        return Project(receipt);
    }

    private static ChessRatingResult Project(ChessRatingResultRow row) =>
        new(row.Cause, row.WinnerSeat,
        [
            new(0, row.WhiteBefore, row.WhiteBefore + row.WhiteDelta, row.WhiteDelta),
            new(1, row.BlackBefore, row.BlackBefore - row.WhiteDelta, -row.WhiteDelta)
        ]);
}
