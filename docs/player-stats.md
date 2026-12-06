# Jade Court player statistics

The private dashboard follows a verified account's server profile across
devices. Guest play needs no account and does not build a statistics history.
An adopted guest keeps its game saves, not retrospective statistics. An
already-active game can count from the account's first accepted gameplay
action. Reading, watching, reconnecting, and replaying a receipt do not enroll
a player in a game or add activity. Older Chess Elo and rated-game counts are
preserved; other results before statistics were enabled are not backfilled.

## What counts

`played` counts a committed start, or the first qualifying action for an
account already in an active game. `completed` counts a real engine result for
an eligible account. Starting again or leaving doesn't turn an unfinished
game into a loss. A seat permanently handed to a bot no longer earns results
for its former occupant. Bot and guest results are never recorded for those
seats, but a bot or guest can still win the game.

| Games | One unit and its result |
| --- | --- |
| Chess, Go, Reversi, Checkers, Chinese Checkers, Xiangqi, Gomoku | One started table. The engine's declared winners win; a finished game with no winners is a draw. Chess resignation is a scored result, including casual Chess. |
| Texas Hold'em, Jade Letters, Farkle, Backgammon, Big Two, Koi-Koi, Jade Harbors, Conquest | One started table. Use the actual match winner, not a Poker pot, Koi-Koi round, or other intermediate score. Farkle's tied leaders each win; games that declare a draw record a draw rather than a win. |
| Pool and Craps | One started table, including solo. Pool uses the declared winner seats; finishing solo practice without a winner is a loss. Craps ties for the most play chips are shared wins, and an individual roll or round doesn't count as a result. |
| Changsha Mahjong | One dealt hand. A result counts only for a verified account that held the seat when the hand was dealt and kept it through settlement. Each terminal Hu winner wins; only payers for that Hu lose. Bystanders can complete a hand without a win, loss, or draw. An engine draw is a draw, even when opening awards move points. For a mid-hand takeover or a hand already in progress before statistics were enabled, accepted choices can count toward `played` and activity, but not a completion or result. Reserving a seat resets activity timing, not ownership: even a Hu submitted before leaving can still count. |
| Klondike Solitaire and Sudoku | One server deal. Finishing the deal records a solve (`wins`); undealt, replaced, and unfinished deals never score losses. |

`activeSeconds` is an estimate, rounded down, from intervals between the
account's own accepted gameplay actions in the same unit. The first action
doesn't add time, and gaps greater than two minutes are discarded. Intervals
don't bridge server restarts, different account sessions, or (for Mahjong)
socket attachments or paused play. HTTP games cannot detect short browser or
network interruptions within a session; this is not a stopwatch or a record of
how long an app was open. No time comes from client clocks, polls, chat,
spectating, or automatic moves.

The server saves accounting with the matching game transition, using the
table/save revision write or the Mahjong writer and command receipt. Active
participation rows are bounded by current tables, Mahjong seats and solo saves;
terminal, replaced and closed units are retired, and storage maintenance
removes expired table/room participation. Neither private nor public endpoints
return a per-match history.

Lantern Run, Seal Dash, browser-local Mahjong Solitaire, Ink Grids,
Minesweeper, and Daily Court are excluded. There is no browser telemetry or
server sync for those records.

## HTTP and public rankings

These routes are portal-only and relative to `BASE_URL`. They return
`Cache-Control: no-store`; errors use `{error:{code}}`.

The verification form starts with **Show me on leaderboards** checked for new
verified accounts, including adopted guest profiles. Uncheck it to start
private. Returning accounts keep their existing choice, and guests are never
listed. Change the setting in **Account** or **My stats**. When enabled,
eligible results appear in the existing rankings automatically; there is no
separate step to publish each result.

**Leaderboards** opens on rated Chess Elo. Use the **Game** selector to choose
one game or **All games** to see separate win standings for every tracked game
on one page, plus rated Chess Elo. Rankings without players are listed together;
there is no combined rank across games.

- `GET /api/account/stats` returns `{published,games,chess}`. Each recorded
  game has `{game,played,completed,wins,losses,draws,activeSeconds}`. `chess`
  contains `{elo,ratedGames,rank}`; `rank` is `null` until the account publishes
  statistics and finishes at least one rated game. Guests receive
  `403 account_required`; absent or expired credentials receive
  `401 not_authenticated`.
- `PATCH /api/account/stats/visibility` requires a verified session and
  same-origin `Origin`. The body and response are both `{published:boolean}`.
  Opting out removes the profile from public rankings on the next read without
  affecting its own statistics or Elo. The account session exposes the current
  choice as `statsPublished`.
- `GET /api/leaderboards?game=chess&metric=elo` is anonymous. Its
  `{game,metric,players}` response lists rows with
  `{rank,displayName,elo,ratedGames}`. A row requires at least one rated Chess
  game. `metric=wins` supports all tracked games and instead lists
  `{rank,displayName,played,completed,wins,losses,draws}` for accounts with
  at least one completion, even if they have no wins. The game keys are catalog
  slugs, including `holdem` and `word-tiles`, not the HTTP game route names.
  Omitted game defaults to `chess`, and omitted metric defaults to `elo` for
  Chess or `wins` otherwise. Unsupported queries return `400 invalid_request`.
- `GET /api/leaderboards/all` is anonymous and takes no query parameters.
  It returns `{boards:[{game,metric,players}]}` with a separate `chess`/`elo`
  board and one `wins` board per tracked game, including `players:[]` for empty
  boards. Each board uses the same fields, eligibility and limits as the
  single-board route. Both routes use the shared portal read quota and do not
  set cookies.

Each board shows up to 50 opted-in profiles ordered by the named metric
descending. Equal metric values share a competition rank (1, 1, 3); an internal
tie-breaker gives a stable order within ties. The private Chess rank counts the
full opted-in Elo cohort even outside the first 50. Public rows show current
display names only, with names containing `@` shown as `Player`. They do not
include account IDs, emails, activity time, opponents, or game history.
