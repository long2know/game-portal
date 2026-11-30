using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Mahjong.Server.Migrations;

[DbContext(typeof(MahjongDb))]
[Migration("20261130061000_RatedChess")]
internal sealed class RatedChess : Migration
{
    protected override void Up(MigrationBuilder migration)
    {
        migration.AddColumn<bool>("Rated", "BoardTables", nullable: false, defaultValue: false);
        migration.CreateTable("ChessRatings", table => new
        {
            PlayerId = table.Column<Guid>(nullable: false),
            Elo = table.Column<int>(nullable: false),
            RatedGames = table.Column<int>(nullable: false)
        }, constraints: table =>
        {
            table.PrimaryKey("PK_ChessRatings", r => r.PlayerId);
            table.ForeignKey("FK_ChessRatings_Guests_PlayerId", r => r.PlayerId, "Guests", "Id",
                onDelete: ReferentialAction.Cascade);
        });
        // A receipt outlives the table whose terminal transition it records.
        migration.CreateTable("ChessRatingResults", table => new
        {
            TableId = table.Column<string>(nullable: false),
            Cause = table.Column<string>(nullable: false),
            WinnerSeat = table.Column<int>(nullable: true),
            WhiteBefore = table.Column<int>(nullable: false),
            BlackBefore = table.Column<int>(nullable: false),
            WhiteDelta = table.Column<int>(nullable: false)
        }, constraints: table => table.PrimaryKey("PK_ChessRatingResults", r => r.TableId));
    }

    protected override void Down(MigrationBuilder migration)
    {
        migration.DropTable("ChessRatingResults");
        migration.DropTable("ChessRatings");
        migration.DropColumn("Rated", "BoardTables");
    }

    protected override void BuildTargetModel(ModelBuilder modelBuilder) => RatedChessSchema.Build(modelBuilder);
}

internal static class RatedChessSchema
{
    public static void Build(ModelBuilder builder)
    {
        AccountSchema.Build(builder);
        builder.Entity("Mahjong.Server.Board.BoardTableRow").Property<bool>("Rated")
            .HasColumnType("INTEGER").HasDefaultValue(false);
        builder.Entity("Mahjong.Server.Board.ChessRatingRow", rating =>
        {
            rating.Property<Guid>("PlayerId").ValueGeneratedNever().HasColumnType("TEXT");
            rating.Property<int>("Elo").HasColumnType("INTEGER");
            rating.Property<int>("RatedGames").HasColumnType("INTEGER");
            rating.HasKey("PlayerId");
            rating.HasOne("Mahjong.Server.GuestRow", null).WithMany()
                .HasForeignKey("PlayerId").OnDelete(DeleteBehavior.Cascade).IsRequired();
            rating.ToTable("ChessRatings");
        });
        builder.Entity("Mahjong.Server.Board.ChessRatingResultRow", result =>
        {
            result.Property<string>("TableId").HasColumnType("TEXT");
            result.Property<string>("Cause").IsRequired().HasColumnType("TEXT");
            result.Property<int?>("WinnerSeat").HasColumnType("INTEGER");
            result.Property<int>("WhiteBefore").HasColumnType("INTEGER");
            result.Property<int>("BlackBefore").HasColumnType("INTEGER");
            result.Property<int>("WhiteDelta").HasColumnType("INTEGER");
            result.HasKey("TableId");
            result.ToTable("ChessRatingResults");
        });
    }
}
