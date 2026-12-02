using System.Security.Cryptography;
using System.Text.Json;
using Mahjong.Server.Board;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace Mahjong.Server.Spectating;

internal sealed class WatchLinks(IDbContextFactory<MahjongDb> factory, BoardRegistry boards, Rooms rooms,
    IDataProtectionProvider protection, ILogger<WatchLinks> log)
{
    private static readonly TimeSpan Lifetime = TimeSpan.FromHours(24);
    private readonly IDataProtector _codes = protection.CreateProtector("jade-court.watch-links.v1");
    // Values also identify table families in the migration's invalidation triggers.
    private enum Kind { Mahjong = 0, Board = 1, Seated = 2 }

    private sealed record Link(Kind Kind, string Game, string TableId, Guid HostId, long Epoch, string ProtectedCode);

    private sealed record Target(Guid HostId, long Epoch, Func<WatchSnapshot> Project);

    public async Task<string?> SetAsync(Guid guest, string game, string id, bool enabled, CancellationToken stop)
    {
        var kind = game == "mahjong" ? Kind.Mahjong : WatchPositions.SeatedGame(game) is not null ? Kind.Seated
            : boards.Find(game) is not null ? Kind.Board : throw Missing();
        await using var db = await factory.CreateDbContextAsync(stop);
        await db.Database.OpenConnectionAsync(stop);
        var connection = (SqliteConnection)db.Database.GetDbConnection();
        // Host validation and change of the capability commit atomically with respect to table writers.
        await using var transaction = connection.BeginTransaction(deferred: false);
        await db.Database.UseTransactionAsync(transaction, stop);
        var utc = rooms.IdentityNow;
        var now = utc.UtcTicks;
        var target = await TargetAsync(db, kind, game, id, now, null, stop);
        if (target is null || target.HostId != guest) throw Missing();
        string? code = null;
        if (enabled)
        {
            var link = await FindAsync(transaction, "Kind = $kind AND TableId = $id AND ExpiresAtTicks > $now", stop,
                ("$kind", (int)kind), ("$id", id), ("$now", now));
            if (link is not null && Matches(link, target))
                code = _codes.Unprotect(link.ProtectedCode);
            else
            {
                await ExecuteAsync(transaction, "DELETE FROM WatchLinks WHERE ExpiresAtTicks <= $now", stop, ("$now", now));
                code = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));
                await ExecuteAsync(transaction, """
                    INSERT INTO WatchLinks (Kind, Game, TableId, HostId, Epoch, Digest, ProtectedCode, ExpiresAtTicks)
                    VALUES ($kind, $game, $id, $host, $epoch, $digest, $protected, $expires)
                    ON CONFLICT (Kind, TableId) DO UPDATE SET Game = excluded.Game, HostId = excluded.HostId,
                        Epoch = excluded.Epoch, Digest = excluded.Digest, ProtectedCode = excluded.ProtectedCode,
                        ExpiresAtTicks = excluded.ExpiresAtTicks
                    """, stop, ("$kind", (int)kind), ("$game", game), ("$id", id), ("$host", guest),
                    ("$epoch", target.Epoch), ("$digest", Digest(code)), ("$protected", _codes.Protect(code)),
                    ("$expires", (utc + Lifetime).UtcTicks));
            }
        }
        else
            await ExecuteAsync(transaction, "DELETE FROM WatchLinks WHERE Kind = $kind AND TableId = $id", stop,
                ("$kind", (int)kind), ("$id", id));

        await transaction.CommitAsync(stop);
        return code;
    }

    public async Task<WatchSnapshot> ReadAsync(string code, Guid? viewer, CancellationToken stop)
    {
        try
        {
            var target = await ReadTargetAsync(Digest(code), viewer, stop);
            // Replay/project detached state after releasing the read lock; never run game commands or bots.
            stop.ThrowIfCancellationRequested();
            return target.Project();
        }
        catch (Exception ex) when (ex is InvalidDataException or InvalidOperationException or JsonException or ArgumentException)
        {
            log.LogError("A watch projection could not read its committed game position.");
            throw new PortalFault(500, "engine_unavailable");
        }
    }

    private async Task<Target> ReadTargetAsync(byte[] digest, Guid? viewer, CancellationToken stop)
    {
        await using var db = await factory.CreateDbContextAsync(stop);
        await db.Database.OpenConnectionAsync(stop);
        var connection = (SqliteConnection)db.Database.GetDbConnection();
        await using var transaction = connection.BeginTransaction(deferred: true);
        await db.Database.UseTransactionAsync(transaction, stop);
        var now = rooms.IdentityNow.UtcTicks;
        var link = await FindAsync(transaction, "Digest = $digest AND ExpiresAtTicks > $now", stop,
            ("$digest", digest), ("$now", now)) ?? throw Missing();
        var target = await TargetAsync(db, link.Kind, link.Game, link.TableId, now, viewer, stop);
        if (target is null || !Matches(link, target)) throw Missing();
        await transaction.CommitAsync(stop);
        return target;
    }

    private async Task<Target?> TargetAsync(MahjongDb db, Kind kind, string game, string id, long now, Guid? viewer,
        CancellationToken stop)
    {
        switch (kind)
        {
            case Kind.Mahjong when game == "mahjong":
            {
                var row = await db.Rooms.AsNoTracking().Where(r => r.Id == id && r.ExpiresAtTicks > now)
                    .Select(r => r.Checkpoint).SingleOrDefaultAsync(stop);
                if (row is null) return null;
                var room = RoomCheckpoint.Read(id, row);
                var canTakeBot = Rooms.CanWatchTakeBot(room, viewer);
                if (canTakeBot && viewer is { } guest)
                    canTakeBot = !await db.Memberships.AnyAsync(m => m.GuestId == guest
                        && db.Rooms.Any(r => r.Id == m.RoomId && r.ExpiresAtTicks > now), stop);
                return new(room.Seats[room.HostSeat].GuestId!.Value, room.WatchEpoch,
                    () => WatchPositions.Mahjong(room, canTakeBot));
            }
            case Kind.Board when boards.Find(game) is { } engine:
            {
                var table = await db.BoardTables.AsNoTracking().AsSingleQuery().Include(t => t.Members).ThenInclude(m => m.Guest)
                    .SingleOrDefaultAsync(t => t.Game == game && t.Id == id && t.ExpiresAtTicks > now
                        && t.EndReason != "left", stop);
                var host = table is null ? null : Host(table.HostSeatOverride, table.Members
                    .Select(m => (m.Seat, m.JoinedAtTicks, m.GuestId)));
                return host is { } owner ? new(owner, 0, () => WatchPositions.Board(engine, table!)) : null;
            }
            case Kind.Seated when WatchPositions.SeatedGame(game) is { } engine:
            {
                var table = await db.SeatedTables.AsNoTracking().AsSingleQuery().Include(t => t.Members).ThenInclude(m => m.Guest)
                    .SingleOrDefaultAsync(t => t.Game == engine && t.Id == id && t.ExpiresAtTicks > now
                        && (t.Status == "waiting" || t.Status == "playing" || t.Status == "finished"), stop);
                var host = table is null ? null : Host(table.HostSeatOverride, table.Members
                    .Select(m => (m.Seat, m.JoinedAtTicks, m.GuestId)));
                return host is { } owner ? new(owner, 0, () => WatchPositions.Seated(game, table!)) : null;
            }
            default:
                return null;
        }
    }

    private static Guid? Host(int? seat, IEnumerable<(int Seat, long Joined, Guid Id)> members) =>
        members.Where(m => seat is null || seat == m.Seat)
            .OrderBy(m => m.Joined).ThenBy(m => m.Seat).Select(m => (Guid?)m.Id).FirstOrDefault();

    private static bool Matches(Link link, Target target) => link.HostId == target.HostId && link.Epoch == target.Epoch;

    private static byte[] Digest(string code) => SHA256.HashData(Convert.FromHexString(code));

    private static PortalFault Missing() => new(404, "watch_unavailable");

    private static async Task<Link?> FindAsync(SqliteTransaction transaction, string filter, CancellationToken stop,
        params (string Name, object Value)[] parameters)
    {
        await using var command = Command(transaction, """
            SELECT Kind, Game, TableId, HostId, Epoch, ProtectedCode FROM WatchLinks WHERE
            """ + " " + filter, parameters);
        await using var reader = await command.ExecuteReaderAsync(stop);
        return await reader.ReadAsync(stop) ? new((Kind)reader.GetInt32(0), reader.GetString(1), reader.GetString(2),
            reader.GetGuid(3), reader.GetInt64(4), reader.GetString(5)) : null;
    }

    private static async Task ExecuteAsync(SqliteTransaction transaction, string sql, CancellationToken stop,
        params (string Name, object Value)[] parameters)
    {
        await using var command = Command(transaction, sql, parameters);
        await command.ExecuteNonQueryAsync(stop);
    }

    private static SqliteCommand Command(SqliteTransaction transaction, string sql, (string Name, object Value)[] parameters)
    {
        var command = transaction.Connection!.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = sql;
        foreach (var (name, value) in parameters)
            command.Parameters.AddWithValue(name, value);
        return command;
    }
}
