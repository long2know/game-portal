using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Mahjong.Server.Migrations;

[DbContext(typeof(MahjongDb))]
[Migration("20261130202000_HostSeatOverrides")]
internal sealed class HostSeatOverrides : Migration
{
    protected override void Up(MigrationBuilder migration)
    {
        migration.AddColumn<int>("HostSeatOverride", "BoardTables", nullable: true);
        migration.AddColumn<int>("HostSeatOverride", "SeatedTables", nullable: true);
    }

    protected override void Down(MigrationBuilder migration)
    {
        migration.DropColumn("HostSeatOverride", "SeatedTables");
        migration.DropColumn("HostSeatOverride", "BoardTables");
    }

    protected override void BuildTargetModel(ModelBuilder modelBuilder) => HostSeatOverrideSchema.Build(modelBuilder);
}

internal static class HostSeatOverrideSchema
{
    public static void Build(ModelBuilder builder)
    {
        RatedChessSchema.Build(builder);
        builder.Entity("Mahjong.Server.Board.BoardTableRow").Property<int?>("HostSeatOverride").HasColumnType("INTEGER");
        builder.Entity("Mahjong.Server.Seated.SeatedTableRow").Property<int?>("HostSeatOverride").HasColumnType("INTEGER");
    }
}
