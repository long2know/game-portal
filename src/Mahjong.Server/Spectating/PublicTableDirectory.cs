using System.Text.Json.Serialization;
using Microsoft.EntityFrameworkCore;

namespace Mahjong.Server.Spectating;

internal sealed record DirectoryGroup(string Game, DirectoryTable[] Tables);

internal sealed record DirectoryTable(string TableId, string HostName, string Status, int OccupiedSeats, int TotalSeats,
    int BotSeats, string? Join,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? MatchHands = null);

internal static class PublicTableDirectory
{
    private sealed record SharedTable(string Game, string TableId, string? HostName, string Status, int Players,
        int Humans, bool Rated);

    public static async Task<DirectoryGroup[]> ReadAsync(MahjongDb db, long now, CancellationToken stop)
    {
        // Each family already bounds its active rows. Project roster facts only, never checkpoint payloads.
        var mahjong = await (from room in db.Rooms
            join member in db.Memberships on new { RoomId = room.Id, Seat = room.HostSeat } equals new { member.RoomId, member.Seat }
            join guest in db.Guests on member.GuestId equals guest.Id
            where room.IsPublic && room.ExpiresAtTicks > now
                && (room.PublicStatus == "waiting" || room.PublicStatus == "playing" || room.PublicStatus == "betweenHands")
            select new DirectoryTable(room.Id, guest.DisplayName, room.PublicStatus!, room.OccupiedSeats, 4, room.BotSeats,
                room.Waiting && room.OccupiedSeats < 4 ? "seat" : room.CanTakeBot ? "bot" : null, room.MatchHands))
            .ToArrayAsync(stop);
        var boards = await db.BoardTables.Where(t => t.IsPublic && !t.IsFinished && t.EndReason == null
                && t.ExpiresAtTicks > now)
            .Select(t => new SharedTable(t.Game, t.Id, t.Members
                .Where(m => t.HostSeatOverride == null || m.Seat == t.HostSeatOverride)
                .OrderBy(m => m.JoinedAtTicks).ThenBy(m => m.Seat).Select(m => m.Guest.DisplayName).FirstOrDefault(),
                t.Checkpoint == null ? "waiting" : "playing", t.Players, t.Members.Count, t.Rated))
            .ToArrayAsync(stop);
        var seated = await db.SeatedTables.Where(t => t.IsPublic && t.ExpiresAtTicks > now
                && (t.Status == "waiting" || t.Status == "playing"))
            .Select(t => new SharedTable(t.Game, t.Id, t.Members
                .Where(m => t.HostSeatOverride == null || m.Seat == t.HostSeatOverride)
                .OrderBy(m => m.JoinedAtTicks).ThenBy(m => m.Seat).Select(m => m.Guest.DisplayName).FirstOrDefault(),
                t.Status, t.Players, t.Members.Count, false))
            .ToArrayAsync(stop);

        return mahjong.Select(t => (Game: "mahjong", Table: t))
            .Concat(Shared(boards))
            .Concat(Shared(seated))
            .GroupBy(t => t.Game, StringComparer.Ordinal).OrderBy(g => g.Key, StringComparer.Ordinal)
            .Select(g => new DirectoryGroup(g.Key, g.Select(t => t.Table).OrderBy(t => t.TableId, StringComparer.Ordinal).ToArray()))
            .ToArray();
    }

    private static IEnumerable<(string Game, DirectoryTable Table)> Shared(SharedTable[] rows)
    {
        foreach (var row in rows)
        {
            if (row.HostName is not { } host) continue;
            var waiting = row.Status == "waiting";
            var join = waiting && row.Humans < row.Players ? row.Rated ? "rated" : "seat" : null;
            yield return (WatchPositions.CatalogSlug(row.Game), new(row.TableId, host, row.Status,
                waiting ? row.Humans : row.Players, row.Players, waiting ? 0 : row.Players - row.Humans, join));
        }
    }
}
