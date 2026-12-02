using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Mahjong.Server.Migrations;

[DbContext(typeof(MahjongDb))]
[Migration("20261202061000_PlayerStats")]
internal sealed class PlayerStats : Migration
{
    protected override void Up(MigrationBuilder migration)
    {
        migration.AddColumn<long>("DealRevision", "SoloSaves", nullable: true);
        migration.CreateTable("PublishedPlayerStats", table => new
        {
            PlayerId = table.Column<Guid>(nullable: false),
        }, constraints: table =>
        {
            table.PrimaryKey("PK_PublishedPlayerStats", p => p.PlayerId);
            table.ForeignKey("FK_PublishedPlayerStats_AccountProfiles_PlayerId", p => p.PlayerId,
                "AccountProfiles", "PlayerId", onDelete: ReferentialAction.Cascade);
        });
        migration.CreateTable("PlayerGameStats", table => new
        {
            PlayerId = table.Column<Guid>(nullable: false),
            Game = table.Column<string>(nullable: false),
            Played = table.Column<long>(nullable: false),
            Completed = table.Column<long>(nullable: false),
            Wins = table.Column<long>(nullable: false),
            Losses = table.Column<long>(nullable: false),
            Draws = table.Column<long>(nullable: false),
            ActiveTicks = table.Column<long>(nullable: false),
        }, constraints: table =>
        {
            table.PrimaryKey("PK_PlayerGameStats", s => new { s.PlayerId, s.Game });
            table.ForeignKey("FK_PlayerGameStats_AccountProfiles_PlayerId", s => s.PlayerId,
                "AccountProfiles", "PlayerId", onDelete: ReferentialAction.Cascade);
        });
        migration.CreateTable("PlayerStatUnits", table => new
        {
            Game = table.Column<string>(nullable: false),
            Container = table.Column<string>(nullable: false),
            Unit = table.Column<string>(nullable: false),
            PlayerId = table.Column<Guid>(nullable: false),
            ResultEligible = table.Column<bool>(nullable: false),
            ActivitySegment = table.Column<Guid>(nullable: true),
            ActivityTimestamp = table.Column<long>(nullable: false),
        }, constraints: table =>
        {
            table.PrimaryKey("PK_PlayerStatUnits", s => new { s.Game, s.Container, s.Unit, s.PlayerId });
            table.ForeignKey("FK_PlayerStatUnits_AccountProfiles_PlayerId", s => s.PlayerId,
                "AccountProfiles", "PlayerId", onDelete: ReferentialAction.Cascade);
        });
        migration.CreateIndex("IX_PlayerGameStats_Game_Wins_PlayerId", "PlayerGameStats",
            ["Game", "Wins", "PlayerId"], filter: "\"Completed\" > 0", descending: [false, true, false]);
        migration.CreateIndex("IX_PlayerStatUnits_PlayerId", "PlayerStatUnits", "PlayerId");
        migration.CreateIndex("IX_ChessRatings_Elo_PlayerId", "ChessRatings", ["Elo", "PlayerId"],
            filter: "\"RatedGames\" > 0", descending: [true, false]);
    }

    protected override void Down(MigrationBuilder migration)
    {
        migration.DropIndex("IX_ChessRatings_Elo_PlayerId", "ChessRatings");
        migration.DropTable("PlayerStatUnits");
        migration.DropTable("PlayerGameStats");
        migration.DropTable("PublishedPlayerStats");
        migration.DropColumn("DealRevision", "SoloSaves");
    }

    protected override void BuildTargetModel(ModelBuilder modelBuilder) => PlayerStatsSchema.Build(modelBuilder);
}

internal static class PlayerStatsSchema
{
    public static void Build(ModelBuilder builder)
    {
        HostSeatOverrideSchema.Build(builder);
        builder.Entity("Mahjong.Server.Solo.SoloSaveRow").Property<long?>("DealRevision").HasColumnType("INTEGER");
        builder.Entity("Mahjong.Server.Board.ChessRatingRow").HasIndex(["Elo", "PlayerId"], "IX_ChessRatings_Elo_PlayerId")
            .IsDescending(true, false).HasFilter("\"RatedGames\" > 0");
        builder.Entity("Mahjong.Server.Stats.PlayerGameStatsRow", stats =>
        {
            stats.Property<Guid>("PlayerId").HasColumnType("TEXT");
            stats.Property<string>("Game").HasColumnType("TEXT");
            foreach (var column in new[] { "Played", "Completed", "Wins", "Losses", "Draws", "ActiveTicks" })
                stats.Property<long>(column).HasColumnType("INTEGER");
            stats.HasKey("PlayerId", "Game");
            stats.HasOne("Mahjong.Server.Accounts.AccountProfileRow", null).WithMany()
                .HasForeignKey("PlayerId").OnDelete(DeleteBehavior.Cascade).IsRequired();
            stats.HasIndex(["Game", "Wins", "PlayerId"], "IX_PlayerGameStats_Game_Wins_PlayerId")
                .IsDescending(false, true, false).HasFilter("\"Completed\" > 0");
            stats.ToTable("PlayerGameStats");
        });
        builder.Entity("Mahjong.Server.Stats.PlayerStatUnitRow", unit =>
        {
            unit.Property<string>("Game").HasColumnType("TEXT");
            unit.Property<string>("Container").HasColumnType("TEXT");
            unit.Property<string>("Unit").HasColumnType("TEXT");
            unit.Property<Guid>("PlayerId").HasColumnType("TEXT");
            unit.Property<bool>("ResultEligible").HasColumnType("INTEGER");
            unit.Property<Guid?>("ActivitySegment").HasColumnType("TEXT");
            unit.Property<long>("ActivityTimestamp").HasColumnType("INTEGER");
            unit.HasKey("Game", "Container", "Unit", "PlayerId");
            unit.HasOne("Mahjong.Server.Accounts.AccountProfileRow", null).WithMany()
                .HasForeignKey("PlayerId").OnDelete(DeleteBehavior.Cascade).IsRequired();
            unit.HasIndex("PlayerId");
            unit.ToTable("PlayerStatUnits");
        });
        builder.Entity("Mahjong.Server.Stats.PublishedPlayerStatsRow", visibility =>
        {
            visibility.Property<Guid>("PlayerId").ValueGeneratedNever().HasColumnType("TEXT");
            visibility.HasKey("PlayerId");
            visibility.HasOne("Mahjong.Server.Accounts.AccountProfileRow", null).WithOne()
                .HasForeignKey("Mahjong.Server.Stats.PublishedPlayerStatsRow", "PlayerId")
                .OnDelete(DeleteBehavior.Cascade).IsRequired();
            visibility.ToTable("PublishedPlayerStats");
        });
    }
}
