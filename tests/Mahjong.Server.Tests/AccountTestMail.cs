using System.Net.Security;
using System.Net.Sockets;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.RegularExpressions;
using MimeKit;

namespace Mahjong.Server.Tests;

internal sealed class AccountTestMail : IAsyncDisposable
{
    private const string Smtp = "GamePortal__Smtp__";
    private readonly TcpListener _listener = PortalSmtpTests.Listen();
    private readonly PortalSmtpTests.LoopbackCrl _revocations = new();
    private readonly X509Certificate2 _leaf;

    private AccountTestMail(Kestrel server)
    {
        var (root, leaf) = PortalSmtpTests.TestCertificates(_revocations);
        using var ca = root;
        _leaf = leaf;
        var sandbox = Directory.CreateDirectory(server.DataDirectory);
        var rootFile = Path.Combine(sandbox.FullName, "mail-test-ca.pem");
        File.WriteAllText(rootFile, ca.ExportCertificatePem());
        foreach (var (key, value) in PortalSmtpTests.Settings(PortalSmtpTests.Port(_listener)))
            server.WithSetting(key, value);
        server.WithSetting(Smtp + "Security", "tls")
            .WithSetting("SSL_CERT_FILE", rootFile)
            .WithSetting("SSL_CERT_DIR", sandbox.CreateSubdirectory("mail-test-trust").FullName)
            .WithSetting("HOME", sandbox.FullName)
            .WithSetting("XDG_CACHE_HOME", sandbox.FullName)
            .WithSetting("TMPDIR", sandbox.FullName)
            .WithSetting("GamePortal__Accounts__Enabled", "true")
            .WithSetting("Mahjong__AllowHttpLoopbackOrigin", "true");
    }

    public static Kestrel Configure(Kestrel server)
    {
        Assert.Null(server.AccountMail);
        server.AccountMail = new AccountTestMail(server);
        return server;
    }

    public static Task<string> TakeAsync(Kestrel server, string email) => server.AccountMail!.ReceiveAsync(email);

    private async Task<string> ReceiveAsync(string email)
    {
        Assert.EndsWith("@example.test", email, StringComparison.Ordinal);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        using var socket = await _listener.AcceptTcpClientAsync(timeout.Token);
        using var secure = new SslStream(socket.GetStream());
        await secure.AuthenticateAsServerAsync(new SslServerAuthenticationOptions { ServerCertificate = _leaf }, timeout.Token);
        using var peer = new PortalSmtpTests.Peer(secure, timeout.Token);
        await peer.Reply("220 loopback SMTP");
        Assert.StartsWith("EHLO ", await peer.Read());
        await peer.Reply("250-loopback");
        await peer.Reply("250 AUTH PLAIN");
        var auth = Convert.ToBase64String(Encoding.UTF8.GetBytes($"\0{PortalSmtpTests.Sender}\0{PortalSmtpTests.Token}"));
        Assert.Equal($"AUTH PLAIN {auth}", await peer.Read());
        await peer.Reply("235 Authenticated");
        Assert.Equal($"MAIL FROM:<{PortalSmtpTests.Sender}>", await peer.Read());
        await peer.Reply("250 Sender OK");
        Assert.Equal($"RCPT TO:<{email}>", await peer.Read());
        await peer.Reply("250 Recipient OK");
        Assert.Equal("DATA", await peer.Read());
        await peer.Reply("354 End with a period");
        var mime = new StringBuilder();
        while (await peer.Read() is { } line && line != ".") mime.Append(line).Append("\r\n");
        await peer.Reply("250 Accepted");
        Assert.Equal("QUIT", await peer.Read());
        await peer.Reply("221 Goodbye");

        using var data = new MemoryStream(Encoding.UTF8.GetBytes(mime.ToString()));
        using var message = MimeMessage.Load(data);
        Assert.Equal(email, Assert.IsType<MailboxAddress>(Assert.Single(message.To)).Address);
        Assert.Equal("Your Jade Court sign-in code", message.Subject);
        var body = Assert.IsType<TextPart>(message.Body);
        Assert.True(body.IsPlain);
        var code = Regex.Match(body.Text, @"\AYour Jade Court sign-in code is ([0-9]{6})\.\r?\n");
        Assert.True(code.Success, "Expected a new six-digit code in the SMTP message.");
        return code.Groups[1].Value;
    }

    public async ValueTask DisposeAsync()
    {
        _listener.Dispose();
        _leaf.Dispose();
        await _revocations.DisposeAsync();
    }

    public sealed class LinuxFactAttribute : FactAttribute
    {
        public LinuxFactAttribute()
        {
            if (!OperatingSystem.IsLinux()) Skip = "The child process uses Linux's process-local OpenSSL trust settings.";
        }
    }
}
