using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;
using Mahjong.Server.Mail;
using Mahjong.Server.Stats;
using Microsoft.EntityFrameworkCore;

namespace Mahjong.Server.Accounts;

internal static class AccountApi
{
    public const string SendRate = "account-send";
    public const string VerifyRate = "account-verify";
    private sealed record SessionView(string Kind, bool SignInAvailable, GuestView? Profile,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? StatsPublished);
    private sealed record Address(string Email);
    private sealed record Verification(string Code, bool Remember, bool PublishStats);

    public static void Map(WebApplication app)
    {
        var routes = app.MapGroup("/api/account");
        routes.MapGet("/session", SessionAsync).RequireRateLimiting(PortalApi.Read);
        routes.MapPost("/code", CodeAsync).RequireRateLimiting(SendRate);
        routes.MapPost("/verify", VerifyAsync).RequireRateLimiting(VerifyRate);
        routes.MapPost("/sign-out", SignOutAsync).RequireRateLimiting("mutate");
        StatsApi.Map(app);
    }

    private static async Task<IResult> SessionAsync(HttpContext context, ServerOptions options, AccountService accounts,
        Rooms rooms, IDbContextFactory<MahjongDb> factory)
    {
        var principal = AccountIdentity.Current(context);
        var kind = principal.State switch
        {
            IdentityState.Account => "account",
            IdentityState.Guest => "guest",
            IdentityState.Anonymous => "anonymous",
            _ => "expired"
        };
        var profile = principal.Guest is { } guest ? await rooms.ReadProfileAsync(guest, context.RequestAborted) : null;
        bool? statsPublished = null;
        if (principal is { State: IdentityState.Account, Credential: { } credential })
        {
            await using var db = await factory.CreateDbContextAsync(context.RequestAborted);
            statsPublished = await db.PublishedPlayerStats.AnyAsync(s => s.PlayerId == credential.PlayerId, context.RequestAborted);
        }
        return Results.Json(new SessionView(kind, accounts.CanSignIn(context, options), profile, statsPublished), Wire.Json);
    }

    private static Task<IResult> CodeAsync(HttpContext context, ServerOptions options, AccountService accounts,
        AccountIdentity cookies) =>
        MutateAsync(context, options, ReadAddress, async request =>
        {
            if (AccountIdentity.HasVerifiedSession(context)) return HttpApi.Error(409, "already_signed_in");
            if (!accounts.CanSignIn(context, options)) throw AccountService.Unavailable();
            var (expires, id) = await accounts.IssueAsync(request.Email, cookies.ReadChallenge(context), context.RequestAborted);
            cookies.WriteChallenge(context, id);
            return Results.Json(new { expiresAtUtc = expires }, Wire.Json, statusCode: 202);
        });

    private static Task<IResult> VerifyAsync(HttpContext context, ServerOptions options, AccountService accounts,
        AccountIdentity cookies, ProtectedIdentity guestCookies) =>
        MutateAsync(context, options, ReadVerification, async request =>
        {
            if (AccountIdentity.HasVerifiedSession(context)) return HttpApi.Error(409, "already_signed_in");
            var available = accounts.CanSignIn(context, options);
            if (!available) throw AccountService.Unavailable();
            if (cookies.ReadChallenge(context) is not { } challenge
                || await accounts.VerifyAsync(challenge, request.Code, request.Remember, request.PublishStats,
                    AccountIdentity.Current(context).Credential, context.RequestAborted) is not { } verified)
                return HttpApi.Error(400, "invalid_code");

            cookies.WriteAccount(context, verified.Session, request.Remember);
            cookies.ClearChallenge(context);
            guestCookies.ClearGuest(context);
            return Results.Json(new SessionView("account", available, verified.Profile, verified.StatsPublished), Wire.Json);
        });

    private static Task<IResult> SignOutAsync(HttpContext context, ServerOptions options, AccountService accounts,
        AccountIdentity cookies, ProtectedIdentity guestCookies) =>
        MutateAsync(context, options, body => Wire.Fields(body) ? "" : null, async _ =>
        {
            await accounts.SignOutAsync(cookies.ReadAccountCookie(context), cookies.ReadChallenge(context), context.RequestAborted);
            cookies.ClearAccount(context);
            cookies.ClearChallenge(context);
            guestCookies.ClearGuest(context);
            return Results.Json(new { ok = true }, Wire.Json);
        });

    private static async Task<IResult> MutateAsync<T>(HttpContext context, ServerOptions options,
        Func<JsonElement, T?> parse, Func<T, Task<IResult>> apply) where T : class
    {
        if (!options.IsSameOrigin(context)) return HttpApi.Error(403, "forbidden");
        if (await HttpApi.ReadJsonAsync(context, parse) is not { } request)
            return HttpApi.Error(400, "invalid_request");
        try { return await apply(request); }
        catch (PortalFault fault) { return HttpApi.Error(fault.Status, fault.Code); }
        catch (CryptographicException)
        {
            var log = context.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger(nameof(AccountApi));
            log.LogWarning("Account sign-in protection could not be used.");
            return HttpApi.Error(503, "sign_in_unavailable");
        }
    }

    private static Address? ReadAddress(JsonElement body)
    {
        var email = body.Get("email").AsString()?.Trim();
        if (!Wire.Fields(body, "email") || !SmtpSender.IsMailbox(email)) return null;
        var domain = email.IndexOf('@') + 1;
        return new(email[..domain] + email[domain..].ToLowerInvariant());
    }

    private static Verification? ReadVerification(JsonElement body)
    {
        var publish = body.Get("publishStats");
        return Wire.Fields(body, "code", "remember", "publishStats") && body.Get("code").AsString() is { } code
            && body.Get("remember").TryFlag(out var remember)
            && (publish.TryFlag(out var publishStats) || publish.ValueKind == JsonValueKind.Undefined)
            ? new(code, remember, publishStats) : null;
    }
}
