# Jade Court game APIs

Set `GamePortal__Enabled=true` to enable the game APIs and portal shell (the native default is off).
`Portal__Enabled` is a legacy alias used only when `GamePortal__Enabled` is unset. With
`BASE_URL=/portal`, the base for assets, HTTP and WebSocket URLs is `/portal/`, including on
`/portal/chess/`, `/portal/go/`, `/portal/reversi/`, `/portal/checkers/`,
`/portal/chinese-checkers/`, `/portal/holdem/`, `/portal/solitaire/`, `/portal/sudoku/`,
`/portal/word-tiles/`, `/portal/farkle/`, `/portal/backgammon/`, `/portal/lantern-run/`, `/portal/seal-dash/`,
`/portal/xiangqi/`, `/portal/gomoku/`, `/portal/mahjong-solitaire/`, `/portal/big-two/`,
`/portal/koi-koi/`, `/portal/nonograms/`, `/portal/jade-harbors/`, `/portal/minesweeper/`, `/portal/conquest/`,
`/portal/pool/`, `/portal/craps/`,
the Daily Court feature at `/portal/daily-court/`, and the public Rules reader at
`/portal/rules/`. `/portal/mahjong/` and
its nested SPA routes serve the existing Changsha Mahjong client. The bare routes return
a 308 with the query intact. Browsers retain the original fragment because the redirect
does not supply one. Other shell
paths return 404. The build publishes `index.html` and `portal.html` outside `wwwroot`.
The same routes and redirects use `/game-portal/` when configured with `BASE_URL=/game-portal`.

The Rules reader is a static reference for the native catalog, including Daily
Court. Opening or filtering it does not call any game or session API or start a table.

Lantern Run has no game API, multiplayer rooms, or invite links. It runs in the browser
and stores only the local best finished score, separately for each mount such as `/portal/`
or `/game-portal/`. If local storage is unavailable the best lasts until the page is closed
or reloaded.

Seal Dash loads only same-origin static assets. It does not initialize guest,
account, social, or music requests for gameplay and has no API, private URLs,
server saves, or leaderboard. Its best progress per course is browser- and mount-local.

Ink Grids (`nonograms/`) also runs in the browser, with no game API, rooms, or invites.
Minesweeper (`minesweeper/`) loads only same-origin static assets, including a
module worker on the first No Guess reveal. It does not initialize guest, social,
or music controls and has no API, private URLs, server saves, or leaderboard.

Use a dedicated data volume for the portal (`GamePortal__DataDirectory`, `/data` in the
image). Its EF migrations preserve existing board, guest/profile and Mahjong data and add
shared seated-game tables and private solo saves to the portal's own SQLite file. The guest cookie and
its protection keys are shared across games within this app, not imported from the
original Mahjong installation. Keep the portal's database and keys together across
restarts. With `GamePortal__BehindHttpsProxy=true`, the HTTPS edge must preserve the
public `Host` and `/portal` path as for the existing Mahjong API.

Mahjong table lifecycle commands use the [authenticated Mahjong WebSocket
protocol](protocol.md#commands) at `/portal/ws`, not the HTTP table routes below.
A sole human host can restart a bot match in place or explicitly abandon the room
without a reservation; an ordinary leave from an ongoing match still reserves the seat.
The [public Mahjong join list](protocol.md#http) also shows full waiting and live public
tables with a claimable bot. Use `joinRoom` with `takeBot:true` to take one. A human
who uses `leaveRoom` with `replaceWithBot:true` in `playing` or `betweenHands`
permanently gives up their seat if another human remains. The same match continues
and the departing host role transfers. The attached host can `makePublic` with
`{roomId,expectedRoomRevision}` while waiting, playing, or between hands. This
preserves the match and invalidates the old invite URL. Join listing and admission remain
unavailable between hands. Recipient-bound invites are unchanged.

## Public tables

The anonymous [watch directory](spectating.md#http) groups all live public shared
tables by catalog game and includes tables that are full or otherwise cannot be
joined. Public visibility also enables anonymous watching without a link. The
legacy Mahjong watch reads and `/api/rooms` retain their existing contracts.

On board and seated table creation, optional `visibility` is exactly `"public"`
or `"invite"`. Omitted visibility and pre-upgrade tables are invite-only; there
is no visibility change after board or seated creation. Only a public table
can admit a new player by its ID; an invite-only table still requires a valid
share link or recipient-bound invitation. Watching a private table requires a
separate [host watch link](spectating.md).

Public joins require the normal guest or account session and same-origin POST.
Send `{game, tableId, acceptRated?}` to `/api/board/join`, or `{tableId}` to the
game's seated join endpoint (`/api/poker/join` for `holdem`, `/api/words/join`
for `word-tiles`, or the matching adapter for other seated games). These are
alternatives to the existing `{invite, acceptRated?}` (board) or `{invite}`
(seated) bodies, not additional fields on them. `game` is the exact board game
slug, and `tableId` is the exact 32-character lower-case hex ID from the
directory. A malformed body returns `invalid_request`; a private, expired, wrong
game, or no-longer-admitting table returns `room_not_found` for a new player.
Only waiting board and seated games with an open seat admit new players. They
never replace a bot mid-game. Valid members can retry the same public join
without changing seats, advancing play, or renewing the table. Mahjong still
uses the [WebSocket `joinRoom` command](protocol.md#commands).

## Accounts

Accounts are optional and portal-only. Guests can still use `POST /api/guest` to
play without email or registration. These account routes are relative to the
configured mount (such as `/portal/api/account/session` or
`/game-portal/api/account/session`). Session reads and all responses use
`Cache-Control: no-store`; every POST requires one same-origin `Origin` and a JSON
object of at most 4 KiB.

| Route | Request and response |
|---|---|
| `GET /api/account/session` | `200 {kind,signInAvailable,profile,statsPublished?}`; creates nothing and does not set cookies. `kind` is `anonymous`, `guest`, `account`, or `expired`. `profile` is the [guest DTO](protocol.md#http) for `guest` and `account`, or `null`. `statsPublished` is a boolean present only for `kind:"account"`. `signInAvailable` reflects the configured delivery and request transport, not mailbox availability. |
| `POST /api/account/code` | `{email}` → `202 {expiresAtUtc}` and a browser-bound challenge cookie. Use one bare email address; surrounding whitespace is trimmed and only the domain is case-folded. The response is the same for new and existing addresses. It means queued, not delivered. |
| `POST /api/account/verify` | `{code,remember,publishStats?}` (a string, a boolean and an optional boolean) → `200` with the session DTO and `kind:"account"`. A challenge expires in 10 minutes, permits five guesses and can be verified successfully only once. |
| `POST /api/account/sign-out` | `{}` → `200 {ok:true}`. Idempotently revokes only the supplied account session, invalidates the supplied challenge, and clears both identity cookies and the challenge cookie. The next guest entry can start fresh. |

Errors use `{error:{code}}`: `400 invalid_request` for an invalid body;
`400 invalid_code` for an incorrect, expired, used or wrong-browser code;
`403 forbidden` for an invalid origin; `409 already_signed_in` when an account
tries to send or verify a code; `429 busy` for rate limits; and
`503 sign_in_unavailable` when sign-in is disabled, requires HTTPS, or cannot
queue delivery. Sign out before signing into a different account.

First verification of a new email adopts the current guest's profile and
preserves server saves and seats; an anonymous browser receives a new profile.
Signing into an existing email restores that account's profile, without merging
or changing the browser's prior guest profile or saves. The same account can
play across browsers using one stable player identity. Browser-local games and
records do not sync. `POST /api/guest` with a current account only returns its
profile: it neither applies a fallback name nor sets or renews any cookie. Use
`PATCH /api/profile` to change the account's display name or preferences.

`publishStats:true` enables [public leaderboard visibility](player-stats.md#http-and-public-rankings)
only when verification creates a profile, including when it adopts a guest.
`false` or omission leaves a new profile private so older clients do not publish
without presenting the choice. Signing in to an existing account preserves its
current setting regardless of this field. Use `PATCH /api/account/stats/visibility`
to change that setting after sign-in.

The host-only `jade_account` cookie is `HttpOnly`, `SameSite=Lax`, mount-scoped,
and `Secure` under public HTTPS. The default is a browser-session cookie with an
absolute 12-hour server lifetime; `remember:true` persists up to 90 days. An
invalid or revoked account credential never falls back to a guest. After
adoption, pre-existing guest credentials for the adopted profile are no longer
accepted. Invalid account and adopted guest credentials cannot bootstrap or
access a profile; use sign-out to clear them. Mahjong leases issued to an account
are bound to its session. Sign-out, expiry, or adoption can end an old
connection without abandoning the saved seat. See the [operator setup](operations.md#optional-verified-email-accounts).

## Continue playing

`GET /api/saves` is portal-only, relative to `BASE_URL` (for example
`/portal/api/saves` or `/game-portal/api/saves`). It uses the shared portal read quota
and returns `Cache-Control: no-store`. Anonymous requests (including a malformed
guest cookie without an account credential) receive `{saves: []}` without setting
a cookie. An invalid account credential or a correctly signed guest cookie whose
profile no longer exists or is now registered returns `not_authenticated` (401).

The response is `{saves: [{game, tableId, variant, players, botDifficulty, canStartFresh}]}`,
sorted by `game`. Every entry includes all six keys, using `null` for inapplicable
setup fields. These are the caller's own resumptions: no position, seat options,
guest IDs, or invite credentials are included. Reading the list neither refreshes
expiry nor changes a save. Continue using the existing member endpoint or Mahjong
WebSocket `sync`; the list does not authorize a new membership or any write.

| Game | Target and setup fields | When `canStartFresh` is true |
| --- | --- | --- |
| Shared boards | Catalog game ID, `tableId`, `variant`, `players`, and `botDifficulty` only for bot Chess (`standard` by default). | The guest owns the bot table. Creating another with those options preserves the prior table. |
| Seated games | Catalog slug (`holdem`, `word-tiles`, `farkle`, `backgammon`, `big-two`, `koi-koi`, `jade-harbors`, `conquest`, `pool`, or `craps`), `tableId`, `players`, and `variant` for Pool only. | The guest owns the bot table or a one-seat Pool or Craps table. Create another with the same options; one-seat tables use `bots: false`. The prior table is unchanged. |
| Solitaire and Sudoku | `solitaire` or `sudoku` and the saved `variant`; `tableId` is `null`. | The guest has a save. Starting that variant through the existing endpoint replaces it. |
| Changsha Mahjong | `mahjong` and the durable member's `tableId` (room ID); other setup fields are `null`. | The member is the room host with exactly three bots, and the room is `playing`, `betweenHands`, or `complete`. Restart in place only after normal WebSocket attachment, using `restartMatch` with the current room revision. |

For board and seated games the most recently joined or created eligible table per
game is selected, with descending table ID breaking a timestamp tie, as on the
game's resume endpoint. Expired and explicitly ended board tables are skipped;
naturally finished board tables remain when resumable. Seated games only include
unexpired waiting and playing tables. A shared seat, including a disconnected
Mahjong reservation, can be listed without offering a fresh start. Mahjong waiting
rooms never offer a fresh start. Browser-local Mahjong Solitaire, Lantern Run, Seal Dash,
Ink Grids, and Minesweeper have no server saves. Seal Dash and Minesweeper are not listed on Continue playing.

The lobby's **Continue playing** shelf opens the listed seat, not whichever table
happens to be newest at navigation time. No table ID or invite credential is added
to the URL. **Start fresh** on a bot board or seated game creates another table
with the same settings; it does not close or modify the previous table. For a server
solo save, confirmation replaces the saved deal. A Mahjong restart replaces the match
in place; if the restart cannot be confirmed, use **Continue** to check the table
before trying again. Browser-local Mahjong Solitaire appears here only on a device with
a valid save for this mount, and confirms the fresh deal on its own page.

## Daily Court

Open `daily-court/` from the lobby at either portal mount. The picker uses only
the fragments `#xiangqi` and `#mahjong-solitaire`; neither identifies a player
or table. The browser uses its device clock in UTC and changes editions at
00:00 UTC, including when returning to a suspended tab. Both mounts and all
devices using the same release and UTC date receive the same [Xiangqi
tactic](board-game-rules.md#daily-xiangqi) and [Mahjong Solitaire
deal](solo-rules.md#daily-mahjong-solitaire).

Daily play fetches only the same-origin shell and static assets. There is no
`/api/daily-court`, guest session, room, leaderboard, sync, or server-side
progress. A loaded challenge is playable without a connection; reopening
while offline depends on the browser cache. Browser storage keeps at most
one dated attempt per challenge under `${mount}court-daily-xiangqi-v1` and
`${mount}court-daily-mahjong-solitaire-v1`. Records from other dates are
ignored and replaced on play. Records stay separate across mounts and from
the practice save; a server backup contains none of them. If storage is
blocked or full, progress lasts for the current page only.

The picker also shows the last 14 UTC days and streaks within the last 30.
A full clear takes both challenges on that date; a streak ending yesterday
still counts as current until today ends. `${mount}court-daily-record-v1`
stores just dates and completion bits, updated on a new clear or when
archiving a known completion from an existing attempt. The view drops
expired dates at UTC rollover; the next write leaves out dates past the
30-day window. This record never leaves the browser.

## Private player invites

These endpoints are portal-only. Paths are relative to `BASE_URL` (for example,
`/portal/api/social/presence`). Each POST requires an existing protected guest cookie,
the same-origin `Origin` header, and a JSON object of at most 4 KiB. Responses use
camelCase and `Cache-Control: no-store`. Success is HTTP 200. An accept may also omit
the body, which does not opt in to a rated game.

| Method and path | Body → result |
| --- | --- |
| `POST /api/social/presence` | `{tabId, active, busy, available?}` → `{available, players, incoming, outgoing}` |
| `POST /api/social/invites` | `{playerId, game, tableId}` → `{id}` |
| `POST /api/social/invites/{id}/accept` | `{acceptRated?}` → `{game, tableId}` after a committed seat |
| `POST /api/social/invites/{id}/decline` | `{}` → `{ok:true}` (recipient only) |
| `POST /api/social/invites/{id}/revoke` | `{}` → `{ok:true}` (sender only) |
| `POST /api/social/invites/{id}/block` | `{}` → `{ok:true}` (recipient only) |

`tabId` is a random per-document string (1–128 ASCII letters, digits or `-_.~`); `active`,
`busy` and the optional `available` are booleans. New guests are opted out. Only explicitly
sending `available` changes the persisted guest preference; heartbeats omit it. A visible
tab heartbeats every 15 seconds and gets a 45-second lease. `active:false` deactivates that
tab without renewal; any reported busy state still suppresses discovery until that lease
expires or the tab returns and reports idle. Discovery requires opt-in, a fresh visible
tab, and no fresh busy tab. A visible opted-in sender can still browse and invite while busy.
Inactive and opted-out pulses return empty arrays. The server caps presence at eight tabs
per guest, 512 leased guests per instance, and 32 players per response.

`players` entries are `{id, displayName}`. The IDs are short-lived, viewer-scoped handles
(up to 45 seconds), not persistent guest identifiers and not interchangeable with invite IDs.
A player disappearing or the service restarting invalidates its previous handle. `incoming`
and `outgoing` entries are `{id, game, displayName, expiresAtUtc}`; the name is always the
other guest's current profile name, and expiry is UTC ISO 8601. These responses never expose
guest or account identifiers, current games, table IDs, or link credentials. A pending
invitation to the sender's open rated Chess table also includes `rated: true` for its
sender and recipient only.

`game` is one of `mahjong`, `chess`, `go`, `reversi`, `checkers`, `chinese-checkers`,
`xiangqi`, `gomoku`, `holdem`, `word-tiles`, `farkle`, `backgammon`, `big-two`, `koi-koi`, `jade-harbors`, `conquest`, `pool`, or `craps`
(the existing HTTP paths for Hold'em and Word Tiles are still `/api/poker` and `/api/words`). Send uses the sender's own
waiting table ID: the sender must be seated, or be the current host for Mahjong, and
there must be an open human seat. Sending does not reserve a seat. An identical pending
send returns the original ID and does not extend its two-minute lifetime. The pending
limits are eight sent and eight received per guest, three per pair, and 512 per instance.

For a pending invite, accept rechecks the recipient, both opt-ins, any block, the
recipient's live tab state, and the sender's authority and open seat in the same waiting
table. It never leaves or resigns from another game. An exact-table seat acquired through
a share link, another live Mahjong membership for a Mahjong invite, or a busy recipient
returns `already_seated`.
For 15 seconds after joining, accepting another otherwise valid pending invite returns
`already_seated` so the recipient can navigate. This handoff window survives a restart.
An authorized recipient of a rated Chess invitation must be signed in to a verified
account and send `acceptRated: true` to take the seat. The exact table and both players'
eligibility are checked when the seat is committed; accepting never falls back to casual play.
The response identifies only the now-authorized table: use the existing exact member GET
or authenticated Mahjong WebSocket `sync` to load it. A retry can replay the same result,
including across restart, for five minutes while the same recipient is still seated at the
same unexpired table and it has not closed. Later opt-outs or blocks do not invalidate a
committed receipt. Replay does not require another `acceptRated` and does not add a seat
or start a game again. The server prunes expired invites and receipts independently of
client polling.

Opting out immediately cancels all of that guest's pending requests, across tabs.
Blocking persists for the guests' lifetime, hides the pair in both directions, and
cancels their pending requests. Neither action undoes a committed join.

Errors are `{error:{code}}`: `invalid_request` (400, including unsupported slugs),
`not_authenticated` (401), `forbidden` (403, origin), `account_required` (403, no verified
session for a rated seat), `invite_unavailable` (404, uniform
for wrong actors, blocked or opted-out guests, absent/expired tokens or handles, and
ineligible or closed targets), `already_seated` (409, including busy),
`rated_confirmation_required` (409, verified recipient has not opted in), and `busy`
(429, limits or transient contention). No error returns a target or guest identifier.

## Shared boards

The following paths are relative to the configured mount. JSON properties are camelCase.
Call the existing `POST /api/guest` to obtain the protected guest cookie and
`PATCH /api/profile` to change the display name. Board writes require that cookie and
the same `Origin` accepted by the existing server policy.

| Method and path | Body and result |
| --- | --- |
| `GET /api/board/games` | Public catalog `{games}`; entries include `id`, `name`, `description`, `playerCounts`, and `variants` (`id` and `label`). Chess setup adds `?game=chess` to the same request for `chessBotLevels`. |
| `POST /api/board/tables` | `{game, variant, players, bots, botDifficulty?, rated?, visibility?}` → a new table with the creator in seat 0. `bots: true` fills every other seat and starts immediately. |
| `POST /api/board/join` | `{invite, acceptRated?}` or public `{game, tableId, acceptRated?}` → take the lowest open seat. The final human to join starts the game. Valid member rejoin is idempotent. |
| `GET /api/board/tables/{id}` | Current committed table, only for a seated guest. |
| `GET /api/board/chess/rating` | `{elo, ratedGames}` for the caller's verified account. No result or rating lookup by player ID. |
| `POST /api/board/tables/{id}/moves` | `{revision, moveId}` → the committed table, after any bot replies. `moveId` is an opaque ID from `position.moves`. |
| `POST /api/board/tables/{id}/exit` | `{revision, nextHostSeat?}` → `{revision}` only. The caller leaves a waiting table or a live casual table without forfeiting. |
| `POST /api/board/tables/{id}/leave` | Legacy: `{revision}` → closes a waiting table or a live non-Chess table and returns the terminal table. |
| `POST /api/board/tables/{id}/resign` | `{revision}` → a seated guest forfeits live Chess regardless of turn. |
| `GET /api/board/resume?game={gameId}` | `{tableId}`: the guest's most recently created or joined unexpired table for the game, skipping closed or resigned tables, or `null`. |

A table includes `id`, `game`, `variant`, `revision`, `status` (`waiting`, `playing`,
`finished`, or `closed`), the caller's zero-based `seat`, the human `hostSeat`, `invite`,
`seats`, and `position`. Seats contain only `seat`, `name`, `bot`, and `occupied`.
Unless explicitly promoted on exit, the earliest joined remaining member is the host,
with seat order breaking ties. A host keeps the role if another guest fills a lower seat.
While waiting, `position` is `null` and seated guests can share the 128-bit invite
(32 hex characters). `invite` is `null` after the game starts. A table ID is not an invite.
The player endpoint remains member-only for all tables. Nonmembers can read only
the [spectator projection](spectating.md#snapshot) of a public table or a table
with a valid watch link. The player position is the rules module's public board
and legal options, never its checkpoint or any raw guest identifiers.

Chess bot tables accept and return `botDifficulty` (`easy`, `standard`, or `hard`).
Omitting it defaults to `standard`, including on saves created before the difficulty option
and when a bot takes over a human seat. Human-only Chess and all other games reject the
field on creation and do not return it.

With `?game=chess`, the catalog adds `chessBotLevels: [{id, minElo, maxElo, targetElo}]`.
This includes only presets whose `targetElo` the configured engine advertises support for,
and is empty if that support is unavailable. Clients can still use the same preset IDs
without showing numbers when the field or a level is absent. The bounds describe
[Stockfish target bands](portal-engines.md#stockfish-as-an-optional-process), not measured
strength or player ratings. Bot matches and the managed fallback are unrated.

Chess is casual by default. To create a rated table, sign in with a verified account and
send `rated: true` with `game: "chess"`, `variant: "standard"`, `players: 2`,
and `bots: false`, without `botDifficulty`. The choice is fixed for the table; only
rated table projections include `rated: true`. Taking a new rated seat by public ID
or share link requires a verified session and `acceptRated: true`, just like private
invitation acceptance. Two distinct verified players are required to start.
Already committed members do not need to opt in again to rejoin or resume.

Each account starts at 1,200 Elo and zero rated games. Only a checkmate, engine draw,
or explicit resignation at a rated table changes this rating and increments the game
count. With scores of 1, 0, and 0.5 for a win, loss, and draw respectively, the server
uses the 400-point Elo expectation and K=32, rounding White's delta to the nearest
integer (ties away from zero). Black receives the negative of that delta. A committed
rated outcome and later member GET of that table include
`ratingResult: {cause, winnerSeat, changes: [{seat, before, after, delta}]}`.
`cause` is `checkmate`, `draw`, or `resignation`, and `winnerSeat` is `null` for draws.
The ordered changes are White (seat 0) and Black (seat 1); neither includes an account
or guest identifier. The terminal board, both ratings, and the durable result commit
together once per table. Ratings survive table expiry and restart. There is no leaderboard.

`/exit` removes the caller's saved membership only on that table. With humans remaining,
a waiting seat opens without changing the invite; a live casual seat becomes a bot on
the same board. If it is a bot's turn, legal bot replies are settled before the revision
is committed.
The last human out closes the table and revokes its invite without awarding a win. No
post-exit table or invite is returned. A departed guest loses access to the player
endpoint unless they join again through an open waiting-table invite or public seat.

For Board and Seated `/exit` only, a departing host can pass `nextHostSeat` to appoint
another human member of that exact table, using the table ID and revision they saw.
The host's table response includes top-level `defaultNextHostSeat` when exit is supported
and another human remains: it is the earliest joined other member, with seat order
breaking ties. It is omitted for others, sole-human hosts, and finished, closed or live
rated tables. If the choice is omitted, host departure uses that default. An explicit
promotion persists across reload, restart, other members' exits and joins; when that
host departs, they can choose again or let the automatic order apply.

An explicit `null`, noninteger, out-of-range seat, self, bot or vacant seat returns
`400 invalid_request`; a choice from a nonhost returns `403 forbidden`. The exact
outer revision check still applies (`409 stale_room`). On rejection the caller
remains seated, with no fallback or change of host. Membership, host, any bot replies
and the revision commit together. The choice is not accepted on `/leave`, `/resign`
or `/next`.

Legacy `/leave` records `endReason: "left"` and `endedBySeat` and does not remove any
memberships. Live Chess rejects legacy `/leave` with `resign_required`; live rated Chess
also rejects `/exit` with the same error rather than substituting a bot. Chess `/resign`
records `status: "finished"` and `result: {cause: "resignation", loserSeat, winnerSeat}`.
Both operations revoke the invite, preserve the last public board (if started) without
legal actions, and leave the terminal table readable by members. Naturally finished games
cannot be closed, exited, or resigned. Navigating away or signing out does not end a
table or vacate a seat. Waiting cancellation and unfinished expiry never affect ratings.

Revision starts at 0 and advances once per new seat, accepted human move, or ending action.
A move or exit and its bot replies are committed as one revision; reload using `GET` on any
conflict. Bots take at most one seating round, outside the SQLite write transaction. If a bot
doesn't return a legal move, the server logs the fallback and applies the first legal
option. `Portal__StockfishPath` is an optional operator filesystem path; Chess can choose a
legal fallback without a Stockfish process.

Only a successful move response includes `turnMotion: {fromRevision, steps}`. `fromRevision`
is the accepted prior table revision. The ordered `steps` start with the human move and
include each bot reply. Each `{move, changes}` contains the canonical `GameMove` (including
any promotion or jump path) and just the public `GameCell`s whose owner or piece changed in
that ply. A pass has empty `changes`. Animate only from a matching `fromRevision`, replacing
cells by ID in step order; the returned `position` is always authoritative. Create, join,
read, resume, exit and error responses omit `turnMotion`; it is not saved or replayed.

Errors use `{error:{code}}`: `invalid_request`, `illegal_move`, `not_your_turn`,
`room_not_started`, `room_closed`, `resign_required`, and `game_finished` (400); `not_authenticated` (401); `forbidden`
(403); `account_required` (403, no verified account session for rated creation, new
membership, or individual rating); `room_not_found` (404, also for nonmembers or a
full/unknown invite); `stale_room` and `rated_confirmation_required` (409); `busy` or
`table_limit` (429); and `engine_unavailable` (500). Board requests cap
mutation JSON at 4 KiB. Authenticated reads have a separate per-guest quota for polling
every 2–3 seconds through shared proxies; Mahjong quotas are unchanged.

Waiting tables expire after 24 hours without a join; started tables expire seven days
after starting or the last move. Polling, idempotent rejoin, and departures without a move
do not extend expiry. A guest already hosting 32 unexpired tables cannot create another,
and there is a shared limit of 512. Creating a new table does not evict earlier tables or
change their memberships. Closed or resigned tables expire after 24 hours and do not count
toward those limits.

## Seated table exits

All seated adapters accept the shared [visibility and join-by-ID contract](#public-tables).

Hold’em, Jade Letters, Farkle, Backgammon, Big Two, Koi-Koi, Jade Harbors, Conquest, Pool, and Craps
support `POST /api/{game}/tables/{id}/exit`, where `{game}` is the API path
(`poker`, `words`, `farkle`, `backgammon`, `big-two`, `koi-koi`, `jade-harbors`, `conquest`, `pool`, or `craps`).
Send `{revision, nextHostSeat?}`. Success returns only the new `{revision}`.
The caller loses membership and can no longer resume or read the player's view.

With humans remaining, an exit while waiting opens the seat and keeps the existing
invite. An exit during play replaces the member with a bot on the same seat without
restarting the game. The server commits the seat change and any bounded bot actions
together; it does not automatically deal the next hand. The same optional successor
choice, host-only `defaultNextHostSeat` field and exact revision checks as [shared
boards](#shared-boards) apply. The last human out closes the table and revokes its
invite. Navigating away does not give up a seat. The legacy
`/leave` endpoints still close the whole table and return the terminal projection.

## Play-chip Hold’em

The Poker endpoints use the same cookie, mount, same-origin check, body limit, and portal
read/write quotas as shared boards. These chips have no monetary value: seats receive 1,000
chips and play at fixed 5/10 blinds; there are no payments, rebuys, or ratings.

| Method and path | Body and result |
| --- | --- |
| `POST /api/poker/tables` | `{players, bots, visibility?}`. `players` must be an integer from 2 through 8, or the request returns `invalid_request`. `bots: true` fills every seat except the creator's and starts immediately (up to seven bots); otherwise the final guest to join starts play. |
| `POST /api/poker/join` | `{invite}` or public `{tableId}` seats the caller. A member retry returns the same seat. |
| `GET /api/poker/tables/{id}` | A member's own view of the committed table. |
| `GET /api/poker/resume` | `{tableId}` for the caller's most recently joined or created, unexpired waiting or playing table; otherwise `null`. |
| `POST /api/poker/tables/{id}/actions` | `{revision, action:{kind, to?}}`. `kind` is `fold`, `check`, `call`, `bet`, or `raise`; for bet and raise only, `to` is the integer **total on the current street** (not an increment). |
| `POST /api/poker/tables/{id}/next` | `{revision}`. Any seated guest can deal after a hand settles and before the match is complete. |
| `POST /api/poker/tables/{id}/leave` | `{revision}` closes a waiting or playing table and revokes its invite. It does not award chips or change a prior settlement. |

The response is `{id, revision, status, seat, hostSeat, seats, invite, position, endReason?}`. Seat rows
use the board seat shape. Waiting tables have an invite and `position: null`; active and
terminal tables return no invite. `position` is the engine's [`HoldemView`](holdem-rules.md),
only with cards and options authorized for the viewer. Card ranks/suits, streets, and other
engine enums are JSON numbers. Future cards and the private checkpoint never leave SQLite.
`position.result` reports the settled hand; the wrapper remains `playing` until
`position.matchWinnerSeat` is set and `status` becomes `finished`. A member closing a table
sets `status: "closed"` and `endReason: "left"` and may still read it with no legal actions.

Use the **outer** `revision` for writes, not `position.revision`. An accepted write can
include multiple bounded bot actions but advances the table revision only once. Errors
include `illegal_action`, `not_your_turn`, `hand_finished` (deal the next hand),
`hand_in_progress` (cannot deal yet), `room_not_started`, `room_closed`, and `game_finished`
(400); auth, member lookup, stale revision, and busy errors match boards. Waiting tables
expire after 24 hours, playing tables after seven days, and closed or finished tables
after 24 hours. Terminal tables cannot be resumed and do not count toward active limits.

## Pool and play-chip Craps

The `pool/` and `craps/` pages and `/api/pool` and `/api/craps` routes are
portal-only, relative to the configured mount. Start a guest session with
`POST /api/guest` if needed; no account is required. The shared seated cookie,
same-origin checks, quotas, expiries, and [table exits](#seated-table-exits)
apply. Both games are points-only: Craps play chips have no cash value and
there are no purchases, payouts outside the match, transfers, or payments.

| Method and path | Request → result |
| --- | --- |
| `POST /api/pool/tables` | `{players, bots, visibility?, variant?}`, with 1–4 seats. `variant` is `"eight-ball"` (default if omitted) or `"nine-ball"`. |
| `POST /api/craps/tables` | `{players, bots, visibility?}`, with 1–12 seats. |
| `POST /api/{pool\|craps}/join` | Exactly `{invite}` or public `{tableId}`. A retry as an existing member returns the current table. |
| `GET /api/{pool\|craps}/tables/{id}` | A member's current committed view. |
| `GET /api/{pool\|craps}/resume` | `{tableId}` for the caller's latest resumable table, or `null`. |
| `POST /api/{pool\|craps}/tables/{id}/actions` | Exactly `{revision, action}`; see below. |

`players: 1` requires `bots: false` and starts immediately, without a seat
invite. With more seats, `bots: true` fills the other seats at creation;
otherwise the table waits for every seat to fill. Only those waiting tables
accept new members. Both games support public tables and recipient-bound
invites. Pool alone accepts `variant`; an explicit `null`, an unknown value
or a variant on another seated game's create request returns `invalid_request`.
Pool persists the mode while waiting and throughout play, including in its
[Continue playing](#continue-playing) entry.

Responses have the standard seated envelope
`{id, revision, status, seat, hostSeat, seats, invite, position, endReason?, defaultNextHostSeat?}`.
Pool also includes top-level `variant` for waiting and dealt tables. A waiting
table has `position: null`. Use the **outer** `revision` when writing,
and reload the same table after `409 stale_room`. Invalid bodies (including
unknown or duplicate fields) return `400 invalid_request`; a shot or bet
by the wrong current player returns `400 not_your_turn`, and an action blocked
by the game rules returns `400 illegal_action`. Neither game has a `/next` route.

**Pool.** Send `action: {kind:"shoot",angle,power,cueX?,cueY?,pocket?}`.
`angle` is a finite angle in radians in `[0, 2π)`, and `power` is a finite
number in `(0, 1]`. Supply both cue coordinates as finite numbers or omit
both. Placement is optional and is legal only with ball in hand, within the
play surface and clear of other balls and pockets. Call a `pocket` (integer
0–5) when shooting for the 8-ball in eight-ball, and omit it otherwise.
See the [Pool rules](pool-rules.md) for table geometry and target rules.
The projection contains `variant`, `turnSeat`, `seats:[{seat,side,group}]`,
`ballInHand`, `balls:[{id,x,y,pocketed}]`, `targetBall`, `winners`, `finished`,
`shotNumber`, `foul`, and `motion`. `motion` is `null` before the first shot
and otherwise contains `{frameMs,frames}` for the latest committed shot.
Each frame is an array of ball positions in the same format as `balls`;
the final frame matches those committed positions.

An accepted shoot response alone includes `actionMotion:{fromShotNumber,frameMs,frames}`
for the caller's actual shot, where `fromShotNumber` is the shot count
before the action. That trace can end at an intermediate position if bots
reply; the response's `position` is always the authoritative final position.
Do not treat the two traces as a continuous replay when other shots intervened.
Reads, watches and retries do not run bots or return the action-only trace.

**Craps.** During betting send `action: {kind:"pass",amount}`,
`{kind:"dont-pass",amount}`, or `{kind:"skip"}` for the current bettor. `amount`
is a positive whole number of the seat's available play chips; other actions
take no amount. Bots make only their pending bets. Once betting closes,
any seated human can send `action: {kind:"roll"}`, whether or not they are
the shooter. Each accepted roll commits one independently generated pair of
server dice; client-supplied dice and seeds are invalid. Any ensuing bot bets
can commit in the same revision, but no bot rolls automatically.
See [Craps rules and the snapshot contract](craps-rules.md#snapshot-contract) for
the exact position fields and the recap of the latest settlement.

## Jade Letters

The Jade Letters page and invites keep the `word-tiles/` path under the configured mount.
The table routes, invite behavior, response shape, and outer revision rules match Poker
under `/api/words` instead of `/api/poker`. Create with `{players: 2, bots, visibility?}`; there is no
`/next` route. `position` is the [typed `WordView`](word-tiles-rules.md), including sparse
board cells, scores, bag count, seat rack sizes, and the caller's own rack only. New deals have
`variant: "duel"` (15×15, `rackSize: 7`); saved `"classic"` and `"quick"` games retain their
original layouts and values. The creator (seat `0`) opens; Duel's center has no premium. `premiums` gives the table's
map as `{row,column,kind}` entries (`double-letter`, `triple-letter`, `double-word`, `triple-word`);
Quick has none. Derive which premiums have been used from occupied cells. In Duel, a cell
includes `recent: true` only if its tile was placed in the latest action. `exchangeLimit` is the
number of tiles the caller may exchange now, or `0` if unavailable.
Tiles include `blank`; a blank shows `letter: "?"` in the rack and its assigned uppercase letter
on the board, with zero points either way. Neither the other rack nor bag order is returned.
A finished game cannot be changed.

Write `POST /api/words/tables/{id}/actions` with `{revision, action}`. The action is
`{kind: "pass"}`, `{kind: "exchange", exchange: [tileId, ...]}`, or
`{kind: "place", placements: [{row, column, tileId, letter?}, ...]}`. Coordinates are zero-based
and IDs must be distinct and in the caller's current rack. Set `letter` to one uppercase `A`–`Z`
for a blank only; omit it for other tiles. The request parser accepts arrays of 1–7 tiles and
coordinates 0–14; the rules enforce the table's actual board, rack, and exchange limits.
Malformed input returns `invalid_request`; requests that cannot be played can return
`not_your_turn`, `illegal_action`, or the shared room/revision errors. A bot sees only the
public position and its own rack and takes at most one turn before the response is committed.

## Farkle and Backgammon

`/api/farkle` (2–6 seats) and `/api/backgammon` (2 seats) follow the same seated table,
invite, resume, leave, and outer revision contract as Jade Letters. Both support bots and
private guest invitations; neither has a `/next` route. A roll takes only `{kind: "roll"}`:
the server chooses the dice and saves the committed position. Requests cannot supply
faces or a random seed.

- In Farkle, `{kind: "keep", dice: [index, ...]}` selects distinct zero-based indices in the
  current roll; `{kind: "bank"}` ends the turn and banks its points when allowed.
  `position.choices` lists the current player's scoring subsets as `{mask, points}`,
  with bit `i` corresponding to die `i`. A roll with no scoring subset ends the turn.
- In Backgammon, the server rolls both opening dice; the seat with the higher die starts.
  `{kind: "move", from, to, die}` uses a move from `position.legalActions.moves`;
  points are numbered 1–24, with `from: 0` for the bar and `to: 25` for bearing off.
  `{kind: "pass"}` is allowed only where advertised by `position.legalActions.canPass`.

## Big Two

[Big Two](big-two-rules.md) is a single unranked hand for exactly four seats, with
no wagers. The normal seated guest cookie, same-origin writes, limits, and error
responses apply under the configured mount.

| Method and path | Body and result |
| --- | --- |
| `POST /api/big-two/tables` | `{players: 4, bots, visibility?}`. With `bots: true`, one guest and three bots start immediately. Otherwise the fourth human starts play. |
| `POST /api/big-two/join` | `{invite}` or public `{tableId}` seats the guest. A member retry does not add a seat or deal again. |
| `GET /api/big-two/tables/{id}` | A member's own view of the committed table. |
| `GET /api/big-two/resume` | `{tableId}` for the caller's most recently joined or created, unexpired waiting or playing table; otherwise `null`. |
| `POST /api/big-two/tables/{id}/actions` | `{revision, action}` with `{kind: "play", cards: [cardId, ...]}` or `{kind: "pass"}`. |
| `POST /api/big-two/tables/{id}/leave` | `{revision}` closes a waiting or playing table with `endReason: "left"` and no winner. |

The table envelope is `{id, revision, status, seat, hostSeat, seats, invite, position, endReason?}`,
as for Hold'em. Waiting tables have `position: null` and an invite; once play starts
the invite is `null`. There is no `/next` endpoint: create a new table for another hand.
Use the **outer** `revision`; a human action plus at most three bot actions commits
as one revision. On `stale_room` (409), reload before trying again. Malformed actions
return `invalid_request`; legal-shaped moves using cards not in the caller's hand or
violating game rules return `illegal_action` when it is the caller's turn.

For a dealt table, `position` is exactly:

- `turnSeat` and `winnerSeat`: zero-based seat numbers or `null`. The first player out
  sets `winnerSeat`, ends the hand and clears `turnSeat`; closing also clears `turnSeat`.
- `seats`: `{seat, cardsRemaining}` for all four seats. `ownCards` holds only the
  caller's remaining cards, sorted by Big Two strength. Each card is `{id, rank, suit}`;
  `rank` is 2–14 (ace is 14) and `suit` is 0 clubs, 1 diamonds, 2 hearts, 3 spades.
- `lastPlay`: `null` before a lead or once three passes clear the trick, otherwise
  `{seat, cards, kind}` with only the publicly played cards. `kind` is `single`, `pair`,
  `triple`, `straight`, `flush`, `full-house`, `four-of-a-kind`, or `straight-flush`.
- `legalMasks`: legal plays for the active caller, with bit `i` selecting `ownCards[i]`
  from this exact revision. Send the corresponding distinct card IDs (0–51), not the
  mask. A play must have one, two, three, or five cards, in any input order.
  `canPass` is true only for the active caller following a play. Other views, including
  closed and finished tables, have `legalMasks: []` and `canPass: false`.

No recipient receives other hands, a shuffle seed, or the private checkpoint.

## Koi-Koi

[Koi-Koi](koi-koi-rules.md) is a two-seat, six-round Hanafuda game for points only.
It uses the shared seated cookie, origin, invite, quotas, and outer revision contract.
The page is `koi-koi/` and the private invite and saves slug is `koi-koi`, under either
configured mount.

| Method and path | Body and result |
| --- | --- |
| `POST /api/koi-koi/tables` | `{players: 2, bots, visibility?}`. With `bots: true`, one guest and one bot start immediately; otherwise filling the open seat starts the match. |
| `POST /api/koi-koi/join` | `{invite}` or public `{tableId}` seats the guest. A member retry returns the current table without a new deal. |
| `GET /api/koi-koi/tables/{id}` | Current committed table for a member. |
| `GET /api/koi-koi/resume` | `{tableId}` for the caller's newest unexpired waiting or playing table, or `null`. |
| `POST /api/koi-koi/tables/{id}/actions` | `{revision, action}`; see actions below. |
| `POST /api/koi-koi/tables/{id}/next` | `{revision}`. Either seated guest can start the next round when `canNextRound` is true. |
| `POST /api/koi-koi/tables/{id}/leave` | `{revision}` closes a waiting or playing table without awarding points or creating a new result. |

The envelope is `{id, revision, status, seat, hostSeat, seats, invite, position, endReason?}`.
Waiting tables have an invite and `position: null`; once play starts, `invite` is `null`.
Each accepted write and any bot reply commit as one revision. On `stale_room` (409),
reload the exact table before retrying. Wrong-turn actions return `not_your_turn`;
invalid shapes (including a supplied seed or `targetId: null`) return `invalid_request`;
legal-shaped moves outside the advertised options return `illegal_action`. At the
break, actions return `round_finished`; `/next` during a live round returns
`round_in_progress`. After settlement of round six the table is `finished`, even if
tied, and cannot be changed (`game_finished`). An explicit `closed` table preserves
the last position, if any, with `turnSeat: null` and no available actions.

```ts
type Card = {id: number; month: number; kind: "bright" | "animal" | "ribbon" | "plain"; name: string};
type CardResolution = {card: Card; captured: Card[]};
type Position = {
    phase: "hand" | "draw" | "decision" | "roundEnd" | "finished";
    turnSeat: number | null;
    dealerSeat: number;
    round: number;
    totalRounds: number;
    field: Card[];
    stockCount: number;
    drawnCard: Card | null;
    recentTurns: {seat: number; play: CardResolution; draw: CardResolution}[];
    ownCards: Card[];
    seats: {seat: number; handCount: number; captured: Card[]; score: number;
        yaku: {name: string; points: number}[]; continued: boolean}[];
    result: null | {winnerSeat: number | null; points: number; basePoints: number;
        sevenPointBonus: boolean; opponentContinued: boolean; nextDealerSeat: number};
    matchWinnerSeat: number | null;
    legalActions: {plays: {cardId: number; targetIds: number[]}[]; drawTargets: number[];
        canScore: boolean; canContinue: boolean; canNextRound: boolean};
};
```

Seats are zero-based, rounds are 1–6, and `totalRounds` is 6. `score` is a seat's
cumulative banked score; its `yaku` is the current round's unmultiplied breakdown.
Card IDs are 0–47 and `month` is `floor(id / 4) + 1`. Other hands are represented only
by their counts. Stock order, private future deals, seeds, and guest IDs are never
returned. `turnSeat` is `null` at `roundEnd` and `finished`; only the latter sets the
table's finished status. `result` reports the settled round; a draw has a null
`winnerSeat`, zero points, and both bonus flags false. `nextDealerSeat` shows who would
deal next even in the final result. `matchWinnerSeat` is null before settlement of the
sixth round and also null for a tie.

- A `hand` turn accepts `{kind: "play", cardId, targetId?}`. Each `targetIds` array
  lists **all** same-month field IDs. Supply one of them when there are exactly two;
  **omit** `targetId` with zero, one, or three matches.
- The stock flips automatically after the hand play. `phase: "draw"` is only a pending
  two-way capture: `drawnCard` is public to both seats, but only `turnSeat` receives
  two `drawTargets` and may send `{kind: "takeDraw", targetId}`. Otherwise `drawnCard`
  is null; a resolved card is part of the field or a capture pile.
- `recentTurns` is an array shared by both seats, with at most one row per seat
  for its latest completed hand play and stock flip in the current round, sorted
  by absolute seat. Each `captured` array lists only the field targets captured
  by that part of the turn, not the played or flipped `card` itself. It is empty
  when the card was left on the field. A pending draw leaves the recap unchanged;
  its row updates in the same commit as the choice and its outcome. A human turn
  and immediate bot reply can update both rows in one revision.
- Recaps are public display references, not extra owned cards. Use `legalActions`,
  not the recap, to choose an action.
  An unmatched card from a recap may have been captured since. The recap survives
  polling and restart, resets on each new deal, and may already show a bot
  dealer's opening turn. Older responses can omit `recentTurns`; new responses
  with no recorded turns return `[]`. A legacy pending draw can still be resolved
  but does not produce a row without the original hand play.
- `decision` follows a completed turn with a qualifying subtotal. The active guest can
  send `{kind: "score"}` to bank points or `{kind: "continue"}` when `canContinue` is
  true. A yaku may already be visible during a pending draw; no scoring choice is
  available until both parts of the turn finish. `canNextRound` is independent of
  turn and available to both members only at `roundEnd`.

## Jade Harbors

Jade Harbors is a points-only game for exactly three seats. `jade-harbors/` and
the following routes are portal-only and relative to either configured mount.
The usual seated guest cookie, same-origin writes, 4 KiB body limit, quotas,
and table lifetimes apply.

| Method and path | Body and result |
| --- | --- |
| `POST /api/jade-harbors/tables` | `{players: 3, bots, visibility?}`. With `bots: true`, one guest and two bots start immediately. Otherwise play starts when all three seats have joined. |
| `POST /api/jade-harbors/join` | `{invite}` or public `{tableId}` seats the guest in the waiting table. A member retry returns their current view without adding a seat or starting again. |
| `GET /api/jade-harbors/tables/{id}` | A member's own view of the committed table. |
| `GET /api/jade-harbors/resume` | `{tableId}` for the caller's newest unexpired waiting or playing table, or `null`. The same table is eligible for Continue in `/api/saves`. |
| `POST /api/jade-harbors/tables/{id}/actions` | `{revision, action}` with an exact action shape from below. |
| `POST /api/jade-harbors/tables/{id}/leave` | `{revision}` closes a waiting or playing table without awarding points; `endReason` is `"left"`. |

Table responses use `{id, revision, status, seat, hostSeat, seats, invite, position, endReason?}`,
with seat rows `{seat, name, bot, occupied}`. Waiting tables have an invite and
`position: null`; after play begins `invite` is `null`. Always write with the
**outer** `revision`. A human action and any bounded bot replies commit together,
advancing it once. Reload after `stale_room` (409); a stale roll cannot reroll the
committed dice. There is no `/next` endpoint.

| Action | Meaning |
| --- | --- |
| `{kind: "buildPier", target}` | Build at a node ID listed in `legalActions.piers`. |
| `{kind: "buildRoute", target}` | Build at a route ID listed in `legalActions.routes`. |
| `{kind: "upgrade", target}` | Upgrade a node ID listed in `legalActions.upgrades`. |
| `{kind: "trade", give, take}` | Trade resource types in a pair listed in `legalActions.trades`. |
| `{kind: "roll"}` | Roll the server's dice when `legalActions.canRoll` is true. |
| `{kind: "endTurn"}` | End the turn when `legalActions.canEndTurn` is true. |

Targets are decimal JSON integers from 0 to 255; the engine checks the exact
current IDs and options. Resource IDs are integers 0 timber, 1 clay, 2 grain,
and 3 stone. The caller cannot supply prices, outcomes, dice, or a seed;
additional or malformed fields yield `invalid_request` (400). A well-shaped action
outside the rules yields `illegal_action`, an out-of-turn write `not_your_turn`,
and a write to a waiting, closed, or finished table `room_not_started`,
`room_closed`, or `game_finished` (400). A nonmember gets `room_not_found` (404);
other authorization and quota errors follow the usual seated contract.

For a started table, `position` is:

```ts
type Position = {
    phase: "placePier" | "placeRoute" | "roll" | "build" | "finished";
    turnSeat: number | null;
    turn: number;
    winnerSeat: number | null;
    lastRoll: [number, number] | null;
    tiles: {id: number; x: number; y: number; resource: number | null; number: number | null; nodeIds: number[]}[];
    nodes: {id: number; x: number; y: number; seat: number | null; level: number}[];
    routes: {id: number; a: number; b: number; seat: number | null}[];
    seats: {seat: number; points: number; resourceCount: number}[];
    ownResources: [number, number, number, number];
    legalActions: {canRoll: boolean; canEndTurn: boolean; piers: number[]; routes: number[];
        upgrades: number[]; trades: {give: number; take: number; cost: number}[]};
};
```

Seats are zero-based. `turn` is 0 during setup and 1–120 in normal play.
`lastRoll` is `null` until the first roll and otherwise gives the latest two
committed public faces (1–6 each), retained until the next roll. `ownResources`
is the caller's holdings in the resource order above; other inventories appear only as aggregate
`resourceCount`, separate from `points`. Only the active viewer of a playing table
gets legal options; all other views have false flags and empty option arrays.
Closed and finished tables remain member-only, with `turnSeat: null` and no legal
options. A tie at the turn limit is `finished` with `winnerSeat: null`. Closing
preserves the last dealt position if there was one. Guest IDs,
the private versioned checkpoint and future dice are never returned.

## Conquest

Conquest uses one [24-territory map](conquest-rules.md) for 2–6 seats. `conquest/` and
`/api/conquest` are portal-only and relative to either configured mount. The
usual seated guest identity, same-origin writes, 4 KiB body limit, quotas, and
table lifetimes apply.

| Method and path | Body and result |
| --- | --- |
| `POST /api/conquest/tables` | `{players, bots, visibility?}`, with integer `players` in `2..6`. With `bots: true`, one guest and the rest bots start immediately. Otherwise play begins when all seats join. |
| `POST /api/conquest/join` | `{invite}` or public `{tableId}` seats the guest in the waiting table. A member retry returns their current view without adding a seat or starting again. |
| `GET /api/conquest/tables/{id}` | A member's own view of the committed table. |
| `GET /api/conquest/resume` | `{tableId}` for the caller's newest unexpired waiting or playing table, or `null`. The same table is eligible for Continue in `/api/saves`. |
| `POST /api/conquest/tables/{id}/actions` | `{revision, action}` with an exact action shape from below. |
| `POST /api/conquest/tables/{id}/exit` | `{revision, nextHostSeat?}` → `{revision}`. See [seated table exits](#seated-table-exits) for bot replacement and host handoff. The last human out closes the table without advancing the game. |
| `POST /api/conquest/tables/{id}/leave` | `{revision}` closes the whole waiting or playing table and returns the table with `endReason: "left"`. |

Table responses use `{id, revision, status, seat, hostSeat, seats, invite, position,
endReason?, defaultNextHostSeat?}` with `{seat, name, bot, occupied}` rows. A waiting
table has `position: null` and an invite; after play starts `invite` is `null`.
Use only the **outer** `revision` for writes. A successful action commits the
human move and any bot replies at the next revision. Reload after `stale_room`
(409); stale actions cannot reroll committed dice. There is no `/next` endpoint.

| Action | Meaning |
| --- | --- |
| `{kind: "deploy", to, count}` | Place reinforcements at a listed territory. |
| `{kind: "attack", from, to, count}` | Roll `count` attack dice for a listed source and target. The server rolls all dice. |
| `{kind: "occupy", count}` | Move `count` troops into the captured territory in the pending occupation. |
| `{kind: "endAttack"}` | End the attack phase. |
| `{kind: "fortify", from, to, count}` | Move `count` troops along a listed friendly connection and end the turn. |
| `{kind: "endTurn"}` | End the turn without fortifying. |

Territory IDs are decimal JSON integers `0..23`. `count` must be a positive JSON
integer up to 2165; the rules enforce the smaller `max` for the current option
(including at most three attack dice). Maxima are inclusive. Unknown, extra,
duplicate, missing, or malformed fields, including supplied dice, outcome, seed,
or an inner revision, return `invalid_request` (400). A well-shaped action
outside the rules returns `illegal_action`, an out-of-turn write `not_your_turn`,
and a write to a waiting, closed, or finished table `room_not_started`,
`room_closed`, or `game_finished` (400). A nonmember gets `room_not_found` (404).

For a started table, `position` is:

```ts
type Position = {
    phase: "deploy" | "attack" | "occupy" | "fortify" | "finished";
    turnSeat: number | null;
    turn: number;
    winnerSeat: number | null;
    endReason: "conquest" | "turnLimit" | null;
    regions: {id: number; name: string; bonus: number}[];
    territories: {id: number; name: string; region: number; x: number; y: number;
        seat: number; troops: number; neighbors: number[]}[];
    seats: {seat: number; territories: number; troops: number; eliminated: boolean}[];
    reinforcements: number;
    recentBattles: {turn: number; from: number; to: number; attackerSeat: number; defenderSeat: number;
        attackDice: number[]; defenseDice: number[]; attackerLosses: number; defenderLosses: number; captured: boolean}[];
    legalActions: {deploy: {to: number; max: number}[]; attacks: {from: number; to: number; max: number}[];
        occupy: {from: number; to: number; max: number} | null; fortifies: {from: number; to: number; max: number}[];
        canEndAttack: boolean; canEndTurn: boolean};
};
```

Seats are zero-based and turns are numbered from 1 to 120. `recentBattles` gives
at most 16 committed battles, oldest first. Each side rolls one to three dice;
the public faces `1..6` are sorted highest first for each side.
The active member of a playing table receives legal options. Other members,
and closed or finished tables, receive empty lists, `occupy: null`, and false
flags. Closed and finished tables also have `turnSeat: null`. An engine outcome
sets table status and position phase to `finished`; its reason is in
`position.endReason`. Closing a table preserves the last committed board if
there was one. Checkpoints, seeds, future dice, and raw guest IDs are never
returned.

## Solo saves

Each protected guest has one saved table per game in SQLite, independent of other guests.
The save lasts with the guest identity and survives server restarts when the database and
cookie protection keys are preserved. No seed, solution, or future card order is sent or
accepted. The same portal body size, same-origin, and per-guest quota rules apply.

| Method and path | Body and result |
| --- | --- |
| `GET /api/solo/{game}` | `{table: null}` if there is no save, or `{table: SoloTable}`. |
| `POST /api/solo/{game}` | `{variant}` replaces the save with a fresh deal and returns `SoloTable`. |
| `POST /api/solo/{game}/moves` | `{revision, action}` applies one legal action and returns `SoloTable`. |

`SoloTable` is `{game, variant, revision, position}`. The first deal has revision `0`;
each accepted action or redeal advances it by one. Always send the current revision for a
move; a prior board's revision after a redeal returns `stale_room` (409).

- `solitaire` supports variant `draw-one` and actions `{kind: "draw"}` and
  `{kind: "move", from, to, count}`. Use pile IDs from `position.legalMoves`; covered
  cards show `null` rank and suit.
- `sudoku` supports `easy`, `standard`, and `hard` and actions
  `{kind: "set", index, value}` (value `0` clears the cell), or `{kind: "hint", index?}`.
  The view contains row-major givens, current values, and conflicts. A hint changes
  just one editable cell.

See [solo engine rules](solo-rules.md) for action details. Unsupported variants, games, or
malformed actions return `invalid_request`; illegal plays and finished saves return
`illegal_action` and `game_finished` (400). A move without a save returns `room_not_found` (404).

The retired `windward-ledger` routes return 404. Existing saves remain unchanged in
the database and do not appear in Continue playing.
