namespace Mahjong.Server.Mail;

internal static class SmtpTestCommand
{
    private const string Command = "--smtp-test";

    public static bool IsRequested(string[] args) => args.Any(arg =>
    {
        var candidate = arg.TrimStart();
        return candidate.StartsWith("--smtp", StringComparison.OrdinalIgnoreCase)
            || candidate.TrimStart('-', '/').StartsWith("smtp-test", StringComparison.OrdinalIgnoreCase);
    });

    public static async Task<int> RunAsync(string[] args)
    {
        if (args.Length != 1 || args[0] != Command)
            return Error("Use --smtp-test by itself, with one recipient on standard input.", 2);

        using var config = new ConfigurationManager();
        config.AddEnvironmentVariables();
        SmtpSender? sender;
        try
        {
            if (!bool.TryParse(config["Portal:Enabled"] ?? "false", out var portalEnabled))
                throw new SmtpConfigurationException("Portal__Enabled");
            sender = SmtpSender.Read(config, portalEnabled);
        }
        catch (SmtpConfigurationException ex)
        {
            return Error(ex.Message, 2);
        }
        if (sender is null)
            return Error("SMTP is disabled. Enable Portal__Enabled and GamePortal__Smtp__Enabled.", 2);

        Console.Error.WriteLine("Enter one recipient address:");
        string? recipient;
        try
        {
            recipient = await Console.In.ReadLineAsync();
        }
        catch (IOException)
        {
            return Error("Could not read the recipient from standard input.");
        }

        var result = await sender.SendAsync(recipient, "Jade Court SMTP test",
            "This is a Jade Court SMTP test, not a real sign-in email.");
        switch (result)
        {
            case SmtpSendResult.Accepted:
                Console.WriteLine("SMTP server accepted the Jade Court test message.");
                return 0;
            case SmtpSendResult.InvalidRecipient:
                return Error("Enter exactly one bare email address on standard input.", 2);
            case SmtpSendResult.TlsFailed:
                return Error("SMTP TLS negotiation or certificate validation failed.");
            case SmtpSendResult.AuthenticationFailed:
                return Error("SMTP authentication failed. Check the configured username and app password.");
            case SmtpSendResult.Rejected:
                return Error("SMTP server rejected the sender, recipient, or message.");
            case SmtpSendResult.ConnectionFailed:
                return Error("SMTP connection or protocol failed. Check the host, port, and TLS mode.");
            case SmtpSendResult.TimedOut:
                return Error("SMTP test timed out; message acceptance was not confirmed.");
            case SmtpSendResult.Cancelled:
                return Error("SMTP test was cancelled; message acceptance was not confirmed.");
            case SmtpSendResult.InvalidMessage:
                return Error("Could not prepare the SMTP test message.");
            default:
                throw new InvalidOperationException("Unexpected SMTP test result.");
        }
    }

    private static int Error(string message, int code = 1)
    {
        Console.Error.WriteLine(message);
        return code;
    }
}
