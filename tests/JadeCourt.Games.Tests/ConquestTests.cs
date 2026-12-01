using System.Text.Json;
using System.Text.Json.Nodes;
using JadeCourt.Games.Conquest;
using static JadeCourt.Games.Conquest.ConquestActionKind;
using static JadeCourt.Games.Conquest.ConquestGame;

namespace JadeCourt.Games.Tests;

public sealed class ConquestTests
{
    private static readonly JsonSerializerOptions Wire = new(JsonSerializerDefaults.Web);

    [Theory]
    [InlineData(2, 40)]
    [InlineData(3, 35)]
    [InlineData(4, 30)]
    [InlineData(5, 25)]
    [InlineData(6, 20)]
    public void SeededRoundRobinDealsBalancedGarrisonsAtTheOriginalTroopTotals(int players, int troops)
    {
        var saved = Start(players, 19);
        Assert.Equal(saved, Start(players, 19));
        var view = View(saved, 0);
        Assert.False(view.Territories.Select(site => site.Seat).SequenceEqual(View(Start(players, 20), 0).Territories.Select(site => site.Seat)));
        Assert.Equal("deploy", view.Phase);
        Assert.Equal(1, view.Turn);
        Assert.Equal(0, view.TurnSeat);
        Assert.Empty(view.RecentBattles);
        Assert.Null(view.EndReason);
        Assert.Null(view.WinnerSeat);

        foreach (var seat in view.Seats)
        {
            var garrisons = view.Territories.Where(site => site.Seat == seat.Seat).Select(site => site.Troops).ToArray();
            Assert.Equal(24 / players + (seat.Seat < 24 % players ? 1 : 0), garrisons.Length);
            Assert.Equal(garrisons.Length, seat.Territories);
            Assert.Equal(troops, garrisons.Sum());
            Assert.Equal(troops, seat.Troops);
            Assert.False(seat.Eliminated);
            Assert.True(garrisons.Min() >= 1 && garrisons.Max() - garrisons.Min() <= 1);
        }

        if (players == 5)
        {
            Assert.Equal(new[] { 5, 5, 5, 5, 4 }, view.Seats.Select(seat => seat.Territories));
            Assert.Equal(new[] { 6, 6, 6, 7 }, new[] { 4, 6, 21, 23 }.Select(site => view.Territories[site].Troops));
        }
        Assert.Equal(DraftOnBoard(view, 0), view.Reinforcements);
        Assert.Equal(view.Territories.Where(site => site.Seat == 0).Select(site => new ConquestDeploy(site.Id, view.Reinforcements)),
            view.LegalActions.Deploy);
        AssertNoActions(View(saved, 1));
        var closed = View(saved, 0, playing: false);
        Assert.Null(closed.TurnSeat);
        AssertNoActions(closed);
        Assert.Equal(view.Territories.Select(site => (site.Seat, site.Troops)), closed.Territories.Select(site => (site.Seat, site.Troops)));
    }

    [Fact]
    public void AtlasHasConnectedRegionsAndCrossingsBetweenRegionsNeverObscureLinks()
    {
        var view = View(Start(3, 72), 0);
        var sites = view.Territories;
        Assert.Equal(Enumerable.Range(0, 6), view.Regions.Select(region => region.Id));
        Assert.Equal(Enumerable.Range(0, 24), sites.Select(site => site.Id));
        Assert.Equal(sites.Length, sites.Select(site => site.Name).Distinct().Count());
        Assert.Equal(sites.Length, sites.Select(site => (site.X, site.Y)).Distinct().Count());
        foreach (var site in sites)
        {
            Assert.InRange(site.X, 0, 1_000);
            Assert.InRange(site.Y, 0, 1_000);
            Assert.NotEmpty(site.Neighbors);
            Assert.Equal(site.Neighbors.Distinct().Order(), site.Neighbors);
            Assert.DoesNotContain(site.Id, site.Neighbors);
            foreach (var id in site.Neighbors) Assert.Contains(site.Id, sites[id].Neighbors);
        }
        Assert.Equal(sites.Length, Reachable(sites, 0, _ => true).Count);
        foreach (var region in view.Regions)
        {
            var members = sites.Where(site => site.Region == region.Id).ToArray();
            Assert.Equal(2, region.Bonus);
            Assert.Equal(4, members.Length);
            Assert.Equal(members.Select(site => site.Id), Reachable(sites, members[0].Id, site => site.Region == region.Id).Order());
        }

        var edges = sites.SelectMany(site => site.Neighbors.Where(id => id > site.Id).Select(id => (A: site, B: sites[id]))).ToArray();
        foreach (var (a, b) in edges)
            foreach (var (c, d) in edges)
                Assert.False(Side(a, b, c) * Side(a, b, d) < 0 && Side(c, d, a) * Side(c, d, b) < 0,
                    $"Routes {a.Id}–{b.Id} and {c.Id}–{d.Id} cross.");

        static long Side(ConquestTerritory a, ConquestTerritory b, ConquestTerritory c) =>
            (b.X - a.X) * (c.Y - a.Y) - (b.Y - a.Y) * (c.X - a.X);
    }

    [Fact]
    public void OwningTheWholeRegionAddsTwoTroopsOnEachOfTheSeatTurns()
    {
        var saved = Start(2, 4);
        var opening = View(saved, 0);
        Assert.All(opening.Territories.Where(site => site.Region == 1), site => Assert.Equal(0, site.Seat));
        Assert.Equal(12, opening.Seats[0].Territories);
        Assert.Equal(6, opening.Reinforcements);
        saved = PassAfterAttack(DeployAll(saved), 0);
        saved = PassAfterAttack(DeployAll(saved, seat: 1), 1);
        Assert.Equal(6, View(saved, 0).Reinforcements);
    }

    [Fact]
    public void DeployMustSpendAllAndActionsRejectExtraFieldsWrongOwnersAndNonadjacentTargets()
    {
        var opening = Start(2, 0);
        Reject(opening, 1, new(Deploy, To: 0, Count: 1), ConquestRejection.NotYourTurn);
        Reject(opening, 0, new(Deploy, From: 1, To: 1, Count: 1));
        Reject(opening, 0, new(Deploy, To: 0, Count: 1));
        Reject(opening, 0, new(Deploy, To: 1, Count: 5));
        Reject(opening, 0, new(Deploy, To: -1, Count: 1));
        Reject(opening, 0, new(Deploy, To: 1));
        Reject(opening, 0, new((ConquestActionKind)99));
        var partial = Apply(opening, 0, new(Deploy, To: 1, Count: 2));
        Assert.Equal(2, View(partial, 0).Reinforcements);
        Assert.False(View(partial, 0).LegalActions.CanEndAttack);
        Reject(partial, 0, new(EndAttack));
        Reject(partial, 0, new(Attack, 1, 0, 3));
        var attacking = Apply(partial, 0, new(Deploy, To: 1, Count: 2));
        Assert.Equal(attacking, Apply(opening, 0, new(Deploy, To: 1, Count: 4)));
        Assert.Empty(View(attacking, 0).LegalActions.Deploy);
        Assert.Equal(0, View(attacking, 0).Reinforcements);
        Assert.Contains(new ConquestTransfer(1, 0, 3), View(attacking, 0).LegalActions.Attacks);
        foreach (var illegal in new ConquestAction[]
        {
            new(Attack, 1, 0, 0), new(Attack, 1, 0, 4), new(Attack, 1, 0, int.MaxValue),
            new(Attack, 1, 2, 1), new(Attack, 1, 4, 1), new(Attack, 0, 1, 1),
            new(Attack, 1, int.MaxValue, 1), new(EndAttack, Count: 1), new(EndTurn)
        })
            Reject(attacking, 0, illegal);
        Assert.Empty(View(attacking, 0).RecentBattles);
        var singleDie = Assert.Single(View(Apply(attacking, 0, new(Attack, 1, 0, 1)), 0).RecentBattles);
        Assert.Single(singleDie.AttackDice);
        Assert.Equal(3, singleDie.DefenseDice.Length);
        Assert.Equal(1, singleDie.AttackerLosses + singleDie.DefenderLosses);
    }

    [Fact]
    public void ThreeSortedTiesFavorDefenderAndNeverRemoveTheLastAttacker()
    {
        var attacking = DeployAll(Start(2, 148), to: 6);
        Assert.Equal(4, View(attacking, 0).Territories[0].Troops);
        var saved = Apply(attacking, 0, new(Attack, 0, 1, 3));
        var view = View(saved, 0);
        var battle = Assert.Single(view.RecentBattles);
        Assert.Equal(new[] { 6, 6, 4 }, battle.AttackDice);
        Assert.Equal(new[] { 6, 6, 4 }, battle.DefenseDice);
        Assert.Equal(3, battle.AttackerLosses);
        Assert.Equal(0, battle.DefenderLosses);
        Assert.False(battle.Captured);
        Assert.Equal(1, view.Territories[0].Troops);
        Assert.Equal(View(attacking, 0).Territories[1].Troops, view.Territories[1].Troops);
        Assert.DoesNotContain(view.LegalActions.Attacks, option => option.From == 0);
        Reject(saved, 0, new(Attack, 0, 1, 1));
        Assert.Equal(saved, Apply(attacking, 0, new(Attack, 0, 1, 3)));
    }

    [Fact]
    public void CapturingSwitchesOwnershipAndOnlyTheServerSelectedOccupationCanResumeAttack()
    {
        var attacking = DeployAll(Start(2, 0), to: 1);
        var first = Apply(attacking, 0, new(Attack, 1, 0, 3));
        var firstBattle = Assert.Single(View(first, 1).RecentBattles);
        Assert.Equal(new[] { 6, 4, 3 }, firstBattle.AttackDice);
        Assert.Equal(new[] { 4, 3, 1 }, firstBattle.DefenseDice);
        Assert.Equal(3, firstBattle.DefenderLosses);
        Assert.Equal(1, View(first, 1).Territories[0].Troops);
        Assert.False(firstBattle.Captured);

        var pending = FinishOpeningCapture(first);
        var view = View(pending, 0);
        Assert.Equal("occupy", view.Phase);
        Assert.Equal(new ConquestTransfer(1, 0, 6), view.LegalActions.Occupy);
        Assert.Equal(0, view.Territories[0].Seat);
        Assert.Equal(0, view.Territories[0].Troops);
        Assert.Equal(new[] { 0 }, view.Territories.Where(site => site.Troops == 0).Select(site => site.Id));
        Assert.Equal(13, view.Seats[0].Territories);
        Assert.Equal(11, view.Seats[1].Territories);
        Assert.Equal(new[] { 6 }, view.RecentBattles[1].DefenseDice);
        Assert.Equal(1, view.RecentBattles[1].AttackerLosses);
        Assert.Equal(new[] { 4, 4, 2 }, view.RecentBattles[2].AttackDice);
        Assert.Equal(new[] { 2 }, view.RecentBattles[2].DefenseDice);
        Assert.True(view.RecentBattles[2].Captured);
        Assert.Empty(view.LegalActions.Attacks);
        Assert.False(view.LegalActions.CanEndAttack);
        Assert.False(view.LegalActions.CanEndTurn);
        AssertNoActions(View(pending, 1));
        var closed = View(pending, 0, playing: false);
        Assert.Null(closed.TurnSeat);
        AssertNoActions(closed);
        Reject(pending, 0, new(Attack, 1, 3, 1));
        Reject(pending, 0, new(EndAttack));
        Reject(pending, 0, new(Occupy, From: 1, Count: 1));
        Reject(pending, 0, new(Occupy, To: 0, Count: 1));
        Reject(pending, 0, new(Occupy, Count: 0));
        Reject(pending, 0, new(Occupy, Count: 7));
        Reject(pending, 1, new(Occupy, Count: 1), ConquestRejection.NotYourTurn);

        var original = Apply(pending, 0, new(Occupy, Count: 6));
        Assert.Equal(original, Apply(FinishOpeningCapture(first), 0, new(Occupy, Count: 6)));
        var occupied = View(original, 0);
        Assert.Equal("attack", occupied.Phase);
        Assert.Equal(1, occupied.Territories[1].Troops);
        Assert.Equal(6, occupied.Territories[0].Troops);
        Assert.Equal(JsonSerializer.Serialize(view.RecentBattles, Wire), JsonSerializer.Serialize(occupied.RecentBattles, Wire));
        Assert.Null(occupied.LegalActions.Occupy);
        Reject(original, 0, new(Occupy, Count: 1));
    }

    [Fact]
    public void FortifyCrossesAnOwnedChainButNotEnemyTerritoryAndEndsTheTurn()
    {
        var saved = Apply(DeployAll(Start(2, 148), to: 7), 0, new(EndAttack));
        var before = View(saved, 0);
        Assert.Equal("fortify", before.Phase);
        Assert.DoesNotContain(8, before.Territories[7].Neighbors);
        Assert.Contains(6, before.Territories[7].Neighbors);
        Assert.Contains(8, before.Territories[6].Neighbors);
        var route = Assert.Single(before.LegalActions.Fortifies, move => move.From == 7 && move.To == 8);
        Assert.DoesNotContain(before.LegalActions.Fortifies, move => move.From == 0 && move.To == 21);
        Reject(saved, 0, new(Fortify, 0, 21, 1));
        Reject(saved, 0, new(Fortify, 7, 7, 1));
        Reject(saved, 0, new(Fortify, 7, 8, route.Max + 1));

        var advanced = Apply(saved, 0, new(Fortify, 7, 8, route.Max));
        var after = View(advanced, 1);
        Assert.Equal("deploy", after.Phase);
        Assert.Equal(1, after.TurnSeat);
        Assert.Equal(2, after.Turn);
        Assert.Equal(1, after.Territories[7].Troops);
        Assert.Equal(before.Territories[8].Troops + route.Max, after.Territories[8].Troops);
        Assert.Equal(DraftOnBoard(after, 1), after.Reinforcements);
        Reject(advanced, 0, new(Fortify, 7, 8, 1), ConquestRejection.NotYourTurn);
    }

    [Theory]
    [InlineData(false, null)]
    [InlineData(true, 0)]
    public void Turn120RemainsPlayableThenEndsByTerritoriesWithNoTroopTiebreak(bool capture, int? winner)
    {
        var saved = Apply(DeployAll(Start(2, 0), to: 1), 0, new(Attack, 1, 0, 3));
        if (capture) saved = Apply(FinishOpeningCapture(saved), 0, new(Occupy, Count: 1));
        saved = PassAfterAttack(saved, 0);
        for (var turn = 2; turn < 120; turn++)
            saved = PassAfterAttack(DeployAll(saved, seat: (turn - 1) % 2), (turn - 1) % 2);

        var before = View(saved, 1);
        Assert.Equal("deploy", before.Phase);
        Assert.Equal(120, before.Turn);
        Assert.Equal(1, before.TurnSeat);
        saved = Apply(DeployAll(saved, seat: 1), 1, new(EndAttack));
        var move = View(saved, 1).LegalActions.Fortifies[0];
        var fromTroops = View(saved, 1).Territories[move.From].Troops;
        var finished = Apply(saved, 1, new(Fortify, move.From, move.To, move.Max));
        var view = View(finished, 0);
        Assert.Equal(120, view.Turn);
        Assert.Equal("finished", view.Phase);
        Assert.Equal("turnLimit", view.EndReason);
        Assert.Equal(winner, view.WinnerSeat);
        Assert.Null(view.TurnSeat);
        Assert.Equal(fromTroops - move.Max, view.Territories[move.From].Troops);
        if (!capture) Assert.NotEqual(view.Seats[0].Troops, view.Seats[1].Troops);
        AssertNoActions(view);
        Reject(finished, 1, new(EndTurn), ConquestRejection.Finished);
    }

    [Fact]
    public void BotBatchStopsAtTheFirstLivingHumanHonorsCancellationAndFinishesWithNoHumans()
    {
        var opening = Start(6, 4);
        Assert.Equal(opening, PlayBotsUntil(opening, seat => seat == 0));
        var afterFirst = PassAfterAttack(DeployAll(opening), 0);
        var advanced = PlayBotsUntil(afterFirst, seat => seat is 0 or 3);
        var human = View(advanced, 3);
        Assert.Equal(3, human.TurnSeat);
        Assert.Equal(4, human.Turn);
        Assert.Equal("deploy", human.Phase);
        Assert.Equal(advanced, PlayBotsUntil(afterFirst, seat => seat is 0 or 3));

        using var source = new CancellationTokenSource();
        Assert.Throws<OperationCanceledException>(() => PlayBotsUntil(afterFirst, _ =>
        {
            source.Cancel();
            return false;
        }, source.Token));
        Assert.Throws<OperationCanceledException>(() => Start(2, 0, source.Token));
        var ended = PlayBotsUntil(opening, _ => false);
        Assert.Equal(ended, PlayBotsUntil(opening, _ => false));
        var finished = View(ended, 0);
        Assert.Equal("finished", finished.Phase);
        Assert.Equal("turnLimit", finished.EndReason);
        Assert.Equal(120, finished.Turn);
        AssertNoActions(finished);
    }

    [Fact]
    public void LiveBattlesEliminateSeatsAndFinalOccupationSettlesConquest()
    {
        var opening = Start(3, 0);
        var saved = opening;
        var history = new List<string>();
        var attacksThisTurn = 0;
        var inputCount = 0;
        var skippedEliminated = false;
        var testedEliminatedHuman = false;
        var finalOccupation = false;
        while (View(saved, 0).TurnSeat is int seat)
        {
            Assert.InRange(++inputCount, 1, 1_080);
            var before = View(saved, seat);
            var action = ConquestBot.Choose(before);
            var next = Apply(saved, seat, action);
            var after = View(next, seat);
            if (action.Kind == Attack)
            {
                Assert.InRange(++attacksThisTurn, 1, 3);
                var battle = after.RecentBattles[^1];
                history.Add(JsonSerializer.Serialize(battle, Wire));
                Assert.Equal(history.TakeLast(16), after.RecentBattles.Select(row => JsonSerializer.Serialize(row, Wire)));
                if (battle.Captured && before.Seats[battle.DefenderSeat].Territories == 1)
                {
                    var lost = after.Seats[battle.DefenderSeat];
                    Assert.True(lost.Eliminated);
                    Assert.Equal(0, lost.Territories);
                    Assert.Equal(0, lost.Troops);
                    if (!testedEliminatedHuman)
                    {
                        var advanced = PlayBotsUntil(next, candidate => candidate == lost.Seat);
                        Assert.Equal("finished", View(advanced, lost.Seat).Phase);
                        testedEliminatedHuman = true;
                    }
                }
                if (after.Seats.Count(player => !player.Eliminated) == 1)
                {
                    Assert.Equal("occupy", after.Phase);
                    Assert.Equal(seat, after.TurnSeat);
                    Assert.Null(after.WinnerSeat);
                    Assert.Equal(0, after.Territories[battle.To].Troops);
                    Reject(next, seat, new(EndAttack));
                    var won = View(Apply(next, seat, new(Occupy, Count: 1)), seat);
                    Assert.Equal("finished", won.Phase);
                    Assert.Equal("conquest", won.EndReason);
                    Assert.Equal(seat, won.WinnerSeat);
                    Assert.Null(won.TurnSeat);
                    Assert.Equal(1, won.Territories[battle.To].Troops);
                    Assert.All(won.Territories, site => Assert.Equal(seat, site.Seat));
                    AssertNoActions(won);
                    finalOccupation = true;
                }
            }
            if (after.Turn != before.Turn)
            {
                Assert.Equal(before.Turn + 1, after.Turn);
                attacksThisTurn = 0;
                var expected = (seat + 1) % after.Seats.Length;
                while (after.Seats[expected].Eliminated)
                {
                    skippedEliminated = true;
                    expected = (expected + 1) % after.Seats.Length;
                }
                Assert.Equal(expected, after.TurnSeat);
            }
            saved = next;
        }
        Assert.True(history.Count > 16);
        Assert.True(testedEliminatedHuman);
        Assert.True(skippedEliminated);
        Assert.True(finalOccupation, $"Bot game ended at turn {View(saved, 0).Turn} by {View(saved, 0).EndReason}.");
        Assert.Equal(saved, PlayBotsUntil(opening, _ => false));
    }

    [Fact]
    public void ProjectionHasOnlyCommittedBattlesAndPublicFields()
    {
        var starting = Start(2, 0);
        var attacking = DeployAll(starting, to: 1);
        var pending = FinishOpeningCapture(Apply(attacking, 0, new(Attack, 1, 0, 3)));
        using var wire = JsonDocument.Parse(JsonSerializer.Serialize(View(pending, 1), Wire));
        var root = wire.RootElement;
        Assert.Equal(new[] { "endReason", "legalActions", "phase", "recentBattles", "regions", "reinforcements", "seats", "territories",
            "turn", "turnSeat", "winnerSeat" }, Keys(root));
        Assert.Equal(new[] { "attacks", "canEndAttack", "canEndTurn", "deploy", "fortifies", "occupy" }, Keys(root.GetProperty("legalActions")));
        Assert.Equal(3, root.GetProperty("recentBattles").GetArrayLength());
        var battle = root.GetProperty("recentBattles")[2];
        Assert.Equal(new[] { "attackDice", "attackerLosses", "attackerSeat", "captured", "defenderLosses", "defenderSeat", "defenseDice",
            "from", "to", "turn" }, Keys(battle));
        Assert.Equal(0, battle.GetProperty("to").GetInt32());
        Assert.True(battle.GetProperty("captured").GetBoolean());
        Assert.Equal(new[] { 4, 4, 2 }, battle.GetProperty("attackDice").EnumerateArray().Select(face => face.GetInt32()));
        Assert.False(wire.RootElement.GetRawText().Contains("random", StringComparison.OrdinalIgnoreCase));
        Assert.DoesNotContain("checkpoint", wire.RootElement.GetRawText(), StringComparison.OrdinalIgnoreCase);
        Assert.True(Start(6) != Start(6));

        static string[] Keys(JsonElement value) => [.. value.EnumerateObject().Select(property => property.Name).Order(StringComparer.Ordinal)];
    }

    [Fact]
    public void EveryCheckpointReaderRejectsCorruptOrNoncanonicalDocuments()
    {
        var opening = Start(2, 0);
        var pending = FinishOpeningCapture(Apply(DeployAll(opening, to: 1), 0, new(Attack, 1, 0, 3)));
        var advanced = PassAfterAttack(Apply(pending, 0, new(Occupy, Count: 1)), 0);
        var bad = new[]
        {
            string.Empty, "{", $"{opening}\n",
            opening.Replace("\"Version\":1", "\"Version\":2", StringComparison.Ordinal),
            opening.Replace("\"Version\":1", "\"Version\":1,\"Version\":1", StringComparison.Ordinal),
            opening.Replace("\"Game\":\"conquest\"", "\"Game\":\"other\"", StringComparison.Ordinal),
            opening.Replace("\"BattleCursor\":0", "\"Unknown\":0,\"BattleCursor\":0", StringComparison.Ordinal),
            Edit(opening, state => state.Remove("TurnSeat")),
            Edit(opening, state => state["RandomKey"] = "not-a-key"),
            Edit(opening, state => state["Holdings"]![1]!["Seat"] = 1),
            Edit(opening, state => state["Holdings"]![1]!["Troops"] = int.MaxValue),
            Edit(opening, state => state["Reinforcements"] = 0),
            Edit(opening, state => state["TurnSeat"] = 1),
            Edit(opening, state => state["BattleCursor"] = 1),
            Edit(pending, state => state["Phase"] = 6),
            Edit(pending, state => state["Holdings"]![2]!["Troops"] = 0),
            Edit(pending, state => state["RecentBattles"]![2]!["Turn"] = 2),
            Edit(pending, state => state["RecentBattles"]![2]!["Captured"] = false),
            Edit(pending, state => state["RecentBattles"]![2]!["AttackDice"]![0] = 5),
            Edit(advanced, state => state["TurnSeat"] = 0)
        };
        foreach (var checkpoint in bad)
        {
            Assert.Throws<InvalidDataException>(() => View(checkpoint, 0));
            Assert.Throws<InvalidDataException>(() => Apply(checkpoint, 0, new(EndAttack)));
            Assert.Throws<InvalidDataException>(() => PlayBotsUntil(checkpoint, _ => false));
        }

        static string Edit(string checkpoint, Action<JsonObject> edit)
        {
            var json = JsonNode.Parse(checkpoint)!.AsObject();
            edit(json["State"]!.AsObject());
            return json.ToJsonString();
        }
    }

    private static string DeployAll(string saved, int seat = 0, int? to = null)
    {
        var view = View(saved, seat);
        return Apply(saved, seat, new(Deploy, To: to ?? view.LegalActions.Deploy[0].To, Count: view.Reinforcements));
    }

    private static string FinishOpeningCapture(string afterFirst) =>
        Apply(Apply(afterFirst, 0, new(Attack, 1, 0, 3)), 0, new(Attack, 1, 0, 3));

    private static string PassAfterAttack(string saved, int seat) => Apply(Apply(saved, seat, new(EndAttack)), seat, new(EndTurn));

    private static void Reject(string saved, int seat, ConquestAction action, ConquestRejection reason = ConquestRejection.IllegalAction) =>
        Assert.Equal(reason, Assert.Throws<ConquestRejectedException>(() => Apply(saved, seat, action)).Reason);

    private static int DraftOnBoard(ConquestPosition view, int seat) =>
        Math.Max(3, view.Seats[seat].Territories / 3)
        + view.Regions.Where(region => view.Territories.Where(site => site.Region == region.Id).All(site => site.Seat == seat)).Sum(region => region.Bonus);

    private static HashSet<int> Reachable(IReadOnlyList<ConquestTerritory> sites, int start, Predicate<ConquestTerritory> allowed)
    {
        var visited = new HashSet<int> { start };
        var queue = new Queue<int>();
        queue.Enqueue(start);
        while (queue.TryDequeue(out var here))
            foreach (var next in sites[here].Neighbors)
                if (allowed(sites[next]) && visited.Add(next)) queue.Enqueue(next);
        return visited;
    }

    private static void AssertNoActions(ConquestPosition view)
    {
        Assert.Empty(view.LegalActions.Deploy);
        Assert.Empty(view.LegalActions.Attacks);
        Assert.Null(view.LegalActions.Occupy);
        Assert.Empty(view.LegalActions.Fortifies);
        Assert.False(view.LegalActions.CanEndAttack);
        Assert.False(view.LegalActions.CanEndTurn);
    }
}
