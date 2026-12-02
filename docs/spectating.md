# Watch a table

Watching is available only in Jade Court. It does not create an account, guest,
seat, or subscription. Share links to a single table; there is no watch
directory, and public Mahjong still requires a host's watch link to see play.
Browser-local games and private solo saves cannot be shared.

The canonical shell is `/portal/watch/` (or `/game-portal/watch/` with that
mount). The host shares `watch/#watch=<code>` relative to the portal mount.
The fragment stays in the browser; the watcher sends the code only in a POST
body. Treat the link as a bearer secret: anyone who receives it can forward it.

## HTTP

Both POSTs require one same-origin `Origin` and a JSON object of at most 4 KiB.
All responses use `Cache-Control: no-store`. Neither endpoint sets cookies.

| Route (relative to mount) | Request → success |
| --- | --- |
| `POST /api/watch/link` | `{game,tableId,enabled}` → `{code}`. The current host must already be signed in as a guest or account. `enabled:true` returns a 32-character lower-case hex code; `enabled:false` returns `null`. |
| `POST /api/watch/read` | `{code}` → the watch snapshot below. No identity is required. |

Use the catalog slug, including `holdem` and `word-tiles`, not the player API's
`poker` and `words` adapter names. Host controls act on the exact table. Reissuing
an active link returns the same code without extending its 24-hour lifetime.
Revoking commits before the response; re-enabling gives a new independent code.
Polls don't renew a link or table, advance clocks, or run bots. Links survive a
server restart with the database and keys, but stop working when the table
expires, closes, is abandoned, or changes hosts. A former host regaining the
role cannot restore the old capability. A Mahjong rematch or restart also
invalidates the link; ordinary hand transitions don't. A committed terminal
position remains readable until invalidation, including Chess resignation and
Mahjong completion.

Errors use `{error:{code}}`: `400 invalid_request` for malformed bodies,
`401 not_authenticated` for host control without a current identity,
`403 forbidden` for an invalid origin, and `404 watch_unavailable` for absent,
expired, inaccessible or invalidated capabilities/targets. Rate limits and
temporary database contention return `429 busy`.

## Snapshot

```text
{game, revision, status, seats:[{seat,name,bot,occupied}], turnSeat, position, takeBotRoomId?}
```

`status` is `waiting`, `playing` or `finished`; `turnSeat` is a zero-based seat
or `null`, and `position` is `null` while waiting. The revision is the outer
table revision (for Mahjong, the combined room and game revisions); it is for
display/polling, not a revision to submit on a player command.

The only room locator returned is `takeBotRoomId`, when the corresponding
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
| Mahjong | `handNumber`, `dealerSeat`, `phase` (`turn`, `claim`, or `settled`), `wallCount`, `paused`, `seats:[{seat,concealedCount,discards,melds,total}]`, `settlement` (null or `{reason,nextDealerSeat,winners}`). Each `meld` is `{kind,method,fromSeat,tiles}`; concealed kongs have four null faces. Between hands is `playing` with phase `settled`. |
| Hold'em | `handNumber`, `buttonSeat`, `street` (0–3, preflop through river), `potChips`, `matchWinnerSeat`, `board:[{rank,suit}]`, `seats:[{seat,stack,streetCommitted,handCommitted,dealtIn,folded,isAllIn}]`. No pocket or showdown cards. |
| Jade Letters | `rows`, `columns`, `variant`, `scores`, `rackSizes`, `bagCount`, `winners`, `board:[{row,column,seat,recent,tile:{letter,points,blank}}]`, `premiums:[{row,column,kind}]`. |
| Big Two | `winnerSeat`, `seats:[{seat,cardsRemaining}]`, `lastPlay` (null or `{seat,kind,cards:[{rank,suit}]}`). |
| Jade Harbors | `phase`, `turn`, `winnerSeat`, `lastRoll`, `tiles:[{id,x,y,resource,number,nodeIds}]`, `nodes:[{id,x,y,seat,level}]`, `routes:[{id,a,b,seat}]`, `seats:[{seat,points,resourceCount}]`. Resources on map tiles describe terrain, not players' holdings. |
| Koi-Koi | `phase`, `dealerSeat`, `round`, `totalRounds`, `matchWinnerSeat`, `field`, `drawnCard`, `seats:[{seat,handCount,captured,score,continued}]`, `result` (null or `{winnerSeat,points}`). Public cards use `{id,month,kind,name}`. |
| Farkle | `phase`, `scores`, `dice`, `kept` (indexes into `dice`), `diceToRoll`, `turnPoints`, `winners`. |
| Backgammon | `points`, `bar`, `off`, `dice`, `remaining`, `openingRoll`, `winner`. |
| Conquest | `phase`, `turn`, `winnerSeat`, `endReason`, `regions:[{id,name,bonus}]`, `territories:[{id,name,region,x,y,seat,troops,neighbors}]`, `seats:[{seat,territories,troops,eliminated}]`. |

Snapshots omit chat, private tiles/cards/resources, legal actions, random
inputs, raw checkpoints, guest IDs, join links, and rating/command receipts.
