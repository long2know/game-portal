using Microsoft.EntityFrameworkCore;

namespace Mahjong.Server.Board;

internal sealed class BoardTableRow
{
    public required string Id { get; init; }
    public required string Game { get; init; }
    public required string Variant { get; init; }
    public string? InviteCode { get; init; }
    public int Players { get; init; }
    public bool Bots { get; init; }
    public bool Rated { get; init; }
    public bool IsPublic { get; init; }
    public bool IsFinished { get; init; }
    public string? BotDifficulty { get; init; }
    public long Revision { get; init; }
    public int? HostSeatOverride { get; init; }
    public long ExpiresAtTicks { get; init; }
    public string? Checkpoint { get; init; }
    public string? EndReason { get; set; }
    public int? EndedBySeat { get; set; }
    public List<BoardMembershipRow> Members { get; } = [];
}

internal sealed class BoardMembershipRow
{
    public required string TableId { get; init; }
    public Guid GuestId { get; init; }
    public int Seat { get; init; }
    public long JoinedAtTicks { get; init; }
    public BoardTableRow Table { get; init; } = null!;
    public GuestRow Guest { get; set; } = null!;
}

internal static class BoardPersistence
{
    public static IOrderedQueryable<BoardMembershipRow> ResumableMemberships(MahjongDb db, Guid guest, long now) =>
        db.BoardMemberships.AsNoTracking()
            .Where(m => m.GuestId == guest && m.Table.EndReason == null && m.Table.ExpiresAtTicks > now)
            .OrderByDescending(m => m.JoinedAtTicks).ThenByDescending(m => m.TableId);

    public static void Configure(ModelBuilder builder)
    {
        builder.Entity<BoardTableRow>(table =>
        {
            table.ToTable("BoardTables");
            table.Property(t => t.Rated).HasDefaultValue(false);
            table.Property(t => t.IsPublic).HasDefaultValue(false);
            table.Property(t => t.IsFinished).HasDefaultValue(false);
            table.HasIndex(t => t.InviteCode).IsUnique();
            table.HasIndex(t => t.ExpiresAtTicks);
            table.HasIndex(t => t.ExpiresAtTicks, "IX_BoardTables_PublicDirectory")
                .HasFilter("\"IsPublic\" AND NOT \"IsFinished\" AND \"EndReason\" IS NULL");
        });
        builder.Entity<BoardMembershipRow>(member =>
        {
            member.ToTable("BoardMemberships");
            member.HasKey(m => new { m.TableId, m.Seat });
            member.HasIndex(m => new { m.GuestId, m.TableId }).IsUnique();
            member.HasOne(m => m.Guest).WithMany().HasForeignKey(m => m.GuestId);
            member.HasOne(m => m.Table).WithMany(t => t.Members).HasForeignKey(m => m.TableId);
        });
        builder.Entity<ChessRatingRow>(rating =>
        {
            rating.ToTable("ChessRatings");
            rating.HasKey(r => r.PlayerId);
            rating.Property(r => r.PlayerId).ValueGeneratedNever();
            rating.HasOne<GuestRow>().WithMany().HasForeignKey(r => r.PlayerId);
        });
        builder.Entity<ChessRatingResultRow>(result =>
        {
            result.ToTable("ChessRatingResults");
            result.HasKey(r => r.TableId);
        });
    }
}
