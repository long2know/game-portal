using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Mahjong.Server.Migrations;

[DbContext(typeof(MahjongDb))]
[Migration("20261202060000_WatchLinks")]
internal sealed class WatchLinks : Migration
{
    protected override void Up(MigrationBuilder migration)
    {
        migration.Sql("""
            CREATE TABLE WatchLinks (
                Kind INTEGER NOT NULL,
                Game TEXT NOT NULL,
                TableId TEXT NOT NULL,
                HostId TEXT NOT NULL,
                Epoch INTEGER NOT NULL,
                Digest BLOB NOT NULL UNIQUE,
                ProtectedCode TEXT NOT NULL,
                ExpiresAtTicks INTEGER NOT NULL,
                PRIMARY KEY (Kind, TableId)
            );
            CREATE INDEX IX_WatchLinks_ExpiresAtTicks ON WatchLinks (ExpiresAtTicks);

            CREATE TRIGGER DeleteRoomWatchLink AFTER DELETE ON Rooms
            BEGIN
                DELETE FROM WatchLinks WHERE Kind = 0 AND TableId = OLD.Id;
            END;

            CREATE TRIGGER DeleteBoardHostWatchLink AFTER DELETE ON BoardMemberships
            BEGIN
                DELETE FROM WatchLinks WHERE Kind = 1 AND TableId = OLD.TableId AND HostId = OLD.GuestId;
            END;

            CREATE TRIGGER DeleteSeatedHostWatchLink AFTER DELETE ON SeatedMemberships
            BEGIN
                DELETE FROM WatchLinks WHERE Kind = 2 AND TableId = OLD.TableId AND HostId = OLD.GuestId;
            END;
            """);
    }

    protected override void Down(MigrationBuilder migration) => migration.Sql("""
        DROP TRIGGER DeleteRoomWatchLink;
        DROP TRIGGER DeleteBoardHostWatchLink;
        DROP TRIGGER DeleteSeatedHostWatchLink;
        DROP TABLE WatchLinks;
        """);

    protected override void BuildTargetModel(ModelBuilder modelBuilder) => HostSeatOverrideSchema.Build(modelBuilder);
}
