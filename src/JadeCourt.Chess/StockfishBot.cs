using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using System.Text;

namespace JadeCourt.Chess;

internal sealed class StockfishBot
{
    private static readonly SemaphoreSlim Slot = new(1, 1);
    private static readonly TimeSpan Deadline = TimeSpan.FromSeconds(2);
    private static readonly TimeSpan ProbeRetryDelay = TimeSpan.FromSeconds(2);
    private const int MaxOutputCharacters = 32_768;
    private const int MaxLineCharacters = 2_048;
    private readonly string executable;
    private readonly Action<string>? warn;
    private readonly TimeProvider clock;
    private readonly Lock probeGate = new();
    private Task<ProbeResult>? strengthProbe;

    internal StockfishBot(string executable, Action<string>? warn, TimeProvider? clock = null)
    {
        this.executable = executable;
        this.warn = warn;
        this.clock = clock ?? TimeProvider.System;
    }

    internal async Task<ChessBotPreset[]> SupportedPresetsAsync()
    {
        Task<ProbeResult> probe;
        lock (probeGate)
        {
            if (strengthProbe is null || (strengthProbe.IsCompletedSuccessfully
                && strengthProbe.Result.FailedAt is { } failedAt && clock.GetElapsedTime(failedAt) >= ProbeRetryDelay))
                strengthProbe = ProbeStrengthAsync();
            probe = strengthProbe;
        }

        var (range, _) = await probe.ConfigureAwait(false);
        return range is null ? [] : ChessBotPreset.All.Where(preset => range.Contains(preset.TargetElo)).ToArray();
    }

    internal string? Select(string history, IReadOnlySet<string> legalMoves, ChessBotPreset preset)
    {
        if (!Path.IsPathFullyQualified(executable))
            return Fallback("the executable path must be absolute");
        if (!Slot.Wait(0))
            return Fallback("the engine is busy");

        string failure;
        try
        {
            using var deadline = new CancellationTokenSource(Deadline);
            var move = RequestAsync((input, reader, token) => ExchangeMoveAsync(input, reader, history, preset, token),
                deadline).GetAwaiter().GetResult();
            if (legalMoves.Contains(move))
                return move;
            failure = "the engine returned a move that is not legal";
        }
        catch (Exception ex) when (FailureReason(ex) is { } reason)
        {
            failure = reason;
        }
        finally
        {
            Slot.Release();
        }

        return Fallback(failure);
    }

    private static string? FailureReason(Exception error) => error switch
    {
        OperationCanceledException => "the UCI request timed out",
        InvalidDataException => "the engine exceeded the UCI output limit",
        IOException => "the UCI pipe closed before a move was received",
        UciOptionException => error.Message,
        Win32Exception or ArgumentException or InvalidOperationException or NotSupportedException => "the executable could not be run",
        _ => null
    };

    private string? Fallback(string reason)
    {
        var warning = $"Stockfish unavailable: {reason}; using the built-in chess bot.";
        if (warn is null)
            Trace.TraceWarning(warning);
        else
            warn(warning);
        return null;
    }

    private readonly record struct ProbeResult(EloRange? Range, long? FailedAt = null);

    private async Task<ProbeResult> ProbeStrengthAsync()
    {
        if (!Path.IsPathFullyQualified(executable))
            return default;

        using var deadline = new CancellationTokenSource(Deadline);
        try
        {
            await Slot.WaitAsync(deadline.Token).ConfigureAwait(false);
            try { return new(await RequestAsync(ReadStrengthAsync, deadline).ConfigureAwait(false)); }
            finally { Slot.Release(); }
        }
        catch (Exception ex) when (FailureReason(ex) is not null)
        {
            return new(null, clock.GetTimestamp());
        }
    }

    private async Task<T> RequestAsync<T>(Func<Stream, UciReader, CancellationToken, Task<T>> request,
        CancellationTokenSource deadline)
    {
        deadline.Token.ThrowIfCancellationRequested();
        using var process = Process.Start(new ProcessStartInfo
        {
            FileName = executable,
            UseShellExecute = false,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            CreateNoWindow = true
        }) ?? throw new InvalidOperationException("Stockfish did not start.");
        using var input = process.StandardInput.BaseStream;
        using var output = process.StandardOutput;
        using var error = process.StandardError;

        var drain = DrainErrorAsync(error, deadline.Token);
        var exchange = ExchangeAndQuitAsync();
        var completed = false;
        try
        {
            if (await Task.WhenAny(exchange, drain).WaitAsync(deadline.Token).ConfigureAwait(false) == drain)
                await drain.ConfigureAwait(false);

            var result = await exchange.WaitAsync(deadline.Token).ConfigureAwait(false);
            if (drain.IsFaulted)
                await drain.ConfigureAwait(false);
            completed = true;
            return result;
        }
        finally
        {
            deadline.Cancel();
            Stop(process, completed);
            // A timed-out read may fault once the process closes its pipe.
            _ = Task.WhenAll(exchange, drain).ContinueWith(static faulted => _ = faulted.Exception,
                CancellationToken.None,
                TaskContinuationOptions.OnlyOnFaulted | TaskContinuationOptions.ExecuteSynchronously,
                TaskScheduler.Default);
        }

        async Task<T> ExchangeAndQuitAsync()
        {
            var result = await request(input, new UciReader(output), deadline.Token).ConfigureAwait(false);
            try
            {
                await SendAsync(input, "quit", deadline.Token).ConfigureAwait(false);
            }
            catch (IOException)
            {
                // A process can exit after writing its result, before receiving quit.
            }
            return result;
        }
    }

    private sealed record EloRange(int Min, int Max)
    {
        internal bool Contains(int target) => target >= Min && target <= Max;
    }

    private sealed class UciOptionException(string message) : Exception(message);

    private static async Task<EloRange?> ReadStrengthAsync(Stream input, UciReader reader, CancellationToken token)
    {
        await SendAsync(input, "uci", token).ConfigureAwait(false);
        var canLimit = false;
        EloRange? range = null;
        while ((await reader.ReadLineAsync(token).ConfigureAwait(false)).Trim() is var line && line != "uciok")
        {
            var fields = line.Split([' ', '\t'], StringSplitOptions.RemoveEmptyEntries);
            if (fields is ["option", "name", "UCI_LimitStrength", "type", "check", ..])
                canLimit = true;
            if (fields is not ["option", "name", "UCI_Elo", "type", "spin", ..])
                continue;
            var bounds = fields.AsSpan(5);
            if (bounds is ["default", _, ..])
                bounds = bounds[2..];
            range = bounds is ["min", var minimum, "max", var maximum]
                && int.TryParse(minimum, NumberStyles.Integer, CultureInfo.InvariantCulture, out var min)
                && int.TryParse(maximum, NumberStyles.Integer, CultureInfo.InvariantCulture, out var max)
                && min <= max ? new(min, max) : null;
        }
        return canLimit ? range : null;
    }

    private static async Task<string> ExchangeMoveAsync(
        Stream input, UciReader reader, string history, ChessBotPreset preset, CancellationToken token)
    {
        var range = await ReadStrengthAsync(input, reader, token).ConfigureAwait(false);
        if (range is null)
            throw new UciOptionException("the engine did not advertise UCI_LimitStrength and valid UCI_Elo bounds");
        if (!range.Contains(preset.TargetElo))
            throw new UciOptionException(FormattableString.Invariant(
                $"the advertised UCI_Elo range does not include {preset.TargetElo} for {preset.Id}"));

        await SendAsync(input, "setoption name Threads value 1", token).ConfigureAwait(false);
        await SendAsync(input, "setoption name Hash value 16", token).ConfigureAwait(false);
        await SendAsync(input, "setoption name UCI_LimitStrength value true", token).ConfigureAwait(false);
        await SendAsync(input, FormattableString.Invariant($"setoption name UCI_Elo value {preset.TargetElo}"), token)
            .ConfigureAwait(false);
        await SendAsync(input, "isready", token).ConfigureAwait(false);
        while ((await reader.ReadLineAsync(token).ConfigureAwait(false)).Trim() is var readyLine && readyLine != "readyok")
            if (readyLine.StartsWith("No such option:", StringComparison.OrdinalIgnoreCase))
                throw new UciOptionException("the engine rejected a required UCI option");

        // Replay accepts only canonical UCI coordinates, never arbitrary checkpoint text.
        var position = history.Length == 0 ? "position startpos" : "position startpos moves " + history;
        await SendAsync(input, position, token).ConfigureAwait(false);
        await SendAsync(input, FormattableString.Invariant($"go movetime {preset.MoveTimeMs}"), token).ConfigureAwait(false);

        while (true)
        {
            var line = await reader.ReadLineAsync(token).ConfigureAwait(false);
            if (!line.StartsWith("bestmove ", StringComparison.Ordinal))
                continue;
            var tokens = line.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            return tokens.Length > 1 ? tokens[1] : "";
        }
    }

    private static async Task SendAsync(Stream input, string line, CancellationToken token)
    {
        await input.WriteAsync(Encoding.ASCII.GetBytes(line + "\n"), token).ConfigureAwait(false);
        await input.FlushAsync(token).ConfigureAwait(false);
    }

    private static async Task DrainErrorAsync(StreamReader stream, CancellationToken token)
    {
        var buffer = new char[512];
        var received = 0;
        int read;
        while ((read = await stream.ReadAsync(buffer.AsMemory(), token).ConfigureAwait(false)) != 0)
        {
            received += read;
            if (received > MaxOutputCharacters)
                throw new InvalidDataException("Stockfish stderr limit exceeded.");
        }
    }

    private static void Stop(Process process, bool completed)
    {
        try
        {
            if (process.HasExited || (completed && process.WaitForExit(100)))
                return;
            process.Kill(entireProcessTree: true);
            process.WaitForExit(250);
        }
        catch (Exception ex) when (ex is InvalidOperationException or Win32Exception)
        {
            // The child may exit between the check and the kill.
        }
    }

    private sealed class UciReader(StreamReader stream)
    {
        private readonly char[] buffer = new char[512];
        private int start, end, received;

        internal async Task<string> ReadLineAsync(CancellationToken token)
        {
            var line = new StringBuilder();
            while (true)
            {
                if (start == end)
                {
                    end = await stream.ReadAsync(buffer.AsMemory(), token).ConfigureAwait(false);
                    start = 0;
                    if (end == 0)
                        throw new EndOfStreamException();
                    received += end;
                    if (received > MaxOutputCharacters)
                        throw new InvalidDataException("Stockfish stdout limit exceeded.");
                }

                var next = buffer[start++];
                if (next == '\n')
                    return line.ToString().TrimEnd('\r');
                if (line.Length == MaxLineCharacters)
                    throw new InvalidDataException("Stockfish line limit exceeded.");
                line.Append(next);
            }
        }
    }
}
