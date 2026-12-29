# MCP server and local API

`mcp/server.ts` lets an AI app or your own scripts build maps with the same tools the editor has. It runs on your computer, needs no account, and serves the game page so you can watch and edit at the same time.

## Set up
Needs Node 22.6 or newer.

```sh
git clone https://github.com/cleansongai/OpenLeague-v5
cd OpenLeague-v5/web && npm install && npm run build
```

**Claude Code**

```sh
claude mcp add openleague -- node --experimental-strip-types /full/path/to/OpenLeague-v5/mcp/server.ts --file /full/path/to/my-map.olmod
```

**Claude desktop app and most other MCP apps** (their JSON settings file)

```json
{ "mcpServers": { "openleague": { "command": "node", "args": ["--experimental-strip-types", "/full/path/to/OpenLeague-v5/mcp/server.ts", "--file", "/full/path/to/my-map.olmod"] } } }
```

Then open <http://127.0.0.1:8787> and press Play. Tool calls show up in the game, and what you build in the editor goes back to the helper. The map is saved to the `.olmod` file after every change.

Options: `--file` (default `openleague-map.olmod` in the current folder), `--port` (default 8787; the next free one is used if it's taken), `--keep` (keep running when nothing is connected over stdin, for using only the API).

The live link works with the page this server serves. A copy of the game somewhere else, such as a claude.ai artifact, can't reach your computer: use `export_text` and paste the result under Esc, Creative, Mod file.

## Tools
- **Look:** `describe_map`, `check_map`, `picture` (needs the page open), `list_templates`
- **Build big:** `ring_run`, `ring`, `road`, `gates`, `obstacles`, `pitch`, `hoop`, `turn_copy`, `sumo`, `building`, `scatter`, `hiding_spots`, `lava_floor`, `twist`
- **Build small:** `add_piece`, `add_zone`, `edit`, `remove`, `set_map`, `clear`
- **Files:** `load_template`, `open_map`, `save_map`, `export_text`, `undo`

## HTTP API
Same tools, any language:

```sh
curl -s localhost:8787/api                       # every tool and its settings
curl -s localhost:8787/api/ring_run -H 'content-type: application/json' -d '{"count": 12, "from": 1200, "to": 600}'
```

Answers are `{ "ok": true, "result": ... }` or `{ "ok": false, "error": "..." }`. Pictures come back as base64 in `jpeg`.

In the page itself, `openleague.api` has `commands()`, `run(id, args)`, `map()`, `load(map)`, `describe()`, `check()`, `picture(from, at)`, `exportText()` and `importText(text)`. That works in every copy of the game, from the browser console.

## Safety
The server listens on 127.0.0.1 only and turns away requests from other websites. It writes only `.olmod` files. Programs already running on your computer can use the API.
