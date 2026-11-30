namespace JadeCourt.Chess;

public static class ChessElo
{
    public const int InitialRating = 1200;

    public static int WhiteDelta(int white, int black, int? winnerSeat)
    {
        var score = winnerSeat switch
        {
            0 => 1.0,
            1 => 0.0,
            null => 0.5,
            _ => throw new ArgumentOutOfRangeException(nameof(winnerSeat))
        };
        var expected = 1 / (1 + Math.Pow(10, (black - (double)white) / 400));
        return (int)Math.Round(32 * (score - expected), MidpointRounding.AwayFromZero);
    }
}
