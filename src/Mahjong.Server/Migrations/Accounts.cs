using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Mahjong.Server.Migrations;

[DbContext(typeof(MahjongDb))]
[Migration("20261130060000_Accounts")]
internal sealed class Accounts : Migration
{
    protected override void Up(MigrationBuilder migration)
    {
        migration.CreateTable("AccountProfiles", table => new
        {
            PlayerId = table.Column<Guid>(nullable: false),
            EmailDigest = table.Column<string>(nullable: false)
        }, constraints: table =>
        {
            table.PrimaryKey("PK_AccountProfiles", a => a.PlayerId);
            table.ForeignKey("FK_AccountProfiles_Guests_PlayerId", a => a.PlayerId, "Guests", "Id",
                onDelete: ReferentialAction.Cascade);
        });
        migration.CreateTable("AccountSessions", table => new
        {
            Id = table.Column<Guid>(nullable: false),
            PlayerId = table.Column<Guid>(nullable: false),
            ExpiresAtTicks = table.Column<long>(nullable: false)
        }, constraints: table =>
        {
            table.PrimaryKey("PK_AccountSessions", s => s.Id);
            table.ForeignKey("FK_AccountSessions_AccountProfiles_PlayerId", s => s.PlayerId, "AccountProfiles", "PlayerId",
                onDelete: ReferentialAction.Cascade);
        });
        migration.CreateTable("AccountChallenges", table => new
        {
            Id = table.Column<Guid>(nullable: false),
            EmailDigest = table.Column<string>(nullable: false),
            Proof = table.Column<byte[]>(nullable: false),
            IssuedAtTicks = table.Column<long>(nullable: false),
            ExpiresAtTicks = table.Column<long>(nullable: false),
            AttemptsLeft = table.Column<int>(nullable: false)
        }, constraints: table => table.PrimaryKey("PK_AccountChallenges", c => c.Id));
        migration.CreateTable("AccountKeys", table => new
        {
            Id = table.Column<int>(nullable: false),
            ProtectedKey = table.Column<byte[]>(nullable: false)
        }, constraints: table => table.PrimaryKey("PK_AccountKeys", k => k.Id));
        migration.CreateIndex("IX_AccountProfiles_EmailDigest", "AccountProfiles", "EmailDigest", unique: true);
        migration.CreateIndex("IX_AccountSessions_PlayerId", "AccountSessions", "PlayerId");
        migration.CreateIndex("IX_AccountSessions_ExpiresAtTicks", "AccountSessions", "ExpiresAtTicks");
        migration.CreateIndex("IX_AccountChallenges_IssuedAtTicks", "AccountChallenges", "IssuedAtTicks");
        migration.CreateIndex("IX_AccountChallenges_EmailDigest_IssuedAtTicks", "AccountChallenges",
            new[] { "EmailDigest", "IssuedAtTicks" });
    }

    protected override void Down(MigrationBuilder migration)
    {
        migration.DropTable("AccountSessions");
        migration.DropTable("AccountProfiles");
        migration.DropTable("AccountChallenges");
        migration.DropTable("AccountKeys");
    }

    protected override void BuildTargetModel(ModelBuilder modelBuilder) => AccountSchema.Build(modelBuilder);
}

internal static class AccountSchema
{
    public static void Build(ModelBuilder builder)
    {
        SocialSchema.Build(builder);
        builder.Entity("Mahjong.Server.Accounts.AccountProfileRow", account =>
        {
            account.Property<Guid>("PlayerId").HasColumnType("TEXT");
            account.Property<string>("EmailDigest").IsRequired().HasColumnType("TEXT");
            account.HasKey("PlayerId");
            account.HasIndex("EmailDigest").IsUnique();
            account.HasOne("Mahjong.Server.GuestRow", null).WithOne()
                .HasForeignKey("Mahjong.Server.Accounts.AccountProfileRow", "PlayerId")
                .OnDelete(DeleteBehavior.Cascade).IsRequired();
            account.ToTable("AccountProfiles");
        });
        builder.Entity("Mahjong.Server.Accounts.AccountSessionRow", session =>
        {
            session.Property<Guid>("Id").HasColumnType("TEXT");
            session.Property<Guid>("PlayerId").HasColumnType("TEXT");
            session.Property<long>("ExpiresAtTicks").HasColumnType("INTEGER");
            session.HasKey("Id");
            session.HasIndex("PlayerId");
            session.HasIndex("ExpiresAtTicks");
            session.HasOne("Mahjong.Server.Accounts.AccountProfileRow", null).WithMany()
                .HasForeignKey("PlayerId").OnDelete(DeleteBehavior.Cascade).IsRequired();
            session.ToTable("AccountSessions");
        });
        builder.Entity("Mahjong.Server.Accounts.AccountChallengeRow", challenge =>
        {
            challenge.Property<Guid>("Id").HasColumnType("TEXT");
            challenge.Property<string>("EmailDigest").IsRequired().HasColumnType("TEXT");
            challenge.Property<byte[]>("Proof").IsRequired().HasColumnType("BLOB");
            challenge.Property<long>("IssuedAtTicks").HasColumnType("INTEGER");
            challenge.Property<long>("ExpiresAtTicks").HasColumnType("INTEGER");
            challenge.Property<int>("AttemptsLeft").HasColumnType("INTEGER");
            challenge.HasKey("Id");
            challenge.HasIndex("IssuedAtTicks");
            challenge.HasIndex("EmailDigest", "IssuedAtTicks");
            challenge.ToTable("AccountChallenges");
        });
        builder.Entity("Mahjong.Server.Accounts.AccountKeyRow", key =>
        {
            key.Property<int>("Id").HasColumnType("INTEGER");
            key.Property<byte[]>("ProtectedKey").IsRequired().HasColumnType("BLOB");
            key.HasKey("Id");
            key.ToTable("AccountKeys");
        });
    }
}
