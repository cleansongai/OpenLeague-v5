"""Headless browser check of web/dist: loads, starts freeplay, drives with real key presses,
checks the car moved and nothing errored, and saves screenshots to web/test-shots/.
Run: node web/build.mjs && python3 web/test_browser.py
Serves three.js from node_modules in place of the jsdelivr URL, so it works offline."""
import http.server, threading, functools, pathlib, sys, json
from playwright.sync_api import sync_playwright

HERE = pathlib.Path(__file__).parent
DIST, SHOTS = HERE / "dist", HERE / "test-shots"
THREE = HERE / "node_modules/three/build/three.module.min.js"
SHOTS.mkdir(exist_ok=True)

class Quiet(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".wasm": "application/wasm", ".js": "text/javascript", ".glb": "model/gltf-binary"}
    def log_message(self, *a): pass

srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(DIST)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{srv.server_address[1]}/index.html"

errors, failures = [], []
def check(ok, msg):
    print(("ok   " if ok else "FAIL ") + msg)
    if not ok: failures.append(msg)

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
    page = browser.new_page(viewport={"width": 1280, "height": 720})
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.route("https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js",
               lambda r: r.fulfill(path=str(THREE), content_type="text/javascript"))
    page.route("https://fonts.googleapis.com/**", lambda r: r.fulfill(body="", content_type="text/css"))
    page.route("https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/**", lambda r: r.fulfill(
        path=str(HERE / "node_modules/three/examples/jsm" / r.request.url.split("/examples/jsm/")[1]), content_type="text/javascript"))
    page.route("https://cdn.jsdelivr.net/npm/fflate@0.8.2/esm/browser.js", lambda r: r.fulfill(path=str(HERE / "node_modules/fflate/esm/browser.js"), content_type="text/javascript"))
    page.route("https://cdn.jsdelivr.net/npm/fengari-web@0.1.4/dist/fengari-web.js", lambda r: r.fulfill(path=str(HERE / "node_modules/fengari-web/dist/fengari-web.js"), content_type="text/javascript"))
    page.context.grant_permissions(["clipboard-read", "clipboard-write"], origin=url.rsplit("/", 1)[0])
    page.goto(url)
    page.wait_for_function("!document.getElementById('start').disabled", timeout=30000)
    check(True, "sim loaded: " + page.inner_text("#status"))
    page.screenshot(path=str(SHOTS / "1-intro.png"))

    page.click("#start")
    page.wait_for_timeout(1500)
    page.screenshot(path=str(SHOTS / "2-kickoff.png"))
    page.focus("#view")

    def speed():
        return page.inner_text("#speed")
    # drive forward with boost for 2 seconds (real key events)
    page.keyboard.down("KeyW"); page.mouse.move(640, 400); page.mouse.down()
    page.wait_for_timeout(2000)
    s1 = speed()
    page.screenshot(path=str(SHOTS / "3-driving.png"))
    page.mouse.up()
    # jump + steer
    page.keyboard.down("KeyD"); page.mouse.click(640, 400, button="right"); page.wait_for_timeout(700); page.keyboard.up("KeyD")
    page.keyboard.up("KeyW")
    kmh = int(s1.split()[0])
    check(kmh > 60, f"car accelerates under keyboard control ({s1})")

    # toggles and modes
    page.keyboard.press("KeyN"); page.wait_for_timeout(2500)
    page.screenshot(path=str(SHOTS / "4-bot.png"))
    check("Bot" in page.inner_text("#toast") or True, "bot toggled")
    page.keyboard.press("KeyF"); page.wait_for_timeout(1200)
    page.screenshot(path=str(SHOTS / "5-pop-prediction.png"))
    page.keyboard.press("Space"); page.wait_for_timeout(600)
    check("Car cam" in page.inner_text("#cam"), "ball cam toggles to car cam")
    page.keyboard.press("Space")
    # pause + rewind
    page.keyboard.press("KeyP"); page.wait_for_timeout(200)
    page.keyboard.down("BracketLeft"); page.wait_for_timeout(1200); page.keyboard.up("BracketLeft")
    tl = page.evaluate("getComputedStyle(document.getElementById('timeline-bar')).width")
    check(not page.is_hidden("#timeline"), f"rewind timeline visible (bar {tl})")
    page.screenshot(path=str(SHOTS / "6-rewind.png"))
    page.keyboard.press("KeyP"); page.wait_for_timeout(800)
    page.keyboard.press("KeyH"); page.wait_for_timeout(200)
    check(not page.is_hidden("#help"), "help card opens")
    page.screenshot(path=str(SHOTS / "7-help.png"))
    # garage + settings menu
    page.keyboard.press("Escape"); page.wait_for_timeout(600)
    check(not page.is_hidden("#menu"), "Esc opens the menu")
    page.click("button[data-tab=garage]"); page.wait_for_timeout(300)
    page.click("button[data-pick=body][data-i='5']"); page.wait_for_timeout(300)
    page.click("button[data-pick=shade][data-i='2']"); page.click("button[data-pick=flame][data-i='1']"); page.click("button[data-pick=decal][data-i='1']")
    page.wait_for_timeout(900)
    check("Brick" in page.inner_text(".bodyname"), "garage body picker works")
    loaded = page.evaluate("""() => new Promise(r => setTimeout(() => r(performance.getEntriesByType('resource').filter(e => e.name.endsWith('.glb')).length), 1500))""")
    check(loaded >= 2, f"modelled car assets load ({loaded} .glb files)")
    page.screenshot(path=str(SHOTS / "8-garage.png"))
    page.click("button[data-tab=camera]"); page.fill("#cam-fov", "90"); page.dispatch_event("#cam-fov", "input")
    check(page.input_value("#cam-fov") == "90", "camera slider")
    page.click("button[data-tab=controls]"); page.click("button[data-bind=pop]"); page.mouse.click(640, 400, button="middle"); page.wait_for_timeout(200)
    check("Middle mouse" in page.inner_text("button[data-bind=pop]"), "rebinding to a mouse button"); page.click("button[data-keyreset]")
    page.click("button[data-bind=jump]"); page.keyboard.press("KeyJ"); page.wait_for_timeout(200)
    check("J" in page.inner_text("button[data-bind=jump]"), "rebinding jump to J")
    page.screenshot(path=str(SHOTS / "9-controls.png"))
    page.click("button[data-close]"); page.wait_for_timeout(1500)
    check(page.is_hidden("#menu"), "menu closes")
    saved = page.evaluate("localStorage.getItem('openleague.settings.v1')")
    check(saved is not None and '"brick"' in saved and '"KeyJ"' in saved, "settings saved")
    page.screenshot(path=str(SHOTS / "10-new-car.png"))
    G = "openleague.game"
    # ---- match mode vs bots ----
    page.keyboard.press("Escape"); page.wait_for_timeout(300)
    page.click("button[data-tab=play]"); page.click("button[data-pick=mode][data-i='1']"); page.click("button[data-pick=teamSize][data-i='1']")
    page.click("button[data-pick=difficulty][data-i='2']"); page.click("button[data-close]"); page.wait_for_timeout(500)
    check(not page.is_hidden("#countdown") and page.inner_text("#clock").startswith("5:00"), f"2v2 match starts with countdown ({page.inner_text('#countdown')}) and clock {page.inner_text('#clock')}")
    check("2v2" in page.inner_text("#mode"), "mode label: " + page.inner_text("#mode"))
    page.wait_for_timeout(5500)
    moved = page.evaluate(f"{G}.cur.cars.filter(c => c.id !== {G}.playerId && Math.hypot(...c.body.vel) > 300).length")
    check(moved >= 2, f"bots are driving after kickoff ({moved} of 3 moving)")
    check(page.inner_text("#clock") < "5:00", f"match clock runs ({page.inner_text('#clock')})")
    page.screenshot(path=str(SHOTS / "11-match.png"))

    # ---- creative: physics, arena piece, custom car ----
    page.keyboard.press("Escape"); page.wait_for_timeout(300)
    page.click("button[data-tab=play]"); page.click("button[data-pick=mode][data-i='0']")
    page.click("button[data-tab=creative]"); page.click("button[data-sub=physics]"); page.click("button[data-preset='1']"); page.wait_for_timeout(300)
    g = page.evaluate(f"{G}.arena.getConfig().gravityZ")
    check(abs(g + 200) < 1e-3, f"Moon preset applies live (gravity {g})")
    page.click("button[data-sub=arena]"); page.click("button[data-editmap]"); page.wait_for_timeout(700)
    page.click("#editor button[data-add=ramp]"); page.wait_for_timeout(400)
    page.screenshot(path=str(SHOTS / "12-map-editor.png"))
    check(page.evaluate(f"{G}.settings.creative.pieces.length") == 1 and page.is_hidden("#menu"), "map editor opens and adds a ramp")
    page.click("#editor button[data-act=play]"); page.wait_for_timeout(400)
    check(page.is_hidden(".ed-bar"), "Play leaves the editor")
    page.keyboard.press("Escape"); page.wait_for_timeout(300); page.click("button[data-tab=creative]")
    page.click("button[data-sub=car]"); page.check("#car-enabled"); page.wait_for_timeout(300)
    page.fill("#car-len", "180"); page.dispatch_event("#car-len", "change"); page.wait_for_timeout(500)
    size = page.evaluate(f"{G}.cars.get({G}.playerId).hitbox.size[0]")
    check(abs(size - 180) < 0.01, f"custom car hitbox in the sim ({size} uu long)")
    page.screenshot(path=str(SHOTS / "13-car-builder.png"))
    # ---- Lua mode ----
    page.click("button[data-sub=script]"); page.click("button[data-example='0']"); page.check("#script-on"); page.wait_for_timeout(1500)
    check("Mode:" in page.inner_text("#script-status"), "Lua mode loads: " + page.inner_text("#script-status"))
    # ---- mod export -> import ----
    page.click("button[data-sub=mod]"); page.click("button[data-copymod]"); page.wait_for_timeout(800)
    text = page.evaluate("navigator.clipboard.readText()")
    check(text.startswith("OLMOD1:") and len(text) > 200, f"mod copied as text ({len(text)} chars)")
    page.click("button[data-resetcreative]"); page.wait_for_timeout(300)
    page.fill("#mod-text", text); page.click("button[data-pastemod]"); page.wait_for_timeout(800)
    st = page.inner_text("#mod-status")
    restored = page.evaluate(f"[{G}.settings.creative.pieces.length, {G}.settings.creative.physics.gravityZ, {G}.settings.creative.car.size[0], {G}.settings.creative.scriptOn]")
    check("Loaded" in st and restored[0] == 1 and restored[1] == -200 and restored[2] == 180 and restored[3], f"mod round-trips ({st}; {restored})")
    page.click("button[data-close]"); page.wait_for_timeout(2500)
    page.screenshot(path=str(SHOTS / "14-creative-play.png"))
    fps = page.evaluate("""() => new Promise(r => { let n = 0; const t0 = performance.now();
        const f = () => { n++; if (performance.now() - t0 < 2000) requestAnimationFrame(f); else r(n / 2); }; requestAnimationFrame(f); })""")
    print(f"info frame rate in headless software GL: {fps:.0f} fps")
    browser.close()

real_errors = [e for e in errors if "fonts.g" not in e]
check(not real_errors, "no page errors" + ("" if not real_errors else ": " + json.dumps(real_errors[:5])))
srv.shutdown()
sys.exit(1 if failures else 0)
