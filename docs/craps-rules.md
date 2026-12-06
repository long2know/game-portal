# Craps rules

Play solo, with other players (up to 12 seated), or fill seats with bots. Each
seat starts with **100 play chips**. Chips are points for this match only:
they have no monetary value and cannot be purchased, cashed out, or transferred.

## A round

1. The table shows a shooter, starting at seat 0. Starting with the shooter and
   moving clockwise, each seat with chips must choose **Pass**, **Don't Pass**, or
   **Sit out**. Either line takes any whole amount from 1 through your available
   stack. A seat with no chips automatically sits out.
2. Once everyone has decided, any seated human can request **Roll** for the shown
   shooter, even if the shooter is a bot or the person requesting the roll sat
   out. The table rolls two dice, even when nobody put chips on a line. No
   betting decisions can change until the round ends.
3. Use the first roll (the *come-out*) to settle the lines or set a point:

   | Come-out total | Pass | Don't Pass |
   | --- | --- | --- |
   | 7 or 11 | Wins | Loses |
   | 2 or 3 | Loses | Wins |
   | 12 | Loses | Push (stake returned) |
   | 4, 5, 6, 8, 9, or 10 | Sets the point | Sets the same point |

4. With a point set, roll again. Repeating the point wins Pass and loses Don't
   Pass. Rolling 7 (*seven-out*) loses Pass and wins Don't Pass. Every other
   total leaves the point and the bets unchanged until the next roll.

A win returns the committed chips plus the same number in winnings (1:1). A push
returns only the committed chips. A loss returns nothing. After seven-out the
next seat clockwise becomes shooter, even if that seat has no chips. Otherwise
the current shooter stays. The settled dice and payout recap remain visible
when the next round opens for betting.

After **12 settled rounds**, the seat or seats with the most chips win. If every
stack reaches zero at settlement, the match ends immediately and the tied seats
share the result. Unsettled stakes don't count as being broke.

## Snapshot contract

The `JadeCourt.Games.Craps.CrapsGame` core starts with `Start(players)` and
returns a private checkpoint string. `Bet(checkpoint, seat, bet)` and
`Roll(checkpoint, seat, die1, die2)` each return a replacement checkpoint.
`CrapsBet` is `{kind,amount?}`: `pass` or `dont-pass` requires an integer stake,
and `skip` takes no amount (`null` in .NET). `Bot(checkpoint)` proposes one
deterministic legal bet or skip for the current bettor, without applying it.
`View(checkpoint)` and `Bot(checkpoint)` never roll or advance the match.

The following are exact camel-case projection fields from `View(checkpoint)`.
Seat numbers are zero-based, and all seat arrays are in seat order.

| Field | Meaning |
| --- | --- |
| `phase` | `betting`, `rolling`, or `finished` (`rolling` covers the come-out and an active point). |
| `round`, `totalRounds` | Current round (1-based), or last settled round if finished; round limit (12). |
| `shooter`, `turnSeat` | Shown shooter (the last shooter if finished); current betting seat or `null`. |
| `point` | Active point, or `null` when not established or after settlement. |
| `dice`, `rollNumber` | Latest accepted pair (or `[]` before any roll); count of accepted rolls in the match, initially zero. Betting does not change either field. |
| `seats` | `{seat,stack,bet,stake,decided}`. `stack` excludes committed `stake`. `bet` is `pass`, `dont-pass`, or `null`. A broke or sitting-out seat is decided with no line; an undecided funded seat has no line and `decided:false`. Settlement clears active bets and stakes. |
| `winners` | `[]` until finished, then every seat tied for highest stack. |
| `lastResult` | `null` before any settlement; otherwise the latest recap below, retained until the next settlement. |

`lastResult` is `{round,shooter,rollNumber,dice,total,point,outcome,reason,seats}`.
Its `rollNumber`, `dice`, and `total` refer to the **settling** roll, which can
differ from the table's latest roll. `point` is the point that was resolved, or
`null` on a come-out settlement.

| `reason` | `outcome` |
| --- | --- |
| `come-out-7-or-11`, `point-made` | `pass` |
| `come-out-2-or-3`, `seven-out` | `dont-pass` |
| `come-out-12` | `dont-pass-push` (only Don't Pass pushes; Pass loses) |

Each result seat is `{seat,bet,stake,outcome,returned,net,stack}`. `bet` is the
settled line or `null`. `outcome` is `win`, `loss`, `push`, or `sit-out`.
`returned` includes any stake returned at settlement; `net` is `returned`
minus `stake`; `stack` is the balance after settlement.

The host must authorize the actual member and supply authoritative dice (faces
1–6) for each roll, never accept faces from a client, and commit and project
each roll individually. The core only knows seat indices, not human or bot
identity. Invalid actions throw `ArgumentException`; invalid or unsupported
checkpoints throw `InvalidDataException`. The private checkpoint is versioned
and bounded: it stores each round's decisions, roll count, come-out dice and
last dice, not an animation log or future rolls. There is no per-point roll
limit; at the `Int32` match-counter ceiling further rolls are rejected without
changing the checkpoint or settling the point.
