# Conquest

Take and hold territory on an original map of six regions. A match has 2–6
seats, filled by guests or bots. Troops and results belong to the match; there
are no stakes or rewards with cash value.

## The atlas and opening

Each of the six regions contains four connected territories. Site IDs are 0–23
and region IDs are 0–5, with a region's four IDs consecutive. Lines are two-way
connections. The atlas's integer `x` and `y` positions range from 0 to 1000;
lines crossing region boundaries are still ordinary attack and movement routes.

The server shuffles the territories, deals them around the table from seat 0,
and stations one troop on each. It spreads the rest of each seat's starting
troops as evenly as possible, giving any remainder to that seat's earlier-dealt
territories. Every seat has the same starting troop total:

| Seats | Troops per seat |
| --- | --- |
| 2 | 40 |
| 3 | 35 |
| 4 | 30 |
| 5 | 25 |
| 6 | 20 |

Seat 0 starts turn 1 with a normal draft. Subsequent turns rotate in seat order
but skip any seat without territory.

## Take a turn

1. **Deploy.** Receive the greater of three troops or one for every three
   territories you own (rounded down), plus **two** for every full region.
   Put all the new troops on your own sites, together or split across sites.
2. **Attack, or end attacking.** Attack from one of your territories into an
   adjacent rival's territory. Choose one to three dice, always leaving one
   troop stationed. The defender automatically rolls up to three dice, one
   per troop. Compare the highest faces first, then pair the next highest
   until one side runs out. Each pair costs the lower side a troop; a tie
   costs the attacker a troop. A battle is one roll, not a series.
3. **Occupy every capture.** Removing the last defending troop immediately
   transfers ownership. Before doing anything else, move at least one
   surviving troop from the attacking site to the captured site, leaving
   at least one behind. Even the last capture must be occupied; then the
   player who owns all 24 sites wins.
4. **Fortify or pass.** After ending attacks, make at most one move from an
   owned site to any other site connected by an entirely owned path. Move any
   positive number of troops as long as one stays behind. The move or pass
   ends the turn.

If turn 120 ends without a conquest, the seat with the most territories wins.
Tied leaders draw: troop counts and seat order do not break a tie.

## Saves and bots

The server saves the versioned board, phase, private random key and attack
cursor. Resuming a pending occupation does not repeat the roll. Domain-separated
keyed samples and rejection sampling preserve exact replay while providing
unbiased six-sided dice. Production games use a cryptographic key generated on
the server; the test seed is not a game option.

The public position includes the board, troop counts and at most the last 16
committed battles, oldest first, including each side's sorted dice, losses and
whether ownership changed. It never includes the checkpoint, random key, cursor,
or future rolls. Only the current seat gets legal actions. Finished and closed
tables have no active seat or legal actions.

Bots use their own public position and legal actions, favoring concentrated
fronts, plausible battles, and moving idle troops to the frontier. They spend a
draft in one action, make at most three attacks and occupy each capture, end
attacks, then fortify or pass. An advance stops at the next living human or
the end of the match, with a maximum of nine actions per turn and 1,080 per
advance even when no human is left.

## Sources and adaptations

The rules reference is [Argos Open Tech's Conquest, pinned revision
`d0dbaa8`](https://github.com/argosopentech/Conquest/tree/d0dbaa8fb50ef9348a8910cac2c80e453c99bd0a),
copyright © 2021 Argos Open Tech, [MIT
License](https://github.com/argosopentech/Conquest/blob/d0dbaa8fb50ef9348a8910cac2c80e453c99bd0a/LICENSE).
The native engine implements the observed rules independently and includes no
upstream Godot code, networking, artwork, fonts or audio.

Unlike the reference's manual placement, Jade Court uses one automatic deal
and balanced garrisons. This atlas replaces the reference map and regional
bonuses; it has no first-turn bonus for later seats. Spending the full draft
enters attack immediately. Jade Court requires occupation of the final capture
and adds the 120-turn limit so a stalled match still settles.

[Domination](https://sourceforge.net/projects/domination/) is a design reference
for bot placement and frontier play, not a code or asset source. Capital,
mission, card, variant and marketplace modes are outside this port.
