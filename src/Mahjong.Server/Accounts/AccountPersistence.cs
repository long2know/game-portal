using Microsoft.EntityFrameworkCore;

namespace Mahjong.Server.Accounts;

internal sealed class AccountProfileRow
{
    public Guid PlayerId { get; init; }
    public required string EmailDigest { get; init; }
}

internal sealed class AccountSessionRow
{
    public Guid Id { get; init; }
    public Guid PlayerId { get; init; }
    public long ExpiresAtTicks { get; init; }
}

internal sealed class AccountChallengeRow
{
    public Guid Id { get; init; }
    public required string EmailDigest { get; init; }
    public required byte[] Proof { get; init; }
    public long IssuedAtTicks { get; init; }
    public long ExpiresAtTicks { get; init; }
    public int AttemptsLeft { get; set; }
}

internal sealed class AccountKeyRow
{
    public int Id { get; init; }
    public required byte[] ProtectedKey { get; init; }
}

internal static class AccountPersistence
{
    public static void Configure(ModelBuilder builder)
    {
        builder.Entity<AccountProfileRow>(account =>
        {
            account.ToTable("AccountProfiles");
            account.HasKey(a => a.PlayerId);
            account.Property(a => a.PlayerId).ValueGeneratedNever();
            account.HasIndex(a => a.EmailDigest).IsUnique();
            account.HasOne<GuestRow>().WithOne().HasForeignKey<AccountProfileRow>(a => a.PlayerId);
        });
        builder.Entity<AccountSessionRow>(session =>
        {
            session.ToTable("AccountSessions");
            session.Property(s => s.Id).ValueGeneratedNever();
            session.HasIndex(s => s.ExpiresAtTicks);
            session.HasOne<AccountProfileRow>().WithMany().HasForeignKey(s => s.PlayerId);
        });
        builder.Entity<AccountChallengeRow>(challenge =>
        {
            challenge.ToTable("AccountChallenges");
            challenge.Property(c => c.Id).ValueGeneratedNever();
            challenge.HasIndex(c => c.IssuedAtTicks);
            challenge.HasIndex(c => new { c.EmailDigest, c.IssuedAtTicks });
        });
        builder.Entity<AccountKeyRow>(key =>
        {
            key.ToTable("AccountKeys");
            key.Property(k => k.Id).ValueGeneratedNever();
        });
    }

    internal static Task<bool> IsVerifiedPlayerAsync(MahjongDb db, Guid playerId, CancellationToken stop) =>
        db.AccountProfiles.AnyAsync(a => a.PlayerId == playerId, stop);

    public static async Task<bool> IsCurrentAsync(MahjongDb db, PlayerCredential credential, DateTimeOffset now,
        CancellationToken stop = default)
    {
        if (credential.SessionId is { } sessionId)
            return credential.ExpiresAtTicks > now.UtcTicks
                && await db.AccountSessions.AnyAsync(s => s.Id == sessionId && s.PlayerId == credential.PlayerId
                    && s.ExpiresAtTicks > now.UtcTicks, stop);

        return credential.ExpiresAtTicks > DateTimeOffset.UtcNow.UtcTicks
            && await db.Guests.AnyAsync(g => g.Id == credential.PlayerId
                && !db.AccountProfiles.Any(a => a.PlayerId == g.Id), stop);
    }

    public static async Task PruneAsync(MahjongDb db, DateTimeOffset now)
    {
        await db.AccountSessions.Where(session => session.ExpiresAtTicks <= now.UtcTicks).ExecuteDeleteAsync();
        var dayAgo = (now - TimeSpan.FromDays(1)).UtcTicks;
        await db.AccountChallenges.Where(challenge => challenge.IssuedAtTicks <= dayAgo).ExecuteDeleteAsync();
    }
}
