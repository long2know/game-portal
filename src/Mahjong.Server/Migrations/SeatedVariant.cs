using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Mahjong.Server.Migrations;

[DbContext(typeof(MahjongDb))]
[Migration("20261206010000_SeatedVariant")]
internal sealed class SeatedVariant : Migration
{
    protected override void Up(MigrationBuilder migration) =>
        migration.AddColumn<string>("Variant", "SeatedTables", nullable: true);

    protected override void Down(MigrationBuilder migration) =>
        // Native column drop preserves the watch-link triggers outside the EF model.
        migration.Sql("ALTER TABLE SeatedTables DROP COLUMN Variant;");

    protected override void BuildTargetModel(ModelBuilder modelBuilder) => SeatedVariantSchema.Build(modelBuilder);
}

internal static class SeatedVariantSchema
{
    public static void Build(ModelBuilder builder)
    {
        PublicTableDirectorySchema.Build(builder);
        builder.Entity("Mahjong.Server.Seated.SeatedTableRow", table =>
            table.Property<string>("Variant").HasColumnType("TEXT"));
    }
}
