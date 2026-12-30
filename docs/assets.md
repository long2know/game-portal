# Jade Court asset provenance

| What ships | Authorship and location |
|---|---|
| Jade Court name, emblem, favicon, share card, controls | Original for this project. The header and browser tab use the same [ivory tile with a jade one-dot medallion](../web/src/jade-court.svg). The [1200 × 630 share card](../web/public/assets/share-card.png) rasterizes that emblem with Playwright Chromium at 320 × 320 pixels, centered on the portal's `#10211b` theme color. It is linked only as preview metadata, not loaded by the lobby. Controls are drawn in [`web/src/dom.ts`](../web/src/dom.ts) and [`web/src/main.ts`](../web/src/main.ts). |
| Suited tile marks | [FluffyStuff/riichi-mahjong-tiles](https://github.com/FluffyStuff/riichi-mahjong-tiles/tree/26e127ba2117f45cdce5ea0225748cc0cfad3169/Regular) at `26e127ba2117f45cdce5ea0225748cc0cfad3169`, only `Regular/Man1.svg`–`Man9.svg`, `Regular/Sou1.svg`–`Sou9.svg`, and `Regular/Pin1.svg`–`Pin9.svg`. Both the pinned [README](https://github.com/FluffyStuff/riichi-mahjong-tiles/blob/26e127ba2117f45cdce5ea0225748cc0cfad3169/README.md#license) and [LICENSE](https://github.com/FluffyStuff/riichi-mahjong-tiles/blob/26e127ba2117f45cdce5ea0225748cc0cfad3169/LICENSE.md) declare the assets public domain under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). |
| Tile bodies, backs, table, wall, lighting and type | Original CSS surfaces in [`web/src/styles.css`](../web/src/styles.css) and layout in [`web/src/table.ts`](../web/src/table.ts). The tilted CSS 2.5D projection sets light, raised tops against shaded parallelogram sidewalls. Ivory and jade bands expose the slab layers; dark feet and contact shadows ground them on the felt. The browser uses its installed system and serif fonts; no font files are bundled. |
| Lantern Hall lamps, screen, felt inlays and circular dial | Original [`hall.css`](../web/src/hall.css) surfaces and [lamp](../web/src/hall-lantern.svg), [room screen](../web/src/hall-room.svg), [corner inlay](../web/src/hall-inlay.svg) and [dragon engraving](../web/src/hall-dragon.svg). The dragon’s offset light edges and dark cuts are original vector artwork, not traced or copied from the reference. Its head and coil flank the separate [dial](../web/src/dial.ts), which groups the wind, timer and wall count with pips for server-projected dice. |
| Articulated seat characters | Original inline SVG art and pose code for Maple (Fox), Pip (Rabbit), Tallow (Tanuki) and Nori (Dragon) in [`web/src/actors.ts`](../web/src/actors.ts), with original styling in [`web/src/actors.css`](../web/src/actors.css). The body, head, upper arms, forearms and wrists move on committed live discards, calls, wins and losses. |
| Visual effects | Original [discard hand](../web/src/discard-hand.svg), motion and inline SVG stamp glyphs in [`web/src/effects.ts`](../web/src/effects.ts), with trails, rings and bursts styled in [`web/src/effects.css`](../web/src/effects.css) and placed by [`web/src/table.ts`](../web/src/table.ts). The [win scene](../web/src/finale.ts) uses original lantern and votive art. Deal packets use the original tile backs; draw and discard copies reuse the same CC0 marks as the real tiles. No animation library, sprite images or video assets. |
| Mahjong sound effects | Original, procedurally synthesized Web Audio cues in [`table-sounds.ts`](../web/src/table-sounds.ts). Tile and turn effects use the guest’s saved sound setting and volume. |
| Still Water, the Jade Court soundtrack | An original 32-second score with felt-key and bell-like colors, a soft pad, and a short space echo. The [composition and scheduler](../web/src/portal/ambient.js) are shared by the portal and its Mahjong child. |
| Bamboo by the Xiang | An original [41.28-second score and synth](../web/src/bamboo.ts) for the portal's Mahjong child. Plucked string attacks answer an airy flute with pitch bends and breath noise; sparse wood taps mark the D-pentatonic phrases. This is Chinese-inspired synthesis, not acoustic guzheng or dizi recordings. |
| Rain on the Inkstone | An original [67.2-second Mahjong score](../web/src/inkstone.ts). An A-minor waltz in 28 bars moves from soft plucked strings and airy flute-like tones to a wordless, formant-like instrumental reed and a brighter upper register. Bass, a soft pad and sparse wood taps carry the variation back to the opening theme and a resolved coda. |
| Apricot Steps | An original [70-second Mahjong score](../web/src/apricot.ts). A 28-bar G-major folk-pop instrumental sets a syncopated plucked lead against alternating guitar-like strums, a separate bass line and brushed percussion. The bridge drops to quiet fingerpicking; the reprise adds a lower octave answer before the last cadence. |
| Skyline Spark | An original [75-second Mahjong opening score](../web/src/spark.ts). A 40-bar E-major pop-rock instrumental at 128 BPM passes a bright picked hook to a sustained, bending lead. Staggered rhythm guitars, a moving bass and changing kick, snare, hat and tom parts lift the pre-chorus into a wider refrain, drop to a half-time break, then return for the final cadence. |
| Amber Postcard | An original [81-second Mahjong credits score](../web/src/postcard.ts). A 36-bar D♭-major instrumental in 6/8 alternates nylon-like fingerpicking and cross-picked steel strings. Felt keys, an airy synthetic countermelody, bass and brushes widen the refrain. The bare bridge and a borrowed minor-subdominant cadence set up the quiet reprise of the melody. |
| Mahjong spoken calls | Original, offline [formant-synthesized clips](../web/src/calls/) for the portal's Mahjong child. Two timbres use standard Mandarin; a third option says “Cha” in English instead of Mandarin 吃. See provenance and limitations below. |
| Portal lobby and playing surfaces | The [Go table study](../web/src/portal/court-study.svg), [catalog vignettes](../web/src/portal/catalog-marks.svg), [board lattices](../web/src/portal/board.ts), [piece motion](../web/src/portal/motion.ts), [timber grain](../web/src/portal/veneer.svg) and [matte materials](../web/src/portal/styles.css) were created for Jade Court. Two CC0 Mahjong faces in the catalog are taken from the playable sheet as described below. Mahjong and the portal use separate entry bundles and share the original favicon. |
| Lantern Run | Original [Canvas artwork and animation](../web/src/portal/games/lantern-scene.ts): terracotta kiln houses, jade canal roofs, sandstone paths, hazard signs and the reed-hatted courier. The sky and canal use flat gouache-like pigment bands and dry brush lines, painted into the backdrop on resize. The linen, roof and plaster swatches are painted once per renderer. No external images, fonts or audio. The [catalog vignette](../web/src/portal/catalog-marks.svg#lantern-run) is the only runner artwork in the cold lobby; the Canvas renderer and styles load on the game route. |
| Seal Dash | Original [Canvas ink and gouache](../web/src/portal/games/seal-dash-scene.ts): a carved seal, folding kite, mineral ridges, paper grain and copper shutters. Only the small [vignette](../web/src/portal/catalog-marks.svg#seal-dash) loads in the cold catalog sheet; the scene and its styles load on the game route. No external images, fonts or audio. The [OpenGD notice](../scripts/licenses/OpenGD-NOTICE.txt) covers the gameplay adaptation, not the original courses or art. |
| Portal chess pieces | [Colin M. L. Burnett’s cburnett set](https://github.com/lichess-org/lila/tree/b071608bc4ce71b31cda36ffa493100e3dc3580f/public/piece/cburnett), twelve original drawings from the pinned `lichess-org/lila` tree. Its [COPYING.md](https://github.com/lichess-org/lila/blob/b071608bc4ce71b31cda36ffa493100e3dc3580f/COPYING.md) expressly licenses this directory GPLv2+; this distribution uses [GPLv3](../LICENSE). See the [shipped notice](../scripts/licenses/cburnett-NOTICE.txt) for the original blob IDs, license evidence and changes. |
| Hold’em and Solitaire cards | [Native rank/suit indices and traditional pips](../web/src/portal/games/cards.ts), original [engraved backs](../web/src/portal/games/card-back.svg), and twelve editable [SVG-cards court illustrations](../web/src/portal/assets/bellot) by David Bellot and contributors, distributed under [LGPL 2.1](../scripts/licenses/Bellot-Courts-LGPL-2.1.txt). No card fonts are bundled. |
| Xiangqi and Gomoku | Original hand-drawn [apricot timber and river](../web/src/portal/assets/xiangqi-board.svg), [carved Xiangqi characters](../web/src/portal/assets/xiangqi-seals.svg), [Gomoku timber](../web/src/portal/assets/gomoku-board.svg) and [painted slate and shell stones](../web/src/portal/assets/gomoku-stones.svg). The shared renderer draws each lattice under the actual hit targets; the illustrated [catalog vignettes](../web/src/portal/catalog-marks.svg) are separate. |
| Mahjong Solitaire | Original [woven lantern well](../web/src/portal/assets/solitaire-well.svg), [bone-and-jade tile bodies and timber frame](../web/src/portal/games/mahjong-solitaire.css), and [four-tier catalog study](../web/src/portal/catalog-marks.svg#mahjong-solitaire). Live faces use the existing same-origin CC0 [suited sheet](../web/src/tile-suits.svg), requested only on tile play; the preview uses the same two CC0 symbols already in the catalog sheet. |
| Daily Court | The original brushed copper [daily stamp](../web/src/portal/catalog-marks.svg#daily-court) uses the lobby’s existing sprite request. Daily play reuses the carved Xiangqi discs and river board and Mahjong Solitaire’s lantern well and CC0 faces; each game’s art and logic remain deferred until that challenge opens. |
| Big Two | Original [ink-and-linen table](../web/src/portal/assets/big-two-baize.svg), [timber card rail](../web/src/portal/games/big-two.css) and [painted catalog vignette](../web/src/portal/catalog-marks.svg#big-two). The route reuses the portal's native card marks and attributed Bellot court faces above; the preview does not load the game or card artwork. |
| Koi-Koi | Original [48-face flower deck](../web/src/portal/games/koi-deck.svg), [month and category indices](../web/src/portal/games/koi-deck.ts), [woven felt](../web/src/portal/games/koi-felt.svg), and [linen stock and copper rail](../web/src/portal/games/koi-koi.css). The setup shows cards from the playable deck; only the compact [table vignette](../web/src/portal/catalog-marks.svg#koi-koi) ships in the cold catalog sheet. |
| Ink Grids | The original [paper-and-ink clue-grid vignette](../web/src/portal/catalog-marks.svg#nonograms) uses the existing catalog sheet. The puzzle is a separate, lazy browser-local route. |
| Minesweeper | An original [ceramic mosaic vignette](../web/src/portal/catalog-marks.svg#minesweeper) in the shared catalog sheet. The [matte clay rim](../web/src/portal/games/minesweeper-garden.svg) and playable tile styles load only at the Minesweeper route; no external art, fonts or sound. |
| Jade Harbors | Original [ink-and-gouache canal chart, supply seals, and seat flags](../web/src/portal/games/jade-harbors.ts) and [painted paper and timber swatches](../web/src/portal/games/jade-harbors.css). The route draws the board from the server’s site and terrain geometry. Only the small [canal vignette](../web/src/portal/catalog-marks.svg#jade-harbors) is in the existing cold catalog sheet; no third-party art, fonts or game audio ship with the table. |
| Conquest | Original [gouache coastlines, ridge strokes, compass and sea lines](../web/src/portal/games/conquest-chart.ts) render around server-projected sites and routes. The [chart paper, ink seals and dice](../web/src/portal/games/conquest.css) are deferred with the table; only a [small island vignette](../web/src/portal/catalog-marks.svg#conquest) loads in the lobby's existing sheet. No reference artwork, fonts or sound ship with the chart. |

The flower deck uses twelve seasonal plants, with original muted ink-and-gouache shapes for the Bright and Animal subjects, ribbon silhouettes, and numbered plain variants. The [Edo-Tokyo Museum collection record](https://museumcollection.tokyo/works/6479282/) provided historical context for small-format flower cards. [Pagat](https://www.pagat.com/class/flower.html) and [Yamato’s deck guide](https://yamato.com/en/hanafuda/how-to-play/) were consulted for the traditional months and card subjects, and [Nintendo’s published explanation](https://www.nintendo.com/jp/others/hanafuda_kabufuda/howtoplay/koikoi/index.html) for how to introduce matching and the Bank/Koi-Koi choice. The [Playdate accessibility checklist](https://help.play.date/developer/user-experience-checklist/) informed the readable card indexes, visible start cue and previews from the running game. None of these references supplied shipped artwork, branding, or code.

Koi-Koi's **Last turns** slips reuse the same local, public faces. A fading CSS ink outline marks fresh stock flips from a local commit; it is decorative and respects both saved and system motion preferences, following [W3C guidance on optional interaction animation](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html). The recap adds no images or audio requests.

The original project assets and code are under [GPL-3.0](../LICENSE); the adapted tile marks are CC0. We kept each suit’s painted geometry, including the calligraphed 萬, the bamboo bird and the coin rosettes. We dropped editor metadata and unused definitions, rounded vector coordinates at tile scale, adjusted the inks for ivory tile bodies, and shared repeated paths as internal fragments. There are no honor, bonus or red-five tiles, upstream code, external SVG references, scripts or fonts.

[`web/src/tile-suits.svg`](../web/src/tile-suits.svg) contains all 27 suited faces: `Man` maps to characters, `Sou` to bamboo, and `Pin` to dots. [`web/src/tile.ts`](../web/src/tile.ts) references each symbol from the same app origin. Vite emits one fingerprinted sheet, first requested when the table renders a marked face. The lazy `actors` JS and CSS carry the cast, Hall styling, dial and win scene, and load from that origin on entering the table or its waiting room. The smaller Hall SVGs are bundled into the CSS and the characters are inline. The fingerprinted dragon SVG is requested by that stylesheet only when the playing felt is present. It is static, follows the existing table projection, and sits below the dial and discards even with reduced motion. Settings loads its optional Fullscreen helper separately. The app can serve its artwork without internet access; there are no reference clips, remote asset services or bundled 3D models. The [renderer fixtures](../web/e2e/fixtures/) and Playwright captures are not included in the published app.

The static [Changsha Mahjong home illustration](../web/src/hero-tiles.svg) uses original ivory and jade bodies with the exact CC0 playable `lt-b2`, `lt-b3` and `lt-b4` marks (Sou2–Sou4) and only their five shared ink paths. It is inlined in the Mahjong entry and does not request the suited sheet or other table assets.

## Mahjong audio

Music is off by default. When enabled with no saved soundtrack, Mahjong plays **Rain on the Inkstone**, including in standalone Mahjong. In portal Mahjong Settings, enable **Quiet table music** to hear the actual selected score, then **Save settings** to keep it; closing restores the saved choices. All previous soundtrack IDs and selections are retained. Soundtrack and spoken-call choices are browser-local for this portal mount. The guest’s sound, music enablement, volume and visual motion preferences still use the existing profile. The portal lobby still plays **Still Water**; neither the lobby nor standalone Mahjong offers the soundtrack selector or spoken calls.

The selected score is synthesized from original MIDI-pitch sequences, not played from MIDI files or recordings. **Rain on the Inkstone** and **Apricot Steps** use the [procedural tone patches](../web/src/score-synth.ts). **Skyline Spark** and **Amber Postcard** add [damped string modes, soft clipping, panned overdubs and synthesized percussion](../web/src/score-band.ts) for the broad styles of a high-energy pop-rock opening and acoustic end credits. No source songs, recordings, melodies, harmonic sequences, arrangements, lyrics, or singer likenesses were used. The voiced-sounding textures are pitched synthesizers, not speech or a performer. The optional audition MP3s are offline renders of the same original browser synth, not separately arranged recordings, and are not shipped with the app.

Optional score modules load individually from the app origin after music is enabled above zero volume and a gesture unlocks Web Audio. A score that is loading or unavailable never substitutes another score. All tracks use the shared scheduler, room echo, visibility behavior and volume control.

The UI calls the sequence **Cha**. In either Mandarin voice, it is spoken as 吃 *chī* (first tone); Peng as 碰 *pèng* (fourth tone); and Hu as 胡 *hú* (second tone). See the Taiwan Ministry of Education entries for [吃牌](https://dict.revised.moe.edu.tw/dictView.jsp?ID=120675&la=1&powerMode=0) and [碰](https://dict.concised.moe.edu.tw/dictView.jsp?ID=2926&la=1&powerMode=0), and the [Mahjong Club terminology table](https://tileleague.com/zh-Hant/library/mahjong-terms#term-win) for the corresponding table terms, including 胡牌. These are standard Mandarin pronunciations, not a Changsha dialect performance. **English Cha · Mandarin Peng/Hu** approximates “chah” (/tʃɑː/) with the lower Mandarin Peng and Hu.

[`render-mahjong-calls.sh`](../scripts/render-mahjong-calls.sh) uses eSpeak NG **1.52.0** (`cmn+m3`, `cmn+f2`, `en-us+m3`) and FFmpeg **8.0.1** to produce 24 kHz mono MP3 files. The [`cmn_list` lexicon](https://github.com/espeak-ng/espeak-ng/blob/1.52.0/dictsource/cmn_list) explicitly maps those three inputs to `chi1`, `peng4`, and `hu2`. eSpeak NG is [GPL-3.0-or-later](https://github.com/espeak-ng/espeak-ng/blob/1.52.0/README.md#license-information). The clips are new output from its built-in formant settings, not a redistributed voice/model or an imitation of a person. The higher voice varies slightly between renders; the checked-in files are the tested versions. We release the renders under this project’s [GPL-3.0](../LICENSE); see the [published tool credit](../scripts/licenses/Mahjong-Calls-NOTICE.txt). No speech engine, dictionary, external service, or source recordings ship.

Run `bash scripts/render-mahjong-calls.sh cha` to regenerate only `cha-english.mp3`. The pinned en-US voice reports `tS'A:` for `chah`. The shipped MP3 was encoded with `ffmpeg version 8.0.1-3ubuntu2`; its SHA-256 is `4c5d494a23a16758367082775bb5888d5a52a80d2afaef4c140aefc024535c65`. The six Mandarin clips are unchanged.

Spoken calls default to **Off**. They replace the matching table cue when enabled and decoded; before the optional clips are ready, or if decoding fails, the original cue plays. A single Hu covers a settlement with any number of winners. A new call replaces the prior voice instead of stacking; queued replies, sync, repeats, pause and hidden-tab updates do not speak. Tile sounds and guest volume govern the calls independently of visual motion.

**Changsha dialect (your recordings)** does not include a built-in voice. In the portal’s Mahjong Settings, open **Configure Changsha recordings**, add one local speaker’s recording each for Cha, Peng and Hu, and audition them. Use only recordings you have permission to use. The browser must decode each as audible mono or stereo audio lasting 0.1–2 seconds, with a 192 KiB per-file limit. Choose M4A (including Voice Memos on iPhone; trim and export to Files first), MP3, or WAV. WAV is an alternative if the browser lacks a codec. **Save recordings on this device** stores the three clips’ binary bytes and media types together in IndexedDB, scoped to this portal mount; file names aren’t saved. No microphone, speech service, guest profile, or upload is used. **Delete saved recordings** clears the pack. Closing Settings discards unsaved files and voice choices; saving/deleting recordings does not change the selected voice. Choose the voice separately and use **Save settings** to enable it. If the selected pack is missing, invalid, or still loading, matching commits use the original table cues, not substitute speech.

The [Datatang D555 product listing](https://www.datatang.com/dataset/944) describes scripted speech by Changsha natives, not an identified set of exact table calls. The [Datatang dataset card](https://huggingface.co/datasets/Datatang/Changsha_Dialect_Speech_Data_by_Mobile_Phone/blob/main/README.md) points to its [data-use agreement](https://drive.google.com/file/d/1saDCPm74D4UWfBL17VbkTsZLGfpOQj1J/view): §§1.1 and 5 reserve ownership and describe nontransferable, project-limited use. The conflicting [OpenCSG summary’s MIT label](https://opencsg.com/datasets/DatatangBeijing/D555_Changsha_Dialect_Speech_Data_by_Mobile_Phone?tab=summary) was not enough to establish rights and speaker consent to edit and redistribute exact raw clips. [Magic Data’s original release](https://magichub.com/datasets/changsha-dialect-conversational-speech-corpus/) is CC BY-NC-ND 4.0, not permission to ship edited call clips. The bounded search did not verify three suitable recordings elsewhere or a matching offline voice; [eSpeak NG 1.52.0](https://github.com/espeak-ng/espeak-ng/blob/1.52.0/docs/languages.md) lists no Changsha/Xiang voice. A bundled option would require three purpose-recorded or otherwise verified Changsha-city Mahjong calls with speaker consent and explicit redistribution/edit rights.

### Audio verification

The Mahjong Settings Playwright tests check live pitch and energy after switching tracks and render the production score modules into mono 24 kHz `OfflineAudioContext`s. Before the shared echo and user volume, Chromium and WebKit measured peak and loop-average RMS of **0.480 / 0.079** for Skyline Spark and **0.411 / 0.061** for Amber Postcard. Their refrains rise from bridge RMS of **0.039** to **0.095** and **0.077**, respectively. The earlier Rain on the Inkstone scored **0.356–0.359 / 0.065**, and Apricot Steps **0.491 / 0.055**. Every bar had measurable output, and both tests verified the return to the opening bar at the loop boundary. These are digital signal measurements, not phone-speaker listening tests.

The following historical measurements and browser results predate the portal art integration and the four later scores.

- Production build: `npm --prefix web run build` (TypeScript and both Vite entries). The published-runtime smoke checked the matching calls notice, and portal and mounted standalone restores.
- Published Playwright run, **6 passed per browser** (Chromium and WebKit): `e2e/mahjong-audio.spec.ts e2e/portal.spec.ts --grep 'committed calls|real published Mahjong|Mahjong previews|flagship assets|portal music|lobby presents'`. The controlled socket frames exercised all three commits with each Mandarin voice, English Chow, and cases that must stay silent. The browser decoded the shipped PCM and measured nonzero output. The real server run heard a human Chow at revision 13 on Chromium (lower voice) and a human Peng at revision 7 on WebKit (higher voice). A published copy with its lower Chow/吃 file replaced by higher failed the decoded-PCM assertion. Mounted standalone `e2e/mount.spec.ts`: **4 passed** across both browsers, including absence of the new controls.
- Music verification sampled the real audio graph for Still Water and Bamboo and checked that switching kept one echo room. In Chromium, rendering `bamboo(offlineContext)` into a 24 kHz mono `OfflineAudioContext` for bars 0–12 (including the repeated first bar) measured a **41.28 s** loop, **0.2756** peak, and per-bar RMS **0.0479–0.0597** before the shared room echo. This verifies browser synthesis, not an on-device speaker or dialect listening test.

## Portal material studies

The [lobby Goban](../web/src/portal/court-study.svg) keeps the original crop, grid and stone centers. It uses original muted shell and slate shapes, ink rules, a layered kaya edge and local wood fibers. The [landing tooth](../web/src/portal/landing-grain.svg) is a small static SVG tile; its fractal filter is confined to the lobby backdrop and card surrounds. The catalog has one same-origin [vignette sheet](../web/src/portal/catalog-marks.svg), separate from the game sprites. On the featured Changsha card, `lt-b2` and `lt-d4` and their six referenced ink paths are exact, unmodified copies from the CC0 [playable tile sheet](../web/src/tile-suits.svg); only their size and placement in the bone tile bodies are new. Phone layouts give these same previews more room without fetching more assets. The [catalog browser tests](../web/e2e/catalog.spec.ts) compare the emitted artwork with the authoritative symbols and keep game art deferred at both mounts.

At play, [walnut and boxwood grain](../web/src/portal/veneer.svg), [baize](../web/src/portal/baize.svg), [paper tooth](../web/src/portal/paper-tooth.svg), [linen](../web/src/portal/linen.svg) and [bone cuts](../web/src/portal/bone.svg) are original static vector marks requested when their surfaces are painted. Sage and bone chess squares, timber Go, inlaid English Checkers, a carved Chinese Checkers star and woven Reversi keep their original lattices and geometry. Recessed rings, move dots, selection outlines and recent-move brackets distinguish states without relying on color alone. Jade Letters uses ink-stamped boxwood tiles, while Farkle uses recessed pips, a [stitched leather tray](../web/src/portal/games/leather.svg) and a printed ledger. Backgammon retains alternating maple and oxide points with turned checkers. These surfaces do not use runtime filters or add any remote or commercial art.

The portal's Mahjong child uses woven baize, rough-cut wood, and carved bone with bamboo backs in the existing deferred [`hall.css`](../web/src/hall.css). The original [matte room](../web/src/hall-room-matte.svg) and [paper lamp](../web/src/hall-lantern-matte.svg) repaint the same composition; the inline cast uses broken fur strokes and woven coat patterns without changing the figures. The server marks only the portal child for this finish. Standalone Mahjong, the cold landing, the dragon and inlays, and the CC0 suited marks are unchanged. Sudoku uses printed rules and a row/column reading guide; the crossword board uses single- and double-ruled premium stamps with their existing text labels.

The lobby art, lattice frames and portal Hall echo the same timber return and copper reveal, painted with inset shadows. [Mon Takanawa](https://www.pentagram.com/work/mon-takanawa-the-museum-of-narratives) suggested a single registration mark; ours is a CSS-cut lozenge from the Jade Court emblem, kept outside the playing field. The [Playdate catalog](https://play.date/games/catalog/) informed the feature-to-index hierarchy, [House of Staunton](https://www.houseofstaunton.com/products/macassar-ebony-bird-s-eye-maple-signature-traditional-chess-board) informed the raised rim, and [AMOS](https://amos-taiyo.com/product/jpexcolor/) informed the separate Hall rail and well. No reference artwork, layouts or additional assets ship.

Chess setup, the board and moving pieces share the same [editable sprite](../web/src/portal/assets/cburnett.svg). The twelve upstream files were matched to their pinned Git blob IDs before import; only their `g`, `path` and `circle` geometry and presentation attributes were copied into symbols. No scripts, styles, external references or upstream branding are included. Vite copies the sheet verbatim to a fingerprinted same-origin URL. The lobby's knight is an original silhouette, so the Burnett sheet is first requested on Chess rather than on the lobby. The notice and root GPL text are included in server and container publishes via [`Directory.Build.targets`](../Directory.Build.targets).

Dealt and finished Chess positions start in **2D**. Choose **3D** in Board view for an original modeled bone-and-inkstone set on a beveled sage-and-timber board, including when watching Chess. The same mounted site loads the WebGL2 scene only on request. Players can tap an actual piece or square, or use the same arrow keys and Enter/Space as in 2D. The 3D board shows committed positions without move animation. **2D** returns to the flat board without changing the table or selection; if 3D cannot load or loses its graphics context, the flat board returns automatically.

Hold’em and Solitaire use original [baize](../web/src/portal/games/card-table-baize.svg), [linen stock](../web/src/portal/games/card-linen.svg), [timber](../web/src/portal/games/card-table-timber.svg), a [stamped clay chip](../web/src/portal/games/poker-chip.svg) and the re-inked [card back](../web/src/portal/games/card-back.svg). The lazy Bellot artwork and its credits are byte-identical.

Hold’em’s eight [original seat portraits](../web/src/portal/games/holdem-cast.svg) use matte inks: fox, rabbit, tanuki, dragon, crane, otter, stag and owl. The dealt-table renderer layers the original baize, timber and stamped chip into a racetrack with raised trim. The art is not requested on setup or Rules. Watching loads the shared table only when a Hold’em position arrives, without loading the seated client.

Pool’s [WebGL2 table](../web/src/portal/games/pool-gl.ts) uses original meshes for the room, rails, cushions, pockets, balls, and cue. **Table view** shows the whole table in perspective, **Cue view** looks along the cue, and **Overhead view** looks straight down. Touch-capable devices start in **Orbit** in Table view: drag the table or use focused arrow keys, then turn Orbit off to aim. Tap or drag on the felt to aim; pull the cue grip back for more power or push it forward for less. Only **Shoot** takes a shot. Pinch, the zoom buttons and **Reset view** only change the camera. **Fullscreen** enlarges the same live table and its controls; where native fullscreen is unavailable it fills the browser viewport instead. Use **Exit fullscreen** or Escape to return. Watchers have the same camera but no cue controls. If WebGL2 is unavailable or lost, a playable SVG overhead view takes over. Replays interpolate between the server’s recorded positions at the recorded cadence; **Skip replay** goes straight to the committed table without sending a shot. The camera and replay never change the server’s positions or shot rules.

Pool’s procedural numerals, stripes and cue spots roll around the sphere according to the recorded travel; the marks are presentation only, not simulated spin or saved orientation.

Craps uses [procedural 3D cube geometry](../web/src/portal/games/craps-die.ts), projected into SVG with original inset pips. The largest visible face is always the value committed by the host. Neither frontend imports Pooltool artwork, fonts, textures, or other media. The lobby carries only the two marks in the existing catalog sheet; Rules and the public directory do not load these renderers. Watching a running table loads its shared surface but not its player controls.

From the pinned [SVG-cards source](https://github.com/htdebeer/SVG-cards/blob/6d88bf9c594997b82bc5668ab0877a4e9b717665/svg-cards-indented.svg), only the Jack, Queen and King paintings for each suit ship. The editable SVGs keep the two mirrored placements and original inks; the publisher copies them verbatim to separate fingerprinted same-origin URLs. Each costs roughly 13–19 KiB gzip and is requested only when its face is rendered. The lobby, card backs, numbers and Aces never request the court illustrations. Rank and suit indices remain native, with a typographic fallback if an illustration is unavailable. See the [shipped notices](../scripts/licenses/Bellot-Courts-NOTICE.txt) for source hashes, exact license and authors files, and how to replace the artwork.

[Lichess analysis](https://lichess.org/analysis), [CardGames.io Backgammon](https://cardgames.io/backgammon/) and [Board Game Arena Farkle](https://boardgamearena.com/gamepanel?game=farkle) informed the focus on readable pieces and controls; no layouts or assets were copied.

## Static asset budget

Use Vite's production `web/dist` and Node 26.13.1 `gzipSync` on each file, then sum the results. Count `index.html`, its entry JS and CSS, and the favicon against the **32 KiB** cold landing budget. The table renderer (including the exposed-meld viewer), actors, dragon engraving and suited tile sheet remain deferred. Count the Settings Fullscreen chunk separately. This estimates compressed static assets, not HTTP transfer size or server compression.

The two HTML entries share only the small emblem asset at startup; there is no shared preload or board-game bundle in the Mahjong shell. The published lobby includes the CSS-loaded Go study and the small catalog sheet, not the gameplay material sheets. Chess requests a separate **1,848 gzip-byte** sprite; the lobby does not fetch it. The portal Mahjong repaint is inlined in the lazy Hall styles and inline character art; it adds no cold asset requests. Settings, the table cue synthesizer, scores, and the speech player remain deferred. The Mahjong child fetches bundled clips only for the selected voice once an opted-in, audible table has Web Audio unlocked. The optional Changsha editor loads with Settings; the selected Changsha voice reads its clips from browser storage, not the network. The portal lobby never fetches the Mahjong score modules or spoken calls.

The portal cold asset inventory is five files:
its entry JS and CSS, the shared emblem, the Go study, and the catalog sheet.
The Mahjong child still fetches three: its entry JS and CSS and the emblem.
The budgets below include the served HTML at each mount. Board-lattice,
square, piece and move-mark styles load with the board renderer (including
Daily Xiangqi), not on the lobby. The catalog marks use the existing sheet;
the game modules and playable art are not requested there.

Mahjong spectating uses the same table surface, Hall cast and suited sheet as
the player view. Its board JavaScript and CSS are deferred until a Mahjong
position arrives: the public directory, waiting screens, and other games'
watch views do not request them. Tile backs need no suited glyphs, and watching
does not load the player client, music, or sound effects.

| Pool perspective native build, including served HTML | Gzip bytes | Limit |
|---|---:|---:|
| `/portal/` | 24,129 | 24,576 |
| `/game-portal/` | 24,131 | 24,576 |
| `/portal/mahjong/` | 29,382 | 32,768 |
| `/game-portal/mahjong/` | 29,386 | 32,768 |

| 0.9.1 integrated native build, including served HTML | Gzip bytes | Limit |
|---|---:|---:|
| `/portal/` | 24,482 | 24,576 |
| `/game-portal/` | 24,485 | 24,576 |
| `/portal/mahjong/` | 29,239 | 32,768 |
| `/game-portal/mahjong/` | 29,243 | 32,768 |

| Seal Dash catalog build, including HTML from the native Release host | Gzip bytes | Limit |
|---|---:|---:|
| `/portal/` | 24,514 | 24,576 |
| `/game-portal/` | 24,515 | 24,576 |
| `/portal/mahjong/` | 28,007 | 32,768 |
| `/game-portal/mahjong/` | 28,011 | 32,768 |

| Minesweeper catalog build, including served HTML | Gzip bytes | Limit |
|---|---:|---:|
| `/portal/` | 24,536 | 24,576 |
| `/game-portal/` | 24,540 | 24,576 |
| `/portal/mahjong/` | 27,638 | 32,768 |
| `/game-portal/mahjong/` | 27,642 | 32,768 |

| Changsha Mahjong home artwork build, including served HTML | Gzip bytes | Limit |
|---|---:|---:|
| `/portal/` | 24,440 | 24,576 |
| `/game-portal/` | 24,443 | 24,576 |
| `/portal/mahjong/` | 27,366 | 32,768 |
| `/game-portal/mahjong/` | 27,370 | 32,768 |

| Earlier Flower Cards and Ink Grids native build, including served HTML | Gzip bytes | Limit |
|---|---:|---:|
| `/portal/` | 23,877 | 24,576 |
| `/game-portal/` | 23,881 | 24,576 |
| `/portal/mahjong/` | 24,314 | 32,768 |
| `/game-portal/mahjong/` | 24,317 | 32,768 |

| Earlier combined portal art and audio build (before the catalog redraw) | Gzip bytes | Limit |
|---|---:|---:|
| `/portal/mahjong/` cold, including favicon | 32,468 | 32,768 |
| `/portal/` cold, including Go study and favicon | 15,307 | 24,576 |
| Shared ambient scheduler and Still Water | 2,008 | Deferred |
| Bamboo score and synth | 1,378 | Deferred |
| Mahjong settings and table cue synth | 1,443 + 925 | Deferred |
| Spoken player | 624 | Deferred |

Each optional MP3 is 3,404–4,844 bytes uncompressed, 0.47–0.72 seconds long, and fingerprinted by Vite. A single selected voice fetches three clips.

The pre-portal Jade Court baseline was **236 bytes under** the 32,768-byte cold budget.

| Static assets | Raw bytes | Gzip bytes |
|---|---:|---:|
| Cold landing: HTML, entry CSS and JS, and shared emblem/favicon | 99,009 | 32,532 |
| Deferred `actors` JS and CSS, including Hall and dial | 41,943 | 13,923 |
| Deferred dragon engraving | 6,235 | 2,068 |
| Deferred CC0 suited-face sheet | 84,694 | 11,795 |
| Full play without the Settings Fullscreen chunk | 231,881 | 60,318 |
| Optional Settings Fullscreen JS | 1,217 | 636 |
| All static assets | 233,098 | 60,954 |

The earlier frozen integrated Lantern Hall package (2026-11-21; `artifacts/lantern-hall-final/budget.json`) was **155 bytes under** the 32,768-byte cold budget.

| Static assets | Raw bytes | Gzip bytes |
|---|---:|---:|
| Cold landing: HTML, entry CSS and JS, and favicon | 98,943 | 32,613 |
| Deferred `actors` JS and CSS, including Hall and dial | 41,219 | 13,806 |
| Deferred CC0 suited-face sheet | 84,694 | 11,795 |
| Full play without the Settings Fullscreen chunk | 224,856 | 58,214 |
| Optional Settings Fullscreen JS | 1,217 | 638 |
| All static assets | 226,073 | 58,852 |

The first combined depth and seat-actor build (2026-11-21) is **historical**; it was **86 bytes under** the 32,768-byte cold budget.

| Historical static assets | Raw bytes | Gzip bytes |
|---|---:|---:|
| Cold landing: HTML, entry CSS and JS, and favicon | 98,735 | 32,682 |
| Deferred `actors` JS and CSS | 15,192 | 5,610 |
| Deferred CC0 suited-face sheet | 84,694 | 11,795 |
| Full table including landing assets | 198,621 | 50,087 |

The following inventory is **historical**: it was measured for the combined desktop, tile-art and motion pass (2026-11-20), before depth and actors.

| Historical static assets | Raw bytes | Gzip bytes |
|---|---:|---:|
| Cold landing: HTML, CSS, JS module and original favicon | 92,438 | 30,634 |
| Deferred table-only CC0 suited-face sheet | 84,694 | 11,795 |
| Full table including landing assets | 177,132 | 42,429 |

Earlier measurements used the same per-file estimate: the landscape publish was 82,026 bytes raw / 27,286 bytes gzip for the full web output before the independent art sheet. The desktop and tile-art pass, before motion, was 81,903 / 26,910 for its shell and 166,597 / 38,705 with the sheet.

Pinned development tools retain their own licenses: Vite 7.3.8 (MIT), TypeScript 5.9.3 (Apache-2.0) and Playwright 1.65.1 (Apache-2.0). The [`vite.config.ts`](../web/vite.config.ts) build emits a modern entry module and deferred `actors` and Fullscreen modules, without bundling Vite's legacy module-preload polyfill or these tools.

[Reference observations](references.md) establish broad presentation cues, not asset rights or fidelity: the four tilted edge lanes and bottom hand are visible in B1 (00:05.100–00:25.003), separated groups and action controls in B1 (01:16.738–02:47.823), and an offset last tile in Y1 (00:02.010–00:12.012). Jade Court uses its own palette, interface, audio and accessible input geometry, with tile marks from the independent CC0 source above. The WeChat still is observation evidence only; no image from it is copied into the app. The sample clips do not establish this Changsha rules profile, end-to-end rendering parity, or audio equivalence.
