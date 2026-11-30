namespace JadeCourt.Chess;

public sealed class ChessBotPreset
{
    public const string DefaultId = "standard";

    internal static readonly ChessBotPreset Easy = new("easy", 1_320, 1_499, 1_400, 45);
    internal static readonly ChessBotPreset Hard = new("hard", 1_800, 2_200, 2_000, 400);
    internal static IReadOnlyList<ChessBotPreset> All { get; } =
        [Easy, new(DefaultId, 1_500, 1_799, 1_650, 100), Hard];

    private ChessBotPreset(string id, int minElo, int maxElo, int targetElo, int moveTimeMs) =>
        (Id, MinElo, MaxElo, TargetElo, MoveTimeMs) = (id, minElo, maxElo, targetElo, moveTimeMs);

    public string Id { get; }
    public int MinElo { get; }
    public int MaxElo { get; }
    public int TargetElo { get; }
    internal int MoveTimeMs { get; }

    public static ChessBotPreset? Find(string id) => All.FirstOrDefault(preset => preset.Id == id);
}
