using System.Buffers;
using System.Text.Json;
using Mahjong.Server.Accounts;

namespace Mahjong.Server;

internal static class HttpApi
{
    public static IResult Error(int status, string code) => Results.Json(new { error = new Problem(code) }, Wire.Json, statusCode: status);

    public static void Map(WebApplication app)
    {
        app.MapPost("/api/guest", EnterAsync).RequireRateLimiting("mutate");
        app.MapPatch("/api/profile", ProfileAsync).RequireRateLimiting("mutate");
        app.MapGet("/api/rooms", ListRoomsAsync).RequireRateLimiting("read");
    }

    private static async Task<IResult> EnterAsync(HttpContext context, ServerOptions options, ProtectedIdentity identity, Rooms rooms)
    {
        if (!options.IsSameOrigin(context)) return Error(403, "forbidden");
        if (await ReadProfileAsync(context, allowPreferences: false) is not { } change)
            return Error(400, "invalid_request");
        try
        {
            var principal = AccountIdentity.Current(context);
            if (principal is { State: IdentityState.Account, Guest: { } account })
                return Results.Json(await rooms.ReadProfileAsync(account, context.RequestAborted), Wire.Json);
            if (principal.BlocksGuestEntry) return Error(401, "not_authenticated");
            var entered = await rooms.EnterAsync(principal.Credential?.PlayerId, change.DisplayName);
            identity.WriteGuest(context, entered.Id);
            return Results.Json(entered.View, Wire.Json);
        }
        catch (Exception ex) when (Rooms.Unavailable(ex))
        {
            return Error(429, "busy");
        }
    }

    private static async Task<IResult> ProfileAsync(HttpContext context, ServerOptions options, Rooms rooms)
    {
        if (AccountIdentity.Current(context).Credential is not { } credential) return Error(401, "not_authenticated");
        if (!options.IsSameOrigin(context)) return Error(403, "forbidden");
        if (await ReadProfileAsync(context, allowPreferences: true) is not { } change)
            return Error(400, "invalid_request");
        try
        {
            return await rooms.EditProfileAsync(credential, change) is { } updated
                ? Results.Json(updated, Wire.Json) : Error(401, "not_authenticated");
        }
        catch (Exception ex) when (Rooms.Unavailable(ex))
        {
            return Error(429, "busy");
        }
    }

    private static async Task<IResult> ListRoomsAsync(HttpContext context, Rooms rooms)
    {
        if (AccountIdentity.Current(context).Credential is null) return Error(401, "not_authenticated");
        try
        {
            return Results.Json(await rooms.DiscoverAsync(context.RequestAborted), Wire.Json);
        }
        catch (Exception ex) when (Rooms.Unavailable(ex))
        {
            return Error(429, "busy");
        }
    }

    private static Task<ProfileChange?> ReadProfileAsync(HttpContext context, bool allowPreferences) =>
        ReadJsonAsync(context, body => Wire.TryProfile(body, allowPreferences, out var change) ? change : null);

    public static async Task<T?> ReadJsonAsync<T>(HttpContext context, Func<JsonElement, T?> parse) where T : class
    {
        const int limit = 4096;
        if (!context.Request.HasJsonContentType() || context.Request.ContentLength > limit) return null;
        var buffer = ArrayPool<byte>.Shared.Rent(limit + 1);
        try
        {
            var length = 0;
            var input = context.Request.Body;
            while (length <= limit)
            {
                var read = await input.ReadAsync(buffer.AsMemory(length, limit + 1 - length), context.RequestAborted);
                if (read == 0) break;
                length += read;
            }
            if (length > limit) return null;
            using var json = JsonDocument.Parse(buffer.AsMemory(0, length), Wire.DocumentOptions);
            Wire.ValidateStrings(json.RootElement);
            return parse(json.RootElement);
        }
        catch (Exception ex) when (ex is JsonException or BadHttpRequestException)
        {
            return null;
        }
        finally
        {
            ArrayPool<byte>.Shared.Return(buffer, clearArray: true);
        }
    }
}
