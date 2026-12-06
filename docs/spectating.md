# Watch a table

Watching is available only in Jade Court. It does not create an account, guest,
seat, or subscription. Open `/portal/watch/` (or `/game-portal/watch/`) to find
public Mahjong, board, and seated games without a host link. A public table is
automatically listed and watchable, even if it has no seat available.

Watching an invite-only table requires a host's watch link.
Private tables aren't discoverable by player or friendship; that would require
a separate, mutual opt-in access model. Browser-local games and private solo
saves cannot be shared.

Once Mahjong starts, spectators see the four-seat Changsha table: nameplates,
face-down racks, the wall count, exposed calls and opening evidence, and each
seat's discard river. The Hall dial marks the current turn or public claim
source. Open **Read public tiles** to see a larger view of the same visible tiles.
The final board stays in view between hands and at match end, with the result
and, between hands, who will deal next. Active play polls about every 2.5 seconds;
it never guesses move order from missed revisions. Watching pauses polling
in a hidden tab and removes the board if the link or public table becomes
unavailable.

After Hold’em is dealt, watchers see the same felt, dealer and turn markers,
pot, five community slots, and current-street commitments beside each seat.
Seat zero stays on the near side for all watchers. Dealt seats show only
face-down cards, including at a showdown, and the watch table has no game
controls. While waiting, it still shows the public roster.

The host shares `watch/#watch=<code>` relative to the portal mount. The fragment
stays in the browser; the watcher sends the code only in a POST body. Treat the
link as a bearer secret: anyone who receives it can forward it.

## HTTP

Both POSTs require one same-origin `Origin` and a JSON object of at most 4 KiB.
Reads do not require credentials, and the GETs do not require `Origin`.
All responses use `Cache-Control: no-store`; none sets cookies. The GETs share
the same per-address rate limit as `POST /api/watch/read`.

| Route (relative to mount) | Request → success |
| --- | --- |
| `GET /api/watch/directory` | `200 {groups:[{game,tables:[{tableId,hostName,status,occupiedSeats,totalSeats,botSeats,join,matchHands?}]}]}`. Lists current public shared tables grouped by catalog game. |
| `GET /api/watch/public/{game}/{tableId}` | The watch snapshot below, for a current public board or seated table. |
| `GET /api/watch/public` | `200 {tables:[{roomId,hostName,status,occupiedSeats,botSeats,matchHands}]}` for public Mahjong only. |
| `GET /api/watch/public/{roomId}` | The watch snapshot below, for one current public Mahjong room. |
| `POST /api/watch/link` | `{game,tableId,enabled}` → `{code}`. The current host must already be signed in as a guest or account. `enabled:true` returns a 32-character lower-case hex code; `enabled:false` returns `null`. |
| `POST /api/watch/read` | `{code}` → the watch snapshot below. No identity is required. |

The grouped directory sorts groups by game slug and rows by `tableId`, omitting
empty groups. It includes unexpired public tables with a current human host in
`waiting` or `playing`, plus Mahjong in `betweenHands`. It returns only the
current host's name, never other names or credentials. `botSeats` counts seated
bots, not seats available to join; `matchHands` is present only for Mahjong.
IDs are exact locators: 22 base64url characters for Mahjong, 32 lower-case hex
characters for board or seated games. Neither type of ID is an invite.

The `join` value is a hint, not seat admission or a reservation:

- `"seat"`: a normal open waiting seat; use [the appropriate player join endpoint](portal-api.md#public-tables).
- `"bot"`: Mahjong only; explicitly send `takeBot:true` to replace an eligible bot.
- `"rated"`: an open rated Chess seat, requiring a verified session and explicit consent.
- `null`: no new player can join now.

The previous `GET /api/watch/public` still returns up to 64 Mahjong rooms in
`roomId` order with its original shape, separately from [`GET /api/rooms`](protocol.md#http).
Each public snapshot read checks the exact game, visibility, host, and expiry.
Completed tables are no longer listed, but their final positions remain
readable while public and unexpired. Closed tables are unavailable.

Use the catalog slug, including `holdem` and `word-tiles`, not the player API's
`poker` and `words` adapter names. Host controls act on the exact table. Reissuing
an active link returns the same code without extending its 24-hour lifetime.
Revoking commits before the response; re-enabling gives a new independent code.
Revocation only closes bearer-link access, not viewing of a public table.
Reads don't renew a guest, link or table, advance clocks, or run
bots. Links survive a server restart with the database and keys, but stop
working when the table expires, closes, is abandoned, or changes hosts. A
former host regaining the role cannot restore the old capability. A Mahjong
rematch or restart also invalidates the link; ordinary hand transitions don't.
A committed terminal position remains readable until invalidation, including
Chess resignation and Mahjong completion.

Errors use `{error:{code}}`: `400 invalid_request` for malformed bodies,
`401 not_authenticated` for host control without a current identity,
`403 forbidden` for an invalid origin, and `404 watch_unavailable` for absent,
expired, inaccessible or invalidated capabilities/targets, including malformed
public table locators. Rate limits and temporary database contention return `429 busy`.

## Snapshot

```text
{game, revision, status, seats:[{seat,name,bot,occupied}], turnSeat, position, takeBotRoomId?}
```

`status` is `waiting`, `playing` or `finished`; `turnSeat` is a zero-based seat
or `null`, and `position` is `null` while waiting. The revision is the outer
table revision (for Mahjong, the combined room and game revisions); it is for
display/polling, not a revision to submit on a player command.

The only room locator in a snapshot is `takeBotRoomId`, when the corresponding
public Mahjong room has a currently claimable bot. With a valid watcher
identity, a live Mahjong membership or release in the current hand hides this
option. The value is not a reservation or join credential. In the mounted
Mahjong client, a viewer must explicitly use the [existing WebSocket
`joinRoom` command](protocol.md#commands) with `{roomId,takeBot:true}`, subject
to all the ordinary admission checks. Private Mahjong, `betweenHands`,
finished tables and the other games never include `takeBotRoomId`.

The `position` fields are separately allowlisted; they are not player DTOs:

| Game | Position |
| --- | --- |
| Chess, Go, Reversi, Checkers, Chinese Checkers, Xiangqi, Gomoku | `rows`, `columns`, `cells:[{id,row,column,owner,piece}]`, `winners`, `scores` (array or null). |
| Mahjong | `handNumber`, `matchHands`, `rulesVersion`, `dealerSeat`, `phase` (`turn`, `claim`, or `settled`), `wallCount`, `paused`, `kongRoll` (null or `{seat,dice}`), `trigger` (null or `{seat,faces}`), `seats:[{seat,concealedCount,discards,melds,revealedTiles,total,tableTotal}]`, `settlement` (null or `{reason,nextDealerSeat,winners}`). Each `meld` is `{kind,method,fromSeat,tiles}`; concealed kongs have four null faces. `total` is the match score; `tableTotal` is the running score at that table. Between hands is `playing` with phase `settled`. |
| Hold'em | `handNumber`, `buttonSeat`, `street` (0–3, preflop through river), `potChips`, `matchWinnerSeat`, `board:[{rank,suit}]`, `seats:[{seat,stack,streetCommitted,handCommitted,dealtIn,folded,isAllIn}]`. No pocket or showdown cards. |
| Jade Letters | `rows`, `columns`, `variant`, `scores`, `rackSizes`, `bagCount`, `winners`, `board:[{row,column,seat,recent,tile:{letter,points,blank}}]`, `premiums:[{row,column,kind}]`. |
| Big Two | `winnerSeat`, `seats:[{seat,cardsRemaining}]`, `lastPlay` (null or `{seat,kind,cards:[{rank,suit}]}`). |
| Jade Harbors | `phase`, `turn`, `winnerSeat`, `lastRoll`, `tiles:[{id,x,y,resource,number,nodeIds}]`, `nodes:[{id,x,y,seat,level}]`, `routes:[{id,a,b,seat}]`, `seats:[{seat,points,resourceCount}]`. Resources on map tiles describe terrain, not players' holdings. |
| Koi-Koi | `phase`, `dealerSeat`, `round`, `totalRounds`, `matchWinnerSeat`, `field`, `drawnCard`, `seats:[{seat,handCount,captured,score,continued}]`, `result` (null or `{winnerSeat,points}`). Public cards use `{id,month,kind,name}`. |
| Farkle | `phase`, `scores`, `dice`, `kept` (indexes into `dice`), `diceToRoll`, `turnPoints`, `winners`. |
| Backgammon | `points`, `bar`, `off`, `dice`, `remaining`, `openingRoll`, `winner`. |
| Conquest | `phase`, `turn`, `winnerSeat`, `endReason`, `regions:[{id,name,bonus}]`, `territories:[{id,name,region,x,y,seat,troops,neighbors}]`, `seats:[{seat,territories,troops,eliminated}]`. |
| Pool | `variant`, `turnSeat`, `seats:[{seat,side,group}]`, `ballInHand`, `balls:[{id,x,y,pocketed}]`, `targetBall`, `winners`, `finished`, `shotNumber`, `foul`, `motion` (null or `{frameMs,frames}` for the latest committed shot). Frames are arrays of the same public ball rows. |
| Craps | `phase`, `round`, `totalRounds`, `shooter`, `turnSeat`, `point`, `dice`, `rollNumber`, `seats:[{seat,stack,bet,stake,decided}]`, `winners`, `lastResult` (null or the [public roll recap](craps-rules.md#snapshot-contract)). |

Snapshots omit chat, private tiles/cards/resources, legal actions, random
inputs, raw checkpoints, guest IDs, join links, and rating/command receipts.
Mahjong's `revealedTiles` is only the existing public opening proof. The
spectator gets no decision windows or deadlines, replacement candidates or
stack selections, and no winning-hand inventory, even after settlement.
Pool never includes a caller's `actionMotion` trace in a watch snapshot.
Craps shows only committed dice; neither watching nor polling may roll or bet.
