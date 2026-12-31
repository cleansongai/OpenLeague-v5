# Playing online

Up to eight people in one game: matches (bots fill the empty seats), Knockout, Bullet Ball, or just driving around a map together.

## Start a game
1. Esc, **Online**, type your name, **Host a game**. You get a six-letter code.
2. Your friend opens their own copy of OpenLeague, presses Esc, **Online**, types the code and presses **Join**.
3. Pick what to play in the **Play** tab. Press Tab to change the map: everyone waits, then gets your changes when you close the editor.

Everyone needs the **same version** of OpenLeague (it says so if they differ). If you all start it with [`play.py`](../README.md#play-on-your-own-computer-always-up-to-date), you have it. Friends don't need your map or mods: the host's map is sent to them, and their own settings and maps come back when they leave. Imported car models aren't sent; friends see the standard body in your colours. The host's custom moves apply to everyone.

If your copy is on a website, add `#join=CODE` to its address for a link that joins by itself.

## Without the code server
**Connect without the code server** swaps two blocks of text over any chat instead. It works on the same network with no internet.

## Who can see what
Players connect straight to each other (WebRTC). No server of ours is involved, but:
- Everyone in a game can see each other's internet address. Play with people you know.
- Codes are looked up on [PeerJS](https://peerjs.com)'s free public server, which sees the code and connection details, not the game. To use your own, run `npx peer --port 9000 --path /` and enter its address in the box under **Connect without the code server**.
- Some networks (many schools, offices and phone networks) block direct connections. There is no relay to fall back on, so those can fail to connect.

## How it works
The host runs the real game. Guests send what they press, and run the same physics ahead of the host so their own car answers at once. Thirty times a second the host sends the state of every car and ball (`ol_get_motion`); the guest takes it (`ol_set_motion`), replays its own recent inputs on top, and eases away any difference. The host's result always wins, so the host has a small advantage, and a host who wants to cheat can.

Code: `web/src/net.ts` (connections), `web/src/online.ts` (who's in, what's sent), `web/src/game.ts` (`guest…` methods). Tests: `web/sim/motion_test.ts`, `web/test_online_browser.py`.
