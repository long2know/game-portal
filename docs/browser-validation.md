# Browser validation

## Reproduce

Build the client with `npm --prefix web ci` and `npm --prefix web run build`, then [publish the real server](operations.md#verify-a-build) with those assets. Install the locked Playwright browsers (`npm --prefix web exec -- playwright install chromium webkit`; provide their OS libraries as needed). Set `publish`, `version`, and `revision` to the artifact path and embedded identity, then run the same browser and persistence smoke as CI:

```sh
ASPNETCORE_ENVIRONMENT=Testing Mahjong__Testing__BotDelayMilliseconds=100 \
  Mahjong__Testing__TurnSeconds=30 Mahjong__Testing__ClaimSeconds=8 \
  MAHJONG_GEOMETRY_PORT=46144 \
  bash scripts/smoke-published.sh "$publish" "$version" "$revision" --with-browser
```

The smoke starts a loopback host and uses disposable data; its restart test restores an offline archive into a fresh directory. Set `MAHJONG_GEOMETRY_PORT` to a free port (default `4179`) for the separate Vite fixtures. `npm --prefix web run test:geometry` runs just the geometry spec, which has no room API or WebSocket. The live specs use real TCP/HTTP/WebSocket connections, independent guest cookies, and SQLite. The transport test delays one actual stale command and drops one already-committed acknowledgement; it injects no game snapshots or choices.

Run the same publish with a runtime mount and no Testing overrides:

```sh
SMOKE_PATH_BASE=/mahjong MAHJONG_GEOMETRY_PORT=46145 \
  SMOKE_PLAYWRIGHT_OUTPUT_DIR=test-results/mounted PLAYWRIGHT_HTML_OUTPUT_DIR=playwright-report/mounted \
  bash scripts/smoke-published.sh "$publish" "$version" "$revision" --with-browser
```

The mounted case hosts via **Play with friends**, checks 44 px invite targets at 320 px portrait and 740×320 landscape, and copies the link only after tapping **Copy invite link**. An independent guest follows it across the `/mahjong` redirect and reaches a hand over WebSocket. The host reloads into the same saved seat. The case also reads the mounted entry and lazy JS/CSS, tile art, and cookie scope. The server's `BASE_URL` is a path; the smoke passes an absolute `BASE_URL` only to Playwright.

To play the current checkout locally, use the [pinned .NET SDK](../global.json) and Node.js 26.13.1. From the checkout root:

```sh
npm --prefix web ci && npm --prefix web run build
umask 077
GamePortal__DataDirectory="$PWD/artifacts/prototype/desktop-cartoon-local-data" \
  dotnet run --project src/Mahjong.Server --no-launch-profile -- --urls http://127.0.0.1:8080
```

Open [http://127.0.0.1:8080](http://127.0.0.1:8080), create a table and fill the other seats with bots. This is a local launch, not a deployed service.

## Frozen Lantern Hall publish

The local `artifacts/lantern-hall-final/publish/` contains the frozen integrated `web/dist` package. With the pinned .NET runtime installed, launch that artifact from the checkout root without rebuilding:

```sh
dotnet artifacts/lantern-hall-final/publish/Mahjong.Server.dll --urls http://127.0.0.1:8080
```

Open [http://127.0.0.1:8080](http://127.0.0.1:8080). This is a loopback launch, not a public deployment or physical-device qualification.

The integrated root passed **58 Rules tests** and **8 Server tests**; see `Mahjong.Rules.Tests.log` and `Mahjong.Server.Tests.log` under `artifacts/lantern-hall-core/`. The exact published build passed **86 Chromium/WebKit tests** and offline SQLite restore. A separate Production smoke also passed. The smoke logs and live desktop/landscape measurements are under `artifacts/lantern-hall-final/`.

## Lobby showcase

- The first painting is the Go table study. After about eight seconds in view, or when you choose **Browse scenes**, the lobby loads the showcase and reuses the already-requested catalog art for Changsha Mahjong, Chess, Minesweeper and Big Two.
- Previous and Next work with touch and keyboard. Rotation waits while paused, hovered, focused, out of view, in a hidden tab or using system or already-loaded guest reduced motion. Returning to the view starts a new dwell, not skipped scenes. Only a manual scene change is announced. The [mounted art-direction tests](../web/e2e/art-direction.spec.ts) check rotation, suspension, aspect ratio, touch targets, and that the controls leave the painting and lobby links in place.
- If the showcase download fails, its control reads **Scenes unavailable**. The Go study and the catalog stay available.

## Touch and geometry

The browser gate runs Playwright 1.65.1 with **Chromium 159.0.8154.6** and **WebKit 27.2**. The touch cases use mobile viewport and touch emulation at device scale factor 1. Actual notches, mobile Safari and Chrome with browser chrome or soft keyboards, hardware audio, and screen-reader output still need device checks. The coordinates and sizes below are measurements from the earlier landscape run on Ubuntu 26.04.1 LTS, not from the later visual passes.

- At **390×780, 393×780 and 430×780 CSS pixels**, tap the four corners (2 px inside) and center of all 13 pre-draw tiles, 14 post-draw tiles, and 18 physical four-kong fixture tiles. A draw retains existing DOM nodes. Every tap is checked against a new native touch event, its target, and the absence of a discard. The `Discard` button is the only commit. Browser touch-target adjustment may select an adjacent tile in the tiny gap between targets; it never discards.
- At **360×800 → 800×360**, check the projected corners and four lane markers with simulated top/right/bottom/left insets of **10/22/13/25 px**. Tap all 18 four-kong tiles at **800×360** and **740×320** with the same insets. At 740×320 the earlier four-kong rack ended at **y=282.78** and confirmation at **y=299**, inside the **y=307** safe bound. A separate dealer fixture checks all 14 tiles and the long `Discard 9 characters` label on the same short viewport; the compact regression checks that wrapping the confirmation does not move the rack.
- The real human/three-bot test uses four layouts on the same committed turn. At inset **800×360** and **740×320**, the projected board is about **520 px** and **451 px** wide, and the selected rack ends at **y=335.69** and **y=296.69**. At **667×320** without insets the rack ends at **y=288.69**. At **800×360** without insets, document height is **360 px**. The test checks safe bounds and untransformed **44×44 CSS px** minimum targets, touches and releases a real legal tile without scrolling or sending a command, then taps the explicit confirmation and verifies the exact command, acknowledgment, and removed tile. Very narrow viewports or longer choice lists can still use normal page scrolling.
- Added kongs have distinct, vertically stacked hit targets, not overlapping touch regions. The board is the only projected surface. A historical CSS mutation disabling native tile pointer events failed the 390 px check; the first landscape candidate failed the live 740×320 gate when its dealer label pushed the rack below the safe bound.

### Phone claim choices

A legal response to another seat's discard, kong, or last-tile discard appears over the board when the primary input is coarse with no hover and **both** the screen and layout viewport have a short side of at most **500 CSS pixels**. Read the device size from `screen.width` and `screen.height`, not from the split viewport alone. Desktop and tablet choices stay in the action dock, as do the player's own turn actions and the offer to draw the last tile. This is a conservative browser-reported size heuristic, not a hardware model check.

The same action buttons show the existing suited artwork at a larger size and at least 44×44 CSS px. The panel repeats the existing countdown, keeps Pass outside the scrolling options, and neither opens a dialog nor takes focus. Settings and other dialogs remain above it. Only a live, actionable response is centered; expiry, pause, disconnect, or submission remove the panel, and any restored response comes from the current snapshot.

The [controlled-snapshot browser spec](../web/e2e/effects.spec.ts) checks ordered Cha, Peng and Hu previews and exact taps, including **320×700**, **430×844**, **667×320** and inset **740×320**. It also checks scrolling without moving Pass or the rack, modal layering, stale responses and reconnect, and emulates both full and split-view tablets with their larger screen size. These checks cover the client and its outgoing request, not the rules engine or physical iPad/Safari behavior. The separately named live discard test in [live.spec.ts](../web/e2e/live.spec.ts) covers real socket/ack input and rack stability.

## Desktop and motion coverage

- The desktop fixture checks **1280×720, 1440×900 and 1920×1080** with keyboard input: a projected table at least 80% of viewport width, all four seat labels, a single 14-tile row, and a separate `Discard` control, without page overflow. `End` and `Enter` focus and select a tile without discarding. The art fixture checks that all 27 suited faces paint from one passive, same-origin sheet, with no request for it on the landing screen.
- The motion spec drives controlled snapshots through the client. It samples actual deal, draw and discard travel, checks that taps still select and confirm once, and checks distinct call stamps and two seat-local wins at **740×320** with simulated insets. Other cases check immediate state and feedback with reduced motion, and that pause, hiding, resizing and reconnect clear effects rather than replaying them.
- Separate lane evidence: the desktop lane's Chromium capture from a native publish at **1440×900** shows a roughly **1,352 px** wide projected table with readable rivers and traditional suited faces, a flat 14-tile rack and a separate **44 px** high confirm button. The Effects lane's earlier native-server captures show backed deal packets and a public discard in Chromium and WebKit. Its controlled portrait and compact-landscape captures also show the turquoise draw, a Peng burst, and two separately anchored win stamps with signed scores. These captures are from the individual lanes, not a combined run or a frame-rate measurement.

## Table depth and seat actors

- The [depth fixture](../web/e2e/depth.spec.ts) sweeps **1440×900** and inset **740×320** with motion disabled. It compares raised river tops and the stacked wall to the same scene with tile height set to zero, checks that the river footprints and rack do not move, and isolates wall and river facets in screenshots to verify they paint.
- The [actor fixtures](../web/e2e/effects.spec.ts) sample all four compact discard reaches, the desktop call, and distinct winner and loser poses. They check that the cast does not move or block controls, that a briefly delayed actor chunk can still play a fresh commit, and that resync and reduced motion leave still poses. A WebKit capture from the separate native Production actor build is retained at `artifacts/depth-actors-final/review/webkit-live-reach.png`; it is not a combined browser result.
- On a rested, connected turn, the four characters blink on different schedules. Maple and Pip twitch their ears, Tallow glances aside, and Nori flexes the frill. Only the decorative SVG marks move; the seat taps, rack, and committed poses use the same anchors. Claim windows, committed gestures, settlement, pause, disconnect, hidden tabs, and reduced motion stop the idles. The effects test samples the actual marks while checking the controls and projected discard.

## Lantern Hall behavior

- The lazy `actors` JS and CSS carry the original Hall lamps, screen, inlaid felt and circular dial. The dial shows the wind, timer and wall count without accepting input. **Roll for Kong** is offered only for a server-legal ready-hand Gang. After commit, the replacement turn displays the two dice as pips and the server’s stack method and ordinal, or the unchanged lower-die label on older tables. Bu (Supplement) does not roll.
- **Cha** is the display label for `chi`. The server seat order displays counterclockwise from the viewer: near → right → far → left. The immediate successor alone can call Cha, and sees that discard on their left.
- **Exposed tiles** is available from the start of a hand for all four seats. Tap a nameplate (or its character when visible) to focus one seat; switch seats, choose **All seats**, or use **Back to table** or Escape to close and restore focus. The inspector scrolls over the board, away from the rack and action dock. During a centered phone claim, the opener moves to the action dock and the inspector appears below the table. The viewer shows only public melds and reveals: concealed melds are backs, and private racks and winning hands are not shown. It marks an unambiguous latest opponent addition without guessing the order of multiple additions. An explicit open or switch can request the server’s one-time five-second grace on an eligible turn; the timer changes only from a committed snapshot, and a tile choice takes priority over a pending grace request.
- The [opening-proof fixture](../web/e2e/effects.spec.ts) rotates to **320×740** and checks that full proofs wrap beside the near and far nameplates without widening the page. **Exposed tiles** keeps all the revealed faces available at that width.
- Jade Court Mahjong defaults to **Two-tile Kong · Two birds** (`changsha-two-tile-kong-v2`) for both quick bot tables and the full **Table rules** form; classic and the earlier two-bird profile remain selectable. The actual `createRoom` payload includes v2 on both default paths. Saved Two-tile Kong v1 tables keep the same label and their original draw requirement, explained in Help. Standalone still shows **Birds** and defaults to **One bird (classic)**. Results show this hand’s change, match total and running table total separately, plus the current and next dealer. Each bird shows its counted seat from the actual hand dealer. The match score resets on a new match; the table total stays.
- Controlled [Kong snapshots](../web/e2e/effects.spec.ts) check the separate replacement faces and exact choice commands at **320×730** and inset **740×320**, single-tile fallback and expiry, and face-specific Kong Cannon options in the centered phone and docked desktop layouts. The batch is visible only after a committed river update. These are renderer checks, separate from the [mounted create and quick paths](../web/e2e/portal.spec.ts) checked against the real socket.
- With motion enabled, an eligible live win plays a controlled **520 ms** lantern scene with light relayed from the winning seats. It does not delay scores or replay on sync or reconnect. Results show each winner's complete server-projected hand, including concealed meld faces, with the winning event tile separate. Settlement reveals no additional concealed tiles from non-winners, and the winner review does not depend on motion or the art chunk.
- **Settings** offers **Enter full screen** / **Exit full screen** where the browser supports the Fullscreen API. It is optional; unsupported browsers keep playable windowed layouts and show a fallback message.

## Live coverage and pacing

**Earlier depth and seat-actor publish:** `artifacts/depth-actors-final/publish/` passed **52/52** browser cases (**26 Chromium + 26 WebKit**, fixtures and live play). Its offline restore recovered the original guest, preferences, paused game and committed action without replay. A separate coordinator run in Production also booted and verified restore. Live Chromium play at **1440×900** and **740×320** recorded two explicit discards per viewport, no scroll overflow, and cast JS/CSS loaded only after leaving the landing page. The app ships original media apart from the [CC0 suited tile marks](assets.md), with no reference clips. See `smoke.log`, `live/measurements.json` and `budget.json` under `artifacts/depth-actors-final/`.

To replay that earlier artifact with the pinned .NET runtime, run from the checkout root for local play only (no external deployment):

```sh
dotnet artifacts/depth-actors-final/publish/Mahjong.Server.dll --urls http://127.0.0.1:8080
```

**Earlier combined desktop, tile-art and motion publish (2026-11-20, before depth and actors):** The smoke for `artifacts/prototype/desktop-cartoon-check/publish/` logged **38/38** passing cases, **19 Chromium + 19 WebKit**, covering the fixtures and live browser play. The native smoke then verified health, version, static assets and WebSocket admission, paused after a legal choice, and recovered the original guest, preferences, paused game and committed action from the offline restore without replaying it. See `artifacts/prototype/desktop-cartoon-check/smoke.log`.

**Earlier landscape publish (2026-11-20):** **18/18** cases passed, **9 Chromium + 9 WebKit**, against `artifacts/prototype/landscape-publish/`. This was a dirty-tree build based on `bb14458`; `/api/version` reported `0.1.0`, protocol `1`, and revision `unknown`. After the browsers, the smoke seeded a disposable room, made a real choice, paused, and stopped. The new server process on the offline restore recovered the original cookie identity, preferences, exact room/seat checkpoint, and existing command receipt without applying the choice again.

The live tests cover public discovery and retry, private invite admission, two humans plus two bots, a three-bot table, persisted preferences, literal-text chat, pause/resume, stale-room recovery, original-lease retry, and native `4001` tab takeovers. One-hand rematch and a full four-hand match run in each engine; each `Next hand` keeps the totals and follows the server’s next dealer. The test server uses fresh seeds, a **100 ms** bot delay and **30 s turn / 8 s claim** clocks. Both engines observed a projected **30 s** turn in the earlier landscape run. A raw first touch in the real client checks audio unlock without an explicit Sound test action; a separate earlier Production launch in both engines verified first-keyboard-gesture unlock. The renderer fixture separately checks the discard, last-tile and Kong Cannon river markers, added-kong robbery, call and settlement feedback, reduced motion, and audio cue replacement and mute.

**Historical baseline (2026-11-19):** **14/14** browser cases after the server takeover-close fix; a separate **2/2** on a Production host with the default **700 ms** bot delay and **100 ms** server tick. Those results predate the later visual passes. Not every rare action occurs in live samples; deterministic rare cases belong to the [Rules tests](rules.md#reducer-projections-and-verification).

## Mahjong sound on iPhone

1. Open Mahjong directly in Safari. In **Settings**, check **Tile and turn sounds** and set the site's **Volume** above 0%. **Quiet table music** is separate and optional. A new guest starts with tile sounds on, music off and 70% volume; returning guests use their saved settings.
2. Tap **Test sound** to hear a tile cue without turning on music. If only music is on, the button tries to resume that preview. Testing does not save anything; use **Save settings** to apply changes to play. On a build without the test button, try selecting a tile on your turn or turn on the music preview.
3. If you still hear nothing, raise [media volume](https://support.apple.com/en-sg/guide/iphone/-iphb71f9b54d/ios) in Control Center, verify the [playback destination](https://support.apple.com/guide/iphone/play-audio-iphone-a-bluetooth-accessory-iph01b6ea9a3/ios) (speaker vs. headphones, Bluetooth or AirPlay), and try with [Silent Mode](https://support.apple.com/guide/iphone/silence-iphone-iph81c7fd7d1/ios) off. Silent Mode can affect sound effects, but Apple notes that some games and audio apps still play; it does not establish why this table is silent.
4. After switching tabs or apps, locking the phone or taking a call, return to the visible table and tap again, or use **Settings → Test sound**. [MDN documents](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/state#resuming_interrupted_play_states_in_ios_safari) that iOS Safari can interrupt Web Audio while away. Mahjong attempts to start or resume audio on trusted input, not on visibility changes or after a profile request. See [WebKit's activation guidance](https://webkit.org/blog/13862/the-user-activation-api/) and [Web Audio start policy](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/Modules/webaudio/AudioContext.cpp). The game does not change system volume, Silent Mode or audio routing.

The published-server browser tests measure the real synthesized cue with music off and verify that music previews still cancel. The separate pending-resume and hidden-tab regression uses controlled interruption and visibility; it is not an iOS audio-session test. On a physical iPhone, verify the first cue and recovery after app switch, lock and call, with the speaker and a Bluetooth output at nonzero media volume, including how Silent Mode affects that device.

## Cross-game invitations

In the Jade Court portal, open **Online lobby** from the globe in the header or use
**Invite players** beside a waiting table’s share link. Availability is off until
you turn on **Available to play**. Save a display name friends recognize; names are
not unique. Away tabs and guests at an active table are not listed. A waiting host
can still invite available guests without leaving the table.
In Mahjong that includes both public and invite-only tables; only invite-only
hosts can copy a private link.

The header badge opens the inbox without interrupting the current page. Accepting
requires an explicit action and opens only the assigned table in that tab. If you
lose the response, reconnect and retry the same invitation in the lobby. You can
also ask for the full invite link and join manually. Opening portal Mahjong in
another tab leaves a saved game alone until you choose **Resume your table**.

`social.spec.ts` exercises Chess, Mahjong and Hold’em under the configured mount.
`SOCIAL_FIXTURES=1` substitutes the social endpoints for development against an
older server; guest, game and WebSocket routes still use the app. Run published
smoke without that flag to verify the integrated social backend.

## Mahjong spectating

The [watch and stats spec](../web/e2e/watch-stats.spec.ts) opens both the public
directory and an invite-only host capability against the mounted server. It
compares the four backed racks, public rivers, melds and opening evidence with
committed play, checks the explicit bot-seat handoff, and verifies that lost
access removes the board. The watch page itself uses anonymous reads only.

A separate test feeds deterministic public snapshots through the same mounted
app and assets. It covers the Hall dial and cast, dense opening evidence at
320 px portrait, landscape and desktop, and a final board that stays visible.
A missed poll cannot manufacture a last move; a public claim trigger still
appears. This fixture complements the server and live-browser checks.

## Daily Court

The [Daily Court spec](../web/e2e/daily-court.spec.ts) uses the real portal
shell and assets at either mount. It plays the legal UI moves, rejects a
stalemate and a mismatched tile pair, verifies both mates in one edition,
and follows a stack’s legal removal sequence through all 78 tiles. It
checks canonical URLs, painted local artwork, keyboard and touch input,
320 px portrait and desktop geometry, browser-only progress, blocked storage,
play after loading offline, and UTC rollover in a non-UTC time zone. The
picker's personal record is checked after completing both challenges, after a
replay and reload, at 320 px, 740×320 and desktop, and when yesterday's full
clear streak expires. It verifies mount-local storage and that malformed,
future and expired dates do not contribute.

With the [built publish](operations.md#release-gates-and-local-verification)
already listening at a portal mount, run just this spec with:

```sh
BASE_URL=http://127.0.0.1:8912/portal/ npm --prefix web run test:e2e -- \
  e2e/daily-court.spec.ts --project=chromium --project=webkit
```

The published-server browser smoke selects it for both portal mounts. Its UTC
clock is controlled for repeatable test dates, but the puzzles, art, and play
paths are not fixtures. The catalog browser spec checks the complete cold
portal byte budget, including the sheet that carries the Daily Court stamp.

## Texas Hold’em

Only a dealt player table widens at viewports of at least 96rem × 54rem.
The [expansion spec](../web/e2e/expansion.spec.ts) deals eight seats on the live
server and checks a 1897×1020 viewport for larger cards, portraits and chips,
separate seat and wager lanes, and a visible side-by-side action rail. It also
retains the 320 px portrait, 1366×900 desktop and 740×320 landscape checks.

## Flower cards and Ink Grids

The [expansion spec](../web/e2e/expansion.spec.ts) opens a real two-guest Koi-Koi
table, selects a same-month match, compares the two recipient hands and public
captures and **Last turns** receipts, and reopens the same seat through Continue.
A bot-table case banks a real scoring set and checks the new dealer, previous
receipts clearing, and carried points after **Next round**.
The [social spec](../web/e2e/social.spec.ts) separately accepts an inbox invite
without a link credential. Keep `SOCIAL_FIXTURES` unset for that integration check.

The expansion spec retains opening captures at 320 px portrait, 1366×900 and
740×320. It checks 44 px minimum targets without horizontal scrolling; on a short
viewport players can scroll to the capture trays. Its separately named projected
fixture checks keyboard focus between the hand and field, exact two-target hand
and draw requests, and the display of stacked round multipliers. It also checks
that a pending stock match leaves the last completed turn intact, that only
taken targets are shown, and that fresh local flips are stamped without
replaying on a poll, reload or with reduced motion. Those fixture snapshots do
not qualify the scoring engine or server admission.

The [catalog spec](../web/e2e/catalog.spec.ts) asserts the order and painted marks
of every native destination. It also opens `nonograms/` as **Ink Grids** with a
remembered music preference and verifies no music controls, guest or social
requests.

## Seal Dash

The [Seal Dash spec](../web/e2e/seal-dash.spec.ts) replays both courses at
different display rates and checks that the optional ring needs a fresh
press. On the real mounted shell it checks deferred local assets, phone
geometry, keyboard retry and completion, pointer hold/release, pause on tab
hide, and validated browser-only records. The catalog spec also enforces the
24 KiB gzip gate with the new vignette. Published browser smoke selects Seal
Dash at both portal mounts.

```sh
BASE_URL=http://127.0.0.1:8912/portal/ npm --prefix web run test:e2e -- \
  e2e/seal-dash.spec.ts e2e/catalog.spec.ts --project=chromium --project=webkit \
  --grep 'Seal Dash|original courses|optional airborne ring|holding jump|lobby presents .* real destinations'
```

## Asset and feedback budget

The frozen Lantern Hall package measures **32,613 gzip bytes** cold, including the favicon, 155 bytes below the **32 KiB** budget. Full play is **58,214 bytes**, plus **638 bytes** for the optional Settings Fullscreen chunk (**58,852 bytes** for all static assets). The Hall and cast load as deferred JS and CSS when entering the table or its waiting room, and the suited-face SVG loads at the first marked face. These are same-origin assets; no font files, audio recordings or video are fetched. The earlier depth and seat-actor build measured **32,682 bytes** cold (86 bytes below budget) and **50,087 bytes** for the full table. The **30,634-byte** cold and **42,429-byte** full-table estimates are historical, from the desktop, tile-art and motion pass before depth and actors. See [asset provenance and the budget breakdown](assets.md#static-asset-budget) for these per-file gzip estimates, not HTTP transfer measurements.

Committed snapshots place tiles, choices, and scores immediately. On a continuous live start or next hand, four staggered gold-trail packets of tile backs travel from the far wall toward the rack. A turquoise draw flies from a side wall to the isolated local draw slot. **Settings → Table style → Enhanced** (default) enlarges the discards and shows a hand placing each new public discard from its seat. Turn off **Animate discard hand** for tile-only travel or select **Classic** for the original layout, characters and orange discard flight. Both changes take effect on **Save settings** without leaving the table. Cha, Peng, Kong, Supplement and opening reveals get distinct seat-anchored stamps; wins add a burst at each winning seat, with gains rising and losses dropping. These are decorative overlays, not moving hit targets or a replay of the hidden wall.

**Import seat portraits** accepts one PNG up to 1 MiB with four square portraits (16–512 pixels each) side by side in seat order. Preview and save to use them instead of the original cast in Enhanced. The table style, hand switch and portraits are local to this browser and mount, not part of the guest or account profile. Classic retains those choices for a later switch back.

The original Fox, Rabbit, Tanuki and Dragon sit beside the tilted CSS table in a decorative layer that cannot intercept taps. A committed discard prompts a wind-up and reach toward the public river tile; a call points, winners raise their arms, and seats with a negative settlement and no win slump. Their body, head, upper arms, forearms and wrists articulate separately. The cast reacts to committed updates; it does not change legal choices, turns or scoring.

The automatic results dialog may wait 540 ms for live score feedback; the scores and `Hand results` or `Match results` button are already available. OS or saved reduced motion skips the flights, bursts, gestures and lead-in while retaining still poses, call labels and immediate results. Initial sync and reconnect do not replay missed motion. Web Audio synthesizes the cues, waits for a trusted gesture, and suppresses stale effects across reconnect, mute, and backgrounding.

The supplied B1–B4 contact sheets show a shallow angled board, a prominent near rack, edge seats, and compact center/score feedback; the Y1 sheet shows a landscape table inside a portrait video frame. These stills informed composition, not the cast's choreography, timings, sound or [rules profiles](rules.md). The cues are original.

The earlier desktop, tile-art and motion publish and smoke evidence remain at `artifacts/prototype/desktop-cartoon-check/`; the landscape screenshots, geometry and live-decision JSON, smoke output, and checksums remain at `artifacts/prototype/landscape-evidence/`. These are local validation artifacts, not bundled browser content.
