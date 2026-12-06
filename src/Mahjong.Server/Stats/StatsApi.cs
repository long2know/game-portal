using JadeCourt.Chess;
using Mahjong.Server.Accounts;
using Mahjong.Server.Board;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace Mahjong.Server.Stats;

internal static class StatsApi
{
    private const int PageSize = 50;
    private static readonly HashSet<string> OtherGames = new(StringComparer.Ordinal)
    {
        "mahjong", "holdem", "word-tiles", "farkle", "backgammon", "big-two", "koi-koi",
        "jade-harbors", "conquest", "pool", "craps", "solitaire", "sudoku"
    };

    private sealed record Visibility(bool Published);
    private sealed record GameView(string Game, long Played, long Completed, long Wins, long Losses, long Draws, long ActiveSeconds);
    private sealed record ChessView(int Elo, int RatedGames, int? Rank);
    private sealed record RankingBoard(string Game, string Metric, object[] Players);

    public static void Map(WebApplication app)
    {
        app.MapGet("/api/account/stats", PrivateAsync).RequireRateLimiting(PortalApi.Read);
        app.MapPatch("/api/account/stats/visibility", VisibilityAsync).RequireRateLimiting(PortalApi.Write);
        app.MapGet("/api/leaderboards", PublicAsync).RequireRateLimiting(PortalApi.Read);
        app.MapGet("/api/leaderboards/all", PublicAllAsync).RequireRateLimiting(PortalApi.Read);
    }

    private static Task<IResult> PrivateAsync(HttpContext context, IDbContextFactory<MahjongDb> factory) =>
        ForAccountAsync(context, async (player, stop) =>
        {
            await using var db = await factory.CreateDbContextAsync(stop);
            var cohort = EloCohort(db);
            var profile = await (from a in db.AccountProfiles
                where a.PlayerId == player
                join r in db.Set<ChessRatingRow>() on a.PlayerId equals r.PlayerId into ratings
                from rating in ratings.DefaultIfEmpty()
                let published = db.PublishedPlayerStats.Any(p => p.PlayerId == a.PlayerId)
                select new
                {
                    Published = published,
                    Chess = new ChessView(rating == null ? ChessElo.InitialRating : rating.Elo,
                        rating == null ? 0 : rating.RatedGames,
                        published && rating != null && rating.RatedGames > 0
                            ? 1 + cohort.Count(other => other.Elo > rating.Elo) : (int?)null)
                }).SingleAsync(stop);
            var games = await db.PlayerGameStats.AsNoTracking().Where(s => s.PlayerId == player)
                .OrderBy(s => s.Game).Select(s => new GameView(s.Game, s.Played, s.Completed, s.Wins,
                    s.Losses, s.Draws, s.ActiveTicks / TimeSpan.TicksPerSecond)).ToArrayAsync(stop);
            return PortalApi.Json(new { profile.Published, games, profile.Chess });
        });

    private static Task<IResult> VisibilityAsync(HttpContext context, ServerOptions options, IDbContextFactory<MahjongDb> factory) =>
        ForAccountAsync(context, async (player, stop) =>
        {
            if (!options.IsSameOrigin(context)) return HttpApi.Error(403, "forbidden");
            if (await HttpApi.ReadJsonAsync(context, body => Wire.Fields(body, "published")
                && body.Get("published").TryFlag(out var published) ? new Visibility(published) : null) is not { } request)
                return PortalApi.Invalid();

            await using var db = await factory.CreateDbContextAsync(stop);
            var existing = await db.PublishedPlayerStats.FindAsync([player], stop);
            if (request.Published && existing is null) db.PublishedPlayerStats.Add(new() { PlayerId = player });
            else if (!request.Published && existing is not null) db.PublishedPlayerStats.Remove(existing);
            await db.SaveChangesAsync(stop);
            return PortalApi.Json(request);
        });

    private static Task<IResult> ForAccountAsync(HttpContext context, Func<Guid, CancellationToken, Task<IResult>> apply)
    {
        var identity = AccountIdentity.Current(context);
        if (identity.State == IdentityState.Guest) return Task.FromResult(HttpApi.Error(403, "account_required"));
        return identity.Credential is { } credential && AccountIdentity.HasVerifiedSession(context)
            ? apply(credential.PlayerId, context.RequestAborted)
            : Task.FromResult(HttpApi.Error(401, "not_authenticated"));
    }

    private static async Task<IResult> PublicAsync(HttpContext context, IDbContextFactory<MahjongDb> factory, BoardRegistry boards)
    {
        var query = context.Request.Query;
        if (query.Keys.Any(key => key is not ("game" or "metric"))
            || query["game"].Count > 1 || query["metric"].Count > 1)
            return PortalApi.Invalid();
        var game = query["game"].FirstOrDefault() ?? "chess";
        var metric = query["metric"].FirstOrDefault() ?? (game == "chess" ? "elo" : "wins");
        if (!(OtherGames.Contains(game) || boards.Find(game) is not null)
            || (metric != "wins" && (metric != "elo" || game != "chess")))
            return PortalApi.Invalid();

        var stop = context.RequestAborted;
        await using var db = await factory.CreateDbContextAsync(stop);
        return PortalApi.Json(await ReadBoardAsync(db, game, metric, stop));
    }

    private static async Task<IResult> PublicAllAsync(HttpContext context, IDbContextFactory<MahjongDb> factory, BoardRegistry boards)
    {
        if (context.Request.Query.Count != 0) return PortalApi.Invalid();

        var stop = context.RequestAborted;
        await using var db = await factory.CreateDbContextAsync(stop);
        await db.Database.OpenConnectionAsync(stop);
        var connection = (SqliteConnection)db.Database.GetDbConnection();
        await using var transaction = connection.BeginTransaction(deferred: true);
        await db.Database.UseTransactionAsync(transaction, stop);

        var games = boards.Definitions.Select(definition => definition.Id)
            .Union(OtherGames, StringComparer.Ordinal).Order(StringComparer.Ordinal);
        var results = new List<RankingBoard> { await ReadBoardAsync(db, "chess", "elo", stop) };
        foreach (var game in games) results.Add(await ReadBoardAsync(db, game, "wins", stop));
        await transaction.CommitAsync(stop);
        return PortalApi.Json(new { boards = results });
    }

    private static async Task<RankingBoard> ReadBoardAsync(MahjongDb db, string game, string metric, CancellationToken stop)
    {
        if (metric == "elo")
        {
            var rows = await (from r in EloCohort(db)
                join g in db.Guests on r.PlayerId equals g.Id
                orderby r.Elo descending, r.PlayerId
                select new { g.DisplayName, r.Elo, r.RatedGames }).Take(PageSize).ToArrayAsync(stop);
            return new(game, metric, Rank(rows, row => row.Elo, (row, rank) =>
                new { rank, displayName = SafeName(row.DisplayName), row.Elo, row.RatedGames }));
        }

        var wins = await (from s in db.PlayerGameStats
            where s.Game == game && s.Completed > 0
            join p in db.PublishedPlayerStats on s.PlayerId equals p.PlayerId
            join g in db.Guests on s.PlayerId equals g.Id
            orderby s.Wins descending, s.PlayerId
            select new { g.DisplayName, s.Played, s.Completed, s.Wins, s.Losses, s.Draws }).Take(PageSize).ToArrayAsync(stop);
        return new(game, metric, Rank(wins, row => row.Wins, (row, rank) =>
            new { rank, displayName = SafeName(row.DisplayName), row.Played, row.Completed, row.Wins, row.Losses, row.Draws }));
    }

    private static IQueryable<ChessRatingRow> EloCohort(MahjongDb db) =>
        db.Set<ChessRatingRow>().Where(r => r.RatedGames > 0 && db.PublishedPlayerStats.Any(p => p.PlayerId == r.PlayerId));

    private static TResult[] Rank<TRow, TResult>(TRow[] ordered, Func<TRow, long> metric, Func<TRow, int, TResult> project)
    {
        var rank = 0;
        long? previous = null;
        return ordered.Select((row, i) =>
        {
            var value = metric(row);
            if (previous != value) rank = i + 1;
            previous = value;
            return project(row, rank);
        }).ToArray();
    }

    private static string SafeName(string name) => name.Contains('@') ? "Player" : name;
}
