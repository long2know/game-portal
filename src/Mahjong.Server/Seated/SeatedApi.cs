using System.Text.Json;
using Mahjong.Server.Accounts;
using static Mahjong.Server.PortalApi;

namespace Mahjong.Server.Seated;

internal static class SeatedApi
{
    public delegate bool TryReadAction<TAction>(JsonElement body, out TAction action);
    private sealed record StartRequest(int Players, bool Bots, bool IsPublic, string? Variant);
    private sealed record JoinRequest(string Key, bool ByTableId);
    private sealed record ActionRequest<TAction>(long Revision, TAction Action);

    public static void Map<TAction>(WebApplication app, SeatedRules rules, TryReadAction<TAction> parse,
        Func<string, int, IReadOnlySet<int>, TAction, CancellationToken, SeatedTurn> apply, SeatedCommand? next = null)
    {
        var routes = app.MapGroup("/api/" + rules.Game);
        routes.MapPost("/tables", (HttpContext context, SeatedTables tables) => ForGuestAsync(context, true,
            async (guest, stop) => await HttpApi.ReadJsonAsync(context, body => ReadStart(body, rules.Variants)) is { } request
                ? Json(await tables.CreateAsync(rules, guest, request.Players, request.Bots, request.IsPublic,
                    request.Variant, stop)) : Invalid()))
            .RequireRateLimiting(Write);
        routes.MapPost("/join", (HttpContext context, SeatedTables tables) => ForGuestAsync(context, true,
            async (guest, stop) =>
            {
                if (await HttpApi.ReadJsonAsync(context, ReadJoin) is not { } request) return Invalid();
                return Json(request.ByTableId
                    ? await tables.JoinPublicAsync(rules, guest, request.Key, stop)
                    : await tables.JoinAsync(rules, guest, request.Key, stop));
            })).RequireRateLimiting(Write);
        routes.MapGet("/resume", (HttpContext context, SeatedTables tables) => ForGuestAsync(context, false,
            async (guest, stop) => Json(new { tableId = await tables.ResumeAsync(rules, guest.Id, stop) })))
            .RequireRateLimiting(Read);
        routes.MapGet("/tables/{id}", (string id, HttpContext context, SeatedTables tables) => ForGuestAsync(context, false,
            async (guest, stop) => IsKey(id) ? Json(await tables.GetAsync(rules, guest.Id, id, stop)) : Missing()))
            .RequireRateLimiting(Read);
        routes.MapPost("/tables/{id}/actions", (string id, HttpContext context, SeatedTables tables) =>
            ForGuestAsync(context, true, async (guest, stop) =>
            {
                if (!IsKey(id)) return Missing();
                if (await HttpApi.ReadJsonAsync(context, body => ReadAction(body, parse)) is not { } request)
                    return Invalid();
                return Json(await tables.ChangeAsync(rules, guest.Id, AccountIdentity.Current(context).Credential?.SessionId,
                    id, request.Revision,
                    (checkpoint, seat, humans, token) => apply(checkpoint, seat, humans, request.Action, token), stop));
            })).RequireRateLimiting(Write);
        routes.MapPost("/tables/{id}/exit", (string id, HttpContext context, SeatedTables tables) =>
            ForGuestAsync(context, true, async (guest, stop) =>
            {
                if (!IsKey(id)) return Missing();
                return await HttpApi.ReadJsonAsync(context, ReadExit) is { } request
                    ? Json(new RevisionRequest(await tables.ExitAsync(rules, guest.Id, id, request.Revision, request.NextHostSeat, stop))) : Invalid();
            })).RequireRateLimiting(Write);
        routes.MapPost("/tables/{id}/leave", (string id, HttpContext context, SeatedTables tables) =>
            ForGuestAsync(context, true, async (guest, stop) =>
            {
                if (!IsKey(id)) return Missing();
                return await HttpApi.ReadJsonAsync(context, ReadRevision) is { } request
                    ? Json(await tables.LeaveAsync(rules, guest.Id, id, request.Revision, stop)) : Invalid();
            })).RequireRateLimiting(Write);
        if (next is not null)
            routes.MapPost("/tables/{id}/next", (string id, HttpContext context, SeatedTables tables) =>
                ForGuestAsync(context, true, async (guest, stop) =>
                {
                    if (!IsKey(id)) return Missing();
                    return await HttpApi.ReadJsonAsync(context, ReadRevision) is { } request
                        ? Json(await tables.ChangeAsync(rules, guest.Id, AccountIdentity.Current(context).Credential?.SessionId,
                            id, request.Revision, next, stop)) : Invalid();
                })).RequireRateLimiting(Write);
    }

    private static StartRequest? ReadStart(JsonElement body, SeatedVariants? variants)
    {
        if (!(variants is null ? Wire.Fields(body, "players", "bots", "visibility")
                : Wire.Fields(body, "players", "bots", "visibility", "variant"))
            || !body.Get("players").Int(out var players) || !body.Get("bots").TryFlag(out var bots)
            || !TryPublicVisibility(body, out var isPublic))
            return null;

        var field = body.Get("variant");
        var variant = field.ValueKind == JsonValueKind.Undefined ? variants?.Default : field.AsString();
        return variants is null || variants.Contains(variant) ? new(players, bots, isPublic, variant) : null;
    }

    private static JoinRequest? ReadJoin(JsonElement body) => ReadInvite(body) is { } invite ? new(invite, false)
        : Wire.Fields(body, "tableId") && body.Get("tableId").AsString() is { } id && IsKey(id) ? new(id, true) : null;

    private static ActionRequest<TAction>? ReadAction<TAction>(JsonElement body, TryReadAction<TAction> parse) =>
        Wire.Fields(body, "revision", "action") && Wire.Revision(body.Get("revision"), out var revision)
        && parse(body.Get("action"), out var action) ? new(revision, action) : null;
}
