using System.Diagnostics;
using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using Mahjong.Server.Accounts;
using Mahjong.Server.Mail;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using MimeKit;

namespace Mahjong.Server.Tests;

public sealed class PortalSmtpTests
{
    internal const string Sender = "sender@example.test";
    private const string Recipient = "recipient@example.test";
    internal const string Token = "fixture-only $token";
    private const string Prefix = "GamePortal__Smtp__";
    private const string LegacyPrefix = "Portal__Smtp__";
    private const string PortalMode = "GamePortal__Enabled";
    private const string LegacyPortalMode = "Portal__Enabled";
    private const string Disabled = "SMTP is disabled. Enable GamePortal__Enabled and GamePortal__Smtp__Enabled.";
    private const string Accepted = "SMTP server accepted the Jade Court test message.";

    [Theory]
    [InlineData("Enabled", "maybe")]
    [InlineData("Host", "https://sender:token@relay.example.test")]
    [InlineData("Host", "127.0.0.1:587")]
    [InlineData("Host", "[::1]:587")]
    [InlineData("Host", "relay.example.test\n")]
    [InlineData("Port", "0")]
    [InlineData("Port", "65536")]
    [InlineData("Port", "587\0")]
    [InlineData("Security", "auto")]
    [InlineData("Security", "none")]
    [InlineData("Username", null)]
    [InlineData("Username", "sender\tname")]
    [InlineData("Password", null)]
    [InlineData("Password", " ")]
    [InlineData("Password", "fixture-only\r\n")]
    [InlineData("From", null)]
    [InlineData("From", "Name <sender@example.test>")]
    [InlineData("From", "sender@example.test,other@example.test")]
    [InlineData("From", "sender@example.test\r\nBcc: other@example.test")]
    public void InvalidConfigurationReportsOnlyTheSettingKey(string key, string? value)
    {
        using var config = Configuration();
        config[$"GamePortal:Smtp:{key}"] = value;
        var exception = Assert.Throws<SmtpConfigurationException>(() => SmtpSender.Read(config, portalEnabled: true));
        Assert.Equal($"Missing or invalid SMTP setting: {Prefix}{key}.", exception.Message);
        Assert.Null(exception.InnerException);
    }

    [Fact]
    public void EmptyCanonicalSectionSuppressesLegacyConfiguration()
    {
        using var config = Configuration(prefix: LegacyPrefix);
        config["GamePortal:Smtp"] = null;
        Assert.Null(SmtpSender.Read(config, portalEnabled: true));
    }

    [Theory]
    [InlineData(Prefix, true, "true", "/game-portal")]
    [InlineData(LegacyPrefix, true, "true", "/portal")]
    [InlineData(Prefix, true, "false", "/portal")]
    [InlineData(Prefix, false, "true", "/mahjong")]
    public async Task NormalHostAndGuestRequestsNeverOpenSmtp(string prefix, bool portal, string enabled, string mount)
    {
        using var relay = Listen();
        await using var server = new Kestrel()
            .WithSetting(prefix == LegacyPrefix ? LegacyPortalMode : PortalMode, portal ? "true" : "false")
            .WithSetting("BASE_URL", mount);
        if (!portal) server.WithSetting(LegacyPortalMode, "true");
        foreach (var (key, value) in Settings(Port(relay), prefix)) server.WithSetting(key, value);
        server.WithSetting(prefix + "Enabled", enabled);
        if (!portal || enabled == "false") server.WithSetting(prefix + "Security", "invalid but ignored");
        await server.StartAsync();
        var guest = new User(server, mount);
        using var health = await guest.Request(HttpMethod.Get, "/health/ready");
        Assert.Equal(HttpStatusCode.OK, health.StatusCode);
        await guest.Guest();
        using var noEndpoint = await guest.Request(HttpMethod.Post, "/api/smtp", new { });
        Assert.Equal(HttpStatusCode.NotFound, noEndpoint.StatusCode);
        Assert.False(relay.Pending());
    }

    [Theory]
    [InlineData(Prefix)]
    [InlineData(LegacyPrefix)]
    public async Task InvalidEnabledStartupReportsSelectedNamespaceBeforeCreatingData(string prefix)
    {
        using var relay = Listen();
        await using var server = new Kestrel().WithSetting(PortalMode, "true");
        if (prefix == Prefix)
            foreach (var (key, value) in Settings(Port(relay), LegacyPrefix)) server.WithSetting(key, value);
        foreach (var (key, value) in Settings(Port(relay), prefix))
            if (key != prefix + "Password") server.WithSetting(key, value);
        var error = await Assert.ThrowsAsync<InvalidOperationException>(server.StartAsync);
        Assert.Contains($"Missing or invalid SMTP setting: {prefix}Password.", error.Message);
        Assert.DoesNotContain(Sender, error.Message);
        Assert.DoesNotContain(Token, error.Message);
        Assert.False(Directory.Exists(server.DataDirectory));
        Assert.False(relay.Pending());
    }

    [Theory]
    [InlineData("--smtp-test=recipient@example.test")]
    [InlineData("--SMTP-TEST")]
    [InlineData("--smtp-tes")]
    [InlineData("/smtp-test")]
    [InlineData("--smtp-test", "recipient@example.test")]
    [InlineData("--urls", "http://127.0.0.1:0", "--smtp-test")]
    public async Task MalformedCommandCannotFallThroughToWebHost(params string[] args)
    {
        using var relay = Listen();
        var result = await Run(Port(relay), args, useValidWebSettings: true);
        Assert.Equal(2, result.Code);
        Assert.Contains("Use --smtp-test by itself", result.Error);
        Assert.False(relay.Pending());
    }

    [Theory]
    [InlineData(Prefix + "Enabled", null, Disabled)]
    [InlineData(Prefix + "Enabled", "false", Disabled)]
    [InlineData(Prefix + "Enabled", "", "Missing or invalid SMTP setting: " + Prefix + "Enabled.")]
    [InlineData(PortalMode, "false", Disabled)]
    [InlineData(PortalMode, "", PortalMode + " must be true or false.")]
    [InlineData(PortalMode, "invalid-fixture-mode", PortalMode + " must be true or false.")]
    [InlineData(Prefix + "Password", null, "Missing or invalid SMTP setting: " + Prefix + "Password.")]
    [InlineData(Prefix + "Password", "", "Missing or invalid SMTP setting: " + Prefix + "Password.")]
    public async Task DisabledOrIncompleteCanonicalCommandNeverFallsBackToLegacy(string key, string? value, string error)
    {
        using var relay = Listen();
        var overrides = Settings(Port(relay), LegacyPrefix).ToDictionary(setting => setting.Key, setting => (string?)setting.Value);
        overrides[LegacyPortalMode] = "true";
        overrides[key] = value;
        var result = await Run(Port(relay), ["--smtp-test"], overrides: overrides);
        Assert.Equal(2, result.Code);
        Assert.Equal(error, result.Error.TrimEnd());
        Assert.False(relay.Pending());
    }

    [Theory]
    [InlineData(null)]
    [InlineData("Name <recipient@example.test>")]
    [InlineData("recipient@example.test,second@example.test")]
    public async Task CommandRejectsInvalidOrMissingRecipientBeforeNetwork(string? input)
    {
        using var relay = Listen();
        var result = await Run(Port(relay), ["--smtp-test"], input);
        Assert.Equal(2, result.Code);
        Assert.Contains("Enter exactly one bare email address", result.Error);
        Assert.False(relay.Pending());
    }

    [Fact]
    public async Task StartTlsIsRequiredEvenIfPlaintextAuthIsOffered()
    {
        using var relay = Listen();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var invocation = Run(Port(relay), ["--smtp-test"], Recipient);
        using var socket = await relay.AcceptTcpClientAsync(timeout.Token);
        using var peer = new Peer(socket.GetStream(), timeout.Token);
        await peer.Reply("220 loopback SMTP");
        Assert.StartsWith("EHLO ", await peer.Read());
        await peer.Reply("250-loopback");
        await peer.Reply("250 AUTH PLAIN");
        Assert.Null(await peer.Read());
        var result = await invocation;
        Assert.Equal(1, result.Code);
        Assert.Contains("TLS negotiation or certificate validation failed", result.Error);
    }

    [LinuxTheory]
    [InlineData(Prefix, "starttls", "accepted")]
    [InlineData(LegacyPrefix, "starttls", "accepted")]
    [InlineData(Prefix, "tls", "accepted")]
    [InlineData(Prefix, "starttls", "untrusted")]
    [InlineData(Prefix, "starttls", "wrong-host")]
    [InlineData(Prefix, "starttls", "auth-refused")]
    [InlineData(Prefix, "starttls", "sender-refused")]
    public async Task OperatorCommandUsesAuthenticatedTlsAndReportsOnlySanitizedResults(string prefix, string security, string response)
    {
        using var relay = Listen();
        await using var revocations = new LoopbackCrl();
        var (root, serverCertificate) = TestCertificates(revocations, response == "wrong-host");
        using var ca = root;
        using var leaf = serverCertificate;
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));

        var overrides = new Dictionary<string, string?> { [prefix + "Security"] = security };
        if (prefix == LegacyPrefix)
        {
            overrides[PortalMode] = null;
            overrides[LegacyPortalMode] = "true";
        }
        var invocation = Run(Port(relay), ["--smtp-test"], Recipient + "\nignored@example.test",
            overrides, response == "untrusted" ? null : ca, smtpPrefix: prefix);
        using var socket = await relay.AcceptTcpClientAsync(timeout.Token);
        using var tls = new SslStream(socket.GetStream(), leaveInnerStreamOpen: true);
        if (security == "starttls")
        {
            using var plain = new Peer(socket.GetStream(), timeout.Token);
            await plain.Reply("220 loopback SMTP");
            Assert.StartsWith("EHLO ", await plain.Read());
            await plain.Reply("250-loopback");
            await plain.Reply("250-STARTTLS");
            await plain.Reply("250 AUTH PLAIN");
            Assert.Equal("STARTTLS", await plain.Read());
            await plain.Reply("220 Begin TLS");
        }

        var handshake = new SslServerAuthenticationOptions { ServerCertificate = leaf };
        if (response is "untrusted" or "wrong-host")
        {
            try
            {
                await tls.AuthenticateAsServerAsync(handshake, timeout.Token);
                Assert.Equal(0, await tls.ReadAsync(new byte[1], timeout.Token));
            }
            catch (Exception ex) when (ex is AuthenticationException or IOException) { }
            var failure = await invocation;
            Assert.Equal(1, failure.Code);
            Assert.Contains("TLS negotiation or certificate validation failed", failure.Error);
            return;
        }

        await tls.AuthenticateAsServerAsync(handshake, timeout.Token);
        using var secure = new Peer(tls, timeout.Token);
        if (security == "tls") await secure.Reply("220 loopback SMTP");
        var hello = await secure.Read();
        if (hello is null) Assert.Fail($"TLS peer closed before EHLO: {(await invocation).Error}");
        Assert.StartsWith("EHLO ", hello);
        await secure.Reply("250-loopback");
        await secure.Reply("250 AUTH PLAIN");
        var auth = Convert.ToBase64String(Encoding.UTF8.GetBytes($"\0{Sender}\0{Token}"));
        Assert.Equal($"AUTH PLAIN {auth}", await secure.Read());
        if (response == "auth-refused")
        {
            await secure.Reply($"535 5.7.8 {Sender} {Token}");
            Assert.Null(await secure.Read());
            var failure = await invocation;
            Assert.Contains("SMTP authentication failed", failure.Error);
            Assert.Equal(1, failure.Code);
            return;
        }

        await secure.Reply("235 Authenticated");
        Assert.Equal($"MAIL FROM:<{Sender}>", await secure.Read());
        if (response == "sender-refused")
        {
            await secure.Reply($"550 5.7.1 {Sender} {Token}");
            var next = await secure.Read();
            if (next == "RSET")
            {
                await secure.Reply("250 Reset");
                next = await secure.Read();
            }
            Assert.Null(next);
            var failure = await invocation;
            Assert.Contains("SMTP server rejected the sender", failure.Error);
            Assert.Equal(1, failure.Code);
            return;
        }

        await secure.Reply("250 Sender OK");
        Assert.Equal($"RCPT TO:<{Recipient}>", await secure.Read());
        await secure.Reply("250 Recipient OK");
        Assert.Equal("DATA", await secure.Read());
        await secure.Reply("354 End with a period");
        var content = new StringBuilder();
        while (await secure.Read() is { } line && line != ".") content.Append(line).Append("\r\n");
        await secure.Reply($"250 2.0.0 queued for {Recipient}");
        Assert.Equal("QUIT", await secure.Read());
        await secure.Reply("221 Goodbye");
        Assert.Null(await secure.Read());

        var result = await invocation;
        Assert.Equal(0, result.Code);
        Assert.Equal(Accepted, result.Output.Trim());
        Assert.False(relay.Pending());
        using var data = new MemoryStream(Encoding.UTF8.GetBytes(content.ToString()));
        var message = MimeMessage.Load(data);
        Assert.Equal(Sender, Assert.IsType<MailboxAddress>(Assert.Single(message.From)).Address);
        Assert.Equal(Recipient, Assert.IsType<MailboxAddress>(Assert.Single(message.To)).Address);
        Assert.Empty(message.Cc);
        Assert.Empty(message.Bcc);
        Assert.Equal("Jade Court SMTP test", message.Subject);
        var body = Assert.IsType<TextPart>(message.Body);
        Assert.True(body.IsPlain);
        Assert.Equal("This is a Jade Court SMTP test, not a real sign-in email.", body.Text.TrimEnd('\r', '\n'));
    }

    [Fact]
    public async Task ConnectionRefusalIsReportedWithoutNetworkDetails()
    {
        using var unlistened = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
        unlistened.Bind(new IPEndPoint(IPAddress.Loopback, 0));
        var result = await Run(((IPEndPoint)unlistened.LocalEndPoint!).Port, ["--smtp-test"], Recipient);
        Assert.Equal(1, result.Code);
        Assert.Contains("SMTP connection or protocol failed", result.Error);
        Assert.DoesNotContain("127.0.0.1", result.Error);
    }

    [Fact]
    public async Task OverallDeadlineIncludesWaitingForSmtpGreeting()
    {
        using var relay = Listen();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var invocation = Run(Port(relay), ["--smtp-test"], Recipient);
        using var socket = await relay.AcceptTcpClientAsync(timeout.Token);
        var result = await invocation;
        Assert.Equal(1, result.Code);
        Assert.Contains("SMTP test timed out; message acceptance was not confirmed.", result.Error);
    }

    [Fact]
    public async Task ReusableSenderHonorsCallerCancellationWhileConnected()
    {
        using var relay = Listen();
        using var config = Configuration(Port(relay));
        config["GamePortal:Smtp:Security"] = "tls";
        var sender = SmtpSender.Read(config, portalEnabled: true)!;
        using var cancel = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var send = sender.SendAsync(Recipient, "Fixture subject", "Fixture body", cancel.Token);
        using var socket = await relay.AcceptTcpClientAsync(cancel.Token);
        Assert.Equal(1, await socket.GetStream().ReadAsync(new byte[1], cancel.Token));
        await cancel.CancelAsync();
        Assert.Equal(SmtpSendResult.Cancelled, await send.WaitAsync(TimeSpan.FromSeconds(5)));
    }

    [Fact]
    public async Task DeliveryWorkerSurfacesUnexpectedFaultWhileTheOtherWorkerWaits()
    {
        using var unlistened = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
        unlistened.Bind(new IPEndPoint(IPAddress.Loopback, 0));
        using var config = Configuration(((IPEndPoint)unlistened.LocalEndPoint!).Port);
        using var delivery = new AccountDelivery(new FailingDeliveryLogger(), SmtpSender.Read(config, portalEnabled: true));
        await delivery.StartAsync(CancellationToken.None);
        Assert.True(delivery.TryReserve());
        var code = RandomNumberGenerator.GetInt32(1_000_000).ToString("D6", System.Globalization.CultureInfo.InvariantCulture);
        Assert.True(delivery.Enqueue(Recipient, code));

        var failure = await Assert.ThrowsAsync<InvalidOperationException>(
            () => delivery.ExecuteTask!.WaitAsync(TimeSpan.FromSeconds(5)));
        Assert.Equal("Account code delivery failed (ConnectionFailed).", failure.Message);
    }

    private sealed class FailingDeliveryLogger : ILogger<AccountDelivery>
    {
        private int _logged;
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
            Func<TState, Exception?, string> formatter)
        {
            if (Interlocked.Increment(ref _logged) == 1)
                throw new InvalidOperationException(formatter(state, exception));
        }
    }

    internal static (X509Certificate2 Root, X509Certificate2 Leaf) TestCertificates(LoopbackCrl revocations,
        bool wrongHost = false)
    {
        using var caKey = ECDsa.Create();
        var caRequest = new CertificateRequest("CN=Local SMTP test root", caKey, HashAlgorithmName.SHA256);
        caRequest.CertificateExtensions.Add(new X509BasicConstraintsExtension(true, false, 0, true));
        caRequest.CertificateExtensions.Add(new X509KeyUsageExtension(X509KeyUsageFlags.KeyCertSign | X509KeyUsageFlags.CrlSign, true));
        caRequest.CertificateExtensions.Add(new X509SubjectKeyIdentifierExtension(caRequest.PublicKey, false));
        var now = DateTimeOffset.UtcNow;
        var ca = caRequest.CreateSelfSigned(now.AddDays(-1), now.AddDays(1));
        revocations.Serve(new CertificateRevocationListBuilder().Build(ca, 1, now.AddHours(1),
            HashAlgorithmName.SHA256, thisUpdate: now.AddHours(-1)));
        using var serverKey = ECDsa.Create();
        var request = new CertificateRequest("CN=Local SMTP test relay", serverKey, HashAlgorithmName.SHA256);
        var san = new SubjectAlternativeNameBuilder();
        san.AddIpAddress(wrongHost ? IPAddress.IPv6Loopback : IPAddress.Loopback);
        request.CertificateExtensions.Add(san.Build());
        request.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension(new OidCollection { new("1.3.6.1.5.5.7.3.1") }, true));
        request.CertificateExtensions.Add(CertificateRevocationListBuilder.BuildCrlDistributionPointExtension([revocations.Url]));
        using var publicLeaf = request.Create(ca, now.AddHours(-1), now.AddHours(1), [1]);
        return (ca, publicLeaf.CopyWithPrivateKey(serverKey));
    }

    internal static TcpListener Listen()
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        return listener;
    }

    internal static int Port(TcpListener listener) => ((IPEndPoint)listener.LocalEndpoint).Port;

    internal static Dictionary<string, string> Settings(int port, string prefix = Prefix) => new()
    {
        [prefix + "Enabled"] = "true",
        [prefix + "Host"] = "127.0.0.1",
        [prefix + "Port"] = port.ToString(System.Globalization.CultureInfo.InvariantCulture),
        [prefix + "Security"] = "starttls",
        [prefix + "Username"] = Sender,
        [prefix + "Password"] = Token,
        [prefix + "From"] = Sender
    };

    private static ConfigurationManager Configuration(int port = 587, string prefix = Prefix)
    {
        var config = new ConfigurationManager();
        config.AddInMemoryCollection(Settings(port, prefix).Select(pair =>
            new KeyValuePair<string, string?>(pair.Key.Replace("__", ":"), pair.Value)));
        return config;
    }

    private static async Task<(int Code, string Output, string Error)> Run(int port, string[] args, string? input = null,
        Dictionary<string, string?>? overrides = null, X509Certificate2? trust = null, bool useValidWebSettings = false,
        string smtpPrefix = Prefix)
    {
        var sandbox = Directory.CreateDirectory(Path.Combine(AppContext.BaseDirectory, "server-test-data", Guid.NewGuid().ToString("N")));
        var data = Path.Combine(sandbox.FullName, "data");
        try
        {
            var start = new ProcessStartInfo(Environment.GetEnvironmentVariable("DOTNET_HOST_PATH") ?? "dotnet")
            {
                WorkingDirectory = sandbox.FullName, UseShellExecute = false, RedirectStandardInput = true,
                RedirectStandardOutput = true, RedirectStandardError = true
            };
            start.ArgumentList.Add(Path.Combine(AppContext.BaseDirectory, "Mahjong.Server.dll"));
            foreach (var arg in args) start.ArgumentList.Add(arg);
            start.Environment.Clear();
            foreach (var key in new[] { "PATH", "SystemRoot" })
                if (Environment.GetEnvironmentVariable(key) is { } value) start.Environment[key] = value;
            start.Environment["HOME"] = sandbox.FullName;
            start.Environment["TMPDIR"] = sandbox.FullName;
            start.Environment[PortalMode] = "true";
            start.Environment["GamePortal__DataDirectory"] = data;
            start.Environment["ASPNETCORE_URLS"] = "http://127.0.0.1:0";
            start.Environment["BASE_URL"] = useValidWebSettings ? "/portal" : "invalid if the HTTP host starts";
            start.Environment["SSL_CERT_DIR"] = sandbox.CreateSubdirectory("empty-trust").FullName;
            var caFile = Path.Combine(sandbox.FullName, "root.pem");
            start.Environment["SSL_CERT_FILE"] = caFile;
            if (trust is not null) await File.WriteAllTextAsync(caFile, trust.ExportCertificatePem());
            foreach (var (key, value) in Settings(port, smtpPrefix)) start.Environment[key] = value;
            foreach (var (key, value) in overrides ?? [])
                if (value is null) start.Environment.Remove(key);
                else start.Environment[key] = value;

            using var child = Process.Start(start)!;
            try
            {
                var output = child.StandardOutput.ReadToEndAsync();
                var error = child.StandardError.ReadToEndAsync();
                if (input is not null) await child.StandardInput.WriteLineAsync(input);
                child.StandardInput.Close();
                await child.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(25));
                var (stdout, stderr) = (await output, await error);
                Assert.False(Directory.Exists(data), "The operator command must not create SQLite or key-ring files.");
                Assert.DoesNotContain("Now listening", stdout + stderr);
                foreach (var sensitive in new[] { Sender, Recipient, Token, "queued for", "not a real sign-in email" })
                    Assert.DoesNotContain(sensitive, stdout + stderr);
                return (child.ExitCode, stdout, stderr);
            }
            finally
            {
                if (!child.HasExited)
                {
                    child.Kill(entireProcessTree: true);
                    await child.WaitForExitAsync();
                }
            }
        }
        finally { sandbox.Delete(recursive: true); }
    }

    internal sealed class Peer(Stream stream, CancellationToken token) : IDisposable
    {
        private readonly StreamReader _reader = new(stream, Encoding.ASCII, leaveOpen: true);
        private readonly StreamWriter _writer = new(stream, Encoding.ASCII, leaveOpen: true) { NewLine = "\r\n" };

        public ValueTask<string?> Read() => _reader.ReadLineAsync(token);

        public async Task Reply(string line)
        {
            await _writer.WriteLineAsync(line.AsMemory(), token);
            await _writer.FlushAsync(token);
        }

        public void Dispose()
        {
            _reader.Dispose();
            _writer.Dispose();
        }
    }

    private sealed class LinuxTheoryAttribute : TheoryAttribute
    {
        public LinuxTheoryAttribute()
        {
            if (!OperatingSystem.IsLinux()) Skip = "The child process uses Linux's process-local OpenSSL trust settings.";
        }
    }

    internal sealed class LoopbackCrl : IAsyncDisposable
    {
        private readonly TcpListener _listener = Listen();
        private readonly CancellationTokenSource _stop = new();
        private Task? _response;

        public string Url => $"http://127.0.0.1:{Port(_listener)}/ca.crl";

        public void Serve(byte[] crl) => _response = Respond(crl, _stop.Token);

        private async Task Respond(byte[] crl, CancellationToken token)
        {
            while (!token.IsCancellationRequested)
            {
                using var socket = await _listener.AcceptTcpClientAsync(token);
                using var stream = socket.GetStream();
                using var peer = new Peer(stream, token);
                Assert.StartsWith("GET /ca.crl ", await peer.Read());
                while (await peer.Read() is { Length: > 0 }) { }
                await peer.Reply("HTTP/1.1 200 OK");
                await peer.Reply("Content-Type: application/pkix-crl");
                await peer.Reply($"Content-Length: {crl.Length}");
                await peer.Reply("Connection: close");
                await peer.Reply("");
                await stream.WriteAsync(crl, token);
            }
        }

        public async ValueTask DisposeAsync()
        {
            await _stop.CancelAsync();
            try
            {
                if (_response is not null) await _response;
            }
            catch (OperationCanceledException) when (_stop.IsCancellationRequested) { }
            finally
            {
                _listener.Dispose();
                _stop.Dispose();
            }
        }
    }
}
