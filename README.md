# OpenLeague

An open-source, browser-first rocket-car soccer sandbox with physics faithful enough that a pro could recreate their most famous shots, and a creative mode that lets anyone build and share cars, maps, physics presets and game modes.

> **Status:** planning (v5). See [PLAN.md](PLAN.md).

## What it is

- **Fully playable out of the box** with original car and arena art. No game files needed.
- **Physics** from a [RocketSim](https://github.com/ZealanL/RocketSim) fork today, with a native Rust sim core taking over once it matches. Both sit behind one [sim interface](docs/sim-interface.md).
- **Map editor in the game:** press Tab, drop in a Blender file, press Tab and drive on it. Moving pieces, checkpoints, launchers, teleports ([how to](docs/map-making.md)).
- **Creative mode:** car builder, live physics panel and sandboxed scripted game modes, all saved as [`.olmod`](docs/mod-format.md) packages.
- **Sharing:** export/import `.olmod` files now, with a free GitHub-backed mod directory later.
- **Online with friends:** host, share a six-letter code, play matches or Knockout together ([how to](docs/online.md)).
- **Knockout:** up to eight cars, three lives, dodge to send them flying, last one wins.
- **Bullet Ball:** last car standing. The ball hunts one of you: dodge into it to send it on, backflip to freeze it, or grab a car to pass it over.
- **Custom moves:** dashes, slams, hovers, extra dodges, or a move of your own made from sliders.
- **Built-in bots** in the browser. Custom bots (ONNX, scripts, external programs) come with the desktop app.

## Play on your own computer, always up to date
Download [`play.py`](https://raw.githubusercontent.com/cleansongai/OpenLeague-v5/play/play.py) (right-click, Save link as), put it in any folder and run `python3 play.py`. You need Python 3.8 or newer. It downloads the game, opens it in your browser, and looks for a new version every time you start it and every few minutes while it runs. Without internet it plays the version you have. Settings and maps stay in your browser, under `http://localhost:8000`.

Releasing (for maintainers): write what's new in `web/whats-new.txt`, commit, run the tests, then `web/release.sh`. It puts the built game on the `play` branch, where `play.py` looks. Test: `python3 web/test_update.py`.

## Build maps with an AI helper or your own scripts
OpenLeague has an MCP server and a local API: ask Claude (or any MCP app) for "a 12-ring course that gets tighter" and watch it appear in the open game. See [docs/mcp.md](docs/mcp.md).

## Optional: the official look

Anyone who owns Rocket League can run the separate **OpenLeague AssetKit** on their own computer to pull arena and car meshes from their own install. Those files stay on that machine. OpenLeague never ships, hosts or shares them. See [LEGAL.md](LEGAL.md).

## Not affiliated

OpenLeague is not affiliated with, endorsed by or connected to Psyonix or Epic Games. "Rocket League" is a trademark of Psyonix LLC.

## License

- Code: [GPL-3.0](LICENSE), with the planned [OpenLeague Mod Exception](MOD-EXCEPTION.md) (draft)
- Original art in `assets/`: [CC BY-SA 4.0](LICENSE-ASSETS.md)
