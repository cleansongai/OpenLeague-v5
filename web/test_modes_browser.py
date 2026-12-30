"""Headless browser check of the four game modes: menu cards, templates, rounds, results, editor settings."""
import http.server, threading, functools, pathlib, sys, json, tempfile
from playwright.sync_api import sync_playwright
from hud_steps import patch
HERE = pathlib.Path(__file__).parent; DIST, SHOTS, NM = HERE / "dist", HERE / "test-shots", HERE / "node_modules"; SHOTS.mkdir(exist_ok=True)
class Quiet(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".wasm": "application/wasm", ".js": "text/javascript"}
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(DIST))); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{srv.server_address[1]}/index.html"; errors, fails = [], []
def check(ok, msg):
    print(("ok   " if ok else "FAIL ") + msg); fails.extend([] if ok else [msg])
with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
    ctx = b.new_context(viewport={"width": 1280, "height": 720}); page = ctx.new_page(); patch(page)
    page.on("pageerror", lambda e: errors.append(str(e))); page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    cdn = "https://cdn.jsdelivr.net/npm/"
    page.route(cdn + "**", lambda r: r.fulfill(path=str(NM / r.request.url[len(cdn):].replace("@0.170.0", "").replace("@0.8.2", "").replace("@0.1.4", "")), content_type="text/javascript"))
    page.route("https://fonts.googleapis.com/**", lambda r: r.fulfill(body="", content_type="text/css"))
    page.add_init_script("Date.now = () => 1700000000000 + performance.now()")
    ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=url.rsplit("/", 1)[0])
    def start():
        page.goto(url); page.wait_for_function("!document.getElementById('start').disabled", timeout=30000); page.click("#start"); page.wait_for_timeout(1200); page.focus("#view")
    start(); G = "openleague.game"; C = G + ".settings.creative"; ev = page.evaluate
    def menu():
        page.keyboard.press("Escape"); page.wait_for_timeout(300)
    def load(mode, mid):
        menu(); page.click("button[data-tab=play]"); page.click(f"button[data-view={mode}]"); page.click(f"button[data-map-id={mid}]"); page.wait_for_timeout(1500); page.focus("#view")
    def run(ticks): # step the game directly: this machine draws slowly
        ev(f"""(n) => {{ const g = {G}, a = g.controls.read(); for (let i = 0; i < n && !g.finished; i++) g.tick(a); }}""", ticks); page.wait_for_timeout(400)
    clock = lambda: page.inner_text("#clock").replace("\n", " ")
    menu(); page.screenshot(path=str(SHOTS / "g1-menu.png")); check(page.locator(".modes button").count() == 4, "the menu shows four modes"); menu()
    # own map first, to prove loading a template doesn't lose it
    ev(f"(() => {{ const c = {C}; c.name = 'Mine'; c.pieces = [{{ kind: 'block', x: 500, y: 0, z: 0, rot: 0, pitch: 0, roll: 0, w: 300, l: 300, h: 200 }}]; {G}.onSettings('mod'); }})()")
    # time trials
    load("trials", "firstlap"); check("0/3" in clock() and "Time Trials" in page.inner_text("#mode"), f"First Lap: {clock()}"); page.screenshot(path=str(SHOTS / "g2-trials.png"))
    menu(); check(page.locator("button[data-lastmap]").count() == 1, "the map I was building can be brought back"); page.screenshot(path=str(SHOTS / "g3-trials-menu.png")); page.click("button[data-lastmap]"); page.wait_for_timeout(600)
    check(ev(f"{C}.name") == "Mine" and ev(f"{C}.pieces.length") == 1, "...and comes back intact")
    # hide and seek, seeking
    load("hide", "yard"); check(not page.is_hidden("#blackout") and ev(f"{G}.cur.cars.length") == 6, "seeking: the screen is dark while five bots hide"); page.screenshot(path=str(SHOTS / "g4-count.png"))
    run(1500); check(page.is_hidden("#blackout") and "found 0/5" in clock(), f"then the hunt starts: {clock()}"); page.screenshot(path=str(SHOTS / "g5-seek.png"))
    ev(f"""(() => {{ const g = {G}, r = g.round, h = [...r.hiders][0], c = g.cur.cars.find(x => x.id === h), me = g.cur.cars.find(x => x.id === g.playerId); g.courseApi.setCar({{ ...me, body: {{ ...me.body, pos: [c.body.pos[0] + 120, c.body.pos[1], c.body.pos[2]] }} }}); }})()"""); run(5)
    check("found 1/5" in clock() and ev(f"{G}.cur.cars.length") == 5, f"touching a hider finds it: {clock()}")
    menu(); page.screenshot(path=str(SHOTS / "g6-hide-menu.png")); page.click("button[data-pick=r-role][data-i='1']"); menu(); page.wait_for_timeout(600)
    check("Hide!" in clock() and page.is_hidden("#blackout"), f"switching to hiding restarts the round: {clock()}")
    run(30000); check(ev(f"{G}.finished") and not page.is_hidden("#banner"), "a round ends with a result: " + page.inner_text("#banner").replace("\n", " | ")); page.screenshot(path=str(SHOTS / "g7-result.png"))
    page.keyboard.press("KeyR"); page.wait_for_timeout(900); check(not ev(f"{G}.finished") and page.is_hidden("#banner") and "Hide!" in clock(), "Reset starts a new round")
    load("hide", "city"); page.screenshot(path=str(SHOTS / "g8-city.png")); run(1000); check("Hide!" in clock() and ev(f"{G}.score.join()") == "0,0" and ev(f"{G}.goalResetAt") < 0, f"Night City: {clock()}, no phantom goals")
    # minigames
    load("mini", "coins"); page.screenshot(path=str(SHOTS / "g9-coins.png")); check("coins 0/21" in clock(), f"Coin Rush: {clock()}")
    ev(f"""(() => {{ const g = {G}, me = g.cur.cars[0]; g.courseApi.setCar({{ ...me, body: {{ ...me.body, pos: [0, -2300, 20], vel: [0, 300, 0] }} }}); }})()"""); run(3); check("coins 1/21" in clock(), f"driving into a coin takes it: {clock()}")
    load("mini", "dodgeball"); run(900); page.screenshot(path=str(SHOTS / "g10-dodge.png")); check(ev(f"{G}.cur.balls.some(b => b.active)"), f"Dodgeball: balls are flying at {clock()}")
    run(6000); check(ev(f"{G}.finished"), "standing still loses: " + page.inner_text("#banner").replace("\n", " | "))
    load("mini", "goalrush"); page.screenshot(path=str(SHOTS / "g11-goals.png")); ev(f"{G}.courseApi.setExtra(0, [0, 2300, 100], [0, 600, 0])"); page.keyboard.down("KeyW"); page.wait_for_timeout(500); run(120); page.keyboard.up("KeyW"); check("points 1" in clock(), f"Goal Rush: {clock()}")
    # editor
    page.keyboard.press("Tab"); page.wait_for_timeout(1200); page.select_option("select[data-map=mode]", "hide"); page.wait_for_timeout(300); page.screenshot(path=str(SHOTS / "g12-editor.png"))
    check(page.locator("[data-rule=hiders]").count() == 1, "the editor shows the mode's settings"); page.fill("[data-rule=hiders]", "3"); page.keyboard.press("Enter"); page.wait_for_timeout(200); check(ev(f"{C}.map.rules.hiders") == 3, "and saves them")
    page.select_option("select[data-template]", label="Container Yard"); page.wait_for_timeout(800); check(ev(f"{C}.name") == "Container Yard", "a template can be loaded in the editor"); page.screenshot(path=str(SHOTS / "g13-yard-editor.png"))
    page.keyboard.press("Control+z"); page.wait_for_timeout(500); check(ev(f"{C}.map.rules.game") == "goals" and ev(f"{C}.zones.some(z => z.kind === 'goal')"), "and undone"); page.keyboard.press("Tab"); page.wait_for_timeout(1500)
    check(ev(f"{G}.round !== null && {G}.cur.cars.length === 4"), "hide and seek runs on a map made for something else")
    # default and matches
    load("default", "stadium"); check(ev(f"{C}.pieces.length + {C}.zones.length") == 0 and page.inner_text("#mode") == "Freeplay" and page.is_hidden("#clock"), "Default is the clean stadium"); page.screenshot(path=str(SHOTS / "g14-default.png"))
    load("trials", "skyline"); menu(); page.click("button[data-view=default]"); page.click("button[data-pick=mode][data-i='1']"); menu(); page.wait_for_timeout(500); check("bots" in page.inner_text("#mode") and ev(f"{C}.pieces.length") == 0, "a match from a time trial goes to the stadium: " + page.inner_text("#mode"))
    real = [e for e in errors if "favicon" not in e]; check(not real, f"no page errors {real[:3]}"); b.close()
print("MODES BROWSER TEST " + ("FAILED" if fails else "PASS")); sys.exit(1 if fails else 0)
