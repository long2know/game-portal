# Jade Court engine boundaries

`JadeCourt.Chess` implements `JadeCourt.Games.IBoardGame`, returning only the shared board types. White is seat 0 and Black is seat 1. The `standard` variant starts from the orthodox initial position. A checkpoint is versioned (`chess-v1`) and stores the canonical UCI move history, not a library object's serialized state or a board diagram. Replaying from the start preserves castling, en passant and repetition across restarts.

The locked managed rules dependency is [Gera.Chess 1.2.0](https://www.nuget.org/packages/Gera.Chess/1.2.0), from [Geras1mleo/Chess `bc2c2b39`](https://github.com/Geras1mleo/Chess/tree/bc2c2b39debb2c647dbd39887ac5dd8ed4d9abf0), with [MIT notice](../scripts/licenses/Gera.Chess-MIT.txt). Its only runtime dependency, [Ardalis.SmartEnum 2.0.1](https://www.nuget.org/packages/Ardalis.SmartEnum/2.0.1), is pinned to its [published source commit](https://github.com/ardalis/SmartEnum/tree/aeb2e99c731b581667aa1b4957e16d55ac5467ba) and also has an [MIT notice](../scripts/licenses/Ardalis.SmartEnum-MIT.txt).

Jade Court tracks original rook rights and calculates full position repetitions rather than using the library's automatic draw rules. Repetition compares the position, side to move, castling rights, and only actually legal en passant rights. Checkmate takes precedence over draw adjudication. The portal recognizes stalemate and insufficient material (including same-square-color bishops), but does not attempt to prove arbitrary dead positions with mating material. Without a separate draw-claim UI, it automatically takes a threefold or fifty-move draw when first claimable instead of requiring a player claim under [FIDE articles 9.2 and 9.3](https://handbook.fide.com/chapter/E012023).

`Mahjong.Rules` remains a separate turn/claim engine behind its existing transport, not an implementation of the two-player board contract.

## Pool and Craps

The seated host stores versioned private checkpoints for [Pool](pool-rules.md)
and [Craps](craps-rules.md). It persists Pool's `eight-ball` or `nine-ball`
setup separately on the table row so waiting lobbies need no engine checkpoint.
Joining the final open seat uses this saved mode; resuming never starts a new rack.

Every Pool shot uses the guarded seated compute lane, including human-only
tables. An action can simulate the player's shot and up to 17 eight-ball or
11 nine-ball bot shots before committing a single table revision. These bounds
follow from the finite number of balls that retain the turn by being potted
and at most three inning endings to reach a human. No shots run on reads or
in the background. The player action response can animate the actual first
shot; only the final committed checkpoint is authoritative.

In Craps the host supplies two independent server dice only for a legal
human-requested roll. Bots can make a bounded batch of bets up to the number
of bot seats, but never roll dice. Each accepted roll is represented in the
committed view even if the next round starts with bot bets. Reopening or
watching the game does not generate dice or advance betting.

## Stockfish as an optional process

The server passes its operator-only `Portal:StockfishPath` to the chess constructor (Compose environment form: `Portal__StockfishPath=/usr/games/stockfish`). The adapter executes the absolute path directly, with no shell or user-supplied commands. It sends the replay-validated UCI history, caps the engine at one thread and 16 MiB of hash memory, bounds the request to two seconds before process cleanup, and caps stdout and stderr. Only one engine request per host process runs at a time. The returned move must be in the current authoritative managed legal list.

`ChessGame.SelectBotMove(checkpoint, difficulty)` accepts exactly these presets; the existing `IBoardGame` call uses `standard`. Difficulty is not a chess variant or part of the move history. The adapter sends `setoption name UCI_LimitStrength value true` and `setoption name UCI_Elo value <target>` before each search. The [pinned Stockfish 16](https://github.com/official-stockfish/Stockfish/blob/sf_16/src/ucioption.cpp) advertises Elo targets from 1320 through 3190.

| Preset | Displayed Elo target band | Requested `UCI_Elo` | Search budget | Deterministic managed fallback |
| --- | --- | --- | --- | --- |
| `easy` | 1,320–1,499 | 1400 | 45 ms | Fourth heuristic-ranked legal move, or the last if fewer are available. |
| `standard` | 1,500–1,799 | 1650 | 100 ms | Existing capture, promotion, centralization, check and castle heuristic. |
| `hard` | 1,800–2,200 | 2000 | 400 ms | Considers the 12 highest-ranked legal moves and penalizes the opponent's strongest immediate capture or promotion. |

Each band describes its fixed target, not a measured strength range or a rating from another service. Exact play varies with search time and the engine; bot games do not award player ratings. The managed bot has no Elo target and can pick the same move at different presets.

Chess setup shows a band only when a bounded UCI catalog probe found both strength options and the target within the advertised bounds. Concurrent catalog reads share one probe. Completed UCI capability responses, including an advertised lack of support, are cached for the running host; restart if the configured executable changes. A probe that times out or fails shows no ranges and can be retried on a later catalog read after a two-second cooldown. Each bot turn checks the actual process's options again. An unconfigured path uses the matching managed fallback silently. A configured engine that lacks the options, excludes the requested target, rejects an option, exceeds the bounds, returns an illegal move, or is busy logs a warning and uses the same fallback. It does not silently clamp to a different target or search at full strength.

### Linux/amd64 release pin

Use Ubuntu 24.04 Noble's [`stockfish=16-1build1`](https://packages.ubuntu.com/noble/amd64/stockfish) from Universe, **Stockfish 16**, installed at `/usr/games/stockfish`. The [Ubuntu amd64 `.deb`](https://archive.ubuntu.com/ubuntu/pool/universe/s/stockfish/stockfish_16-1build1_amd64.deb) has SHA-256 `909bfd433b049497f06ec3f63517deaf4e821acc138c974bb2a8af2bd58b073f`.

The engine is GPL-3.0-or-later; the embedded NNUE is CC0-1.0. Preserve `/usr/share/doc/stockfish/copyright` and the full `GPL-3` and `CC0-1.0` texts from `/usr/share/common-licenses` alongside the distributed binary. Make the exact [Ubuntu corresponding source](https://packages.ubuntu.com/source/noble/stockfish) available beside any published image, including upstream source (with NNUE) and the Debian/Ubuntu packaging and patches. A link to the upstream [Stockfish 16 tag](https://github.com/official-stockfish/Stockfish/tree/sf_16) alone is not the corresponding source for the Ubuntu build.

| Corresponding source artifact | SHA-256 |
| --- | --- |
| [`stockfish_16-1build1.dsc`](https://archive.ubuntu.com/ubuntu/pool/universe/s/stockfish/stockfish_16-1build1.dsc) | `d5f19c6cc601e3205d711489ed00f9a30fce830162efd08bc705254830334eea` |
| [`stockfish_16.orig.tar.gz`](https://archive.ubuntu.com/ubuntu/pool/universe/s/stockfish/stockfish_16.orig.tar.gz) | `a928bcf1ba7894a14ff15f78f2b4081396c5ed3cf5f2aab29b0827423fd883e8` |
| [`stockfish_16-1build1.debian.tar.xz`](https://archive.ubuntu.com/ubuntu/pool/universe/s/stockfish/stockfish_16-1build1.debian.tar.xz) | `9b7264396f097bdd77e9b3f72e12fddc92939f29ef725da8f1751aadf68e9d10` |

### Qualification

On Linux/amd64 with the pinned package installed, run:

```sh
test "$(dpkg-query -W -f='${Version}' stockfish)" = 16-1build1
printf 'uci\nquit\n' | /usr/games/stockfish | grep -Fx 'id name Stockfish 16'
JADECOURT_STOCKFISH_TEST_PATH=/usr/games/stockfish \
  dotnet test tests/JadeCourt.Chess.Tests/JadeCourt.Chess.Tests.csproj \
  --filter FullyQualifiedName~PinnedStockfish
```

The test asserts that all three presets return legal moves within a bound and that no fallback warning was emitted. Qualify the **final image** separately: verify the installed version and `Stockfish 16` UCI identity, then play a bot turn through the deployed portal with no fallback warning. A host-level or extracted-binary test alone does not qualify the image.
