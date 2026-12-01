using System.Buffers.Binary;
using System.Collections.Immutable;
using System.Security.Cryptography;

namespace JadeCourt.Games.Conquest;

internal static class ConquestRandom
{
    internal const int KeySize = 32;

    internal static byte[] KeyFor(int? seed)
    {
        if (seed is not int value) return RandomNumberGenerator.GetBytes(KeySize);
        Span<byte> encoded = stackalloc byte[sizeof(int)];
        BinaryPrimitives.WriteInt32LittleEndian(encoded, value);
        return SHA256.HashData(encoded);
    }

    internal static void RollBattle(ReadOnlySpan<byte> key, int cursor, int attackCount, int defenseCount,
        out ImmutableArray<int> attackDice, out ImmutableArray<int> defenseDice)
    {
        ulong draw = 0;
        attackDice = Roll(key, cursor, ref draw, attackCount);
        defenseDice = Roll(key, cursor, ref draw, defenseCount);
    }

    private static ImmutableArray<int> Roll(ReadOnlySpan<byte> key, int cursor, ref ulong draw, int count)
    {
        Span<int> dice = stackalloc int[count];
        for (var i = 0; i < count; i++) dice[i] = 1 + Below(key, cursor, ref draw, 6);
        dice.Sort();
        dice.Reverse();
        return [.. dice];
    }

    internal static int Below(ReadOnlySpan<byte> key, int cursor, ref ulong draw, uint bound)
    {
        Span<byte> counter = stackalloc byte[sizeof(int) + sizeof(ulong)];
        Span<byte> digest = stackalloc byte[KeySize];
        BinaryPrimitives.WriteInt32LittleEndian(counter, cursor);
        // Cursor zero is the shuffle; each attack uses its own stream of rejection-sampled words.
        var remainder = unchecked(0u - bound) % bound;
        while (true)
        {
            BinaryPrimitives.WriteUInt64LittleEndian(counter[sizeof(int)..], draw++);
            HMACSHA256.HashData(key, counter, digest);
            var sample = BinaryPrimitives.ReadUInt32LittleEndian(digest);
            if (sample >= remainder) return (int)(sample % bound);
        }
    }
}
