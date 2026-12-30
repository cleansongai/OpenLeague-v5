"""Takes all three editor lessons with real input, and checks that the player's own map always comes back."""
import subprocess, urllib.request, re, http.server, threading, functools, pathlib, sys, json, tempfile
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
    run = lambda n: (ev(f"(n) => {{ const g = {G}, a = g.controls.read(); for (let i = 0; i < n && !g.finished; i++) g.tick(a); }}", n), page.wait_for_timeout(300))
    shot = lambda n: page.screenshot(path=str(SHOTS / f"b{n}.png"))
    toast = lambda: page.inner_text("#toast")
    def empty(): ev("openleague.api.load({ name: 'T', map: { base: 'open', sky: 'day', ball: false } })"); page.wait_for_timeout(300)
    def mode(m): page.click(f"button[data-build={m}]"); page.wait_for_timeout(200)
    shot = lambda n: page.screenshot(path=str(SHOTS / f"l-{n}.png")); L = lambda: page.inner_text("#lesson").replace("\n", " | "); E = "#editor "
    title = lambda: page.inner_text("#lesson h2").replace("✓ ", "")
    def step(name): # wait for the lesson to reach this step
        for _ in range(60):
            if not page.is_hidden("#lesson") and title() == name: return check(True, f"  step: {name}")
            page.wait_for_timeout(100)
        check(False, f"  step: {name}, but the card says: {L() if not page.is_hidden('#lesson') else '(hidden)'}"); shot("stuck"); raise SystemExit(1)
    lit = lambda q: (page.reveal(E + q), page.wait_for_timeout(400)) and ev(f"(document.querySelector('.lesson-target') ?? null) === document.querySelector({json.dumps(E + q)}) && !!document.querySelector('.lesson-target')")
    def at(x, y, z): return ev(f"(() => {{ const e = {G}.editor, v = e.cam.position.clone(); e.cam.updateMatrixWorld(true); v.set({x}, {z}, {y}).project(e.cam); return [(v.x + 1) / 2 * innerWidth, (1 - v.y) / 2 * innerHeight]; }})()")
    def drag(q, x, y, z):
        page.reveal(E + q); page.locator(E + q).scroll_into_view_if_needed(); b0 = page.locator(E + q).bounding_box(); page.mouse.move(b0["x"] + 9, b0["y"] + 9); page.mouse.down(); p = at(x, y, z); page.mouse.move(p[0] - 30, p[1] - 30, steps=4); page.mouse.move(*p, steps=4); page.wait_for_timeout(250); page.mouse.up(); page.wait_for_timeout(250)
    def field(f, v): page.fill(f"{E}[data-f='{f}']", str(v)); page.keyboard.press("Enter"); page.wait_for_timeout(150)
    def put(expr): ev(f"(() => {{ const g = {G}, me = g.cur.cars.find(c => c.id === g.playerId), z = {expr}, a = z.rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); g.courseApi.setCar({{ ...me, body: {{ ...me.body, pos: [z.x - c * 260, z.y - s * 260, z.z + 30], vel: [c * 900, s * 900, 0], rot: [c, s, 0, -s, c, 0, 0, 0, 1] }} }}); }})()")
    ev(f"openleague.api.load({{ name: 'Precious', map: {{ base: 'open', ball: false }}, pieces: [{{ kind: 'block', x: 77, y: 0, z: 0, w: 900, l: 900, h: 50 }}] }}); {C}.physics = {{ gravityZ: -500 }}")
    mine = lambda: ev(f"JSON.stringify([{C}.name, {C}.pieces.map(p => p.x), {C}.physics])"); before = mine()
    # ---- Basic
    page.focus("#view"); page.keyboard.press("Tab"); page.wait_for_timeout(1200); page.click(E + "[data-act=tutorial]"); page.wait_for_timeout(300); shot("0-choose"); check(page.locator("#lesson [data-lesson]").count() == 3, "three levels to choose from"); page.click("#lesson [data-lesson=basic]"); page.wait_for_timeout(700)
    step("Look and fly"); shot("1-basic"); page.mouse.move(640, 500); page.mouse.down(button="right"); page.mouse.move(720, 520, steps=5); page.keyboard.down("KeyW"); page.wait_for_timeout(900); page.keyboard.up("KeyW"); page.mouse.move(640, 500, steps=5); page.mouse.up(button="right")
    step("Slide the view"); page.mouse.move(640, 560); page.mouse.down(button="middle"); page.mouse.move(640, 660, steps=6); page.mouse.up(button="middle")
    step("Add a ramp"); page.wait_for_timeout(200); check(ev("document.querySelector('.lesson-target')?.dataset.cat") == "ramps", "the tab the Ramp is in is lit up"); check(lit("[data-add=ramp]"), "then the Ramp itself"); drag("[data-add=ramp]", 0, 0, 0); check(ev(f"{C}.pieces.at(-1).kind") == "ramp" and abs(ev(f"{C}.pieces.at(-1).z")) < 1, "the ramp sits on the road")
    step("Move it"); page.wait_for_timeout(200); shot("2-move"); field("z", 300); page.wait_for_timeout(1200); check(title() == "Move it", "lifting it off the road doesn't count"); field("z", 0); page.wait_for_timeout(300)
    r = ev(f"{C}.pieces.at(-1)"); p = at(r["x"] + 330, r["y"] + 200, 267); q = at(r["x"] + 330, r["y"] + 1100, 267); page.mouse.move(*p); page.mouse.down(); page.mouse.move((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, steps=5); page.mouse.move(*q, steps=5); page.wait_for_timeout(250); page.mouse.up()
    step("Turn it"); r = ev(f"{C}.pieces.at(-1)"); print("      ramp now", {k: r[k] for k in ("x", "y", "z", "rot", "pitch", "roll")}); shot("2b-moved"); check(abs(r["z"]) < 1 and r["pitch"] == 0, "the moved ramp is still on the road"); page.keyboard.press("KeyR"); field("rot", 45); step("Take it back"); page.keyboard.press("Control+z"); step("Say where to start"); check(ev(f"{C}.pieces.at(-1).rot") != 45, "the turn is undone")
    def cam(y, z, pitch): ev(f"(() => {{ const e = {G}.editor; e.cam.position.set(0, {z}, {y}); e.yaw = Math.PI / 2; e.pitch = {pitch} * Math.PI / 180; }})()"); page.wait_for_timeout(200)
    cam(-5600, 2600, -40); drag("[data-zone=start]", 0, -2900, 0); step("And where to finish"); cam(-1500, 3600, -42); drag("[data-zone=finish]", 0, 2600, 0)
    step("Drive it"); page.wait_for_timeout(200); check(lit("[data-act=play]"), "Play is lit up"); page.focus("#view"); page.keyboard.press("Tab"); page.wait_for_timeout(900); shot("3-drive"); check(title() == "Drive it", "the card stays while driving"); put(f"{{ ...{C}.zones.find(z => z.kind === 'finish'), rot: 90 }}"); page.wait_for_timeout(1500)
    step("Back to building"); page.keyboard.press("Tab"); page.wait_for_timeout(3000); check("Basic lesson done" in L(), L()); shot("4-done")
    page.click("#lesson [data-do=mine]"); page.wait_for_timeout(600); check(mine() == before and page.is_hidden("#lesson"), f"my own map is back, physics too: {mine()}")
    # ---- Intermediate, from the menu
    page.focus("#view"); page.keyboard.press("Escape"); page.wait_for_timeout(200); page.click("button[data-tab=creative]"); page.click("button[data-sub=arena]"); page.click("button[data-learn=intermediate]"); page.wait_for_timeout(900)
    step("Open a builder"); page.click(E + "[data-build=rings]"); step("Draw a road"); page.click(E + "[data-act=road-start]")
    for x, y in [(0, -3500), (0, -1000), (-1500, 1000), (-3500, 2500), (-6000, 2500)]: page.mouse.click(*at(x, y, 0)); page.wait_for_timeout(200)
    page.wait_for_timeout(300); check(lit("[data-act=road-end]"), "while drawing, Finish is lit up"); shot("5-road"); page.keyboard.press("Enter"); step("Make it a race"); page.click(E + "[data-run=gates]"); step("Put a wall in the way"); drag("[data-add=wall]", 0, -2700, 0)
    step("Make it move"); page.click(E + "[data-act=motion]"); field("move.dx", 300); step("Make it dangerous"); page.check(E + "[data-f=lava]"); step("Copy it"); page.focus("#view"); page.keyboard.press("Shift+D"); page.mouse.click(640, 500) if False else None
    step("Check the map"); page.keyboard.press("Escape"); page.wait_for_timeout(200); page.click(E + "[data-act=check]"); step("Race"); shot("6-race"); page.focus("#view"); page.keyboard.press("Tab"); page.wait_for_timeout(900)
    for n in (1, 2): put(f"{C}.zones.find(z => z.kind === 'checkpoint' && z.order === {n})"); page.wait_for_timeout(900)
    step("Back to building")
    # closing the page in the middle of a lesson
    page.reload(); page.wait_for_function("!document.getElementById('start').disabled", timeout=30000); page.click("#start"); page.wait_for_timeout(1500); check(mine() == before and page.is_hidden("#lesson"), f"reloading mid-lesson brings my map back: {mine()}")
    # loading another map in the middle of a lesson
    page.focus("#view"); page.keyboard.press("Tab"); page.wait_for_timeout(1000); page.click(E + "[data-act=tutorial]"); page.click("#lesson [data-lesson=basic]"); page.wait_for_timeout(600); page.focus("#view"); page.keyboard.press("Escape"); page.wait_for_timeout(200); check(not page.is_visible("#lesson"), "the menu hides the card"); page.click("button[data-tab=play]"); page.click("button[data-view=trials]"); page.click("button[data-map-id=skyline]"); page.wait_for_timeout(900)
    check(page.is_hidden("#lesson") and ev(f"{C}.name") == "Skyline Run", "loading a template ends the lesson"); page.keyboard.press("Escape"); page.wait_for_timeout(200); page.click("button[data-tab=play]"); page.click("button[data-lastmap]"); page.wait_for_timeout(600); check(mine() == before, f"and my map is one click away: {mine()}")
    # ---- Advanced
    page.keyboard.press("Tab"); page.wait_for_timeout(1000)
    if page.is_hidden("#editor"): page.focus("#view"); page.keyboard.press("Tab"); page.wait_for_timeout(1000)
    page.click(E + "[data-act=tutorial]"); page.wait_for_timeout(200); check("done" in page.inner_text("#lesson [data-lesson=basic]"), "finished lessons are ticked"); page.click("#lesson [data-lesson=advanced]"); page.wait_for_timeout(700)
    step("Sports & Goals"); page.click(E + "[data-build=sports]"); step("A pitch in one go"); page.click(E + "[data-run=pitch]"); step("Place by numbers"); page.click(E + "[data-add=pillar]"); page.wait_for_timeout(300); field("x", 1000); field("y", -1500); field("z", 0)
    step("Make it fair"); page.wait_for_timeout(300); check(lit("details[data-tool=turn_copy] summary"), "the folded tool is pointed at"); shot("7-fair"); page.click(E + "details[data-tool=turn_copy] summary"); page.wait_for_timeout(300); check(lit("[data-run=turn_copy]"), "then its button"); page.click(E + "[data-run=turn_copy]")
    step("Change the ball"); page.wait_for_timeout(200); page.mouse.click(*at(0, 0, 95)); page.wait_for_timeout(300); field("ball.gravity", 0.5); step("Launch cars"); page.click(E + "[data-zone=launch]"); page.wait_for_timeout(300); field("power", 2400); step("Bend a rule"); page.click(E + "[data-build=twists]"); page.wait_for_timeout(200); page.locator(E + "[data-twist]").nth(3).check()
    step("Set the round"); page.focus("#view"); page.keyboard.press("Escape"); page.wait_for_timeout(200); page.fill(E + "[data-rule=roundTime]", "60"); page.keyboard.press("Enter"); step("Test it"); shot("8-test"); page.focus("#view"); page.keyboard.press("Tab"); page.wait_for_timeout(900); ev(f"(() => {{ const z = {C}.zones.find(q => q.kind === 'goal'); {G}.courseApi.setExtra(0, [z.x, z.y, z.z + 200], [0, 0, -1]); }})()"); page.wait_for_timeout(700)
    step("Back to building"); page.keyboard.press("Tab"); page.wait_for_timeout(3500); check("Advanced lesson done" in L(), L()); page.click("#lesson [data-do=keep]"); page.wait_for_timeout(500); check(ev(f"{C}.name") == "My lesson map" and ev(f"{C}.zones.some(z => z.kind === 'launch')"), "the practice map can be kept"); check('Precious' in ev("localStorage.getItem('openleague.lastmap')"), "with my old map still in reserve")
    real = [e for e in errors if "favicon" not in e]; check(not real, f"no page errors {real[:3]}"); b.close()
print("TUTORIAL BROWSER TEST " + ("FAILED" if fails else "PASS")); sys.exit(1 if fails else 0)
