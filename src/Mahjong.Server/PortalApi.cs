using System.Text.Json;
using System.Threading.RateLimiting;
using Mahjong.Server.Accounts;

namespace Mahjong.Server;

internal sealed class PortalFault(int status, string code) : Exception(code)
{
    public int Status { get; } = status;
    public string Code { get; } = code;
}

internal static class PortalApi
{
    public const string Read = "board-read";
    public const string Write = "board-write";

    public sealed record RevisionRequest(long Revision);
    public sealed record ExitRequest(long Revision, int? NextHostSeat);

    public static Task<IResult> ForOptionalGuestReadAsync(HttpContext context, IResult anonymous,
        Func<GuestRow, CancellationToken, Task<IResult>> action) =>
        AccountIdentity.Current(context) is { State: IdentityState.Anonymous or IdentityState.ExpiredGuest }
            ? Task.FromResult(anonymous) : ForGuestAsync(context, false, action);

    public static async Task<IResult> ForGuestAsync(HttpContext context, bool write,
        Func<GuestRow, CancellationToken, Task<IResult>> action)
    {
        if (AccountIdentity.Current(context).Guest is not { } guest)
            return HttpApi.Error(401, "not_authenticated");
        if (write && !context.RequestServices.GetRequiredService<ServerOptions>().IsSameOrigin(context))
            return HttpApi.Error(403, "forbidden");
        try
        {
            return await action(guest, context.RequestAborted);
        }
        catch (PortalFault fault)
        {
            return HttpApi.Error(fault.Status, fault.Code);
        }
        catch (InvalidDataException)
        {
            var log = context.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger(nameof(PortalApi));
            log.LogError("A portal game engine could not complete its operation.");
            return HttpApi.Error(500, "engine_unavailable");
        }
        catch (Exception ex) when (Rooms.Unavailable(ex))
        {
            return HttpApi.Error(429, "busy");
        }
    }

    public static RateLimitPartition<string> PerGuest(HttpContext context, int guestLimit, int addressLimit)
    {
        var guest = AccountIdentity.Current(context).Credential?.PlayerId;
        var key = guest is { } id ? $"guest:{id:N}" : $"address:{context.Connection.RemoteIpAddress}";
        return RateLimitPartition.GetFixedWindowLimiter(key, _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = guest.HasValue ? guestLimit : addressLimit,
            Window = TimeSpan.FromMinutes(1), AutoReplenishment = true, QueueLimit = 0
        });
    }

    public static string? ReadInvite(JsonElement body)
    {
        var invite = body.Get("invite").AsString();
        return Wire.Fields(body, "invite") && invite is { Length: 32 } && invite.All(char.IsAsciiHexDigit)
            ? invite.ToLowerInvariant() : null;
    }

    public static bool TryPublicVisibility(JsonElement body, out bool isPublic)
    {
        var field = body.Get("visibility");
        var visibility = field.AsString();
        isPublic = visibility == "public";
        return field.ValueKind == JsonValueKind.Undefined || visibility is "public" or "invite";
    }

    public static RevisionRequest? ReadRevision(JsonElement body) =>
        Wire.Fields(body, "revision") && Wire.Revision(body.Get("revision"), out var revision) ? new(revision) : null;

    public static ExitRequest? ReadExit(JsonElement body) =>
        Wire.Fields(body, "revision", "nextHostSeat") && Wire.Revision(body.Get("revision"), out var revision)
        && Wire.TryNextHostSeat(body, out var nextHostSeat) ? new(revision, nextHostSeat) : null;

    public static bool IsKey(string id) => id.Length == 32 && id.All(char.IsAsciiHexDigitLower);
    public static IResult Missing() => HttpApi.Error(404, "room_not_found");
    public static IResult Invalid() => HttpApi.Error(400, "invalid_request");
    public static IResult Json(object value) => Results.Json(value, Wire.Json);
}
