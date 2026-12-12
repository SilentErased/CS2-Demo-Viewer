# CS2 Tactical Viewer

Build the local companion from the repository root. Use Go 1.27 or newer, Node 22 or newer, and a native C compiler for Zstandard and the desktop tray. The pinned demoinfocs v4 revision includes the packet decoder fix for CS2 demos recorded after the November 11, 2026 update.

```sh
npm --prefix frontend ci
npm --prefix web ci
npm --prefix frontend run build
go -C backend build -trimpath -o ../cs2viewer ./cmd/companion
./cs2viewer -assets "$PWD/assets"
```

Open [localhost:38472](http://localhost:38472). Drop a raw demo or a gzip, Zstandard or bzip2 archive onto the import card. Open **Mistakes** and select a player by their in-game name and SteamID64. Select a mistake card or its amber timeline marker to enter review. Review starts about four seconds before the incident, with extra time for a nearby first peek. The **Start before incident** menu offers 2, 4, 8 or up to 20 seconds. The review pauses once at the incident. Press Play again to continue the match. Tactical radar can stay active during review.

Use `-headless` for servers without a desktop tray. The default match directory is the OS user configuration directory under `cs2viewer/matches`. Set `-data` to use a different directory. The embedded frontend and parser ship together in the executable. The companion listens on IPv4 loopback.

## Windows installer

Run `CS2-Tactical-Setup.exe` and open **CS2 Tactical** from the Start menu. The installer includes the viewer, export scripts and optional FACEIT extension files. It installs per user and leaves the existing `%APPDATA%\cs2viewer\matches` library intact. The installed viewer uses `%LOCALAPPDATA%\CS2 Tactical\assets` for export data. To reuse a previous portable export, copy its `assets` contents there before starting a replay. Use **Settings** to confirm the active paths. Close a running companion before installing an update.

The installer does not enable Windows features. Keep Steam and CS2 installed, and set up Ubuntu in WSL for 3D. The export downloads missing dependencies on first use. The first weapon export uses multi-file batches and retries missing individual models. The viewer reports asset groups and weapon attempts as they finish. **Voice** shows the current round's processed packet count, and the viewer reuses the decoded audio of recent rounds during the session.

To package an already built Windows companion using NSIS 3.09 or later:

```sh
bash installer/build-windows.sh /path/to/cs2viewer.exe /path/to/CS2-Tactical-Setup.exe
```

## Repository layout

```text
backend/
  cmd/companion/
    main.go
    tray.go
  internal/
    api/api.go
    collision/collision.go
    demoparser/parser.go
    engine/
      engine.go
      engine_test.go
    model/model.go
    site/site.go
    storage/
      storage.go
      storage_test.go
  schema/
    mistake.schema.json
    tick.schema.json
  go.mod
  go.sum
extension/
  background.js
  content.css
  content.js
  manifest.json
  page.js
  fonts/
    fira_code_bold.woff2
    OFL.txt
frontend/
  public/
    licenses/fira_code.txt
    radar/
    setup-3d.html
  src/
    api.ts
    app.tsx
    main.tsx
    style.css
    types.ts
  index.html
  package.json
  package-lock.json
  tsconfig.json
  vite.config.ts
web/
  replay.html
  src/local/
  vite.companion.config.ts
tools/
  build-assets-windows.ps1
  build-companion-assets.sh
  tactical_collision.mjs
```

The attachment’s original `server/`, `web/` and `gcbot/` applications retain their existing entry points. The companion reuses the map export pipeline under `tools/`.

## FACEIT

Open `chrome://extensions`, enable Developer mode, and load the `extension/` directory as an unpacked extension. On a completed CS2 match room, choose **Analyze in 3D Viewer**. The bridge looks for demo links in the match controls and FACEIT responses, then submits the CDN URL to the companion. As a fallback it can invoke the match page’s download control and intercept a download whose filename begins with the selected match ID. The first valid URL is used for rooms listing multiple demos. If the match demo is unavailable, you can import a demo file from the local viewer once you have it.

The launch link works after an OS protocol association registers `cs2viewer://` to invoke the executable with the URL as its first positional argument. On Linux, a desktop entry can declare `MimeType=x-scheme-handler/cs2viewer;` and use an absolute executable path in its `Exec=` line followed by `%u`. Any flags, including an absolute `-assets` path, go before the URL argument. The companion opens the existing viewer if it is already running.

## Full 3D assets

Match pages use the original archive’s 3D renderer. The archive contains the renderer and asset export scripts. The Windows executable includes the CS Demo Manager radars for supported maps. Game models, textures, animations and sounds are exported from your Steam installation of CS2.

On Windows, install [Ubuntu through WSL](https://learn.microsoft.com/windows/wsl/install) once and finish its first-run setup. Opening a replay starts its map export if the files are missing. The companion searches Steam libraries and prepares Node, Source2Viewer and FFmpeg if needed. It runs Source2Viewer in .NET invariant globalization mode so the exporter can start without ICU, then switches to 3D when the export finishes. The radar is usable during the export. If the base Ubuntu tools are missing, install them with `sudo apt install curl unzip util-linux` and select **Retry export**. The **3D setup needs attention** button shows the most recent export output.

For a manual export or to prepare every map at once, run the following from Command Prompt or PowerShell at the repository root.

```powershell
powershell -File .\tools\build-assets-windows.ps1 -Map de_mirage
```

Replace `de_mirage` with the map from your demo, or use `-Map all`. Steam library detection checks the Steam App 730 registry entry and the default Steam path. If needed, pass `-Cs2Dir "D:\SteamLibrary\steamapps\common\Counter-Strike Global Offensive"`. The launcher downloads and verifies [Source2Viewer-CLI 20.1](https://github.com/ValveResourceFormat/ValveResourceFormat/releases/tag/20.1) under WSL when required. It exports the requested maps and shared character, weapon, first-person, effect and sound assets into `assets/`. Start the companion with `-assets .\assets` and reload the match. Reimport older demos to capture grenade trajectories, ammo, equipment, recorded chat and combat details.

On Linux, use the same pipeline by passing the Steam game path and a Linux CLI path. Pass `-` for the CLI path to fetch the pinned release.

```sh
bash tools/build-companion-assets.sh "/path/to/Counter-Strike Global Offensive" - de_mirage
```

If you already exported the original archive’s `assets/` directory, keep its `maps/`, `players/`, `weapons/`, `viewmodels/`, `effects/` and `sounds/` subdirectories. To add collision analysis from an existing `hull.glb`:

```sh
npm --prefix tools ci
node tools/tactical_collision.mjs de_mirage
```

`tactical_collision.bin` stores static world triangles in Source units. It starts with `TC01`, a little-endian uint32 triangle count and nine little-endian float32 coordinates per triangle. The analysis uses segment–triangle intersections and a bounding-volume hierarchy. Cover decisions approximate dynamic doors, breakables and smoke. Existing Go imports supply the model renderer with the data captured when they were parsed.

The bundled radar images and coordinate data come from [CS Demo Manager at b46fe0d](https://github.com/akiver/cs-demo-manager/tree/b46fe0d8879a07210359df47756e4ce99644187d). Its license is included alongside the images.

## Export diagnostics

The replay starts exporting when the requested map or shared assets are missing. Open **Preparing 3D…** to see the active stage and elapsed time. The world opens when the map and player manifests describe usable files. Weapons, first-person models, effects and sounds can keep exporting after the 3D camera becomes available.

- `assets/setup-<map>.log` records the exporter command's output, including tool installation and failure summaries.
- `assets/build.log` records the most recent run's step output, elapsed times and failed stages. Source2Viewer failures also write a `*.rip-failed.log` in `assets/raw/` or its map subfolder.
- **Retry export** checks the manifest, file sizes and Steam build before reusing a completed asset group. It reruns missing or invalid groups, and can restore analysis collision directly from a previously built hull. If a model no longer exists at the expected Steam path, the weapon manifest can still list the models that exported successfully.
- The automatic export uses renderer lighting and the regular model tier. It skips offline lightmap baking, ambient-occlusion ray tracing and the extra phone-tier builds. A manual `bash tools/build-assets.sh de_mirage --viewer-only` with the CS2 and CLI environment set runs the original baked-light pipeline. An older baked map that already passes verification is reused.
- An optional asset manifest returns HTTP 204 while it is unavailable. A valid manifest returns HTTP 200 with its real entries. The replay reports absent groups instead of warning that game sound is silent. The `weapons.png` sprite is requested by the HUD when a weapon icon uses it.

CS2 defines the controller color order as blue, green, yellow, orange and purple. The companion uses that order and translates color names from older local imports. The radar, player list, voice indicator and 3D outline read the same assigned color. When the demo does not carry a color, the renderer uses its team presentation. [CS2 controller color mapping](https://github.com/Auto-Tournament/ready-up/pull/431)

## Voice, highlights and player stats

Open **Voice**, choose your nickname under **Your player**, and select **Turn voice on**. The team filters use that player's side in the current round, including after a side switch. The player selected in the analysis panel does not change your voice identity. The voice overlay shows the nicknames of audible speakers under their recorded sides. Individual switches mute speakers across all rounds. Adjust the voice volume separately from game sound. Only voice packets recorded in the demo and attributable to a player can play. Valve matchmaking demos generally omit voice. Reimport older demos to recover voice after round end and read recorded player colors.

Open **Players**, then select a player to view aces, won clutches, 1v2 and 1v3 clips, and other highlights. Rating uses the viewer's existing match rating through completed rounds. The role is inferred from opening duels, AWP kills, flash assists, and damage from utility. The movement label recognizes a recent shot during lateral movement. The **Mistakes** filter shows tactical findings without the movement categories. Flash exposure, airborne rifle shots, holding an empty magazine in a close duel, and running down the clock while carrying C4 can be reviewed without a collision mesh. Cover-based findings become available after the map exports.

Open **Grenades** to filter recorded throws by round, grenade type and player. Pick a throw to see the recorded path and the thrower’s aim angles and position. **Freeze before release** opens the saved lineup in POV. **Follow grenade** starts with 8 seconds of player POV by default. Choose 5 or 10 seconds under **Watch before release**. On release, the viewer switches to a third-person camera behind the projectile while position samples are available. The camera returns to the player for gaps and continues the replay after the throw. The selected flight is marked in 3D and on the radar when the demo contains trajectory samples.

Local clutch and multi-kill reels start close to the recorded kills or the round result and skip long gaps between events. **Overpeek into two angles** uses the exported collision mesh and looks for a move out of cover into two separated sightlines without nearby trade support. Its card shows the angle separation and displacement. The repeek card shows the time since first contact and the player’s displacement between the two positions.

## Local API and data

| Method | Route | Data |
| --- | --- | --- |
| GET | `/health` | Status and API version |
| POST | `/api/import` | Raw demo or archive body, optionally with `?id=...`. URL mode uses JSON with `id` and `demo_url`. Send `X-CS2-Viewer: 1` for both. |
| GET | `/api/jobs/{id}` | Import state and error, if any |
| WebSocket | `/api/jobs/{id}/ws` | Status snapshots as JSON through `ready` or `failed` |
| GET | `/api/matches/{id}` | Map, server tickrate, players and ordered round summaries |
| GET | `/api/matches/{id}/rounds/{number}` | Round metadata, recorded snapshots and events in tick order |
| GET | `/api/matches/{id}/analysis?player_id={steam_id64}` | `player_id`, `collision_available` and the ordered mistake list |
| GET | `/maps/{map}/{file}` | Map, collision hull, lighting, sky or radar asset |
| GET | `/{players,weapons,viewmodels,effects,sounds}/{file}` | Shared scene asset |
| GET | `/match/{id}` | Browser viewer |

Steam IDs are strings to preserve all 64 bits. The [tick schema](../backend/schema/tick.schema.json) describes one captured snapshot, including positions in Source units, estimated velocities in units per second, pitch and yaw in degrees and active smoke centers. A Source 2 demo can emit fewer snapshots than server ticks. Interpolation uses the actual gap between snapshots. Events retain the source tick. Combat events use `actor` for the aggressor and `target` for the victim. A [mistake](../backend/schema/mistake.schema.json) carries the incident tick, review tick, severity, related players and rule-specific evidence.

Given rate `r`, an incident at tick `t` has a full-context review tick of `max(round.start_tick, t - round(20 * r))`. The detector searches preceding samples within the round. Three-dimensional proximity uses `sqrt(dx² + dy² + dz²)`. Movement inaccuracy uses `sqrt(vx² + vy²)` and weapon-specific thresholds. The server keeps one round of active parsing state at a time and stores completed rounds as compressed JSON.

## Rule evidence

| Rule | Evidence |
| --- | --- |
| `MISSED_TRADE` | Nearby teammate death or initial sightline, viable visible opportunity, no qualifying response within 3.5 seconds |
| `DRY_PEEK_AWP` | Recent movement from blocked cover into a sniper line, without supporting utility in the last 5 seconds |
| `GREEDY_REPEEK` | Same opponent in an earlier aim cone, broken sightline, re-exposure from a nearby position 1.5–4 seconds later |
| `UTILITY_IN_HAND`, `FULL_UTIL_DEATH` | Active grenade at death, or at least three grenades with under 45 seconds remaining |
| `ISOLATED_DEATH` | First death of a 5v5, no teammate within 1,800 units, recent advance and no substantial recorded team damage in the window |
| `BAD_RELOAD_TIMING` | Reload before death, recorded reload state or a weapon timing estimate, exposure or a nearby killer |
| `FORCE_BUY_DESYNC` | Lost round, player at zero after spending, three low-investment teammates and average team cash below $2,000 |
| `MOVING_INACCURACY` | Rifle fired in the fatal duel above 34% of that weapon’s movement speed |
| `POST_PLANT_THROW` | T-side exposure after planting without a defuse attempt, or CT exposure while guarding a dropped bomb late in the round |
| `BLIND_DEATH` | Player died during a flash of more than 1.5 seconds from the player or a teammate |

## IGL workspace

Choose your local Steam profile under **My player** to see results in **Demos**. The companion matches SteamID64 and tracks the teams across side switches. An older import is scored on demand. **Showcase** plays an optional `showcase.mp4` beside the executable.

Choose **Economy & IGL** during a match for buy recommendations and the current side's player budgets. Estimates use the money, spend and equipment available at freeze time. Saved IGL calls and radar drawings are local to the browser. Use **Draw** on the full radar for freehand markings, arrows, color selection, undo and clear.

Full-flight capture records projectile positions and bounce events available in demo frames. When no useable position is recorded, the overlay shows a gap. The chase camera uses the map hull where available to pull in before walls. The old sparse flight samples remain usable, and reimporting captures denser samples.

A weapon-swap suggestion requires only two surviving teammates, nearby unobstructed positions, a low-HP rifler and a healthier AWPer, and no evidence of a nearby or active enemy fight. The rule is an option to review with team roles and the next angle in mind.
