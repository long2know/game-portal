using System.Collections.Immutable;

namespace JadeCourt.Games.Conquest;

internal static class ConquestMap
{
    internal const int TerritoryCount = 24;
    internal const int RegionSize = 4;
    internal const int RegionBonus = 2;
    internal readonly record struct Site(string Name, int X, int Y, ImmutableArray<int> Neighbors);

    internal static readonly ImmutableArray<ConquestRegion> Regions =
    [
        new(0, "Seafoam Reach", RegionBonus),
        new(1, "Flint Crown", RegionBonus),
        new(2, "Dawn Fen", RegionBonus),
        new(3, "Ember Coast", RegionBonus),
        new(4, "Marrow Delta", RegionBonus),
        new(5, "Briar March", RegionBonus)
    ];

    // Consecutive groups of four are a region. Links are undirected and listed in ID order.
    internal static readonly ImmutableArray<Site> Sites =
    [
        new("Gullwatch",     103, 201, [1, 2]),
        new("Kelp Quay",     203, 329, [0, 2, 3, 21]),
        new("Raincairn",     289, 174, [0, 1, 3, 4]),
        new("Westmere",      340, 290, [1, 2, 7, 20]),
        new("Ash Saddle",    399, 130, [2, 5, 7]),
        new("Cloudstep",     524,  68, [4, 6, 7]),
        new("Flintgate",     656, 126, [5, 7, 8]),
        new("Mirror Tarn",   529, 229, [3, 4, 5, 6, 11, 16]),
        new("Sedgeport",     775, 199, [6, 9, 10, 11]),
        new("Copper Reed",   884, 108, [8, 10]),
        new("Larkwater",     929, 274, [8, 9, 11, 13]),
        new("Fenbridge",     768, 322, [7, 8, 10, 12]),
        new("Sunspire",      825, 451, [11, 13, 15]),
        new("Salt Lantern",  944, 511, [10, 12, 14]),
        new("Cinder Shoal",  882, 687, [13, 15]),
        new("Ternmouth",     730, 613, [12, 14, 17, 19]),
        new("Willow Lock",   527, 472, [7, 17, 18, 20]),
        new("Clayhook",      625, 568, [15, 16, 18, 19]),
        new("Splitwater",    534, 707, [16, 17, 19, 23]),
        new("Lowbar",        628, 844, [15, 17, 18]),
        new("Rowan Ford",    336, 466, [3, 16, 21, 22, 23]),
        new("Mossbank",      162, 520, [1, 20, 22]),
        new("Rootglass",     266, 655, [20, 21, 23]),
        new("Hollow Tor",    395, 736, [18, 20, 22])
    ];
}
