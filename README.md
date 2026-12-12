<meta property="og:title" content="CS2 Tactical" />
<meta property="og:description" content="Local Counter-Strike 2 replay review for IGLs and players." />
<meta property="og:image" content="docs/banner.png" />
<meta name="theme-color" content="#000000" />

<div align="center">
  <img src="docs/banner.png" width="100%" alt="CS2 Tactical" />

  # CS2 Tactical

  [![License: MIT](https://img.shields.io/badge/License-MIT-f2ae45.svg)](LICENSE)
  [![Platform: Windows](https://img.shields.io/badge/Platform-Windows-333333.svg)](docs/tactical-viewer.md)
</div>

Review Counter-Strike 2 demos locally. Follow the calls, compare team buys, and jump to the moment a decision mattered.

## Showcase

[![CS2 Tactical showcase preview](docs/screenshots/first-person.jpg)](render.mp4)

[Watch the showcase (MP4)](render.mp4)

For playback in the app, save the same video as `showcase.mp4` beside the executable and open the **Showcase** tab.

## Features

- **Demo library** - Recorded score, player lookup, personal win/loss history, and match reopening.
- **3D review** - POV, free camera, tactical radar, playlists, incident review, and recorded team voice.
- **Economy** - Compare team purchases and estimated pre-buy budgets by round. Review calls for force, full buy, eco and full eco.
- **Grenades** - Follow the projectile, inspect the lineup at release, and show recorded flight segments and bounces.
- **IGL notebook** - Save timestamped calls and draw on the radar by round. Templates cover defaults, executes, retakes and low-HP reassignment.
- **Tactical analysis** - Review overpeeks, trades, utility, and potential rifle/AWP swaps in safe two-player situations.
- **FACEIT** - Use **CS2Tactics - Watch Demo** below FACEIT's **Watch Demo** button. Chrome retries the download when the companion cannot reach the demo CDN.

## Getting Started

1. Run `CS2-Tactical-Setup.exe`, then open **CS2 Tactical** from the Windows Start menu.
2. Visit [localhost:38472](http://localhost:38472) if the browser is closed.
3. Open **My player** and confirm the detected profile or enter your SteamID64. The companion uses it to match players in your local demos.
4. Import a demo in **Demos**. **Economy & IGL** opens the current round's buy and calls. Open the full radar and select **Draw** to annotate a round.

**Settings** shows storage paths, optimized map sizes and export times by stage. It also lets you clear the demo library, calculated score cache, raw exports, maps, player models, weapons, sounds and effects. Uninstalling leaves the demo library and exported assets on disk.

Full 3D exports use your Steam installation of CS2 and an Ubuntu WSL distribution on Windows. Radar playback remains available while the export runs. Older imports can backfill scores. Reimport a demo for denser grenade tracks. Physics between samples is approximate and gaps remain when the demo has insufficient positions. Buy assessments and round calls are review heuristics based on available data. [Full setup, source build, and API](docs/tactical-viewer.md)

## Credits

- [Original demo renderer](https://skunk.club/) and [CS Demo Manager radar data](https://github.com/akiver/cs-demo-manager).
- [Valve Resource Format](https://github.com/ValveResourceFormat/ValveResourceFormat) and [demoinfocs](https://github.com/markus-wa/demoinfocs-golang).
- [Lucide icons](https://lucide.dev/icons) and [Counter-Strike 2 icon](https://github.com/klimentsii/games-icons/blob/main/icons/cs2.svg).
- Planning references in the app link to [Roundplan](https://roundplan.gg/), [CS2.app](https://www.cs2.app/tactic-directory) and [CS2 Strat](https://www.cs2strat.com/).

## License

[MIT](LICENSE). Counter-Strike assets belong to their respective owners.
