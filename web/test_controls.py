"""Headless check of the default keyboard + mouse layout, using real browser events. Run after: node web/build.mjs"""
import http.server, threading, functools, pathlib, sys
from playwright.sync_api import sync_playwright
HERE = pathlib.Path(__file__).parent; NM = HERE / "node_modules"
class Quiet(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".wasm": "application/wasm", ".js": "text/javascript"}
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(HERE / "dist"))); threading.Thread(target=srv.serve_forever, daemon=True).start()
fails = []
def check(ok, msg): print(("ok   " if ok else "FAIL ") + msg); fails.extend([] if ok else [msg])
with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
    page = b.new_page(viewport={"width": 1280, "height": 720}); cdn = "https://cdn.jsdelivr.net/npm/"
    page.route(cdn + "**", lambda r: r.fulfill(path=str(NM / r.request.url[len(cdn):].replace("@0.170.0", "").replace("@0.8.2", "").replace("@0.1.4", "")), content_type="text/javascript"))
    page.route("https://fonts.googleapis.com/**", lambda r: r.fulfill(body="", content_type="text/css"))
    page.goto(f"http://127.0.0.1:{srv.server_address[1]}/index.html"); page.wait_for_function("!document.getElementById('start').disabled"); page.click("#start"); page.wait_for_timeout(1000)
    # Freeze the game loop's own reads and sample the controls directly
    page.evaluate("() => { const c = openleague.game.controls, r = c.read.bind(c); c.read = () => ({ ...r2 }); const r2 = r(); window.readNow = r; }")
    rd = lambda: page.evaluate("window.readNow()"); page.mouse.move(640, 300); rd()
    page.mouse.down(button="left"); a = rd(); check(a["boost"] and not a["jump"], "LMB boosts")
    page.mouse.down(button="right"); a = rd(); check(a["boost"] and a["jump"], "RMB jumps while LMB is still boosting"); page.mouse.up(button="right"); a = rd(); check(a["boost"] and not a["jump"], "letting go of RMB keeps boosting"); page.mouse.up(button="left")
    check(not rd()["boost"], "letting go of LMB stops")
    page.mouse.click(640, 300, button="right"); check(rd()["jump"] and not rd()["jump"], "a click shorter than a frame still jumps, once")
    page.keyboard.down("KeyD"); a = rd(); check(a["steer"] == 1 and a["yaw"] == 1 and a["roll"] == 0, "D steers and yaws")
    page.keyboard.down("ShiftLeft"); a = rd(); check(a["slide"] and a["roll"] == 1 and a["yaw"] == 0 and a["steer"] == 1, "Shift + D powerslides on the ground and air-rolls right in the air")
    page.keyboard.up("KeyD"); page.keyboard.down("KeyA"); check(rd()["roll"] == -1, "Shift + A air-rolls left"); page.keyboard.up("KeyA"); page.keyboard.up("ShiftLeft")
    a = rd(); check(not a["slide"] and a["roll"] == 0 and a["steer"] == 0, "nothing sticks after release")
    page.keyboard.press("Space"); check(rd()["ballCamToggle"] and not rd()["ballCamToggle"], "Space toggles the camera once per press")
    page.keyboard.down("KeyW"); a = rd(); check(a["throttle"] == 1 and a["pitch"] == -1, "W drives, and noses down in the air"); page.keyboard.up("KeyW")
    check(page.evaluate("() => { const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true }); return !document.getElementById('view').dispatchEvent(e); }"), "no right-click menu over the game")
    b.close()
srv.shutdown(); sys.exit(1 if fails else 0)
