using System.Buffers.Binary;
using System.Security.Cryptography;
using Mahjong.Rules;

namespace Mahjong.Server.Stats;

internal static class MahjongStats
{
    internal sealed record HandFinish(StatsUnit Unit, StatsResult Result, (int Seat, Guid Player)[] Roster)
    {
        public Task StageAsync(MahjongDb db, CancellationToken stop = default) =>
            PlayerStats.FinishAsync(db, Unit, Result, Roster, stop);
    }

    public static HandFinish? CaptureFinish(RoomCheckpoint room, GameState? previous)
    {
        if (room.Game is not { Settlement: { } final } game
            || previous is { Settlement: not null } && previous.Start.Seed == game.Start.Seed)
            return null;
        // A terminal Hu, not net points, determines the outcome. A bystander to a discard
        // completes the hand without a loss; opening-award payments alone are not losses.
        return new(Unit(room.Id, game), new(
            final.Winners.Select(winner => winner.Seat).ToArray(),
            final.Transfers.Where(t => t.Reason == "win").Select(t => t.FromSeat).Distinct().ToArray()),
            Roster(room));
    }

    public static async Task StageCommandAsync(MahjongDb db, RoomCheckpoint room, GameState? before,
        Peer actor, Intent intent, bool deleted, TimeProvider time)
    {
        if (intent.Op is not ("start" or "nextHand" or "restartMatch" or "rematch" or "choose" or "leaveRoom"))
            return;

        var after = room.Game;
        var newHand = before?.Start.Seed != after?.Start.Seed;
        if (before is { Settlement: null } old && (deleted || newHand))
            await PlayerStats.RetireAsync(db, Unit(room.Id, old));
        if (after is null || deleted) return;

        var unit = Unit(room.Id, after);
        if (newHand)
            await PlayerStats.StartAsync(db, unit, Roster(room).Select(seat => seat.Player).ToArray());
        if (intent.Op == "choose" && actor.Credential.SessionId.HasValue)
            await PlayerStats.ActionAsync(db, unit, actor.GuestId, actor.ActivityScope, time, pauseSegment: room.PausedTicks,
                enrollForResult: false);
        if (intent.Op == "leaveRoom" && room.Status == "playing")
            await PlayerStats.LeaveAsync(db, unit, actor.GuestId, reserve: !intent.ReplaceWithBot);
        if (CaptureFinish(room, before) is { } final)
            await final.StageAsync(db);
    }

    private static (int Seat, Guid Player)[] Roster(RoomCheckpoint room) =>
        room.Seats.Select((chair, seat) => (chair.GuestId, seat))
            .Where(s => s.GuestId.HasValue).Select(s => (s.seat, s.GuestId!.Value)).ToArray();

    private static StatsUnit Unit(string room, GameState state)
    {
        Span<byte> seed = stackalloc byte[16];
        BinaryPrimitives.WriteUInt64LittleEndian(seed, state.Start.Seed.Low);
        BinaryPrimitives.WriteUInt64LittleEndian(seed[8..], state.Start.Seed.High);
        return new("mahjong", room, Convert.ToHexStringLower(SHA256.HashData(seed)));
    }
}
