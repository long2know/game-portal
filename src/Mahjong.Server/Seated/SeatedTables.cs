using System.Security.Cryptography;
using System.Text.Json.Serialization;
using Mahjong.Server.Social;
using Mahjong.Server.Stats;
using Microsoft.EntityFrameworkCore;

namespace Mahjong.Server.Seated;

internal sealed record SeatedSeat(int Seat, string Name, bool Bot, bool Occupied);
internal sealed record SeatedTable(string Id, long Revision, string Status, int Seat, int HostSeat, SeatedSeat[] Seats,
    string? Invite, object? Position,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? EndReason,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? DefaultNextHostSeat,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Variant,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] object? ActionMotion);

internal sealed record SeatedTurn(string Checkpoint, object Position, StatsResult? Result = null, object? ActionMotion = null)
{
    public string Status => Result is null ? "playing" : "finished";
}

internal sealed record SeatedRules(string Game, int MinPlayers, int MaxPlayers,
    SeatedStart Start, Func<string, int, bool, object> View, SeatedCommand Advance,
    SeatedVariants? Variants = null, bool GuardCompute = false)
{
    public SeatedRules(string game, int minPlayers, int maxPlayers,
        Func<int, int, IReadOnlySet<int>, CancellationToken, SeatedTurn> start,
        Func<string, int, bool, object> view, SeatedCommand advance)
        : this(game, minPlayers, maxPlayers, (players, seat, humans, _, stop) => start(players, seat, humans, stop),
            view, advance) { }
}

internal sealed record SeatedVariants(string Default, params string[] Other)
{
    public bool Contains(string? variant) => variant is not null && (variant == Default || Other.Contains(variant, StringComparer.Ordinal));
}

internal delegate SeatedTurn SeatedStart(int players, int seat, IReadOnlySet<int> humans, string? variant, CancellationToken stop);
internal delegate SeatedTurn SeatedCommand(string checkpoint, int seat, IReadOnlySet<int> humans, CancellationToken stop);

internal sealed class SeatedTables(IDbContextFactory<MahjongDb> factory, TimeProvider time)
{
    private const int MaxTables = 512;
    private const int MaxOwnedTables = 32;
    private const int MaxCheckpointLength = 256_000;
    private static readonly TimeSpan WaitingLifetime = TimeSpan.FromHours(24);
    private static readonly TimeSpan PlayingLifetime = TimeSpan.FromDays(7);
    private static readonly TimeSpan EndedLifetime = TimeSpan.FromHours(24);
    private readonly SemaphoreSlim _gameWorkers = new(4);

    public async Task<SeatedTable> CreateAsync(SeatedRules rules, GuestRow guest, int players, bool bots, bool isPublic,
        string? variant, CancellationToken stop)
    {
        if (players < rules.MinPlayers || players > rules.MaxPlayers || (players == 1 && bots))
            throw new PortalFault(400, "invalid_request");
        var initial = bots || players == 1
            ? Compute(bots || rules.GuardCompute, () => rules.Start(players, 0, new HashSet<int> { 0 }, variant, stop))
            : null;
        var utc = time.GetUtcNow();
        await using var db = await factory.CreateDbContextAsync(stop);
        await using var transaction = await db.Database.BeginTransactionAsync(stop);
        var open = OpenTables(db.SeatedTables, utc.UtcTicks);
        if (await open.CountAsync(stop) >= MaxTables || await db.SeatedMemberships.CountAsync(m => m.GuestId == guest.Id
                && m.Table.ExpiresAtTicks > utc.UtcTicks && (m.Table.Status == "waiting" || m.Table.Status == "playing")
                && (m.Table.HostSeatOverride == m.Seat || m.Table.HostSeatOverride == null
                    && !m.Table.Members.Any(other => other.JoinedAtTicks < m.JoinedAtTicks
                        || (other.JoinedAtTicks == m.JoinedAtTicks && other.Seat < m.Seat))), stop) >= MaxOwnedTables)
            throw new PortalFault(429, "table_limit");

        var table = new SeatedTableRow
        {
            Id = Guid.NewGuid().ToString("N"), Game = rules.Game, Status = initial?.Status ?? "waiting",
            InviteCode = initial is null ? Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16)) : null,
            Players = players, Bots = bots, IsPublic = isPublic, Variant = variant, Checkpoint = initial?.Checkpoint,
            ExpiresAtTicks = ExpiresAt(utc, initial?.Status ?? "waiting")
        };
        var member = NewMember(table.Id, guest.Id, 0, utc.UtcTicks);
        table.Members.Add(member);
        db.SeatedTables.Add(table);
        if (initial is not null) await StageStartAsync(db, table, initial, table.Members, stop);
        await db.SaveChangesAsync(stop);
        await transaction.CommitAsync(stop);
        member.Guest = guest;
        return Project(table, 0, 0, table.Status, initial?.Position);
    }

    public async Task<SeatedTable> JoinAsync(SeatedRules rules, GuestRow guest, string invite, CancellationToken stop) =>
        (await JoinCoreAsync(rules, guest, db => db.SeatedTables.Where(t => t.Game == rules.Game && t.InviteCode == invite),
            null, stop))!;

    public async Task<SeatedTable> JoinPublicAsync(SeatedRules rules, GuestRow guest, string id, CancellationToken stop) =>
        (await JoinCoreAsync(rules, guest, db => ExactTable(db, rules.Game, id)
            .Where(t => t.IsPublic && t.Status != "closed"
                && t.Members.Any(m => t.HostSeatOverride == null || m.Seat == t.HostSeatOverride)), null, stop))!;

    public async Task JoinSocialAsync(SeatedRules rules, GuestRow guest, SocialAcceptance admission, CancellationToken stop) =>
        await JoinCoreAsync(rules, guest, db => ExactTable(db, rules.Game, admission.Target.TableId), admission, stop);

    private async Task<SeatedTable?> JoinCoreAsync(SeatedRules rules, GuestRow guest,
        Func<MahjongDb, IQueryable<SeatedTableRow>> find, SocialAcceptance? admission, CancellationToken stop)
    {
        for (var attempt = 0; attempt < rules.MaxPlayers; attempt++)
        {
            await using var db = await factory.CreateDbContextAsync(stop);
            var now = time.GetUtcNow().UtcTicks;
            var candidates = find(db);
            var table = await WithSeats(candidates.Where(t => t.ExpiresAtTicks > now)).SingleOrDefaultAsync(stop)
                ?? throw (admission is null ? Missing() : SocialLedger.Missing());
            var existing = table.Members.SingleOrDefault(m => m.GuestId == guest.Id);
            var open = admission is null ? table.Status == "waiting" && table.Members.Count < table.Players
                : CanInvite(table, admission.SenderId);
            if (admission is null)
            {
                if (existing is not null) return Read(rules, table, existing.Seat);
                if (!open) throw Missing();
            }

            var seat = open && existing is null
                ? Enumerable.Range(0, table.Players).First(index => table.Members.All(m => m.Seat != index))
                : -1;
            var initial = seat >= 0 && admission?.ReceiptHint != true && table.Members.Count + 1 == table.Players
                ? Compute(rules.GuardCompute, () => rules.Start(table.Players, seat,
                    Enumerable.Range(0, table.Players).ToHashSet(), table.Variant, stop))
                : null;
            var status = initial?.Status ?? "waiting";
            await using var transaction = await db.Database.BeginTransactionAsync(stop);
            var utc = time.GetUtcNow();
            SocialInviteRow? receipt = null;
            if (admission is not null)
            {
                receipt = await admission.AuthorizeAsync(db, utc, stop);
                if (!await db.SeatedTables.AnyAsync(t => t.Id == table.Id && t.Revision == table.Revision
                        && t.ExpiresAtTicks > utc.UtcTicks, stop)) continue;
                var entitled = existing is not null && table.Status != "closed";
                if (receipt.Accepted)
                {
                    if (entitled) return null;
                    throw SocialLedger.Missing();
                }
                if (entitled) throw SocialLedger.AlreadySeated();
                if (!open) throw SocialLedger.Missing();
            }
            var available = candidates.Where(t => t.Status == "waiting" && t.Members.Count < t.Players);
            if (!await CommitAsync(available, table, status, initial?.Checkpoint, utc, stop)) continue;
            using var handoff = receipt is null ? null : await admission!.StageAsync(db, receipt, stop);
            // A rejoin into a lower seat must not take host, even if the server clock repeats or goes backwards.
            var joinedAt = Math.Max(utc.UtcTicks, table.Members.Max(m => m.JoinedAtTicks) + 1);
            var member = NewMember(table.Id, guest.Id, seat, joinedAt);
            db.SeatedMemberships.Add(member);
            if (initial is not null) await StageStartAsync(db, table, initial, [.. table.Members, member], stop);
            await db.SaveChangesAsync(stop);
            await transaction.CommitAsync(stop);
            if (handoff is not null)
            {
                handoff.Commit();
                return null;
            }
            member.Guest = guest;
            table.Members.Add(member);
            return Project(table, seat, table.Revision + 1, status, initial?.Position);
        }
        throw new BusyException();
    }

    public static async Task<bool> CanInviteAsync(MahjongDb db, SeatedRules rules, string id, Guid sender,
        DateTimeOffset utc, CancellationToken stop) =>
        await SocialTargetQuery(db, rules, id, utc.UtcTicks).SingleOrDefaultAsync(stop) is { } table
        && CanInvite(table, sender);

    private static bool CanInvite(SeatedTableRow table, Guid sender) => !table.Bots && table.Status == "waiting"
        && table.Members.Count < table.Players && table.Members.Any(m => m.GuestId == sender);

    private static IQueryable<SeatedTableRow> SocialTargetQuery(MahjongDb db, SeatedRules rules, string id, long now) =>
        WithSeats(ExactTable(db, rules.Game, id).Where(t => t.ExpiresAtTicks > now));

    private static IQueryable<SeatedTableRow> ExactTable(MahjongDb db, string game, string id) =>
        db.SeatedTables.Where(t => t.Game == game && t.Id == id);

    public async Task<SeatedTable> GetAsync(SeatedRules rules, Guid guest, string id, CancellationToken stop)
    {
        await using var db = await factory.CreateDbContextAsync(stop);
        var (table, seat) = await ForMemberAsync(db, rules.Game, guest, id, stop);
        return Read(rules, table, seat);
    }

    public async Task<string?> ResumeAsync(SeatedRules rules, Guid guest, CancellationToken stop)
    {
        await using var db = await factory.CreateDbContextAsync(stop);
        var now = time.GetUtcNow().UtcTicks;
        return await SeatedPersistence.ResumableMemberships(db, guest, now).Where(m => m.Table.Game == rules.Game)
            .Select(m => m.TableId).FirstOrDefaultAsync(stop);
    }

    public async Task<SeatedTable> ChangeAsync(SeatedRules rules, Guid guest, Guid? session, string id, long revision,
        SeatedCommand command, CancellationToken stop)
    {
        await using var db = await factory.CreateDbContextAsync(stop);
        var (table, seat) = await ForMemberAsync(db, rules.Game, guest, id, stop);
        RequireOpen(table, revision);
        if (table.Status == "waiting") throw new PortalFault(400, "room_not_started");
        var checkpoint = CheckedCheckpoint(table.Checkpoint);
        var humans = table.Members.Select(m => m.Seat).ToHashSet();
        var next = Compute(rules.GuardCompute || humans.Count < table.Players, () => command(checkpoint, seat, humans, stop));
        await using var transaction = await db.Database.BeginTransactionAsync(stop);
        if (!await CommitAsync(db.SeatedTables, table, next.Status, next.Checkpoint, time.GetUtcNow(), stop)) throw Stale();
        var unit = StatsUnit.Seated(table.Game, table.Id);
        await PlayerStats.ActionAsync(db, unit, guest, session, time, stop);
        if (next.Result is { } result)
            await PlayerStats.FinishAsync(db, unit, result, StatSeats(table.Members), stop);
        await db.SaveChangesAsync(stop);
        await transaction.CommitAsync(stop);
        return Project(table, seat, revision + 1, next.Status, next.Position, actionMotion: next.ActionMotion);
    }

    public async Task<SeatedTable> LeaveAsync(SeatedRules rules, Guid guest, string id, long revision, CancellationToken stop)
    {
        await using var db = await factory.CreateDbContextAsync(stop);
        var (table, seat) = await ForMemberAsync(db, rules.Game, guest, id, stop);
        RequireOpen(table, revision);
        var position = table.Checkpoint is { } checkpoint ? rules.View(CheckedCheckpoint(checkpoint), seat, false) : null;
        await using var transaction = await db.Database.BeginTransactionAsync(stop);
        var utc = time.GetUtcNow();
        var expires = ExpiresAt(utc, "closed");
        if (await AtRevision(db.SeatedTables, table, utc).ExecuteUpdateAsync(setters => setters
                .SetProperty(t => t.Revision, t => t.Revision + 1)
                .SetProperty(t => t.Status, "closed")
                .SetProperty(t => t.EndReason, "left")
                .SetProperty(t => t.InviteCode, (string?)null)
                .SetProperty(t => t.ExpiresAtTicks, expires), stop) != 1)
            throw Stale();
        if (position is not null)
        {
            await PlayerStats.RetireAsync(db, StatsUnit.Seated(table.Game, table.Id), stop);
            await db.SaveChangesAsync(stop);
        }
        await transaction.CommitAsync(stop);
        return Project(table, seat, revision + 1, "closed", position, "left");
    }

    public async Task<long> ExitAsync(SeatedRules rules, Guid guest, string id, long revision, int? nextHostSeat,
        CancellationToken stop)
    {
        await using var db = await factory.CreateDbContextAsync(stop);
        var (table, seat) = await ForMemberAsync(db, rules.Game, guest, id, stop);
        RequireOpen(table, revision);
        var remaining = table.Members.Where(m => m.Seat != seat).ToArray();
        if (nextHostSeat is { } successor)
        {
            if (seat != HostSeat(table.HostSeatOverride, table.Members)) throw new PortalFault(403, "forbidden");
            if (!remaining.Any(m => m.Seat == successor)) throw new PortalFault(400, "invalid_request");
        }
        var hostSeatOverride = nextHostSeat ?? (table.HostSeatOverride == seat ? null : table.HostSeatOverride);
        var status = remaining.Length == 0 ? "closed" : table.Status;
        var checkpoint = table.Checkpoint;
        StatsResult? result = null;
        if (status == "playing")
        {
            var humans = remaining.Select(m => m.Seat).ToHashSet();
            var next = Compute(true, () => rules.Advance(CheckedCheckpoint(checkpoint),
                HostSeat(hostSeatOverride, remaining), humans, stop));
            status = next.Status;
            checkpoint = next.Checkpoint;
            result = next.Result;
        }

        await using var transaction = await db.Database.BeginTransactionAsync(stop);
        var utc = time.GetUtcNow();
        var expires = ExpiresAt(utc, status);
        var invite = status == "closed" ? null : table.InviteCode;
        var endReason = status == "closed" ? "left" : null;
        if (await AtRevision(db.SeatedTables, table, utc).ExecuteUpdateAsync(setters => setters
                .SetProperty(t => t.Revision, t => t.Revision + 1)
                .SetProperty(t => t.Status, status)
                .SetProperty(t => t.Checkpoint, checkpoint)
                .SetProperty(t => t.HostSeatOverride, hostSeatOverride)
                .SetProperty(t => t.InviteCode, invite)
                .SetProperty(t => t.EndReason, endReason)
                .SetProperty(t => t.ExpiresAtTicks, expires), stop) != 1
            || await db.SeatedMemberships.Where(m => m.TableId == id && m.Seat == seat && m.GuestId == guest)
                .ExecuteDeleteAsync(stop) != 1)
            throw Stale();
        if (table.Checkpoint is not null)
        {
            var unit = StatsUnit.Seated(table.Game, table.Id);
            await PlayerStats.LeaveAsync(db, unit, guest, stop: stop);
            if (result is not null)
                await PlayerStats.FinishAsync(db, unit, result, StatSeats(remaining), stop);
            await db.SaveChangesAsync(stop);
        }
        await transaction.CommitAsync(stop);
        return revision + 1;
    }

    private static void RequireOpen(SeatedTableRow table, long revision)
    {
        if (revision != table.Revision) throw Stale();
        if (table.Status == "closed") throw new PortalFault(400, "room_closed");
        if (table.Status == "finished") throw new PortalFault(400, "game_finished");
    }

    private static async Task StageStartAsync(MahjongDb db, SeatedTableRow table, SeatedTurn start,
        ICollection<SeatedMembershipRow> roster, CancellationToken stop)
    {
        var unit = StatsUnit.Seated(table.Game, table.Id);
        await PlayerStats.StartAsync(db, unit, roster.Select(m => m.GuestId).ToArray(), stop);
        if (start.Result is { } result)
            await PlayerStats.FinishAsync(db, unit, result, StatSeats(roster), stop);
    }

    private static IEnumerable<(int Seat, Guid Player)> StatSeats(IEnumerable<SeatedMembershipRow> members) =>
        members.Select(m => (m.Seat, m.GuestId));

    private SeatedTurn Compute(bool guarded, Func<SeatedTurn> transition)
    {
        if (guarded && !_gameWorkers.Wait(0)) throw new BusyException();
        try
        {
            var turn = transition();
            CheckedCheckpoint(turn.Checkpoint);
            return turn;
        }
        finally
        {
            if (guarded) _gameWorkers.Release();
        }
    }

    private static string CheckedCheckpoint(string? checkpoint) =>
        checkpoint is { Length: > 0 and <= MaxCheckpointLength } ? checkpoint : throw new InvalidDataException();

    private static IQueryable<SeatedTableRow> OpenTables(IQueryable<SeatedTableRow> tables, long now) =>
        tables.Where(t => t.ExpiresAtTicks > now && (t.Status == "waiting" || t.Status == "playing"));

    private static IQueryable<SeatedTableRow> WithSeats(IQueryable<SeatedTableRow> tables) =>
        tables.AsNoTracking().AsSingleQuery().Include(t => t.Members).ThenInclude(m => m.Guest);

    private async Task<(SeatedTableRow Table, int Seat)> ForMemberAsync(MahjongDb db, string game, Guid guest, string id,
        CancellationToken stop)
    {
        var now = time.GetUtcNow().UtcTicks;
        var table = await WithSeats(ExactTable(db, game, id)).SingleOrDefaultAsync(t => t.ExpiresAtTicks > now
            && t.Members.Any(m => m.GuestId == guest), stop) ?? throw Missing();
        return (table, table.Members.Single(m => m.GuestId == guest).Seat);
    }

    private static SeatedMembershipRow NewMember(string id, Guid guest, int seat, long joinedAt) =>
        new() { TableId = id, GuestId = guest, Seat = seat, JoinedAtTicks = joinedAt };

    private static int? OldestSeat(IEnumerable<SeatedMembershipRow> members) =>
        members.MinBy(m => (m.JoinedAtTicks, m.Seat))?.Seat;

    private static int HostSeat(int? hostSeatOverride, IEnumerable<SeatedMembershipRow> members) =>
        hostSeatOverride ?? OldestSeat(members)!.Value;

    private static long ExpiresAt(DateTimeOffset utc, string status) =>
        (utc + (status switch
        {
            "waiting" => WaitingLifetime, "playing" => PlayingLifetime, _ => EndedLifetime
        })).UtcTicks;

    private static IQueryable<SeatedTableRow> AtRevision(IQueryable<SeatedTableRow> tables, SeatedTableRow table,
        DateTimeOffset utc) => OpenTables(tables, utc.UtcTicks).Where(t => t.Id == table.Id && t.Revision == table.Revision);

    private static async Task<bool> CommitAsync(IQueryable<SeatedTableRow> tables, SeatedTableRow table, string status,
        string? checkpoint, DateTimeOffset utc, CancellationToken stop)
    {
        var expires = ExpiresAt(utc, status);
        return await AtRevision(tables, table, utc).ExecuteUpdateAsync(setters => setters
            .SetProperty(t => t.Revision, t => t.Revision + 1)
            .SetProperty(t => t.Status, status)
            .SetProperty(t => t.Checkpoint, checkpoint)
            .SetProperty(t => t.ExpiresAtTicks, expires), stop) == 1;
    }

    private static SeatedTable Read(SeatedRules rules, SeatedTableRow table, int seat) =>
        Project(table, seat, table.Revision, table.Status, table.Checkpoint is { } checkpoint
            ? rules.View(CheckedCheckpoint(checkpoint), seat, table.Status == "playing") : null, table.EndReason);

    private static SeatedTable Project(SeatedTableRow table, int seat, long revision, string status, object? position,
        string? endReason = null, object? actionMotion = null)
    {
        var seats = new SeatedSeat[table.Players];
        // Waiting tables have holes; every seat without a membership in a dealt game is a bot.
        for (var index = 0; index < seats.Length; index++)
            seats[index] = table.Checkpoint is not null ? new(index, $"Bot {index}", true, true) : new(index, "", false, false);
        foreach (var member in table.Members)
            seats[member.Seat] = new(member.Seat, member.Guest.DisplayName, false, true);
        var host = HostSeat(table.HostSeatOverride, table.Members);
        return new(table.Id, revision, status, seat, host, seats,
            status == "waiting" ? table.InviteCode : null, position, endReason,
            seat == host && status is ("waiting" or "playing") ? OldestSeat(table.Members.Where(m => m.Seat != seat)) : null,
            table.Variant, actionMotion);
    }

    private static PortalFault Missing() => new(404, "room_not_found");
    private static PortalFault Stale() => new(409, "stale_room");
}
