namespace JadeCourt.Chess.Tests;

public sealed class ChessEloTests
{
    [Theory]
    [InlineData(1200, 1200, 0, 16)]
    [InlineData(1200, 1200, 1, -16)]
    [InlineData(1200, 1200, null, 0)]
    [InlineData(1600, 1200, 0, 3)]
    [InlineData(1600, 1200, 1, -29)]
    [InlineData(1600, 1200, null, -13)]
    [InlineData(1200, 1600, 0, 29)]
    [InlineData(1200, 1600, 1, -3)]
    [InlineData(1200, 1600, null, 13)]
    public void UpdatesWhiteByTheRoundedDifferenceFromExpectedScore(int white, int black, int? winnerSeat, int delta)
    {
        Assert.Equal(delta, ChessElo.WhiteDelta(white, black, winnerSeat));
    }
}
