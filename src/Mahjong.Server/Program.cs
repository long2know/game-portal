using System.Reflection;
using System.Text.RegularExpressions;
using System.Threading.RateLimiting;
using Mahjong.Server;
using Mahjong.Server.Accounts;
using Mahjong.Server.Board;
using Mahjong.Server.Mail;
using Mahjong.Server.Seated;
using Mahjong.Server.Social;
using Mahjong.Server.Solo;
using Mahjong.Server.Spectating;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

if (SmtpTestCommand.IsRequested(args))
    return await SmtpTestCommand.RunAsync(args);

var builder = WebApplication.CreateBuilder(new WebApplicationOptions
{
    Args = args,
    WebRootPath = Path.Combine(AppContext.BaseDirectory, "wwwroot")
});
ServerOptions options;
AccountOptions accountOptions;
try
{
    options = ServerOptions.Read(builder.Configuration, builder.Environment);
    accountOptions = AccountOptions.Read(builder.Configuration, options.PortalEnabled);
    if (SmtpSender.Read(builder.Configuration, options.PortalEnabled) is { } smtp)
        builder.Services.AddSingleton(smtp);
}
catch (InvalidOperationException ex) when (ex is PortalModeConfigurationException or SmtpConfigurationException)
{
    Console.Error.WriteLine(ex.Message);
    return 1;
}
var portalEnabled = options.PortalEnabled;
using var data = new DataDirectory(options);
builder.Services.AddSingleton(options);
builder.Services.AddSingleton<TimeProvider>(options.TestClockOffset == TimeSpan.Zero
    ? TimeProvider.System : new OffsetClock(options.TestClockOffset));
builder.Services.AddDataProtection()
    .SetApplicationName("mahjong-web")
    .PersistKeysToFileSystem(data.Keys);
builder.Services.AddDbContextFactory<MahjongDb>(db =>
    db.UseSqlite(new SqliteConnectionStringBuilder
    {
        DataSource = data.DatabasePath, ForeignKeys = true, DefaultTimeout = 5
    }.ToString()));
builder.Services.AddSingleton<ProtectedIdentity>();
builder.Services.AddSingleton<AccountIdentity>();
builder.Services.AddSingleton<RoomGame>();
builder.Services.AddSingleton<Rooms>();
builder.Services.AddSingleton<Realtime>();
builder.Services.AddHostedService<RoomClock>();
if (portalEnabled)
{
    builder.Services.AddSingleton(accountOptions);
    builder.Services.AddSingleton<AccountService>();
    builder.Services.AddSingleton<AccountDelivery>();
    builder.Services.AddHostedService(services => services.GetRequiredService<AccountDelivery>());
    var stockfishPath = builder.Configuration["Portal:StockfishPath"];
    builder.Services.AddSingleton(services =>
        new BoardRegistry(stockfishPath, services.GetRequiredService<ILogger<BoardRegistry>>()));
    builder.Services.AddSingleton<BoardTables>();
    builder.Services.AddSingleton<SeatedTables>();
    builder.Services.AddSingleton<SoloTables>();
    builder.Services.AddSingleton<SocialPresence>();
    builder.Services.AddSingleton<SocialService>();
    builder.Services.AddSingleton<WatchLinks>();
}

builder.Logging.AddFilter("Microsoft.AspNetCore.Hosting.Diagnostics", LogLevel.Warning);
builder.Logging.AddFilter("Microsoft.EntityFrameworkCore.Database.Command", LogLevel.Warning);
builder.WebHost.ConfigureKestrel(server => server.Limits.MaxRequestBodySize = ServerOptions.MessageLimit);
if (!options.BehindHttpsProxy)
{
    builder.Services.Configure<ForwardedHeadersOptions>(forwarded =>
    {
        forwarded.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto
            | ForwardedHeaders.XForwardedHost | ForwardedHeaders.XForwardedPrefix;
        forwarded.ForwardLimit = 1;
        if (options.PublicOrigin is { } origin) forwarded.AllowedHosts.Add(origin.IdnHost);
        forwarded.KnownIPNetworks.Clear();
        forwarded.KnownProxies.Clear();
        if (options.TrustedProxies.Length != 0)
        {
            foreach (var address in options.TrustedProxies) forwarded.KnownProxies.Add(address);
        }
        else
        {
            var defaults = new ForwardedHeadersOptions();
            foreach (var network in defaults.KnownIPNetworks) forwarded.KnownIPNetworks.Add(network);
            foreach (var address in defaults.KnownProxies) forwarded.KnownProxies.Add(address);
        }
    });
}
builder.Services.AddRateLimiter(rate =>
{
    rate.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    rate.OnRejected = (context, _) => new ValueTask(HttpApi.Error(429, "busy").ExecuteAsync(context.HttpContext));
    rate.AddPolicy("mutate", context => PerAddress(context, 60));
    rate.AddPolicy("read", context => PerAddress(context, 120));
    if (portalEnabled)
    {
        rate.AddPolicy(AccountApi.SendRate, context => PerAddress(context, 6));
        rate.AddPolicy(AccountApi.VerifyRate, context => PerAddress(context, 30));
        rate.AddPolicy(PortalApi.Read, context => PortalApi.PerGuest(context, 90, 120));
        rate.AddPolicy(PortalApi.Write, context => PortalApi.PerGuest(context, 60, 60));
        rate.AddPolicy(SocialApi.Rate, context => PortalApi.PerGuest(context, 90, 120));
        rate.AddPolicy(WatchApi.ReadRate, context => PerAddress(context, 240));
    }
});

await using var app = builder.Build();
var version = VersionInfo();
var shells = new ClientShells(options, version);
await app.Services.GetRequiredService<Rooms>().InitializeAsync(app.Lifetime.ApplicationStopping);

AppMount.Use(app, options);
app.Use(async (context, next) =>
{
    if (IsApi(context.Request.Path)) context.Response.Headers.CacheControl = "no-store";
    await next(context);
});
var staticFiles = new StaticFileOptions
{
    OnPrepareResponse = file =>
    {
        if (file.Context.Request.Path.StartsWithSegments("/assets")
            && Regex.IsMatch(file.File.Name, @"-[\w-]{8,}\.[^.]+$", RegexOptions.CultureInvariant))
            file.Context.Response.Headers.CacheControl = "public, max-age=31536000, immutable";
        else
            file.Context.Response.Headers.CacheControl = "no-cache";
    }
};
app.UseWhen(context => !IsApi(context.Request.Path), branch => branch.UseStaticFiles(staticFiles));
app.UseRouting();
var accountIdentity = app.Services.GetRequiredService<AccountIdentity>();
app.Use(accountIdentity.InvokeAsync);
app.UseRateLimiter();
app.UseWebSockets(new WebSocketOptions
{
    KeepAliveInterval = TimeSpan.FromSeconds(20),
    KeepAliveTimeout = TimeSpan.FromSeconds(20)
});

HttpApi.Map(app);
if (portalEnabled)
{
    AccountApi.Map(app);
    BoardApi.Map(app);
    PokerRules.Map(app);
    WordsRules.Map(app);
    FarkleRules.Map(app);
    BackgammonRules.Map(app);
    BigTwoRules.Map(app);
    KoiKoiRules.Map(app);
    HarborsRules.Map(app);
    ConquestRules.Map(app);
    PoolRules.Map(app);
    CrapsRules.Map(app);
    SoloApi.Map(app);
    SavesApi.Map(app);
    SocialApi.Map(app);
    WatchApi.Map(app);
}
app.MapGet("/ws", (HttpContext context, Realtime realtime) => realtime.InvokeAsync(context)).RequireRateLimiting("read");
app.MapGet("/health/live", () => Results.Json(new { status = "live" }, Wire.Json));
app.MapGet("/health/ready", async (Rooms rooms, HttpContext context) =>
    await rooms.IsReadyAsync(context.RequestAborted)
        ? Results.Json(new { status = "ready" }, Wire.Json)
        : Results.Json(new { status = "notReady" }, Wire.Json, statusCode: 503));
app.MapGet("/api/version", () => Results.Json(version, Wire.Json));
app.Map("/api/{**path}", () => HttpApi.Error(404, "invalid_request"));
app.Map("/health/{**path}", () => HttpApi.Error(404, "invalid_request"));
app.Map("/ws/{**path}", () => HttpApi.Error(404, "invalid_request"));
app.Map("/assets/{**path}", () => Results.NotFound());
shells.Map(app);
await app.RunAsync();
return 0;

static bool IsApi(PathString path) => path.StartsWithSegments("/api")
    || path.StartsWithSegments("/health") || path.StartsWithSegments("/ws");

static RateLimitPartition<string> PerAddress(HttpContext context, int limit) =>
    RateLimitPartition.GetFixedWindowLimiter(context.Connection.RemoteIpAddress?.ToString() ?? "(local)",
        _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = limit, Window = TimeSpan.FromMinutes(1), AutoReplenishment = true, QueueLimit = 0
        });

static BuildIdentity VersionInfo()
{
    var assembly = Assembly.GetExecutingAssembly();
    var version = assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion.Split('+', 2)
        ?? [assembly.GetName().Version?.ToString(3) ?? "unknown"];
    var sha = version.Length == 2 && Regex.IsMatch(version[1], "^[a-f0-9]{40}$", RegexOptions.CultureInvariant)
        ? version[1] : "unknown";
    return new BuildIdentity(version[0], Wire.Version, sha);
}

internal sealed record BuildIdentity(string AppVersion, int ProtocolVersion, string CommitSha);
