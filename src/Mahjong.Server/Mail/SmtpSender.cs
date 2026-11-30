using System.Diagnostics.CodeAnalysis;
using System.Globalization;
using System.Net;
using System.Net.Sockets;
using MailKit;
using MailKit.Net.Smtp;
using MailKit.Security;
using MimeKit;

namespace Mahjong.Server.Mail;

internal sealed class SmtpConfigurationException(string key)
    : InvalidOperationException($"Missing or invalid SMTP setting: {key}.");

internal enum SmtpSendResult
{
    Accepted, InvalidRecipient, InvalidMessage, TlsFailed, AuthenticationFailed, Rejected, ConnectionFailed, TimedOut, Cancelled
}

internal sealed class SmtpSender
{
    private static readonly TimeSpan SendTimeout = TimeSpan.FromSeconds(15);
    private readonly string _host;
    private readonly int _port;
    private readonly SecureSocketOptions _security;
    private readonly string _username;
    private readonly string _password;
    private readonly string _from;

    private SmtpSender(string host, int port, SecureSocketOptions security, string username, string password, string from)
    {
        _host = host;
        _port = port;
        _security = security;
        _username = username;
        _password = password;
        _from = from;
    }

    public static SmtpSender? Read(IConfiguration config, bool portalEnabled)
    {
        if (!portalEnabled) return null;
        // Even an empty canonical section takes precedence over the complete legacy section.
        var root = config.GetSection("GamePortal").GetChildren()
            .Any(section => section.Key.Equals("Smtp", StringComparison.OrdinalIgnoreCase)) ? "GamePortal" : "Portal";
        var smtp = config.GetSection($"{root}:Smtp");
        if (smtp["Enabled"] is not { } enabledSetting) return null;
        if (HasControls(enabledSetting) || !bool.TryParse(enabledSetting, out var enabled))
            throw Invalid("Enabled");
        if (!enabled) return null;

        var host = smtp["Host"];
        if (host is null || !IsHost(host)) throw Invalid("Host");
        if (smtp["Port"] is not { } portSetting || HasControls(portSetting)
            || !int.TryParse(portSetting, NumberStyles.None, CultureInfo.InvariantCulture, out var port)
            || port is < 1 or > 65535)
            throw Invalid("Port");
        var security = smtp["Security"] switch
        {
            "starttls" => SecureSocketOptions.StartTls,
            "tls" => SecureSocketOptions.SslOnConnect,
            _ => throw Invalid("Security")
        };
        var username = Credential("Username");
        var password = Credential("Password");
        var from = smtp["From"];
        if (!IsMailbox(from)) throw Invalid("From");
        return new SmtpSender(host, port, security, username, password, from);

        SmtpConfigurationException Invalid(string name) => new($"{root}__Smtp__{name}");
        string Credential(string name) => smtp[name] is { } value && !string.IsNullOrWhiteSpace(value) && !HasControls(value)
            ? value : throw Invalid(name);
    }

    public async Task<SmtpSendResult> SendAsync(string? recipient, string subject, string body,
        CancellationToken cancellationToken = default)
    {
        if (!IsMailbox(recipient)) return SmtpSendResult.InvalidRecipient;
        if (string.IsNullOrWhiteSpace(subject) || HasControls(subject)) return SmtpSendResult.InvalidMessage;

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(SendTimeout);
        var token = timeout.Token;
        using var client = new SmtpClient();
        var message = new MimeMessage { Subject = subject, Body = new TextPart("plain") { Text = body } };
        message.From.Add(new MailboxAddress("", _from));
        message.To.Add(new MailboxAddress("", recipient));

        var failure = SmtpSendResult.ConnectionFailed;
        try
        {
            token.ThrowIfCancellationRequested();
            await client.ConnectAsync(_host, _port, _security, token);
            token.ThrowIfCancellationRequested();
            failure = SmtpSendResult.AuthenticationFailed;
            await client.AuthenticateAsync(_username, _password, token);
            token.ThrowIfCancellationRequested();
            failure = SmtpSendResult.Rejected;
            await client.SendAsync(message, token);
        }
        catch (Exception ex) when (ex is OperationCanceledException or TimeoutException or SslHandshakeException
            or SmtpCommandException or NotSupportedException or AuthenticationException or SaslException
            or IOException or SocketException or SmtpProtocolException
            or ServiceNotConnectedException or ServiceNotAuthenticatedException)
        {
            // MailKit may wrap handshake cancellation in SslHandshakeException.
            if (token.IsCancellationRequested || ex is OperationCanceledException or TimeoutException
                or SslHandshakeException { InnerException: OperationCanceledException or TimeoutException })
                return cancellationToken.IsCancellationRequested ? SmtpSendResult.Cancelled : SmtpSendResult.TimedOut;

            return ex switch
            {
                SslHandshakeException => SmtpSendResult.TlsFailed,
                NotSupportedException when failure == SmtpSendResult.ConnectionFailed => SmtpSendResult.TlsFailed,
                ServiceNotAuthenticatedException => SmtpSendResult.AuthenticationFailed,
                SmtpCommandException or NotSupportedException or AuthenticationException or SaslException => failure,
                _ => SmtpSendResult.ConnectionFailed
            };
        }

        // Once DATA is accepted, a transport failure during QUIT does not change that result.
        try { await client.DisconnectAsync(quit: true, token); }
        catch (Exception ex) when (ex is IOException or SocketException or TimeoutException
            or SmtpProtocolException or SmtpCommandException
            || ex is OperationCanceledException && token.IsCancellationRequested)
        {
        }
        return SmtpSendResult.Accepted;
    }

    private static bool IsHost(string value) => value.Contains(':')
        ? value.All(c => char.IsAsciiHexDigit(c) || c is ':' or '.') && IPAddress.TryParse(value, out _)
        : IsDnsName(value.EndsWith('.') ? value[..^1] : value);

    private static bool IsDnsName(string value) => value.Length is > 0 and <= 253 && value.Split('.').All(label =>
        label.Length is > 0 and <= 63 && char.IsAsciiLetterOrDigit(label[0]) && char.IsAsciiLetterOrDigit(label[^1])
        && label.All(c => char.IsAsciiLetterOrDigit(c) || c == '-'));

    internal static bool IsMailbox([NotNullWhen(true)] string? value)
    {
        if (value is not { Length: > 0 and <= 254 }) return false;
        var at = value.IndexOf('@');
        if (at is < 1 or > 64 || !IsDnsName(value[(at + 1)..])) return false;

        const string punctuation = "!#$%&'*+-/=?^_`{|}~";
        return value[..at].Split('.').All(atom => atom.Length != 0
            && atom.All(c => char.IsAsciiLetterOrDigit(c) || punctuation.Contains(c)));
    }

    private static bool HasControls(string value) => value.Any(c => char.IsControl(c) || c is '\u2028' or '\u2029');
}
