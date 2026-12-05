# Jade Court

A self-hosted board-game portal for phones and desktops, including four-seat Changsha Mahjong, Chess, and [Jade Letters](docs/word-tiles-rules.md), a two-seat crossword game. Play a bot or share a private invite. This is free play with points only: no payments, wagering, or cash value. [Verified-email accounts](docs/operations.md#optional-verified-email-accounts) are optional; you can still play as a guest.

Open **Rules** on the home page to read the guides for every built-in game and Daily Court. Browse them together or choose one game; no sign-in or seat is needed.

Open [Public Tables](docs/spectating.md) to browse live public tables by game. Watch without signing in, or join when the rules allow you to take a seat. Invite-only tables stay off the list, but hosts can share a Watch link.

With a verified account, **Account → My stats** shows your [private stats](docs/player-stats.md). **Show me on leaderboards** starts checked when verifying a new account. Leave it checked to list your display name and eligible results automatically, or change it anytime in **Account**. Returning accounts keep their existing choice.

The catalog also includes [Conquest](docs/conquest-rules.md), a territory game for 2–6 seats, [Xiangqi and Gomoku](docs/board-game-rules.md), [Big Two](docs/big-two-rules.md), and [Mahjong Solitaire](docs/solo-rules.md#mahjong-solitaire-mahjong-solitaire). Use **Continue playing** in the lobby to reopen your saved games. Mahjong Solitaire progress stays in this browser.

The catalog is at `/portal/`; Changsha Mahjong is at `/portal/mahjong/`. Jade Letters keeps its existing `/portal/word-tiles/` URL for bookmarks and invites. In the arcade, dodge hazards with arrows, WASD, or swipes in `/portal/lantern-run/`, or time your jumps and kite flights in [Seal Dash](docs/solo-rules.md#seal-dash-seal-dash) at `/portal/seal-dash/`. Both games keep personal records in this browser only. Jade Court is a separate service and data store. Leave any existing Mahjong container, volume, and `/mahjong/` proxy route unchanged.

[Daily Court](docs/portal-api.md#daily-court) pairs a one-move Xiangqi tactic with a solvable Mahjong Solitaire stack. Both reset at 00:00 UTC and keep progress in this browser only.

**More games** links to NFL Blitz at `/nflblitz/` and Poly Vector Racer at `/poly-vector-racer/` on the same host. Those apps are deployed separately and don't share Jade Court sessions.

## Run the published image

On a Linux/amd64 Docker host, use GHCR **only after** [CI verifies anonymous access](docs/operations.md#run-the-published-image). If the package is private, use the [verified no-login image archive](docs/operations.md#no-login-image-archive) or [build from source](#run-with-docker-compose). Use a fresh `jade-court-data` volume, never a volume from another service.

```bash
docker run -d --name jade-court --restart unless-stopped --pull=always --platform linux/amd64 \
  --publish 127.0.0.1:8912:8080 --mount type=volume,source=jade-court-data,target=/data \
  --cap-drop ALL --security-opt no-new-privileges:true \
  --env GamePortal__Enabled=true --env Mahjong__AllowHttpLoopbackOrigin=true \
  ghcr.io/long2know/game-portal:latest
```

Open [http://127.0.0.1:8912/portal/](http://127.0.0.1:8912/portal/). Stop with `docker stop jade-court` to keep the data. For remote play, use the [production Compose and Nginx examples](docs/operations.md#production-compose-on-the-proxy-host), not the HTTP quickstart. No JWT, CORS setting, or separate database is needed.

## Run with Docker Compose

Build the same pinned image recipe with Docker Engine 28+ and the Compose plugin, from a clean checkout:

```bash
SOURCE_COMMIT="$(git rev-parse HEAD)" docker compose --env-file /dev/null up --build -d --wait
```

Open [http://127.0.0.1:8912/portal/](http://127.0.0.1:8912/portal/). Set `GAME_PORTAL_HOST_PORT` for a different port. `docker compose --env-file /dev/null down` keeps the new named volume; don't use `down -v`. There is no .NET SDK or Node at runtime. See the [operations runbook](docs/operations.md) for release verification, HTTPS, backups and rollback.

## Run natively from source

Install the exact [.NET 10 SDK](global.json) and Node.js **26.13.1**. Use a new data directory explicitly rather than the server's legacy native default:

```bash
npm --prefix web ci && npm --prefix web run build
BASE_URL=/portal GamePortal__Enabled=true GamePortal__DataDirectory="$PWD/artifacts/jade-court-native-data" \
  dotnet run --project src/Mahjong.Server --no-launch-profile -- --urls http://127.0.0.1:8912
```

The native quickstart uses the built-in legal chess bot without Stockfish. The container includes [pinned Stockfish, exact corresponding source and engine notices](docs/portal-engines.md).

## Contributor Squad

The [Jade Court roster](.squad/team.md), [routing](.squad/routing.md), and
[decisions](.squad/decisions.md) are versioned with the Copilot coordinator,
skills, and repo-local MCP launcher. No Squad issue assignment or scheduled
workflow is enabled. Session logs, agent histories, and draft decisions stay local.

From a fresh clone with Node.js 22.5 or later, Squad CLI 2.0.0 or later, and GitHub Copilot CLI
installed, run `squad health --json` and `squad status` at the repo root. Start the
team with `copilot --agent squad` and trust the checkout when prompted so Copilot
can load `.mcp.json`. Do not re-run `squad init`; the launcher uses this checkout's
local `.squad` state, not the standalone Mahjong team's state.

Jade Court is licensed under the [GNU General Public License, version 3](LICENSE).
See the [Changsha rules profile](docs/rules.md) and [asset provenance](docs/assets.md).
The Squad tooling includes the [Squad](.squad/templates/LICENSE.squad) and
[agency-agents](.squad/templates/LICENSE.agency-agents) MIT notices.
