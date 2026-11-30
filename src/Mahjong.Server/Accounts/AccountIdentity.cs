using System.Net;
using System.Security.Cryptography;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

namespace Mahjong.Server.Accounts;

internal readonly record struct PlayerCredential(Guid PlayerId, Guid? SessionId, long ExpiresAtTicks);

internal enum IdentityState { Anonymous, Guest, Account, ExpiredGuest, MissingGuest, AdoptedGuest, ExpiredAccount }

internal sealed record RequestIdentity(IdentityState State, PlayerCredential? Credential = null, GuestRow? Guest = null)
{
    public bool BlocksGuestEntry => State is IdentityState.AdoptedGuest or IdentityState.ExpiredAccount;
}

internal sealed class AccountIdentity(IDbContextFactory<MahjongDb> factory, ProtectedIdentity guestCookies,
    Rooms rooms, ServerOptions options, IDataProtectionProvider protection)
{
    public const string SessionCookie = "jade_account";
    public const string ChallengeCookie = "jade_account_challenge";
    private static readonly RequestIdentity Anonymous = new(IdentityState.Anonymous);
    private readonly IDataProtector _sessions = protection.CreateProtector("jade.accounts.session.v1");
    private readonly IDataProtector _challenges = protection.CreateProtector("jade.accounts.challenge.v1");
    private readonly WorkLane[] _http = Enumerable.Range(0, 256).Select(_ => new WorkLane(16)).ToArray();

    public static RequestIdentity Current(HttpContext context) => context.Features.Get<RequestIdentity>() ?? Anonymous;

    internal static bool HasVerifiedSession(HttpContext context) =>
        Current(context).Credential is { SessionId: not null } credential
        && credential.ExpiresAtTicks > context.RequestServices.GetRequiredService<Rooms>().IdentityNow.UtcTicks;

    public static bool AllowsAccountTransport(HttpContext context, ServerOptions options) =>
        context.Request.IsHttps || options.BehindHttpsProxy
        || options.AllowDevelopmentHttp && options.AllowHttpLoopbackOrigin
            && ServerOptions.TryOrigin($"http://{context.Request.Host}", out var origin) && origin.IsLoopback
            && context.Connection.RemoteIpAddress is { } address
            && IPAddress.IsLoopback(address.IsIPv4MappedToIPv6 ? address.MapToIPv4() : address);

    public async Task InvokeAsync(HttpContext context, RequestDelegate next)
    {
        var path = context.Request.Path;
        var websocket = path == "/ws";
        if (!websocket && (!path.StartsWithSegments("/api") || path == "/api/version"))
        {
            await next(context);
            return;
        }

        var cookies = context.Request.Cookies;
        var hasAccount = options.PortalEnabled && cookies.ContainsKey(SessionCookie);
        var candidate = hasAccount ? ReadAccountCookie(context) : guestCookies.ReadGuest(context);
        try
        {
            if (!websocket && candidate is { } player)
            {
                // Game HTTP handlers re-use this principal. Serialize it with promotion and revocation
                // for this player, without holding the room writer or a SQLite transaction over a handler.
                await _http[(uint)player.PlayerId.GetHashCode() % _http.Length].Run(ResolveAndRunAsync, bounded: true);
            }
            else
                await ResolveAndRunAsync();
        }
        catch (Exception ex) when (!context.Response.HasStarted && Rooms.Unavailable(ex))
        {
            await HttpApi.Error(429, "busy").ExecuteAsync(context);
        }

        async Task<bool> ResolveAndRunAsync()
        {
            var principal = candidate is { } credential
                ? await ResolveAsync(credential, context.RequestAborted)
                : hasAccount ? new(IdentityState.ExpiredAccount)
                : cookies.ContainsKey(ProtectedIdentity.CookieName) ? new(IdentityState.ExpiredGuest) : Anonymous;
            context.Features.Set(principal);
            await next(context);
            return true;
        }
    }

    private async Task<RequestIdentity> ResolveAsync(PlayerCredential credential, CancellationToken stop)
    {
        await using var db = await factory.CreateDbContextAsync(stop);
        if (credential.SessionId is { } sessionId)
        {
            var now = rooms.IdentityNow.UtcTicks;
            var current = await (from session in db.AccountSessions.AsNoTracking()
                join guest in db.Guests.AsNoTracking() on session.PlayerId equals guest.Id
                where session.Id == sessionId && session.PlayerId == credential.PlayerId && session.ExpiresAtTicks > now
                select new { Guest = guest, session.ExpiresAtTicks }).SingleOrDefaultAsync(stop);
            return current is null ? new(IdentityState.ExpiredAccount)
                : new(IdentityState.Account, credential with { ExpiresAtTicks = current.ExpiresAtTicks }, current.Guest);
        }

        if (credential.ExpiresAtTicks <= DateTimeOffset.UtcNow.UtcTicks)
            return new(IdentityState.ExpiredGuest);
        var player = await db.Guests.AsNoTracking().Where(g => g.Id == credential.PlayerId)
            .Select(g => new { Guest = g, Adopted = db.AccountProfiles.Any(a => a.PlayerId == g.Id) })
            .SingleOrDefaultAsync(stop);
        return player is null ? new(IdentityState.MissingGuest)
            : player.Adopted ? new(IdentityState.AdoptedGuest)
            : new(IdentityState.Guest, credential, player.Guest);
    }

    public PlayerCredential? ReadAccountCookie(HttpContext context)
    {
        if (!AllowsAccountTransport(context, options)) return null;
        var token = ReadCookie(context, SessionCookie, _sessions);
        return token is { Length: 64 } && Guid.TryParseExact(token.AsSpan(0, 32), "N", out var player)
            && Guid.TryParseExact(token.AsSpan(32), "N", out var session) ? new(player, session, 0) : null;
    }

    public Guid? ReadChallenge(HttpContext context) =>
        Guid.TryParseExact(ReadCookie(context, ChallengeCookie, _challenges), "N", out var id) ? id : null;

    private static string? ReadCookie(HttpContext context, string name, IDataProtector protector)
    {
        if (!context.Request.Cookies.TryGetValue(name, out var token) || token is not { Length: > 0 and <= 512 })
            return null;
        try { return protector.Unprotect(token); }
        catch (Exception ex) when (ex is CryptographicException or FormatException) { return null; }
    }

    public void WriteChallenge(HttpContext context, Guid id) =>
        context.Response.Cookies.Append(ChallengeCookie, _challenges.Protect(id.ToString("N")),
            guestCookies.CookieAttributes(context, AccountService.ChallengeLifetime));

    public void WriteAccount(HttpContext context, AccountSessionRow session, bool remember) =>
        context.Response.Cookies.Append(SessionCookie, _sessions.Protect($"{session.PlayerId:N}{session.Id:N}"),
            guestCookies.CookieAttributes(context, remember ? AccountService.RememberedLifetime : null));

    public void ClearChallenge(HttpContext context) =>
        context.Response.Cookies.Delete(ChallengeCookie, guestCookies.CookieAttributes(context));

    public void ClearAccount(HttpContext context) =>
        context.Response.Cookies.Delete(SessionCookie, guestCookies.CookieAttributes(context));
}
