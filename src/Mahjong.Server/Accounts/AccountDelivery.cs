using System.Threading.Channels;
using Mahjong.Server.Mail;

namespace Mahjong.Server.Accounts;

internal sealed class AccountDelivery(ILogger<AccountDelivery> log, SmtpSender? smtp = null) : BackgroundService
{
    private const int Capacity = 16;
    private sealed record Mail(string Recipient, string Code);
    private readonly SemaphoreSlim _capacity = new(Capacity);
    private readonly Channel<Mail> _queue = Channel.CreateBounded<Mail>(Capacity);

    public bool IsConfigured => smtp is not null;
    public bool TryReserve() => IsConfigured && _capacity.Wait(0);
    public bool Enqueue(string email, string code) => _queue.Writer.TryWrite(new Mail(email, code));
    public void Release() => _capacity.Release();

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (smtp is null) return;
        using var workers = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
        var first = DeliverAsync(smtp, workers.Token);
        var second = DeliverAsync(smtp, workers.Token);
        // A faulted worker must not be hidden behind its sibling waiting on the queue.
        await Task.WhenAny(first, second);
        await workers.CancelAsync();
        await Task.WhenAll(first, second);
    }

    private async Task DeliverAsync(SmtpSender sender, CancellationToken stop)
    {
        await foreach (var mail in _queue.Reader.ReadAllAsync(stop))
        {
            try
            {
                var outcome = await sender.SendAsync(mail.Recipient, "Your Jade Court sign-in code",
                    $"Your Jade Court sign-in code is {mail.Code}.\n\nIt expires after 10 minutes. "
                    + "If you did not request this code, you can ignore this message.", stop);
                if (outcome != SmtpSendResult.Accepted && !stop.IsCancellationRequested)
                    log.LogWarning("Account code delivery failed ({Outcome}).", outcome);
            }
            finally { Release(); }
        }
    }

    public override Task StopAsync(CancellationToken cancellationToken)
    {
        _queue.Writer.TryComplete();
        return base.StopAsync(cancellationToken);
    }
}
