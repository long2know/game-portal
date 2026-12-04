using System.Text.Json;
using Mahjong.Server.Accounts;
using static Mahjong.Server.PortalApi;

namespace Mahjong.Server.Spectating;

internal static class WatchApi
{
    public const string ReadRate = "watch-read";

    private sealed record LinkRequest(string Game, string TableId, bool Enabled);

    public static void Map(WebApplication app)
    {
        var routes = app.MapGroup("/api/watch");
        routes.MapPost("/link", (HttpContext context, WatchLinks links) =>
            ForGuestAsync(context, true, async (guest, stop) =>
            {
                if (await HttpApi.ReadJsonAsync(context, ReadLink) is not { } request) return Invalid();
                return Json(new { code = await links.SetAsync(guest.Id, request.Game, request.TableId, request.Enabled, stop) });
            })).RequireRateLimiting(Write);
        routes.MapPost("/read", ReadAsync).RequireRateLimiting(ReadRate);
        routes.MapGet("/directory", (HttpContext context, WatchLinks links) =>
            ReadResultAsync(async () => new { groups = await links.ListDirectoryAsync(context.RequestAborted) }))
            .RequireRateLimiting(ReadRate);
        routes.MapGet("/public", (HttpContext context, WatchLinks links) =>
            ReadResultAsync(async () => new { tables = await links.ListPublicAsync(context.RequestAborted) }))
            .RequireRateLimiting(ReadRate);
        routes.MapGet("/public/{roomId}", (string roomId, HttpContext context, WatchLinks links) =>
            ReadResultAsync(() => links.ReadPublicAsync(roomId, AccountIdentity.Current(context).Guest?.Id,
                context.RequestAborted))).RequireRateLimiting(ReadRate);
        routes.MapGet("/public/{game}/{tableId}", (string game, string tableId, HttpContext context, WatchLinks links) =>
            ReadResultAsync(() => links.ReadPublicAsync(game, tableId, context.RequestAborted))).RequireRateLimiting(ReadRate);
    }

    private static LinkRequest? ReadLink(JsonElement body) =>
        Wire.Fields(body, "game", "tableId", "enabled")
        && body.Get("game").AsString() is { Length: > 0 and <= 48 } game
        && body.Get("tableId").AsString() is { } id && Wire.IsLocator(id)
        && body.Get("enabled").TryFlag(out var enabled) ? new(game, id, enabled) : null;

    private static async Task<IResult> ReadAsync(HttpContext context, ServerOptions options, WatchLinks links)
    {
        if (!options.IsSameOrigin(context)) return HttpApi.Error(403, "forbidden");
        var code = await HttpApi.ReadJsonAsync(context, body => Wire.Fields(body, "code")
            && body.Get("code").AsString() is { } candidate && IsKey(candidate) ? candidate : null);
        if (code is null) return Invalid();
        return await ReadResultAsync(() => links.ReadAsync(code, AccountIdentity.Current(context).Guest?.Id,
            context.RequestAborted));
    }

    private static async Task<IResult> ReadResultAsync<T>(Func<Task<T>> read) where T : notnull
    {
        try
        {
            return Json(await read());
        }
        catch (PortalFault fault)
        {
            return HttpApi.Error(fault.Status, fault.Code);
        }
        catch (Exception ex) when (Rooms.Unavailable(ex))
        {
            return HttpApi.Error(429, "busy");
        }
    }
}
