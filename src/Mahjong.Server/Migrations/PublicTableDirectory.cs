using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Mahjong.Server.Migrations;

[DbContext(typeof(MahjongDb))]
[Migration("20261204220000_PublicTableDirectory")]
internal sealed class PublicTableDirectory : Migration
{
    protected override void Up(MigrationBuilder migration)
    {
        migration.AddColumn<bool>("IsPublic", "BoardTables", nullable: false, defaultValue: false);
        migration.AddColumn<bool>("IsFinished", "BoardTables", nullable: false, defaultValue: false);
        migration.CreateIndex("IX_BoardTables_PublicDirectory", "BoardTables", "ExpiresAtTicks",
            filter: "\"IsPublic\" AND NOT \"IsFinished\" AND \"EndReason\" IS NULL");

        migration.AddColumn<bool>("IsPublic", "SeatedTables", nullable: false, defaultValue: false);
        migration.CreateIndex("IX_SeatedTables_PublicDirectory", "SeatedTables", new[] { "Status", "ExpiresAtTicks" },
            filter: "\"IsPublic\"");

        migration.AddColumn<string>("PublicStatus", "Rooms", nullable: true);
        migration.AddColumn<int>("HostSeat", "Rooms", nullable: false, defaultValue: 0);
        migration.AddColumn<int>("BotSeats", "Rooms", nullable: false, defaultValue: 0);
        migration.AddColumn<bool>("CanTakeBot", "Rooms", nullable: false, defaultValue: false);
    }

    protected override void Down(MigrationBuilder migration)
    {
        migration.DropIndex("IX_BoardTables_PublicDirectory", "BoardTables");
        migration.DropIndex("IX_SeatedTables_PublicDirectory", "SeatedTables");
        // Native column drops preserve the watch-link triggers, which are outside the EF model.
        migration.Sql("""
            ALTER TABLE Rooms DROP COLUMN CanTakeBot;
            ALTER TABLE Rooms DROP COLUMN BotSeats;
            ALTER TABLE Rooms DROP COLUMN HostSeat;
            ALTER TABLE Rooms DROP COLUMN PublicStatus;
            ALTER TABLE SeatedTables DROP COLUMN IsPublic;
            ALTER TABLE BoardTables DROP COLUMN IsFinished;
            ALTER TABLE BoardTables DROP COLUMN IsPublic;
            """);
    }

    protected override void BuildTargetModel(ModelBuilder modelBuilder) => PublicTableDirectorySchema.Build(modelBuilder);
}

internal static class PublicTableDirectorySchema
{
    public static void Build(ModelBuilder builder)
    {
        PlayerStatsSchema.Build(builder);
        builder.Entity("Mahjong.Server.Board.BoardTableRow", table =>
        {
            table.Property<bool>("IsPublic").HasColumnType("INTEGER").HasDefaultValue(false);
            table.Property<bool>("IsFinished").HasColumnType("INTEGER").HasDefaultValue(false);
            table.HasIndex(["ExpiresAtTicks"], "IX_BoardTables_PublicDirectory")
                .HasFilter("\"IsPublic\" AND NOT \"IsFinished\" AND \"EndReason\" IS NULL");
        });
        builder.Entity("Mahjong.Server.Seated.SeatedTableRow", table =>
        {
            table.Property<bool>("IsPublic").HasColumnType("INTEGER").HasDefaultValue(false);
            table.HasIndex(["Status", "ExpiresAtTicks"], "IX_SeatedTables_PublicDirectory").HasFilter("\"IsPublic\"");
        });
        builder.Entity("Mahjong.Server.RoomRow", room =>
        {
            room.Property<string>("PublicStatus").HasColumnType("TEXT");
            room.Property<int>("HostSeat").HasColumnType("INTEGER").HasDefaultValue(0);
            room.Property<int>("BotSeats").HasColumnType("INTEGER").HasDefaultValue(0);
            room.Property<bool>("CanTakeBot").HasColumnType("INTEGER").HasDefaultValue(false);
        });
    }
}
