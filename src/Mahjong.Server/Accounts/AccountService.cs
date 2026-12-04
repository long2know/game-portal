using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

namespace Mahjong.Server.Accounts;

internal sealed record AccountOptions(bool Enabled)
{
    public static AccountOptions Read(IConfiguration config, bool portalEnabled)
    {
        const string key = "GamePortal:Accounts:Enabled";
        if (!portalEnabled || config[key] is not { } raw) return new(false);
        return bool.TryParse(raw, out var enabled) ? new(enabled)
            : throw new PortalModeConfigurationException(key.Replace(":", "__"));
    }
}

internal sealed record AccountCode(Guid Id, DateTimeOffset ExpiresAtUtc, string Code);
internal sealed record VerifiedAccount(AccountSessionRow Session, GuestView Profile, bool AdoptedGuest, bool StatsPublished);

internal sealed class AccountService(Rooms rooms, AccountOptions options, AccountDelivery delivery,
    IDataProtectionProvider protection)
{
    public static readonly TimeSpan ChallengeLifetime = TimeSpan.FromMinutes(10);
    public static readonly TimeSpan SessionLifetime = TimeSpan.FromHours(12);
    public static readonly TimeSpan RememberedLifetime = TimeSpan.FromDays(90);
    private static readonly TimeSpan SendInterval = TimeSpan.FromMinutes(1);
    private static readonly TimeSpan SendDay = TimeSpan.FromDays(1);
    private const int Attempts = 5, AddressDailyLimit = 5, GlobalMinuteLimit = 30, GlobalDailyLimit = 500;
    private readonly IDataProtector _keys = protection.CreateProtector("jade.accounts.hmac-key.v1");

    public bool CanSignIn(HttpContext context, ServerOptions server) =>
        options.Enabled && delivery.IsConfigured && AccountIdentity.AllowsAccountTransport(context, server);

    public async Task<(DateTimeOffset ExpiresAtUtc, Guid Id)> IssueAsync(string email, Guid? previous, CancellationToken stop)
    {
        if (!delivery.TryReserve()) throw Unavailable();
        var enqueued = false;
        try
        {
            var challenge = await rooms.WriteIdentityAsync(async (db, now) =>
            {
                var minuteAgo = (now - SendInterval).UtcTicks;
                var dayAgo = (now - SendDay).UtcTicks;
                var recent = db.AccountChallenges.Where(c => c.IssuedAtTicks > dayAgo);
                if (await recent.CountAsync(c => c.IssuedAtTicks > minuteAgo, stop) >= GlobalMinuteLimit
                    || await recent.CountAsync(stop) >= GlobalDailyLimit)
                    throw new BusyException();

                await using var transaction = await db.Database.BeginTransactionAsync(stop);
                var key = await LoadKeyAsync(db, create: true, stop);
                try
                {
                    var digest = Convert.ToHexString(Hash(key, $"email:{email}"));
                    var sameAddress = recent.Where(c => c.EmailDigest == digest);
                    if (await sameAddress.AnyAsync(c => c.IssuedAtTicks > minuteAgo, stop)
                        || await sameAddress.CountAsync(stop) >= AddressDailyLimit)
                        throw new BusyException();

                    await CancelChallengeAsync(db, previous, stop);
                    var id = Guid.NewGuid();
                    var code = RandomNumberGenerator.GetInt32(1_000_000).ToString("D6", CultureInfo.InvariantCulture);
                    var expires = now + ChallengeLifetime;
                    db.AccountChallenges.Add(new AccountChallengeRow
                    {
                        Id = id, EmailDigest = digest, Proof = Proof(key, id, code), AttemptsLeft = Attempts,
                        IssuedAtTicks = now.UtcTicks, ExpiresAtTicks = expires.UtcTicks
                    });
                    await db.SaveChangesAsync(stop);
                    await transaction.CommitAsync();
                    return new AccountCode(id, expires, code);
                }
                finally { CryptographicOperations.ZeroMemory(key); }
            }, stop);

            enqueued = delivery.Enqueue(email, challenge.Code);
            if (!enqueued) throw Unavailable();
            return (challenge.ExpiresAtUtc, challenge.Id);
        }
        finally { if (!enqueued) delivery.Release(); }
    }

    public Task<VerifiedAccount?> VerifyAsync(Guid challengeId, string code, bool remember, bool publishStats,
        PlayerCredential? current, CancellationToken stop) =>
        rooms.WriteIdentityAsync<VerifiedAccount?>(async (db, now) =>
        {
            await using var transaction = await db.Database.BeginTransactionAsync(stop);
            var challenge = await db.AccountChallenges.FindAsync([challengeId], stop);
            if (challenge is null || challenge.ExpiresAtTicks <= now.UtcTicks || challenge.AttemptsLeft <= 0)
                return null;

            var key = await LoadKeyAsync(db, create: false, stop);
            bool matches;
            try
            {
                matches = code.Length == 6 && code.All(char.IsAsciiDigit)
                    && CryptographicOperations.FixedTimeEquals(challenge.Proof, Proof(key, challengeId, code));
            }
            finally { CryptographicOperations.ZeroMemory(key); }

            if (!matches)
            {
                challenge.AttemptsLeft--;
                await db.SaveChangesAsync(stop);
                await transaction.CommitAsync();
                return null;
            }

            var registered = await db.AccountProfiles.SingleOrDefaultAsync(a => a.EmailDigest == challenge.EmailDigest, stop);
            GuestRow player;
            var adopted = false;
            bool statsPublished;
            if (registered is not null)
            {
                player = await db.Guests.SingleAsync(g => g.Id == registered.PlayerId, stop);
                statsPublished = await db.PublishedPlayerStats.AnyAsync(s => s.PlayerId == player.Id, stop);
            }
            else
            {
                var guest = current is { SessionId: null } credential
                    && await AccountPersistence.IsCurrentAsync(db, credential, now, stop)
                    ? await db.Guests.FindAsync([credential.PlayerId], stop) : null;
                if (guest is not null)
                {
                    player = guest;
                    adopted = true;
                }
                else
                {
                    if (await db.Guests.CountAsync(stop) >= Rooms.PlayerLimit) throw new BusyException();
                    player = new GuestRow { Id = Guid.NewGuid() };
                    db.Guests.Add(player);
                }
                db.AccountProfiles.Add(new AccountProfileRow { PlayerId = player.Id, EmailDigest = challenge.EmailDigest });
                statsPublished = publishStats;
                if (statsPublished) db.PublishedPlayerStats.Add(new() { PlayerId = player.Id });
            }

            var session = new AccountSessionRow
            {
                Id = Guid.NewGuid(), PlayerId = player.Id,
                ExpiresAtTicks = (now + (remember ? RememberedLifetime : SessionLifetime)).UtcTicks
            };
            challenge.AttemptsLeft = 0;
            db.AccountSessions.Add(session);
            var profile = await Rooms.GuestProfileAsync(db, player, now);
            await db.SaveChangesAsync(stop);
            await transaction.CommitAsync();
            return new VerifiedAccount(session, profile, adopted, statsPublished);
        }, stop, verified => verified is { AdoptedGuest: true } ? (verified.Session.PlayerId, null) : null);

    public Task SignOutAsync(PlayerCredential? candidate, Guid? challenge, CancellationToken stop) =>
        candidate?.SessionId is null && challenge is null ? Task.CompletedTask
        : rooms.WriteIdentityAsync(async (db, _) =>
        {
            await using var transaction = await db.Database.BeginTransactionAsync(stop);
            if (candidate is { SessionId: { } session } credential)
                await db.AccountSessions.Where(s => s.Id == session && s.PlayerId == credential.PlayerId)
                    .ExecuteDeleteAsync(stop);
            await CancelChallengeAsync(db, challenge, stop);
            await transaction.CommitAsync();
            return candidate is { } player ? (player.PlayerId, player.SessionId) : ((Guid, Guid?)?)null;
        }, stop, revoked => revoked);

    private static async Task CancelChallengeAsync(MahjongDb db, Guid? id, CancellationToken stop)
    {
        if (id.HasValue)
            await db.AccountChallenges.Where(c => c.Id == id && c.AttemptsLeft > 0)
                .ExecuteUpdateAsync(setters => setters.SetProperty(c => c.AttemptsLeft, 0), stop);
    }

    private async Task<byte[]> LoadKeyAsync(MahjongDb db, bool create, CancellationToken stop)
    {
        if (await db.AccountKeys.FindAsync([1], stop) is { } stored)
            return _keys.Unprotect(stored.ProtectedKey);
        if (!create || await db.AccountProfiles.AnyAsync(stop)) throw new CryptographicException();
        var key = RandomNumberGenerator.GetBytes(32);
        db.AccountKeys.Add(new AccountKeyRow { Id = 1, ProtectedKey = _keys.Protect(key) });
        return key;
    }

    private static byte[] Proof(byte[] key, Guid challenge, string code) => Hash(key, $"code:{challenge:N}:{code}");
    private static byte[] Hash(byte[] key, string value) => HMACSHA256.HashData(key, Encoding.UTF8.GetBytes(value));

    public static PortalFault Unavailable() => new(503, "sign_in_unavailable");
}
