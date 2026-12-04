using System.Text.Json;
using JadeCourt.Chess;
using Mahjong.Server.Accounts;
using static Mahjong.Server.PortalApi;

namespace Mahjong.Server.Board;

internal static class BoardApi
{
    private sealed record StartRequest(string Game, string Variant, int Players, bool Bots, string? BotDifficulty, bool Rated,
        bool IsPublic);
    private sealed record JoinRequest(string Key, string? Game, bool AcceptRated);
    private sealed record MoveRequest(long Revision, string MoveId);

    public static void Map(WebApplication app)
    {
        var routes = app.MapGroup("/api/board");
        routes.MapGet("/games", async (BoardRegistry registry, string? game) =>
        {
            var games = registry.Definitions;
            if (game != "chess" || registry.Find(game) is not ChessGame chess)
                return Json(new { games });
            var presets = await chess.SupportedBotPresetsAsync();
            return Json(new { games, chessBotLevels = presets.Select(level => new { level.Id, level.MinElo, level.MaxElo, level.TargetElo }) });
        })
            .RequireRateLimiting(Read);
        routes.MapPost("/tables", (HttpContext context, BoardTables tables) => ForGuestAsync(context, true,
            async (guest, stop) =>
                await HttpApi.ReadJsonAsync(context, ReadStart) is { } request
                    ? Json(await tables.CreateAsync(guest, request.Game, request.Variant, request.Players, request.Bots,
                        request.BotDifficulty, request.Rated, request.Rated && AccountIdentity.HasVerifiedSession(context),
                        request.IsPublic, stop))
                    : Invalid())).RequireRateLimiting(Write);
        routes.MapPost("/join", (HttpContext context, BoardTables tables) => ForGuestAsync(context, true,
            async (guest, stop) =>
            {
                if (await HttpApi.ReadJsonAsync(context, ReadJoin) is not { } request) return Invalid();
                var verified = AccountIdentity.HasVerifiedSession(context);
                return Json(request.Game is { } game
                    ? await tables.JoinPublicAsync(guest, game, request.Key, request.AcceptRated, verified, stop)
                    : await tables.JoinAsync(guest, request.Key, request.AcceptRated, verified, stop));
            })).RequireRateLimiting(Write);
        routes.MapGet("/chess/rating", (HttpContext context, BoardTables tables) => ForGuestAsync(context, false,
            async (guest, stop) => Json(await tables.ChessRatingAsync(guest.Id, AccountIdentity.HasVerifiedSession(context), stop))))
            .RequireRateLimiting(Read);
        routes.MapGet("/tables/{id}", (string id, HttpContext context, BoardTables tables) => ForGuestAsync(context, false,
            async (guest, stop) => IsKey(id) ? Json(await tables.GetAsync(guest.Id, id, stop)) : Missing()))
            .RequireRateLimiting(Read);
        routes.MapPost("/tables/{id}/moves", (string id, HttpContext context, BoardTables tables) => ForGuestAsync(context,
            true, async (guest, stop) =>
            {
                if (!IsKey(id)) return Missing();
                return await HttpApi.ReadJsonAsync(context, ReadMove) is { } request
                    ? Json(await tables.MoveAsync(guest.Id, AccountIdentity.Current(context).Credential?.SessionId,
                        id, request.Revision, request.MoveId, stop)) : Invalid();
            })).RequireRateLimiting(Write);
        routes.MapPost("/tables/{id}/leave", (string id, HttpContext context, BoardTables tables) =>
            EndAsync(id, context, tables, resign: false)).RequireRateLimiting(Write);
        routes.MapPost("/tables/{id}/exit", (string id, HttpContext context, BoardTables tables) => ForGuestAsync(context,
            true, async (guest, stop) =>
            {
                if (!IsKey(id)) return Missing();
                return await HttpApi.ReadJsonAsync(context, ReadExit) is { } request
                    ? Json(new RevisionRequest(await tables.ExitAsync(guest.Id, id, request.Revision, request.NextHostSeat, stop))) : Invalid();
            })).RequireRateLimiting(Write);
        routes.MapPost("/tables/{id}/resign", (string id, HttpContext context, BoardTables tables) =>
            EndAsync(id, context, tables, resign: true)).RequireRateLimiting(Write);
        routes.MapGet("/resume", (HttpContext context, BoardTables tables) => ForGuestAsync(context, false,
            async (guest, stop) => context.Request.Query["game"] is { Count: 1 } game && Wire.IsLocator(game[0])
                ? Json(new { tableId = await tables.ResumeAsync(guest.Id, game[0]!, stop) }) : Invalid()))
            .RequireRateLimiting(Read);
    }

    private static Task<IResult> EndAsync(string id, HttpContext context, BoardTables tables, bool resign) =>
        ForGuestAsync(context, true, async (guest, stop) =>
        {
            if (!IsKey(id)) return Missing();
            return await HttpApi.ReadJsonAsync(context, ReadRevision) is { } request
                ? Json(await tables.EndAsync(guest.Id, AccountIdentity.Current(context).Credential?.SessionId,
                    id, request.Revision, resign, stop)) : Invalid();
        });

    private static StartRequest? ReadStart(JsonElement body)
    {
        var game = body.Get("game").AsString();
        var variant = body.Get("variant").AsString();
        var field = body.Get("botDifficulty");
        var difficulty = field.AsString();
        var ratedField = body.Get("rated");
        return Wire.Fields(body, "game", "variant", "players", "bots", "botDifficulty", "rated", "visibility")
            && Wire.IsLocator(game)
            && Wire.IsLocator(variant) && (field.ValueKind == JsonValueKind.Undefined || difficulty is not null)
            && body.Get("players").Int(out var players) && body.Get("bots").TryFlag(out var bots)
            && (ratedField.TryFlag(out var rated) || ratedField.ValueKind == JsonValueKind.Undefined)
            && TryPublicVisibility(body, out var isPublic)
            ? new(game!, variant!, players, bots, difficulty, rated, isPublic) : null;
    }

    private static JoinRequest? ReadJoin(JsonElement body)
    {
        var acceptField = body.Get("acceptRated");
        if (!acceptField.TryFlag(out var accepted) && acceptField.ValueKind != JsonValueKind.Undefined) return null;
        if (Wire.Fields(body, "invite", "acceptRated") && body.Get("invite").AsString() is { Length: 32 } invite
            && invite.All(char.IsAsciiHexDigit))
            return new(invite.ToLowerInvariant(), null, accepted);
        var game = body.Get("game").AsString();
        return Wire.Fields(body, "game", "tableId", "acceptRated") && Wire.IsLocator(game)
            && body.Get("tableId").AsString() is { } id && IsKey(id) ? new(id, game, accepted) : null;
    }

    private static MoveRequest? ReadMove(JsonElement body)
    {
        var moveId = body.Get("moveId").AsString();
        return Wire.Fields(body, "moveId", "revision") && Wire.Revision(body.Get("revision"), out var revision)
            && moveId is { Length: > 0 and <= 1024 } && !moveId.Any(char.IsControl)
            ? new(revision, moveId) : null;
    }
}
