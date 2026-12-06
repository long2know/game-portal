using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Http.Extensions;

namespace Mahjong.Server;

internal sealed class ClientShells(ServerOptions options, BuildIdentity build)
{
    private const string ShareImageMarker = "__JADE_COURT_SHARE_IMAGE_URL__";
    private static readonly string[] ShellMethods = [HttpMethods.Get, HttpMethods.Head];
    private readonly string? _mahjong = Read("index.html", options.BaseHref, options.PortalEnabled);
    private readonly string? _portal = options.PortalEnabled ? Read("portal.html", options.BaseHref, build: build) : null;

    public void Map(WebApplication app)
    {
        if (options.PortalEnabled)
        {
            app.MapFallback(PortalRoute).WithMetadata(new HttpMethodMetadata(ShellMethods));
            return;
        }

        app.MapMethods("/index.html", ShellMethods, ClientShell);
        app.MapFallback(ClientShell).WithMetadata(new HttpMethodMetadata(ShellMethods));
    }

    private IResult ClientShell(HttpContext context) => Send(context, _mahjong);

    private IResult PortalRoute(HttpContext context)
    {
        var path = context.Request.Path.Value;
        return path switch
        {
            "/" or "" or null or "/chess/" or "/go/" or "/reversi/" or "/checkers/" or "/chinese-checkers/"
                or "/holdem/" or "/solitaire/" or "/sudoku/" or "/word-tiles/" or "/farkle/" or "/backgammon/" or "/lantern-run/" or "/seal-dash/"
                or "/xiangqi/" or "/gomoku/" or "/mahjong-solitaire/" or "/big-two/" or "/daily-court/"
                or "/koi-koi/" or "/nonograms/" or "/jade-harbors/" or "/minesweeper/" or "/conquest/"
                or "/pool/" or "/craps/"
                or "/watch/" or "/stats/" or "/leaderboards/" or "/rules/" =>
                PortalShell(context),
            "/mahjong" or "/chess" or "/go" or "/reversi" or "/checkers" or "/chinese-checkers"
                or "/holdem" or "/solitaire" or "/sudoku" or "/word-tiles" or "/farkle" or "/backgammon" or "/lantern-run" or "/seal-dash"
                or "/xiangqi" or "/gomoku" or "/mahjong-solitaire" or "/big-two" or "/daily-court"
                or "/koi-koi" or "/nonograms" or "/jade-harbors" or "/minesweeper" or "/conquest"
                or "/pool" or "/craps"
                or "/watch" or "/stats" or "/leaderboards" or "/rules" =>
                // A Location with no fragment lets the browser retain the current fragment.
                Results.Redirect(options.BaseHref + path[1..] + "/" + context.Request.QueryString.ToUriComponent(),
                    permanent: true, preserveMethod: true),
            _ when path.StartsWith("/mahjong/", StringComparison.Ordinal) => ClientShell(context),
            _ => Results.NotFound()
        };
    }

    private IResult PortalShell(HttpContext context)
    {
        if (_portal is null) return Results.NotFound();
        var request = context.Request;
        var scheme = options.BehindHttpsProxy ? "https" : request.Scheme;
        var origin = options.PublicOrigin;
        if (origin is null && !ServerOptions.TryOrigin(UriHelper.BuildAbsolute(scheme, request.Host), out origin))
            return HttpApi.Error(400, "invalid_request");

        var imageUrl = origin.GetLeftPart(UriPartial.Authority) + options.BaseHref + "assets/share-card.png";
        return Send(context, _portal.Replace(ShareImageMarker, HtmlEncoder.Default.Encode(imageUrl), StringComparison.Ordinal));
    }

    private static IResult Send(HttpContext context, string? shell)
    {
        if (shell is null) return Results.NotFound();
        context.Response.Headers.CacheControl = "no-cache";
        return Results.Content(shell, "text/html; charset=utf-8");
    }

    private static string? Read(string fileName, string baseHref, bool portalMahjong = false, BuildIdentity? build = null)
    {
        var path = Path.Combine(AppContext.BaseDirectory, fileName);
        if (!File.Exists(path)) return null;
        var html = File.ReadAllText(path);
        const string marker = "data-base=\"/\"";
        if (!html.Contains(marker, StringComparison.Ordinal))
            throw new InvalidOperationException($"The built client {fileName} is missing its data-base marker.");
        // Vite's entry URLs must resolve from the mount even on a nested SPA URL.
        var mount = $"data-base=\"{baseHref}\"" + (portalMahjong ? " data-portal-mahjong" : "");
        if (build is not null)
        {
            if (!html.Contains(ShareImageMarker, StringComparison.Ordinal))
                throw new InvalidOperationException($"The built client {fileName} is missing its og:image URL marker.");
            mount += $" data-version=\"{HtmlEncoder.Default.Encode(build.AppVersion)}\""
                + $" data-revision=\"{HtmlEncoder.Default.Encode(build.CommitSha)}\"";
        }
        return html.Replace("\"./assets/", $"\"{baseHref}assets/", StringComparison.Ordinal)
            .Replace(marker, mount, StringComparison.Ordinal);
    }
}
