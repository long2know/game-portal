using System.Security.Cryptography;
using System.Text.Json.Serialization;
using JadeCourt.Chess;
using JadeCourt.Games;
using Mahjong.Server.Accounts;
using Mahjong.Server.Social;
using Mahjong.Server.Stats;
using Microsoft.EntityFrameworkCore;

namespace Mahjong.Server.Board;

internal sealed record BoardSeat(int Seat, string Name, bool Bot, bool Occupied);
internal sealed record BoardMotionStep(GameMove Move, GameCell[] Changes);
internal sealed record BoardTurnMotion(long FromRevision, BoardMotionStep[] Steps);
internal sealed record BoardResult(string Cause, int LoserSeat, int WinnerSeat);
internal sealed record BoardTable(string Id, string Game, string Variant, long Revision, string Status,
    int Seat, int HostSeat, string? Invite, BoardSeat[] Seats, GamePosition? Position,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] BoardTurnMotion? TurnMotion,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? BotDifficulty,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? EndReason,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? EndedBySeat,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] BoardResult? Result,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool Rated,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] ChessRatingResult? RatingResult,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? DefaultNextHostSeat);

internal sealed class BoardTables(IDbContextFactory<MahjongDb> factory, BoardRegistry registry,
    TimeProvider time, ILogger<BoardTables> log)
{
    private const int MaxPlayers = 6;
    private const int MaxTables = 512;
    private const int MaxOwnedTables = 32;
    private const int MaxCheckpointLength = 600_000;
    private static readonly TimeSpan WaitingLifetime = TimeSpan.FromHours(24);
    private static readonly TimeSpan GameLifetime = TimeSpan.FromDays(7);
    private static readonly TimeSpan EndedLifetime = TimeSpan.FromHours(24);
    private readonly SemaphoreSlim _botWorkers = new(4);

    public async Task<BoardTable> CreateAsync(GuestRow guest, string gameId, string variant, int players, bool bots,
        string? botDifficulty, bool rated, bool hasVerifiedSession, bool isPublic, CancellationToken stop)
    {
        var game = FindGame(gameId);
        if (players is < 2 or > MaxPlayers || !game.Definition.PlayerCounts.Contains(players)
            || !game.Definition.Variants.Any(v => v.Id == variant)
            || (rated && (gameId != "chess" || variant != "standard" || players != 2 || bots || botDifficulty is not null))
            || (botDifficulty is not null && (gameId != "chess" || !bots || ChessBotPreset.Find(botDifficulty) is null)))
            throw new PortalFault(400, "invalid_request");
        var difficulty = Difficulty(gameId, bots, botDifficulty);

        string start;
        try { start = game.Start(variant, players); }
        catch (ArgumentException) { throw new PortalFault(400, "invalid_request"); }

        var initial = bots ? FinishTurn(game, start, View(game, start, players), players, [0], difficulty, null, stop) : null;

        await using var db = await factory.CreateDbContextAsync(stop);
        await using var transaction = await db.Database.BeginTransactionAsync(stop);
        if (rated) await RequireVerifiedPlayerAsync(db, guest.Id, hasVerifiedSession, stop);
        var utc = time.GetUtcNow();
        if (await db.BoardTables.CountAsync(t => t.EndReason == null && t.ExpiresAtTicks > utc.UtcTicks, stop) >= MaxTables
            || await db.BoardMemberships.CountAsync(m => m.GuestId == guest.Id
                && m.Table.EndReason == null && m.Table.ExpiresAtTicks > utc.UtcTicks
                && (m.Table.HostSeatOverride == m.Seat || m.Table.HostSeatOverride == null
                    && !m.Table.Members.Any(other => other.JoinedAtTicks < m.JoinedAtTicks
                        || (other.JoinedAtTicks == m.JoinedAtTicks && other.Seat < m.Seat))), stop) >= MaxOwnedTables)
            throw new PortalFault(429, "table_limit");

        var table = new BoardTableRow
        {
            Id = Guid.NewGuid().ToString("N"), Game = gameId, Variant = variant, Players = players, Bots = bots,
            BotDifficulty = difficulty, Rated = rated, IsPublic = isPublic,
            IsFinished = initial?.Position.Status == "finished",
            InviteCode = bots ? null : Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16)),
            Checkpoint = initial?.Checkpoint,
            ExpiresAtTicks = ExpiresAt(utc, bots)
        };
        var member = NewMember(table, guest.Id, 0, utc);
        table.Members.Add(member);
        db.BoardTables.Add(table);
        if (initial is not null)
        {
            var unit = StatsUnit.Table(table.Game, table.Id);
            await PlayerStats.StartAsync(db, unit, [guest.Id], stop);
            if (initial.Position.Status == "finished")
                await PlayerStats.FinishAsync(db, unit, new(initial.Position.Winners), [(0, guest.Id)], stop);
        }
        await db.SaveChangesAsync(stop);
        await transaction.CommitAsync(stop);
        member.Guest = guest;
        return Project(table, 0, initial?.Position, table.Revision);
    }

    public async Task<BoardTable> JoinAsync(GuestRow guest, string invite, bool acceptRated, bool hasVerifiedSession,
        CancellationToken stop) => (await JoinCoreAsync(guest, db => db.BoardTables.Where(t => t.InviteCode == invite),
            null, acceptRated, hasVerifiedSession, stop))!;

    public async Task<BoardTable> JoinPublicAsync(GuestRow guest, string game, string id, bool acceptRated,
        bool hasVerifiedSession, CancellationToken stop) => (await JoinCoreAsync(guest,
            db => ExactTable(db, game, id).Where(t => t.IsPublic && t.EndReason != "left"
                && t.Members.Any(m => t.HostSeatOverride == null || m.Seat == t.HostSeatOverride)),
            null, acceptRated, hasVerifiedSession, stop))!;

    public async Task JoinSocialAsync(GuestRow guest, SocialAcceptance admission, bool acceptRated, bool hasVerifiedSession,
        CancellationToken stop) => await JoinCoreAsync(guest, db => ExactTable(db, admission.Target.Game, admission.Target.TableId),
            admission, acceptRated, hasVerifiedSession, stop);

    private async Task<BoardTable?> JoinCoreAsync(GuestRow guest, Func<MahjongDb, IQueryable<BoardTableRow>> find,
        SocialAcceptance? admission, bool acceptRated, bool hasVerifiedSession, CancellationToken stop)
    {
        // Re-evaluate the exact roster after a concurrent join or exit, with a bounded retry count.
        for (var attempt = 0; attempt < MaxPlayers; attempt++)
        {
            await using var db = await factory.CreateDbContextAsync(stop);
            var now = time.GetUtcNow().UtcTicks;
            var candidates = find(db);
            var table = await WithSeats(candidates.Where(t => t.ExpiresAtTicks > now)).SingleOrDefaultAsync(stop)
                ?? throw (admission is null ? Missing() : SocialLedger.Missing());
            var existing = table.Members.SingleOrDefault(m => m.GuestId == guest.Id);
            var open = admission is null ? table.Checkpoint is null && table.Members.Count < table.Players
                : CanInvite(table, admission.SenderId);
            if (admission is null)
            {
                if (existing is not null) return await ReadAsync(db, table, existing.Seat, stop);
                if (!open) throw Missing();
            }

            string? checkpoint = null;
            GamePosition? position = null;
            if (open && existing is null && admission?.ReceiptHint != true && table.Members.Count + 1 == table.Players)
            {
                var game = FindGame(table.Game);
                checkpoint = game.Start(table.Variant, table.Players);
                position = View(game, checkpoint, table.Players);
            }

            await using var transaction = await db.Database.BeginTransactionAsync(stop);
            var utc = time.GetUtcNow();
            var available = candidates.Where(t => t.Checkpoint == null && t.Members.Count < t.Players);
            SocialInviteRow? receipt = null;
            if (admission is not null)
            {
                receipt = await admission.AuthorizeAsync(db, utc, stop);
                // The same revision must still describe both the roster and the candidate engine start.
                if (!await db.BoardTables.AnyAsync(t => t.Id == table.Id && t.Revision == table.Revision
                        && t.ExpiresAtTicks > utc.UtcTicks, stop)) continue;
                var entitled = existing is not null && table.EndReason != "left";
                if (receipt.Accepted)
                {
                    if (entitled) return null;
                    throw SocialLedger.Missing();
                }
                if (entitled) throw SocialLedger.AlreadySeated();
                if (!open) throw SocialLedger.Missing();
            }
            else if (table.Rated && !await AtRevision(available, table, utc).AnyAsync(stop)) continue;

            if (table.Rated)
            {
                await RequireVerifiedPlayerAsync(db, guest.Id, hasVerifiedSession, stop);
                if (!acceptRated) throw new PortalFault(409, "rated_confirmation_required");
                if (table.Members.Count != 1 || table.Members[0].GuestId == guest.Id
                    || !await AccountPersistence.IsVerifiedPlayerAsync(db, table.Members[0].GuestId, stop))
                    throw (admission is null ? Missing() : SocialLedger.Missing());
            }

            var seat = Enumerable.Range(0, table.Players).First(index => table.Members.All(m => m.Seat != index));
            if (!await CommitAsync(available, table, checkpoint, position?.Status == "finished",
                    table.HostSeatOverride, utc, stop)) continue;
            using var handoff = receipt is null ? null : await admission!.StageAsync(db, receipt, stop);
            var member = NewMember(table, guest.Id, seat, utc);
            db.BoardMemberships.Add(member);
            if (position is not null)
            {
                var unit = StatsUnit.Table(table.Game, table.Id);
                var roster = table.Members.Append(member).ToArray();
                await PlayerStats.StartAsync(db, unit, roster.Select(m => m.GuestId).ToArray(), stop);
                if (position.Status == "finished")
                    await PlayerStats.FinishAsync(db, unit, new(position.Winners), StatSeats(roster), stop);
            }
            await db.SaveChangesAsync(stop);
            await transaction.CommitAsync(stop);
            if (handoff is not null)
            {
                handoff.Commit();
                return null;
            }
            member.Guest = guest;
            table.Members.Add(member);
            return Project(table, seat, position, table.Revision + 1);
        }
        throw new BusyException();
    }

    public static async Task<bool> CanInviteAsync(MahjongDb db, SocialTarget target, Guid sender, DateTimeOffset utc,
        CancellationToken stop) => await SocialTargetQuery(db, target, utc.UtcTicks).SingleOrDefaultAsync(stop) is { } table
        && CanInvite(table, sender);

    private static bool CanInvite(BoardTableRow table, Guid sender) => !table.Bots && table.EndReason is null
        && table.Checkpoint is null && table.Members.Count < table.Players && table.Members.Any(m => m.GuestId == sender);

    private static IQueryable<BoardTableRow> SocialTargetQuery(MahjongDb db, SocialTarget target, long now) =>
        WithSeats(ExactTable(db, target.Game, target.TableId).Where(t => t.ExpiresAtTicks > now));

    private static IQueryable<BoardTableRow> ExactTable(MahjongDb db, string game, string id) =>
        db.BoardTables.Where(t => t.Game == game && t.Id == id);

    public async Task<BoardTable> GetAsync(Guid guest, string id, CancellationToken stop)
    {
        await using var db = await factory.CreateDbContextAsync(stop);
        var table = await ForMemberAsync(db, guest, id, stop);
        return await ReadAsync(db, table, table.Members.Single(m => m.GuestId == guest).Seat, stop);
    }

    public async Task<ChessRating> ChessRatingAsync(Guid playerId, bool hasVerifiedSession, CancellationToken stop)
    {
        await using var db = await factory.CreateDbContextAsync(stop);
        await RequireVerifiedPlayerAsync(db, playerId, hasVerifiedSession, stop);
        return await ChessRatings.ForPlayerAsync(db, playerId, stop);
    }

    public async Task<string?> ResumeAsync(Guid guest, string game, CancellationToken stop)
    {
        FindGame(game);
        await using var db = await factory.CreateDbContextAsync(stop);
        var now = time.GetUtcNow().UtcTicks;
        return await BoardPersistence.ResumableMemberships(db, guest, now).Where(m => m.Table.Game == game)
            .Select(m => m.TableId).FirstOrDefaultAsync(stop);
    }

    public async Task<BoardTable> MoveAsync(Guid guest, Guid? session, string id, long revision, string moveId, CancellationToken stop)
    {
        await using var db = await factory.CreateDbContextAsync(stop);
        var table = await ForMemberAsync(db, guest, id, stop);
        if (revision != table.Revision) throw Stale();
        RequireOpen(table);
        if (table.Checkpoint is not { } checkpoint) throw new PortalFault(400, "room_not_started");
        var seat = table.Members.Single(m => m.GuestId == guest).Seat;
        var game = FindGame(table.Game);
        var position = View(game, checkpoint, table.Players);
        if (position.Status == "finished") throw new PortalFault(400, "game_finished");
        if (position.Turn != seat) throw new PortalFault(400, "not_your_turn");
        var move = position.Moves.FirstOrDefault(move => move.Id == moveId) ?? throw new PortalFault(400, "illegal_move");
        try { checkpoint = game.Apply(checkpoint, move.Id); }
        catch (ArgumentException) { throw new PortalFault(400, "illegal_move"); }

        var after = View(game, checkpoint, table.Players);
        var steps = new List<BoardMotionStep> { MotionStep(move, position, after) };
        var next = FinishTurn(game, checkpoint, after, table.Players, HumanSeats(table), table.BotDifficulty, steps, stop);
        var outcome = table.Rated && next.Position.Status == "finished" ? next.Position.Winners switch
        {
            [] => new RatedOutcome("draw", null),
            [0] => new RatedOutcome("checkmate", 0),
            [1] => new RatedOutcome("checkmate", 1),
            _ => throw EngineFault(game, "invalid rated Chess result")
        } : null;
        var rating = await CommitChangeAsync(db, table,
            utc => CommitAsync(db.BoardTables, table, next.Checkpoint, next.Position.Status == "finished",
                table.HostSeatOverride, utc, stop), async () =>
            {
                var unit = StatsUnit.Table(table.Game, table.Id);
                await PlayerStats.ActionAsync(db, unit, guest, session, time, stop: stop);
                if (next.Position.Status == "finished")
                    await PlayerStats.FinishAsync(db, unit, new(next.Position.Winners), StatSeats(table.Members), stop);
            }, outcome, stop);
        return Project(table, seat, next.Position, table.Revision + 1, new(table.Revision, [.. steps]), rating);
    }

    public async Task<long> ExitAsync(Guid guest, string id, long revision, int? nextHostSeat, CancellationToken stop)
    {
        await using var db = await factory.CreateDbContextAsync(stop);
        var table = await ForMemberAsync(db, guest, id, stop);
        if (revision != table.Revision) throw Stale();
        RequireOpen(table);

        var seat = table.Members.Single(m => m.GuestId == guest).Seat;
        var humans = HumanSeats(table);
        humans.Remove(seat);
        var checkpoint = table.Checkpoint;
        var game = checkpoint is null ? null : FindGame(table.Game);
        var position = game is null ? null : View(game, checkpoint!, table.Players);
        if (position?.Status == "finished") throw new PortalFault(400, "game_finished");
        if (game is not null && table.Rated) throw new PortalFault(400, "resign_required");
        if (nextHostSeat is { } successor)
        {
            if (seat != HostSeat(table)) throw new PortalFault(403, "forbidden");
            if (!humans.Contains(successor)) throw new PortalFault(400, "invalid_request");
        }
        var hostSeatOverride = nextHostSeat ?? (table.HostSeatOverride == seat ? null : table.HostSeatOverride);
        var next = game is not null && humans.Count > 0
            ? FinishTurn(game, checkpoint!, position!, table.Players, humans, table.BotDifficulty, null, stop) : null;
        if (next is not null) checkpoint = next.Checkpoint;

        await using var transaction = await db.Database.BeginTransactionAsync(stop);
        var utc = time.GetUtcNow();
        var committed = humans.Count == 0
            ? await CommitEndAsync(db, table, "left", seat, null, utc, stop)
            : await CommitAsync(db.BoardTables, table, checkpoint, next?.Position.Status == "finished",
                hostSeatOverride, utc, stop, renew: checkpoint != table.Checkpoint);
        if (!committed || await db.BoardMemberships.Where(m => m.TableId == id && m.Seat == seat && m.GuestId == guest)
                .ExecuteDeleteAsync(stop) != 1)
            throw Stale();
        if (game is not null)
        {
            var unit = StatsUnit.Table(table.Game, table.Id);
            await PlayerStats.LeaveAsync(db, unit, guest, stop: stop);
            if (next?.Position is { Status: "finished" } final)
                await PlayerStats.FinishAsync(db, unit, new(final.Winners),
                    StatSeats(table.Members.Where(m => m.Seat != seat)), stop);
            await db.SaveChangesAsync(stop);
        }
        await transaction.CommitAsync(stop);
        return table.Revision + 1;
    }

    public async Task<BoardTable> EndAsync(Guid guest, Guid? session, string id, long revision, bool resign, CancellationToken stop)
    {
        await using var db = await factory.CreateDbContextAsync(stop);
        var table = await ForMemberAsync(db, guest, id, stop);
        if (revision != table.Revision) throw Stale();
        RequireOpen(table);
        var position = table.Checkpoint is { } checkpoint ? View(FindGame(table.Game), checkpoint, table.Players) : null;
        if (position?.Status == "finished") throw new PortalFault(400, "game_finished");
        if (resign)
        {
            if (table.Game != "chess") throw new PortalFault(400, "invalid_request");
            if (position is null) throw new PortalFault(400, "room_not_started");
        }
        else if (table.Game == "chess" && position is not null)
            throw new PortalFault(400, "resign_required");

        var reason = resign ? "resignation" : "left";
        var seat = table.Members.Single(m => m.GuestId == guest).Seat;
        var outcome = resign && table.Rated ? new RatedOutcome("resignation", 1 - seat) : null;
        var rating = await CommitChangeAsync(db, table,
            utc => CommitEndAsync(db, table, reason, seat, table.HostSeatOverride, utc, stop), async () =>
            {
                if (position is null) return;
                var unit = StatsUnit.Table(table.Game, table.Id);
                if (resign)
                {
                    await PlayerStats.ActionAsync(db, unit, guest, session, time, stop: stop);
                    await PlayerStats.FinishAsync(db, unit, new([1 - seat]), StatSeats(table.Members), stop);
                }
                else await PlayerStats.RetireAsync(db, unit, stop);
            }, outcome, stop);
        table.EndReason = reason;
        table.EndedBySeat = seat;
        return Project(table, seat, position, table.Revision + 1, rating: rating);
    }

    private sealed record RatedOutcome(string Cause, int? WinnerSeat);

    private static IEnumerable<(int Seat, Guid Player)> StatSeats(IEnumerable<BoardMembershipRow> members) =>
        members.Select(m => (m.Seat, m.GuestId));

    private async Task<ChessRatingResult?> CommitChangeAsync(MahjongDb db, BoardTableRow table,
        Func<DateTimeOffset, Task<bool>> commit, Func<Task> stageStats, RatedOutcome? outcome, CancellationToken stop)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(stop);
        if (!await commit(time.GetUtcNow())) throw Stale();
        await stageStats();
        var rating = outcome is null ? null : await ChessRatings.RecordAsync(db, table, outcome.Cause, outcome.WinnerSeat, stop);
        if (outcome is null) await db.SaveChangesAsync(stop);
        await transaction.CommitAsync(stop);
        return rating;
    }

    private static async Task RequireVerifiedPlayerAsync(MahjongDb db, Guid playerId, bool hasVerifiedSession,
        CancellationToken stop)
    {
        if (!hasVerifiedSession || !await AccountPersistence.IsVerifiedPlayerAsync(db, playerId, stop))
            throw new PortalFault(403, "account_required");
    }

    private static void RequireOpen(BoardTableRow table)
    {
        if (table.EndReason is "left") throw new PortalFault(400, "room_closed");
        if (table.EndReason is "resignation") throw new PortalFault(400, "game_finished");
    }

    private IBoardGame FindGame(string id) => registry.Find(id) ?? throw new PortalFault(400, "invalid_request");

    private static PortalFault Missing() => new(404, "room_not_found");
    private static PortalFault Stale() => new(409, "stale_room");

    private static IQueryable<BoardTableRow> WithSeats(IQueryable<BoardTableRow> tables) =>
        tables.AsNoTracking().AsSingleQuery().Include(t => t.Members).ThenInclude(m => m.Guest);

    private async Task<BoardTableRow> ForMemberAsync(MahjongDb db, Guid guest, string id, CancellationToken stop)
    {
        var now = time.GetUtcNow().UtcTicks;
        return await WithSeats(db.BoardTables).SingleOrDefaultAsync(t => t.Id == id && t.ExpiresAtTicks > now
            && t.Members.Any(m => m.GuestId == guest), stop) ?? throw Missing();
    }

    private static BoardMembershipRow NewMember(BoardTableRow table, Guid guest, int seat, DateTimeOffset utc)
    {
        // A newly filled lower seat must not outrank older members, even when the clock ties or goes backwards.
        var latest = table.Members.Select(m => m.JoinedAtTicks).DefaultIfEmpty(-1).Max();
        return new() { TableId = table.Id, GuestId = guest, Seat = seat, JoinedAtTicks = Math.Max(utc.UtcTicks, latest + 1) };
    }

    private static HashSet<int> HumanSeats(BoardTableRow table) => table.Members.Select(m => m.Seat).ToHashSet();

    private static int? OldestSeat(BoardTableRow table, int? except = null) =>
        table.Members.Where(m => m.Seat != except).MinBy(m => (m.JoinedAtTicks, m.Seat))?.Seat;

    private static int HostSeat(BoardTableRow table) => table.HostSeatOverride ?? OldestSeat(table)!.Value;

    private static long ExpiresAt(DateTimeOffset utc, bool started) =>
        (utc + (started ? GameLifetime : WaitingLifetime)).UtcTicks;

    private static IQueryable<BoardTableRow> AtRevision(IQueryable<BoardTableRow> tables, BoardTableRow table, DateTimeOffset utc) =>
        tables.Where(t => t.Id == table.Id && t.Revision == table.Revision
            && t.EndReason == null && t.ExpiresAtTicks > utc.UtcTicks);

    private static async Task<bool> CommitAsync(IQueryable<BoardTableRow> tables, BoardTableRow table, string? checkpoint,
        bool finished, int? hostSeatOverride, DateTimeOffset utc, CancellationToken stop, bool renew = true)
    {
        var expires = renew ? ExpiresAt(utc, checkpoint is not null) : table.ExpiresAtTicks;
        return await AtRevision(tables, table, utc)
            .ExecuteUpdateAsync(update => update
                .SetProperty(t => t.Revision, t => t.Revision + 1)
                .SetProperty(t => t.Checkpoint, checkpoint)
                .SetProperty(t => t.IsFinished, finished)
                .SetProperty(t => t.HostSeatOverride, hostSeatOverride)
                .SetProperty(t => t.ExpiresAtTicks, expires), stop) == 1;
    }

    private static async Task<bool> CommitEndAsync(MahjongDb db, BoardTableRow table, string reason, int seat, int? hostSeatOverride,
        DateTimeOffset utc, CancellationToken stop)
    {
        var expires = (utc + EndedLifetime).UtcTicks;
        return await AtRevision(db.BoardTables, table, utc).ExecuteUpdateAsync(update => update
            .SetProperty(t => t.Revision, t => t.Revision + 1)
            .SetProperty(t => t.InviteCode, (string?)null)
            .SetProperty(t => t.EndReason, reason)
            .SetProperty(t => t.IsFinished, reason == "resignation")
            .SetProperty(t => t.EndedBySeat, seat)
            .SetProperty(t => t.HostSeatOverride, hostSeatOverride)
            .SetProperty(t => t.ExpiresAtTicks, expires), stop) == 1;
    }

    private async Task<BoardTable> ReadAsync(MahjongDb db, BoardTableRow table, int seat, CancellationToken stop)
    {
        var position = table.Checkpoint is { } checkpoint ? View(FindGame(table.Game), checkpoint, table.Players) : null;
        var rating = table.Rated && (position?.Status == "finished" || table.EndReason == "resignation")
            ? await ChessRatings.ForTableAsync(db, table.Id, stop) : null;
        return Project(table, seat, position, table.Revision, rating: rating);
    }

    private static BoardTable Project(BoardTableRow table, int seat, GamePosition? position, long revision,
        BoardTurnMotion? motion = null, ChessRatingResult? rating = null)
    {
        var host = HostSeat(table);
        var defaultNextHost = seat == host && table.EndReason is null
            && (position is null || position.Status == "playing" && !table.Rated) ? OldestSeat(table, seat) : null;
        var seats = new BoardSeat[table.Players];
        // Memberships distinguish humans from bots after a start, and humans from open seats while waiting.
        for (var index = 0; index < seats.Length; index++)
            seats[index] = position is not null
                ? new(index, $"Bot {index}", true, true)
                : new(index, "", false, false);
        foreach (var member in table.Members)
            seats[member.Seat] = new(member.Seat, member.Guest.DisplayName, false, true);
        var closed = table.EndReason == "left";
        var result = table.EndReason == "resignation" && table.EndedBySeat is { } loser
            ? new BoardResult("resignation", loser, 1 - loser) : null;
        if (position is not null && table.EndReason is not null)
            position = position with
            {
                Status = "finished", Turn = null, Moves = [],
                Winners = result is null ? [] : [result.WinnerSeat],
                Detail = result is null ? "Table closed." : $"{(result.WinnerSeat == 0 ? "White" : "Black")} wins by resignation."
            };
        return new(table.Id, table.Game, table.Variant, revision, closed ? "closed" : position?.Status ?? "waiting", seat, host,
            position is null && !closed ? table.InviteCode : null, seats, position, motion,
            Difficulty(table.Game, seats.Any(item => item.Bot), table.BotDifficulty), closed ? table.EndReason : null,
            closed ? table.EndedBySeat : null, result, table.Rated, rating, defaultNextHost);
    }

    public static string? Difficulty(string game, bool bots, string? configured) =>
        game == "chess" && bots ? configured ?? ChessBotPreset.DefaultId : null;

    private sealed record TurnResult(string Checkpoint, GamePosition Position);

    private TurnResult FinishTurn(IBoardGame game, string checkpoint, GamePosition position, int players,
        HashSet<int> humans, string? difficulty, List<BoardMotionStep>? steps, CancellationToken stop)
    {
        bool BotTurn() => position.Turn is { } turn && !humans.Contains(turn);

        if (!BotTurn()) return new(checkpoint, position);
        if (!_botWorkers.Wait(0)) throw new BusyException();
        try
        {
            for (var ply = 1; ply < players && BotTurn(); ply++)
            {
                stop.ThrowIfCancellationRequested();
                var move = ChooseBotMove(game, checkpoint, position, difficulty);
                try { checkpoint = game.Apply(checkpoint, move.Id); }
                catch (ArgumentException) { throw EngineFault(game, "the bot's legal move was rejected"); }
                var after = View(game, checkpoint, players);
                steps?.Add(MotionStep(move, position, after));
                position = after;
            }
            if (BotTurn()) throw EngineFault(game, "the turn did not return to a human seat");
            return new(checkpoint, position);
        }
        finally
        {
            _botWorkers.Release();
        }
    }

    private GameMove ChooseBotMove(IBoardGame game, string checkpoint, GamePosition position, string? difficulty)
    {
        string? selected;
        try { selected = game is ChessGame chess ? chess.SelectBotMove(checkpoint, difficulty ?? ChessBotPreset.DefaultId)
                : game.SelectBotMove(checkpoint); }
        catch (Exception ex) when (ex is ArgumentException or InvalidOperationException) { selected = null; }
        if (position.Moves.FirstOrDefault(move => move.Id == selected) is { } legal) return legal;
        log.LogWarning("Board game {Game} bot did not select a legal move; using the first legal move.", game.Definition.Id);
        return position.Moves[0];
    }

    private static BoardMotionStep MotionStep(GameMove move, GamePosition before, GamePosition after)
    {
        var prior = before.Cells.ToDictionary(cell => cell.Id, StringComparer.Ordinal);
        var changes = after.Cells.Where(cell => !prior.TryGetValue(cell.Id, out var old)
            || cell.Owner != old.Owner || cell.Piece != old.Piece).ToArray();
        return new(move, changes);
    }

    private GamePosition View(IBoardGame game, string checkpoint, int players)
    {
        if (checkpoint.Length > MaxCheckpointLength) throw EngineFault(game, "checkpoint exceeded its limit");
        var position = game.View(checkpoint);
        if (position is { Status: "finished", Turn: null, Moves.Length: 0 }
            || (position is { Status: "playing", Turn: { } turn, Moves.Length: > 0 } && turn >= 0 && turn < players))
            return position;
        throw EngineFault(game, "invalid position");
    }

    private PortalFault EngineFault(IBoardGame game, string reason)
    {
        log.LogError("Board game {Game} could not complete the operation: {Reason}.", game.Definition.Id, reason);
        return new(500, "engine_unavailable");
    }
}
