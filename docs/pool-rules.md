# Pool

Jade Court plays one unranked, no-wager rack of **8-ball** or **9-ball**. One seat
is solo practice; two to four seats can be human or bot. Seats and sides are
numbered from zero: the even seats play together and the odd seats play together.
Seat 0 breaks from the fixed head spot. A shooter who retains the inning keeps
shooting. When the inning ends, the other side shoots, and the next teammate on
the outgoing side takes its next inning. For example, consecutive ended innings
with three seats give turns `0, 1, 2, 1, 0, …`. In practice the one seat always
shoots again until the rack ends.

## Shots and fouls

- Hit a legal object ball first, then pocket an object ball or make any ball
  bounce off a cushion. A cushion before first contact does not count. An object
  ball resting against a cushion does not count until it actually bounces. This
  rule also applies on the break.
- Pocketing the cue ball is a scratch. A scratch, no object contact, illegal
  first contact, or no pocket or cushion as required is a foul. Pocketed balls
  stay down except for the special respots below. On a foul the other side gets
  **ball in hand** (the same shooter in practice). A scratched cue remains
  pocketed in the result and is put back on the cloth for the next shot.
- With ball in hand, use the default clear head spot, or choose exact cue-ball
  center coordinates. Both coordinates are required for an explicit placement.
  The center must stay at least `0.022001` inside each outer edge and at
  least `0.063001` away from each pocket center and `0.044001` away from each live
  object ball center. If the head spot is occupied, the default is a clear grid
  point. Without ball in hand you shoot from the current cue position.

## 8-ball

The eight starts in the center of the triangle; the two rear corners are one
solid and one stripe. On the break any ball other than the eight is a legal
first contact, and a legal break with a group ball down retains the inning. If
the eight drops on the break, it is respotted regardless of foul. The break
never assigns groups.

On an open table, any solid (1–7) or stripe (9–15) is a legal first hit. The
first group ball pocketed on a legal non-break shot assigns its group to the
shooter’s side and the other group to the other side. Thereafter the shooter
must hit their group first as long as a ball in that group remains. A legal pot
of one or more of their group balls keeps the inning; an opponent-only pot does
not. Pots on a foul do not assign groups.

If your group is already gone **at the start of the shot**, hit the eight first
and call its pocket. If both groups have been exhausted while the table is still
open, the eight is likewise the target and must be called. A legal shot that
pockets the eight as called wins. Pocketing it early, in the wrong pocket, or
while fouling loses the rack. Pocketing the last group ball on the same shot
does not make the eight eligible. In solo practice a loss finishes the rack
with no winners.

## 9-ball

The one is at the apex of the diamond and the nine is in the center. Hit the
lowest ball still on the table first, including on the break. Any legal object
pot retains the inning; any legal shot that pockets the nine wins, including a
combination off the lowest ball or a nine on the break. A fouled nine is
respotted and the foul gives ball in hand as usual. There are no called pockets.

The eight/nine respot uses the foot spot, then clear points along the rack line
toward the foot cushion and back toward the head cushion, then clear grid
points. These are house rules: there is no WPA break quota or break box,
push-out, formal three-foul rule, jump, massé, or cue spin (English).

## Engine and motion contract

`PoolGame` is a deterministic .NET engine. `Start(variant, players, seed)` accepts
`eight-ball` or `nine-ball` and 1–4 seats. It returns a trusted version-1 string
checkpoint; `Shoot(checkpoint, seat, shot, stop)` returns the next checkpoint.
Each stroke starts from a settled table, is cancellable, and changes no state
unless its result is saved by the caller. Invalid actions throw
`ArgumentException`; invalid checkpoints throw `InvalidDataException`. The rack
seed and side rotation cursors are not public. Save only the checkpoint, not a
client-supplied position.

- A shot is `{angle, power, cueX?, cueY?, pocket?}`. Angle is finite radians in
  `[0, 2π)`, measured from `+X` toward `+Y`. Power is finite in `(0, 1]`.
  `pocket` is required exactly when the eight is the target and rejected
  otherwise. Its index is 0–5.
- The cloth is `2 × 1`, with `X` along its length (positive right), `Y` across
  it, and ball radius `0.022`. Pocket indices in order are `(0,0)`, `(1,0)`,
  `(2,0)`, `(0,1)`, `(1,1)`, `(2,1)`. A ball drops on entering a pocket circle
  of radius `0.063`; its saved center then equals that pocket’s center.
- `View(checkpoint)` returns `{variant, turnSeat, seats, ballInHand, balls,
  targetBall, winners, finished, shotNumber, foul, motion}`. `seats` entries
  are `{seat, side, group}`, with group `solids`, `stripes`, or `null`. `balls`
  entries are `{id, x, y, pocketed}`, in ID order with cue `0`. `targetBall`
  is the lowest unpocketed object ball in live 9-ball, `8` when the live
  shooter is on the eight, or `null`. Finished racks have `turnSeat: null`
  and `ballInHand: false`. `winners` lists the winning seats in seat order,
  or is empty for live racks and solo losses. `shotNumber` starts at zero.
  `foul` is `null` or one of `scratch`, `no_contact`, `wrong_first`, `no_rail`,
  in that precedence. An early or wrong-pocket eight can lose with no foul.
- `motion` is `null` before the first shot and otherwise `{frameMs, frames}` for
  the last shot. Each of the 2–40 frames contains the same ID-ordered ball
  records. Frame 0 is after cue placement and before the strike. Intermediate
  positions are samples of the simulation, rounded to `0.0001` table units.
  The last frame matches `balls` exactly. A drop can be shown at the pocket,
  and a respot is a snap back onto the table in the final frame, not travel
  from the pocket. The end of real movement can occur before the last sample.
- `Bot(checkpoint)` uses the same public positions and rules: it looks for
  straight pots with a cut contact, then a firm direct hit or a one-cushion
  kick. It can call a pocket and place the cue in hand. A blocked target or
  an imperfect cut can still result in a foul.

With at least one human seat, a bot sequence takes at most 17 shots in 8-ball
or 11 in 9-ball before a human is up or the rack ends. Each retained shot puts
down a group ball or a non-nine object ball, respectively. If no bot retains,
at most three bot innings can end before a human is up (the single seat on the
odd side in three-seat play can shoot twice in that span).

The simulator sweeps moving discs, cushions and pocket openings between
10 ms cloth-friction updates. Equal-time events resolve pockets, then ball
contacts, then cushions; ties of the same kind use ball/feature index order.
The planar model omits spin and cushion jaws. Work is capped at 480 ticks and
4,096 impacts per stroke (settling at the last simulated position at a cap);
checkpoints are capped at 16,384 characters. The equal-mass, frictionless
ball-to-ball exchange is adapted from [Pooltool][pooltool] under Apache-2.0
([notice](../scripts/licenses/Pooltool-NOTICE.txt)). The rest of the physics,
rules and bot are Jade Court’s; no Pooltool runtime or assets are used.

[pooltool]: https://github.com/ekiefl/pooltool/blob/fbcd0c9a7ad04a86cc4eb73751525d0c160bc085/pooltool/physics/resolve/ball_ball/frictionless_elastic/__init__.py
