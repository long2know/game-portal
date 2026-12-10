# Jade Court operations

Run one portal process per data directory. The `long2know/game-portal` Linux/amd64 image runs `dotnet Mahjong.Server.dll` on port `8080` as non-root (UID `1654` by default), with no SDK or Node. Its defaults are `BASE_URL=/portal`, the legacy `Portal__Enabled=true`, and `Portal__StockfishPath=/usr/games/stockfish`. The HTML, HTTP API and WebSocket share the mount.

**Do not change an existing Mahjong container, image, proxy route or volume.** Jade Court uses a new service, host port and data directory. Although the new SQLite file is named `mahjong.db`, the portal must not open the old file or key ring. There is no migration from the other service.

| Setting | Purpose |
|---|---|
| `GAME_PORTAL_HOST_PORT` | Loopback port for either Compose example; default `8912`. |
| `DOCKER_DATA` | Required for [production Compose](#production-compose-on-the-proxy-host). Mounts only `${DOCKER_DATA}/games/portal/data`. |
| `GAME_PORTAL_UID`, `GAME_PORTAL_GID` | Production bind-mount user; both default to `1000`. Match the owner of the new directory. |
| `GAME_PORTAL_PRODUCTION_IMAGE` | Published tag or digest; default `ghcr.io/long2know/game-portal:latest`. |
| `GAME_PORTAL_PULL_POLICY` | `always` by default. Set to `never` only for a verified image already loaded locally. |
| `GAME_PORTAL_IMAGE` | Local named-volume Compose build; default `game-portal:local`, no registry pull of the application image. |
| `BUILD_VERSION`, `SOURCE_COMMIT` | Build-time identity (defaults `0.9.11` and `unknown`). Use a full SHA from a clean checkout; `/portal/api/version` and the OCI labels report it. |
| `GamePortal__DataDirectory` | Directory holding the SQLite database and key ring. The image defaults to `/data`. |
| `GamePortal__BehindHttpsProxy` | Defaults to `false`. Set `true` only behind a TLS edge that preserves `Host` and the path and has exclusive access to the HTTP upstream. |
| `Mahjong__AllowHttpLoopbackOrigin` | Local quickstart only; allows HTTP from a matching loopback browser origin through Docker. Omit in production. |
| `GamePortal__Enabled` | Enables Jade Court portal mode (off by default for native runs). Newly scheduled Mahjong bot decisions wait 1,000 ms in portal mode instead of the standalone 700 ms. |
| `Portal__StockfishPath` | Optional path to a local UCI binary for native runs. Without it, Chess uses a built-in legal bot. The image supplies its own exact pin. |

`GamePortal__DataDirectory`, `GamePortal__BehindHttpsProxy`, and `GamePortal__Enabled`
take precedence over `Mahjong__DataDirectory`, `Mahjong__BehindHttpsProxy`, and
`Portal__Enabled`, respectively, even when the canonical flag is `false`. An empty
or invalid canonical value stops startup instead of falling back. The image keeps
its `/data` and portal-mode defaults on the legacy names so existing
`Mahjong__DataDirectory` and `Portal__Enabled=false` overrides still work.

`Mahjong__Testing__BotDelayMilliseconds` still overrides bot pacing only in the `Testing` environment.

`GET /portal/health/live` checks HTTP; `/portal/health/ready` requires startup migrations, recovery and a usable SQLite directory. The Docker healthcheck follows the image mount. Keep `/data` writable by only the intended user: it holds SQLite and ASP.NET Data Protection keys. The keys are not automatically encrypted at rest.

## Run the published image

Check the [CI summary](https://github.com/long2know/game-portal/actions/workflows/ci.yml) for the desired full source commit. An authenticated `latest` digest does **not** establish public access. Use the [README Docker command](../README.md#run-the-published-image) without login only after the run reports **Verified anonymous pull**. For exact production rollback or promotion, record `ghcr.io/long2know/game-portal@sha256:<manifest-digest>`, not just `latest`. The `sha-<full-commit>` tag identifies the source build; digest pinning identifies exact registry bytes.

The lobby footer shows the running application version and short source revision.
Its tooltip and the mounted `/api/version` provide the full revision. Use
**Published images** to compare `sha-<full-commit>` tags; the link does not
indicate that the running build is published or current. Unstamped builds
report an unknown revision and omit the link.

GHCR creates a fresh package as private, even for this public repository. **HTTP 401/403 on the anonymous token request** is reported as not anonymously pullable. Only the package owner can make `game-portal` public: in the new package's **Package settings → Danger Zone → Change visibility**, choose **Public** if intended. Then check without signing in (use a clean Docker config) that `latest` pulls and has the tested digest and image ID. Do not grant the new repository access to the old package. If the new package rejects the push, inspect only that new package's Actions access; no personal token is required by these jobs.

```bash
mkdir -m 0700 .jade-court-anonymous
printf '%s\n' '{"auths":{"ghcr.io":{}}}' > .jade-court-anonymous/config.json
image=ghcr.io/long2know/game-portal:latest
docker --config "$PWD/.jade-court-anonymous" pull --platform linux/amd64 "$image"
docker image inspect --format '{{.Id}} {{json .RepoDigests}}' "$image"
rm -r .jade-court-anonymous
```

### No-login image archive

If GHCR is private or its publication job fails, the separate CI archive job can attach the **same tested image**, not a rebuild, to a build-specific [prerelease](https://github.com/long2know/game-portal/releases) in this public repo. Use a release after the job reports **Verified anonymous download**. It does not change the latest GitHub Release, old Mahjong package, or live deployment.

Copy the full source commit, build-specific tag and tested image ID from the release:

```bash
sha='<full source commit>'
tag='<portal-image-commit-run-attempt tag>'
tested_id='<sha256:tested image ID>'
file=game-portal-linux-amd64.tar.gz
base="https://github.com/long2know/game-portal/releases/download/$tag"
curl --disable -fLO "$base/$file"
curl --disable -fLO "$base/$file.sha256"
sha256sum -c "$file.sha256"
docker image load --input "$file"
image="ghcr.io/long2know/game-portal:sha-$sha"
test "$(docker image inspect --format '{{.Id}}' "$image")" = "$tested_id"
```

In the README's `docker run` command, replace `--pull=always` with `--pull=never` and the final image name with `"$image"`. For production Compose, set `GAME_PORTAL_PRODUCTION_IMAGE="$image"` and `GAME_PORTAL_PULL_POLICY=never`. If no public asset is available yet, check out the intended clean revision from the [public source](https://github.com/long2know/game-portal) and use the [named-volume Compose build](../README.md#run-with-docker-compose). A build from the same pinned recipe is not proof of the hosted image's exact digest.

## Production Compose on the proxy host

On a Linux/amd64 host with Docker Engine 28+ and Compose, set `DOCKER_DATA` in the shell or your deployment `.env`. The checked-in [compose.production.yaml](../compose.production.yaml) runs the distinct `game-portal` service and does not merge with the local quickstart:

```yaml
services:
  game-portal:
    image: ${GAME_PORTAL_PRODUCTION_IMAGE:-ghcr.io/long2know/game-portal:latest}
    platform: linux/amd64
    pull_policy: ${GAME_PORTAL_PULL_POLICY:-always}
    user: "${GAME_PORTAL_UID:-1000}:${GAME_PORTAL_GID:-1000}"
    ports:
      - "127.0.0.1:${GAME_PORTAL_HOST_PORT:-8912}:8080"
    environment:
      ASPNETCORE_ENVIRONMENT: Production
      BASE_URL: /portal
      GamePortal__Enabled: "true"
      GamePortal__DataDirectory: /data
      GamePortal__BehindHttpsProxy: "true"
    volumes:
      - type: bind
        source: ${DOCKER_DATA:?Set DOCKER_DATA in .env}/games/portal/data
        target: /data
        bind:
          create_host_path: false
    restart: unless-stopped
    stop_grace_period: 30s
    cap_drop: [ALL]
    security_opt:
      - no-new-privileges:true
```

Prepare an unused directory before the first launch. Do not point it or any symlink at other service data. Keep the owner and mode across restores; never make it world-writable.

```bash
set -eu
export DOCKER_DATA=/srv/docker-data # Set to your own storage root.
data_dir="$DOCKER_DATA/games/portal/data"
if [[ -e $data_dir || -L $data_dir ]]; then echo "Not a new data directory: $data_dir" >&2; exit 1; fi
sudo install -d -m 0700 -o "${GAME_PORTAL_UID:-1000}" -g "${GAME_PORTAL_GID:-1000}" "$data_dir"
docker compose -f compose.production.yaml up -d --wait
curl -fsS http://127.0.0.1:8912/portal/health/ready
curl -fsS http://127.0.0.1:8912/portal/api/version
```

If the directory already exists, stop and inspect it before launching; reuse only data intentionally created by this same Jade Court deployment. A containerized proxy on a private Docker network can instead use upstream `http://game-portal:8080`; remove the host port mapping if the proxy is the only client. Do not publish the raw HTTP port on `0.0.0.0`.

## Optional SMTP operator test

SMTP is off by default and only applies in portal mode (`GamePortal__Enabled=true`).
Startup validates enabled settings but does not contact the relay. Enabling SMTP
alone does not enable sign-in; send a test with the operator command below.

| Setting (`.env` and .NET environment) | Legacy Compose alias | Compose default / purpose |
|---|---|---|
| `GamePortal__Smtp__Enabled` | `GAME_PORTAL_SMTP_ENABLED` | `false`; set `true` after configuring the mailbox. |
| `GamePortal__Smtp__Host` | `GAME_PORTAL_SMTP_HOST` | `mail.gmx.com`; hostname or bare IP, not a URL or `host:port`. |
| `GamePortal__Smtp__Port` | `GAME_PORTAL_SMTP_PORT` | `587`; a port from 1 to 65535. |
| `GamePortal__Smtp__Security` | `GAME_PORTAL_SMTP_SECURITY` | `starttls`; use `tls` for TLS on connect. Both modes require a valid server certificate for the configured host. |
| `GamePortal__Smtp__Username` | `GAME_PORTAL_SMTP_USERNAME` | No default; enter the provider's SMTP username. |
| `GamePortal__Smtp__Password` | `GAME_PORTAL_SMTP_PASSWORD` | No default; enter the app password. |
| `GamePortal__Smtp__From` | `GAME_PORTAL_SMTP_FROM` | No default; enter one bare sender address, without a display name. |

Use both an updated Compose file and an image that supports `GamePortal__Smtp__*`
before switching to these names. Existing `GAME_PORTAL_SMTP_*` entries still work
with updated Compose: for each field the alias is used only if the canonical
variable is unset. An explicitly empty canonical value never falls back to the
alias. Compose passes only canonical SMTP names into the container.

The application still accepts the legacy `Portal:Smtp` section
(`Portal__Smtp__*` in the environment), but only if `GamePortal:Smtp` is absent.
If the canonical section is present, the application uses it as a whole; a
missing `Enabled` leaves SMTP off, and missing settings in an enabled section
are errors, not requests to use legacy values.

TLS uses platform trust and requires certificate and revocation validation.
Copy only the SMTP entries from [`.env.example`](../.env.example) into your private
`.env`; keep existing settings such as `DOCKER_DATA`. To
[enable external mail access in GMX](https://support.gmx.com/pop-imap/imap/outlook.html),
go to **Email → Settings → POP3 & IMAP**, select **Send and receive emails via external program**,
and click **Save**. Then follow GMX's
[app password instructions](https://support.gmx.com/security/2fa/application-specific-passwords.html).
Use the complete address GMX issued for both username and From. Use
[`mail.gmx.com`](https://support.gmx.com/pop-imap/imap/server.html) on port `587`
with `starttls` or port `465` with `tls`. The test does not retrieve email.

Keep the `.env` file private (mode `0600` on Linux) and single-quote the literal
password so Compose will not expand characters such as `$`. Do not source the
file, commit it, or print/share `docker compose config` output. Administrators
with Docker access can see container environment variables.

Recreate only your Jade Court container with an updated build and the chosen
Compose file. For a local source build:

```bash
docker compose --env-file .env -f compose.yaml up -d --build --force-recreate --no-deps --wait game-portal
docker compose --env-file .env -f compose.yaml exec game-portal dotnet /app/Mahjong.Server.dll --smtp-test
```

For production Compose, first set `GAME_PORTAL_PRODUCTION_IMAGE` to a verified
image supporting the canonical SMTP names (see [Update and roll back](#update-and-roll-back)):

```bash
docker compose --env-file .env -f compose.production.yaml up -d --force-recreate --no-deps --wait game-portal
docker compose --env-file .env -f compose.production.yaml exec game-portal dotnet /app/Mahjong.Server.dll --smtp-test
```

Enter one bare recipient address at the prompt, not as a command argument.
The command reads the container's existing environment, sends one plain-text
test (not a sign-in email) with a 15-second network deadline, and does not
open an HTTP listener or touch SQLite or the key ring. Success means the
relay accepted the message, not that it arrived in the inbox. For a native
publish, set `GamePortal__Enabled=true` and the seven canonical .NET environment
names in the table, then run `dotnet Mahjong.Server.dll --smtp-test`.

## Optional verified-email accounts

After checking SMTP and configuring [public HTTPS](#https-for-other-devices),
set `GAME_PORTAL_ACCOUNTS_ENABLED=true` in the Compose `.env`, or set
`GamePortal__Accounts__Enabled=true` on a native host. The default is off.
Only a portal with validated, enabled SMTP accepts code requests. A native
Development or Testing host can explicitly set
`Mahjong__AllowHttpLoopbackOrigin=true` for a loopback HTTP host **and** loopback
effective client address; do not use that mode behind a public proxy.

Disable new sign-ins by turning off accounts or SMTP. Existing accounts and
unexpired sessions continue to work; guests never need email. Code requests are
throttled per email (one per minute and five per 24 hours), per effective client
IP (six per minute), and portal-wide (30 per minute and 500 per 24 hours).
Verification has a separate 30-per-minute IP limit. Explicit forwarded-header
mode uses the effective trusted client address; in the private HTTPS proxy mode,
forwarding headers are ignored and the upstream peer shares the IP quota.
Deliveries are queued in memory with two workers and at most 16 pending or active
jobs. A host restart may drop queued mail; request another code after the cooldown.
Delivery failures report only a sanitized outcome, not recipients or codes.

Keep the portal's SQLite `mahjong.db` and `keys/` together. The account schema
stores a keyed email digest, not a cleartext address; the database's digest key
is protected by the same data-protection ring as the cookies. Losing the ring can
invalidate sessions and make existing email identities unrecoverable. Do not copy
or reset it independently of the database. Registered profiles are excluded from
guest cleanup, but the normal expiration rules of each game's tables still apply.

## HTTPS for other devices

Add these locations **inside your existing TLS virtual host**, retaining its certificates, server-name allowlist, and `/mahjong` locations. Set the upstream to the host port chosen above. Add this dedicated upgrade map in Nginx's `http` context:

```nginx
map $http_upgrade $portal_connection {
    default upgrade;
    '' close;
}
```

```nginx
location = /portal {
    absolute_redirect off;
    return 308 /portal/$is_args$args;
}

location ^~ /portal/ {
    proxy_pass http://127.0.0.1:8912;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header Origin $http_origin;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $portal_connection;
    proxy_set_header Forwarded "";
    proxy_set_header X-Forwarded-For "";
    proxy_set_header X-Forwarded-Host "";
    proxy_set_header X-Forwarded-Proto "";
    proxy_set_header X-Forwarded-Prefix "";
    proxy_read_timeout 180s;
}
```

The `proxy_pass` URL has **no trailing slash**: Nginx sends `/portal/...` unchanged. Preserve the public `Host`, including any non-default HTTPS port. Reject unmatched hosts and redirect or block public HTTP at the edge. Run `nginx -t` before reloading, then verify the existing `/mahjong/` route is unchanged and open `/portal/` on the intended HTTPS host.

The app checks exactly one matching HTTPS `Origin` on guest writes, moves, and WebSocket upgrades. The proxy must pass the supplied `Origin`, not invent it. Guest cookies are host-only, `Secure`, `HttpOnly`, `SameSite=Lax`, with `Path=/portal`; don't rewrite their path or domain. No app hostname, proxy IP, JWT, CORS, or forwarded-headers configuration is needed. Do not enable `ASPNETCORE_FORWARDEDHEADERS_ENABLED` or set `Mahjong__TrustedProxies__*` with this mode. It does not authenticate the proxy or encrypt its HTTP hop: restrict that hop to your trusted proxy. Apps sharing an origin are not a security boundary; use a separate origin if the other apps aren't trusted.

From the matching source checkout, run `node scripts/smoke-portal.mjs seed https://YOUR-HOST/portal/ <version> <full-commit> <new-state-file>` only against an isolated staging deployment with fresh data. It creates disposable guests and plays real games over the configured mount (also supports `/game-portal/`). After restarting only that staging instance, use `resume` in place of `seed` with the same state file to check restored play. Use a trusted certificate (or add the staging CA via `NODE_EXTRA_CA_CERTS`), not disabled certificate verification. Delete the smoke state file afterward; don't log cookies, invite codes or watch codes.

## Stop, back up, update, and restore

The examples use production Compose. For a local named volume, define `portal()` with `docker compose --env-file /dev/null` instead. Never stop or archive the old Mahjong service as part of a portal operation. Never use `down -v` or start a second writer to make a backup.

### Offline backup

Warn players, record `/portal/api/version`, and stop only the portal. Reuse the stopped container's exact image and user for the read-only `tar` helper:

```bash
set -eu
portal() { docker compose -f compose.production.yaml "$@"; }
umask 077
mkdir -p backups
backup="backups/jade-court-data-$(date -u +%Y%m%dT%H%M%SZ).tar"
container="$(portal ps --all --quiet game-portal)"
test -n "$container"
portal stop --timeout 30 game-portal
test "$(docker inspect --format '{{.State.Status}}:{{.State.ExitCode}}' "$container")" = exited:0
image_id="$(docker inspect --format '{{.Image}}' "$container")"
run_user="$(docker inspect --format '{{.Config.User}}' "$container")"
docker run --rm --pull=never --network none --user "$run_user" --volumes-from "$container:ro" \
  --entrypoint tar "$image_id" -C /data -cpf - . > "$backup.part"
tar -tf "$backup.part" >/dev/null
mv "$backup.part" "$backup"
sha256sum "$backup" > "$backup.sha256"
portal start --wait game-portal
```

The backup contains the entire stable directory: database, possible WAL/SHM sidecars, and `keys/`. A backup of the live main DB alone cannot restore guest identity and seats. Keep the verified backup off-host, restricted and encrypted; record the image digest/ID and source revision with it. Retain backups according to your data-loss tolerance and periodically rehearse a restore. Keep deployment backups and software image archives separate.

### Update and roll back

Take a backup first, skipping the final `start` to keep the service stopped. For a registry update, set the intended digest in `GAME_PORTAL_PRODUCTION_IMAGE` and run `portal up -d --wait`. For an archive update, verify and load the new archive first and set its revision tag with `GAME_PORTAL_PULL_POLICY=never`. Validate readiness, version and guest reconnect. A simple restart does not change the image. For a source-build update, rebuild from the intended clean checkout but retain the previous image ID/tag.

The app migrates SQLite at startup. For rollback, restore the **matching** pre-update data and image rather than opening a migrated database in older code. Stop only the portal before reusing its host port. Preserve the original data directory or volume as a fallback.

### Restore into a fresh directory

Set `$backup` to the restore archive and `$restore_root` to a new, unused storage root. Use the same production UID/GID, port and public origin/mount. Set `GAME_PORTAL_PRODUCTION_IMAGE` to the corresponding saved digest or loaded tag, and choose its pull policy.

```bash
set -eu
sha256sum -c "$backup.sha256"
restore_dir="$restore_root/games/portal/data"
if [[ -e $restore_dir || -L $restore_dir ]]; then echo "Not a new restore directory: $restore_dir" >&2; exit 1; fi
sudo install -d -m 0700 -o "${GAME_PORTAL_UID:-1000}" -g "${GAME_PORTAL_GID:-1000}" "$restore_dir"
DOCKER_DATA="$restore_root" docker compose -f compose.production.yaml run --rm --no-deps -T \
  --entrypoint tar game-portal -C /data -xpf - < "$backup"
DOCKER_DATA="$restore_root" docker compose -f compose.production.yaml up -d --force-recreate --wait
```

Record the new `DOCKER_DATA` in subsequent deployment settings. For a quickstart named-volume restore, use a fresh Compose project name with `-p game-portal-restored` and verify `game-portal-restored_portal-data` does not exist before invoking the same `run`/`up` flow with the local Compose file and matching `GAME_PORTAL_IMAGE` already loaded.

Check version and readiness, then reconnect from a browser with its original cookie at the original origin and path. Confirm the original guest, table/seat and a valid position. A page load alone doesn't prove recovery. Clearing the cookie, changing the origin or path, or losing the key ring can lose access to seats. Mahjong deadlines continue to elapse during downtime.

## Release gates and local verification

CI uses pinned action/tool and base-image versions, locked dependencies, and two read-only gates:

- **Application:** Run all locked .NET test suites, including Poker, Solo, and Words. Chromium and WebKit test the same native publish; the original root and `/mahjong` specs keep `GamePortal__Enabled=false`. The full portal browser suite runs at `/portal` with the built-in Chess fallback and fresh data and rate limits per browser group. The portal spec runs in three disjoint groups (board cases, mounted Jade Court Mahjong, and remaining portal cases) on separate servers, keeping the production guest quota. CI checks `/game-portal/` only over trusted loopback TLS without a browser.
- **Image:** Smoke the **exact Linux/amd64 image ID**, non-root runtime, pinned Stockfish and bundled notices. Keep the 32 KiB Mahjong and 24 KiB portal cold shell budgets. Play Chess with a non-default bot preset and Reversi with an invited guest, then verify resign and leave. Play Hold’em and Jade Letters with bots and distinct guests, including a full eight-seat Hold’em table with seven bots. Verify private hands and racks, and resume a draw-one Solitaire move and a mark in a uniquely solvable Sudoku.

Both gates run the shared portal smoke against their built artifacts and recover the games from an offline backup restored to fresh storage. Word and dice games use separate smoke hosts so variable deal and roll retries stay within the production write quotas. The smoke checks the canonical Xiangqi, Gomoku, Big Two and Mahjong Solitaire routes, plays Xiangqi and Gomoku with legal bot replies, and verifies a four-seat Big Two bot deal, legal actions, and private hands. It also checks the canonical Jade Harbors route, plays the setup and one server roll with two bots, and verifies private holdings, Continue, and the exact rolled position after offline restore. The saved positions and caller-scoped Continue entries must survive restore. Mahjong Solitaire is browser-local and is not listed by the server saves API. Both jobs must pass before any promotion.

The shared smoke also checks canonical routes for the Rules library, [Public Tables](spectating.md), and [Stats and Leaderboards](player-stats.md). Anonymous stats return only an authentication error. The Chess Elo and all-games leaderboards show no players on fresh smoke data, and the all-games response includes every supported standings group. The directory groups a public Chess bot match and a waiting Koi-Koi table while omitting invite-only Reversi. Chess remains publicly watchable after its bearer link is revoked; Koi-Koi accepts a guest for the open seat but does not show private cards to spectators. Anonymous API reads must not set cookies or allow caching.

For local use, publish from a clean checkout with .NET SDK 10.0.404 (`net10.0`) and Node 26.13.1 after building the client with `npm --prefix web ci && npm --prefix web run build`:

```bash
version=0.9.11
revision="$(git rev-parse HEAD)"
publish="artifacts/publish-$revision"
dotnet restore src/Mahjong.Server/Mahjong.Server.csproj -p:RestoreLockedMode=true
dotnet publish src/Mahjong.Server/Mahjong.Server.csproj -c Release --no-restore -o "$publish" \
  -p:UseAppHost=false -p:ContinuousIntegrationBuild=true \
  -p:Version="$version" -p:InformationalVersion="$version+$revision" \
  -p:IncludeSourceRevisionInInformationalVersion=false
GamePortal__Enabled=false bash scripts/smoke-published.sh "$publish" "$version" "$revision"
SMOKE_PATH_BASE=/mahjong GamePortal__Enabled=false bash scripts/smoke-published.sh "$publish" "$version" "$revision"
SMOKE_PATH_BASE=/portal GamePortal__Enabled=true bash scripts/smoke-published.sh "$publish" "$version" "$revision"
SMOKE_PATH_BASE=/game-portal GamePortal__Enabled=true SMOKE_HTTPS=true \
  bash scripts/smoke-published.sh "$publish" "$version" "$revision"
```

Add `--with-browser` to the HTTP commands after installing the pinned Playwright Chromium/WebKit browsers. To run the optional custom-mount catalog and mount-aware browser specs locally, use `SMOKE_PATH_BASE=/game-portal GamePortal__Enabled=true` and `--with-browser`, leaving `SMOKE_HTTPS` unset. CI does not run that HTTP browser suite. The TLS smoke uses OpenSSL to create an isolated, short-lived loopback certificate trusted only for that run; it does not change proxy or deployment settings. On a host with a working Docker daemon, run the actual image gate:

```bash
docker compose --env-file /dev/null config --quiet
DOCKER_DATA=/example docker compose --env-file /dev/null -f compose.production.yaml config --quiet
BUILD_VERSION="$version" SOURCE_COMMIT="$revision" docker compose --env-file /dev/null build game-portal
bash scripts/smoke-container.sh game-portal:local "$version" "$revision"
```

Only a push to `main` in `long2know/game-portal` can publish. Both read-only gates must pass before release jobs load the checksummed tested archive and compare the image ID. The serialized GHCR job alone has `packages: write`: it verifies the commit tag and `latest` at the same manifest digest, checks `main` just before promotion and reports actual anonymous visibility. The fallback job alone has `contents: write`: it creates a namespaced tag pointing at that build's full SHA, verifies assets on a draft, publishes it as a non-latest prerelease and checks the anonymous download's SHA-256. No remote deployment step runs in CI.

### Artifact licenses and provenance

Native publish and the image include the project's [GPL v3 license](../LICENSE), the [runtime notices](../scripts/licenses/THIRD-PARTY.txt), Chess, MailKit and MimeKit notices, and `licenses/SCOWL-2020.12.07.txt` for the embedded Jade Letters lexicon. The image uses the Ubuntu Noble universe amd64 `stockfish=16-1build1` package. APT verifies the signed Ubuntu release metadata for both binary and source, then the build checks their pinned SHA-256 values. The exact corresponding source (including Noble’s package patches) and copyright are in `/usr/share/doc/stockfish/`; see [engine provenance, upstream mirrors and license details](portal-engines.md). The base image retains its runtime licenses. If redistributing, provide corresponding source as required by the GPL.
