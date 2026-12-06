using System.Text;
using System.Text.Json.Serialization;
using JadeCourt.Games;
using JadeCourt.Games.Backgammon;
using JadeCourt.Games.BigTwo;
using JadeCourt.Games.Conquest;
using JadeCourt.Games.Craps;
using JadeCourt.Games.Farkle;
using JadeCourt.Games.Hanafuda;
using JadeCourt.Games.Harbors;
using JadeCourt.Games.Pool;
using JadeCourt.Poker.Persistence;
using JadeCourt.Words;
using Mahjong.Rules;
using Mahjong.Server.Board;
using Mahjong.Server.Seated;

namespace Mahjong.Server.Spectating;

internal sealed record WatchSeat(int Seat, string Name, bool Bot, bool Occupied);
internal sealed record WatchSnapshot(string Game, long Revision, string Status, WatchSeat[] Seats, int? TurnSeat,
    object? Position, [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? TakeBotRoomId = null);

internal static class WatchPositions
{
    private const int BoardCheckpointLimit = 600_000;
    private const int SeatedCheckpointLimit = 256_000;
    private static readonly WordGame Words = new();

    public static string? SeatedGame(string slug) => slug switch
    {
        "holdem" => "poker",
        "word-tiles" => "words",
        "big-two" or "jade-harbors" or "koi-koi" or "farkle" or "backgammon" or "conquest" or "pool" or "craps" => slug,
        _ => null
    };

    public static string CatalogSlug(string game) => game switch
    {
        "poker" => "holdem",
        "words" => "word-tiles",
        _ => game
    };

    public static WatchSnapshot Mahjong(RoomCheckpoint room, bool takeBot)
    {
        var seats = room.Seats.Select((chair, seat) => new WatchSeat(seat, Projection.DisplayName(chair, seat, portalEnabled: true) ?? "", chair.IsBot,
            !chair.IsOpen)).ToArray();
        var table = room.Game is null ? null : ChangshaEngine.ViewPublic(room.Game);
        var position = table is null ? null : new
        {
            table.HandNumber, table.DealerSeat, table.Phase, table.WallCount, paused = room.PauseStartedUtc.HasValue,
            room.MatchHands, room.RulesVersion,
            kongRoll = table.KongRoll is { } roll ? new { roll.Seat, roll.Dice } : null,
            trigger = table.Window?.Trigger is { } trigger ? new { trigger.Seat, trigger.Faces } : null,
            seats = table.Seats.Select(chair => new
            {
                chair.Seat, chair.ConcealedCount, chair.Discards, chair.RevealedTiles,
                melds = chair.Melds.Select(meld => new
                {
                    meld.Kind, meld.Method, meld.FromSeat,
                    tiles = meld.Method == "concealed" ? new string?[4] : meld.Tiles.ToArray()
                }).ToArray(),
                total = room.Totals[chair.Seat],
                tableTotal = room.TableTotals[chair.Seat]
            }).ToArray(),
            settlement = table.Settlement is not { } settlement ? null : new
            {
                settlement.Reason, settlement.NextDealerSeat,
                winners = settlement.Winners.Select(winner => winner.Seat).ToArray()
            }
        };
        var status = room.Status switch { "complete" => "finished", "betweenHands" => "playing", _ => room.Status };
        return new("mahjong", Math.Min(room.RoomRevision + room.GameRevision, Wire.MaxRevision), status, seats,
            table?.TurnSeat, position, takeBot ? room.Id : null);
    }

    public static WatchSnapshot Board(IBoardGame engine, BoardTableRow table)
    {
        var seats = Roster(table.Players, table.Checkpoint is not null,
            table.Members.Select(m => (m.Seat, m.Guest.DisplayName)));
        var game = engine.Definition.Id;
        if (table.Checkpoint is null) return new(game, table.Revision, "waiting", seats, null, null);
        var view = engine.View(Checked(table.Checkpoint, BoardCheckpointLimit));
        var resigned = table.EndReason == "resignation" && table.EndedBySeat is 0 or 1;
        return new(game, table.Revision, resigned ? "finished" : view.Status, seats, resigned ? null : view.Turn, new
        {
            view.Rows, view.Columns,
            cells = view.Cells.Select(cell => new { cell.Id, cell.Row, cell.Column, cell.Owner, cell.Piece }).ToArray(),
            winners = resigned ? [1 - table.EndedBySeat!.Value] : view.Winners,
            view.Scores
        });
    }

    public static WatchSnapshot Seated(string slug, SeatedTableRow table)
    {
        var seats = Roster(table.Players, table.Checkpoint is not null,
            table.Members.Select(m => (m.Seat, m.Guest.DisplayName)));
        if (table.Checkpoint is null) return new(slug, table.Revision, table.Status, seats, null, null);
        var checkpoint = Checked(table.Checkpoint, SeatedCheckpointLimit);
        var (turnSeat, position) = slug switch
        {
            "holdem" => Holdem(checkpoint),
            "word-tiles" => WordTiles(checkpoint),
            "big-two" => BigTwo(checkpoint),
            "jade-harbors" => Harbors(checkpoint),
            "koi-koi" => KoiKoi(checkpoint),
            "farkle" => Farkle(checkpoint),
            "backgammon" => Backgammon(checkpoint),
            "conquest" => Conquest(checkpoint),
            "pool" => Pool(checkpoint),
            "craps" => Craps(checkpoint),
            _ => throw new InvalidDataException()
        };
        return new(slug, table.Revision, table.Status, seats, table.Status == "playing" ? turnSeat : null, position);
    }

    private static WatchSeat[] Roster(int players, bool started, IEnumerable<(int Seat, string Name)> members)
    {
        var seats = Enumerable.Range(0, players).Select(seat => new WatchSeat(seat, started ? $"Bot {seat}" : "",
            started, started)).ToArray();
        foreach (var (seat, name) in members) seats[seat] = new(seat, name, false, true);
        return seats;
    }

    private static string Checked(string checkpoint, int limit) =>
        checkpoint.Length is > 0 && checkpoint.Length <= limit ? checkpoint : throw new InvalidDataException();

    private static (int?, object) Holdem(string checkpoint)
    {
        using var buffer = new MemoryStream(Encoding.UTF8.GetBytes(checkpoint), writable: false);
        var view = HoldemServerPersistence.RestoreCheckpoint(buffer).View();
        return (view.ActingSeat, new
        {
            view.HandNumber, view.ButtonSeat, street = (int)view.Street, view.PotChips, view.MatchWinnerSeat,
            board = view.Board.Select(card => new { rank = (int)card.Rank, suit = (int)card.Suit }).ToArray(),
            seats = view.Seats.Select(chair => new
            {
                chair.Seat, chair.Stack, chair.StreetCommitted, chair.HandCommitted, chair.DealtIn, chair.Folded, chair.IsAllIn
            }).ToArray()
        });
    }

    private static (int?, object) WordTiles(string checkpoint)
    {
        var view = Words.View(checkpoint, viewerSeat: null);
        return (view.Turn, new
        {
            view.Rows, view.Columns, view.Scores, view.RackSizes, view.BagCount, view.Variant, view.Winners,
            board = view.Board.Select(cell => new
            {
                cell.Row, cell.Column, cell.Seat, cell.Recent, tile = new { cell.Tile.Letter, cell.Tile.Points, cell.Tile.Blank }
            }).ToArray(),
            premiums = view.Premiums.Select(cell => new { cell.Row, cell.Column, cell.Kind }).ToArray()
        });
    }

    private static (int?, object) BigTwo(string checkpoint)
    {
        var view = BigTwoGame.View(checkpoint, 0);
        return (view.TurnSeat, new
        {
            view.WinnerSeat,
            seats = view.Seats.Select(chair => new { chair.Seat, chair.CardsRemaining }).ToArray(),
            lastPlay = view.LastPlay is not { } play ? null : new
            {
                play.Seat, play.Kind, cards = play.Cards.Select(card => new { card.Rank, card.Suit }).ToArray()
            }
        });
    }

    private static (int?, object) Harbors(string checkpoint)
    {
        var view = HarborsGame.View(checkpoint, 0);
        return (view.TurnSeat, new
        {
            view.Phase, view.Turn, view.WinnerSeat, view.LastRoll,
            tiles = view.Tiles.Select(tile => new { tile.Id, tile.X, tile.Y, tile.Resource, tile.Number, tile.NodeIds }).ToArray(),
            nodes = view.Nodes.Select(node => new { node.Id, node.X, node.Y, node.Seat, node.Level }).ToArray(),
            routes = view.Routes.Select(route => new { route.Id, route.A, route.B, route.Seat }).ToArray(),
            seats = view.Seats.Select(chair => new { chair.Seat, chair.Points, chair.ResourceCount }).ToArray()
        });
    }

    private static (int?, object) KoiKoi(string checkpoint)
    {
        var view = KoiKoiGame.View(checkpoint, 0);
        return (view.TurnSeat, new
        {
            view.Phase, view.DealerSeat, view.Round, view.TotalRounds, view.MatchWinnerSeat,
            field = view.Field.Select(Card).ToArray(),
            drawnCard = view.DrawnCard is { } draw ? Card(draw) : null,
            seats = view.Seats.Select(chair => new
            {
                chair.Seat, chair.HandCount, captured = chair.Captured.Select(Card).ToArray(), chair.Score, chair.Continued
            }).ToArray(),
            result = view.Result is not { } result ? null : new { result.WinnerSeat, result.Points }
        });

        static object Card(KoiKoiCard card) => new { card.Id, card.Month, card.Kind, card.Name };
    }

    private static (int?, object) Farkle(string checkpoint)
    {
        var game = FarkleGame.Restore(checkpoint);
        var phase = game.Phase switch { FarklePhase.Roll => "roll", FarklePhase.Keep => "keep", _ => "finished" };
        return (game.Turn, new
        {
            phase, game.Scores, game.Dice,
            kept = Enumerable.Range(0, game.Dice.Count).Where(i => (game.KeptMask & (1 << i)) != 0).ToArray(),
            game.DiceToRoll, game.TurnPoints, winners = game.Winners()
        });
    }

    private static (int?, object) Backgammon(string checkpoint)
    {
        var view = BackgammonGame.View(checkpoint, -1);
        return (view.Turn, new { view.Points, view.Bar, view.Off, view.Dice, view.Remaining, view.OpeningRoll, view.Winner });
    }

    private static (int?, object) Conquest(string checkpoint)
    {
        var view = ConquestGame.View(checkpoint, -1);
        return (view.TurnSeat, new
        {
            view.Phase, view.Turn, view.WinnerSeat, view.EndReason,
            regions = view.Regions.Select(region => new { region.Id, region.Name, region.Bonus }).ToArray(),
            territories = view.Territories.Select(site => new
            {
                site.Id, site.Name, site.Region, site.X, site.Y, site.Seat, site.Troops, site.Neighbors
            }).ToArray(),
            seats = view.Seats.Select(chair => new { chair.Seat, chair.Territories, chair.Troops, chair.Eliminated }).ToArray()
        });
    }

    private static (int?, object) Pool(string checkpoint)
    {
        var view = PoolGame.View(checkpoint);
        return (view.TurnSeat, new
        {
            view.Variant, view.TurnSeat, view.BallInHand, view.Balls, view.TargetBall, view.Winners, view.Finished,
            view.ShotNumber, view.Foul, view.Motion,
            seats = view.Seats.Select(chair => new { chair.Seat, chair.Side, chair.Group }).ToArray()
        });
    }

    private static (int?, object) Craps(string checkpoint)
    {
        var view = CrapsGame.View(checkpoint);
        return (view.TurnSeat, new
        {
            view.Phase, view.Round, view.TotalRounds, view.Shooter, view.TurnSeat, view.Point, view.Dice,
            view.RollNumber, view.Winners,
            seats = view.Seats.Select(chair => new { chair.Seat, chair.Stack, chair.Bet, chair.Stake, chair.Decided }).ToArray(),
            lastResult = view.LastResult is not { } result ? null : new
            {
                result.Round, result.Shooter, result.RollNumber, result.Dice, result.Total, result.Point, result.Outcome, result.Reason,
                seats = result.Seats.Select(chair => new
                {
                    chair.Seat, chair.Bet, chair.Stake, chair.Outcome, chair.Returned, chair.Net, chair.Stack
                }).ToArray()
            }
        });
    }
}
