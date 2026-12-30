"""Headless browser check of that everything in the stadium presets can be changed: the main ball, and the stadium itself in parts. Run after: node web/build.mjs"""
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
    ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=url.rsplit("/", 1)[0])
    def start():
        page.goto(url); page.wait_for_function("!document.getElementById('start').disabled", timeout=30000); page.click("#start"); page.wait_for_timeout(1200); page.focus("#view")
    start(); G = "openleague.game"; C = G + ".settings.creative"; ev = page.evaluate; sel = "#editor "
    block = lambda **k: json.dumps({**dict(kind="block", x=0, y=0, z=0, rot=0, pitch=0, roll=0, w=1600, l=1600, h=100), **k})
    def scene(*pieces): ev(f"(() => {{ const e = {G}.editor; {C}.pieces = [{','.join(pieces)}]; {C}.zones = []; e.sel = null; e.refresh(); e.panel(); e.attach(); }})()"); page.wait_for_timeout(250)
    # camera: looking along +x and down
    def cam(x, y, z, yaw, pitch): ev(f"(() => {{ const e = {G}.editor; e.cam.position.set({x}, {z}, {y}); e.yaw = {yaw}; e.pitch = {pitch}; }})()"); page.wait_for_timeout(250)
    scr = lambda x, y, z: ev(f"(async () => {{ const T = await import('three'), e = {G}.editor; e.cam.updateMatrixWorld(true); const v = new T.Vector3({x}, {z}, {y}).project(e.cam), r = document.getElementById('view').getBoundingClientRect(); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; }})()")
    def drag(frm, to, shot=None, mods=(), wheel=0, drop=True):
        page.mouse.move(*frm); page.mouse.down(); page.mouse.move(frm[0] + 20, frm[1] + 4, steps=2); page.mouse.move(*to, steps=6)
        for m in mods: page.keyboard.down(m)
        for _ in range(abs(wheel)): page.mouse.wheel(0, 100 if wheel > 0 else -100)
        page.wait_for_timeout(400)
        if shot: page.screenshot(path=str(SHOTS / shot))
        if drop: page.mouse.up()
        for m in mods: page.keyboard.up(m)
        page.wait_for_timeout(350)
    def btn(q): page.locator(sel + q).scroll_into_view_if_needed(); page.wait_for_timeout(60); bb = page.locator(sel + q).bounding_box(); return (bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2)
    last = lambda: ev(f"(() => {{ const p = {C}.pieces.at(-1); return [p.kind, p.x, p.y, p.z, p.rot, p.pitch, p.roll]; }})()")
    near = lambda a, b, t=1: all(abs(p - q) <= t for p, q in zip(a, b))
    P = lambda: ev(f"{C}.pieces.map(p => [p.kind, p.x, p.y, p.z, p.rot])"); shot = lambda n: page.screenshot(path=str(SHOTS / f"s{n}.png")); vis = lambda q: page.locator(sel + q).first.is_visible() if page.locator(sel + q).count() else False
    def tab(c): page.click(f"{sel}[data-cat={c}]"); page.wait_for_timeout(120)
    def at(x, y, z, shift=False):
        page.mouse.move(*scr(x, y, z)); page.wait_for_timeout(120)
        if shift: page.keyboard.down("Shift")
        page.mouse.down(); page.mouse.up()
        if shift: page.keyboard.up("Shift")
        page.wait_for_timeout(300)
    field = lambda f, v: (page.fill(f"{sel}[data-f='{f}']", str(v)), page.keyboard.press("Enter"), page.wait_for_timeout(250)); go = lambda: (page.focus("#view"), page.keyboard.press("Tab"), page.wait_for_timeout(1200)); N = lambda: ev(f"[{C}.pieces.length, {C}.zones.length, {C}.map.base, !!{C}.map.pitch, {C}.map.ball]")
    # ---- the ball, on the untouched default preset
    check(N() == [0, 0, "arena", False, True], f"starts as the plain stadium {N()}"); go(); go(); check(N() == [0, 0, "arena", False, True] and ev(f"!{G}.course"), "opening and closing the editor changes nothing"); go()
    cam(-1800, 0, 900, 0, -0.42); at(0, 0, 91); shot(1); check("Main ball" in page.inner_text(sel + ".ed-ins"), "the ball can be clicked")
    field("ball.radius", 200); field("ball.gravity", 0.3); field("x", 500); page.select_option(sel + "[data-f='ball.seeker']", "goal"); page.wait_for_timeout(250); shot(2)
    go(); c = ev(f"(() => {{ const c = {G}.arena.getConfig(), b = {G}.cur.ball; return [c.ballRadius, c.ballGravityScale, b.pos[0], b.pos[2], {G}.seekers.has(-1)]; }})()"); check(c[0] == 200 and abs(c[1] - 0.3) < 1e-3 and abs(c[2] - 500) < 40 and c[4], f"and plays with the new size, gravity, place and seeker ({c})"); shot(3); check(N() == [0, 1, "arena", False, True], "the change is kept")
    go(); at(500, 0, 200); page.keyboard.press("x"); page.wait_for_timeout(300); check(N()[4] is False and N()[1] == 0, "deleting it takes the ball off the map"); page.keyboard.press("Control+z"); page.wait_for_timeout(300); check(N()[4] is True and N()[1] == 1, "undo brings it back")
    # ---- the stadium
    ev(f"{G}.editor.select([])"); page.wait_for_timeout(200); at(2500, 1500, 0); check(vis("[data-act=apart]"), "clicking the stadium offers to take it apart"); shot(4); page.click(sel + "[data-act=apart]"); page.wait_for_timeout(700); shot(5)
    check(N() == [12, 37, "open", True, True] and "Pitch floor" in page.inner_text(sel + ".ed-ins"), f"it becomes parts, with the clicked one selected {N()}")
    ev(f"{G}.editor.select([])"); page.wait_for_timeout(150); cam(0, 0, 900, 0, 0); at(4096, 0, 1200); check("Side wall" in page.inner_text(sel + ".ed-ins"), "walls can be clicked"); page.fill(sel + "[data-f=color]", "#ff00aa"); page.wait_for_timeout(300); field("x", 3400); check(ev(f"{C}.pieces.some(p => p.part === 'side' && p.x === 3400 && p.color === '#ff00aa')"), "moved and painted"); shot(6)
    cam(0, 2500, 700, 1.5708, 0); ev(f"{G}.editor.select([])"); at(0, 5990, 300); page.wait_for_timeout(100); t = page.inner_text(sel + ".ed-ins"); check("Goal" in t, "goals too: " + t.split("\n")[0]); shot(7)
    cam(-9000, -9000, 6000, 0.785, -0.45); shot(8)
    go(); ev(f"{C}.zones.find(z => z.main).ball.seeker = undefined; {G}.newArena()"); page.wait_for_timeout(300); shot(9)
    b0 = ev(f"[{G}.score[0], {G}.score[1]]"); ev(f"{G}.courseApi.setBall([0, 4700, 300], [0, 2500, 0])"); page.wait_for_timeout(1200); check(ev(f"{G}.score[0]") == b0[0] + 1, "a ball in the orange goal scores for blue"); page.wait_for_timeout(4000)
    # a match against bots on the changed stadium
    ev(f"(() => {{ const g = {G}; g.settings.mode = 'match'; g.settings.teamSize = 1; g.newArena(); }})()"); page.wait_for_timeout(200)
    r = ev(f"""(() => {{ const g = {G}, a = g.controls.read(), bot = [...g.cars.values()].find(c => c.bot); g.countdown = 0; let hit = false, lo = 1e9; for (let i = 0; i < 1500; i++) {{ g.tick(a); const b = g.cur.ball.pos, c = g.cur.cars.find(q => q.team === 1); lo = Math.min(lo, Math.hypot(b[0] - c.body.pos[0], b[1] - c.body.pos[1])); if (Math.hypot(...g.cur.ball.vel) > 500) hit = true; }} return [g.cur.cars.length, !!bot, !!bot?.bot.goals, hit, Math.round(lo), g.cur.cars.every(c => c.body.pos[2] > 0)]; }})()"""); check(r[0] == 2 and r[1] and r[2] and r[3] and r[4] < 300 and r[5], f"a bot plays on it {r}"); shot(10); ev(f"{G}.settings.mode = 'freeplay'; {G}.newArena()")
    # back to the built-in one
    go(); ev(f"{G}.editor.select([])"); page.select_option(sel + "[data-map=base]", "arena"); page.wait_for_timeout(400); check(N()[0] == 0 and N()[2:4] == ["arena", False] and N()[1] <= 1, f"World: Stadium puts the built-in one back {N()}")
    # every stadium preset
    for mid in ("seeker", "speedball", "city"):
        ev(f"import('./src/maps.js').then(m => {{ const q = m.BUILT_IN_MAPS.find(x => x.id === '{mid}'), k = structuredClone(q); Object.assign({C}, {{ map: k.map, pieces: k.pieces, zones: k.zones, name: k.name }}); {G}.editor.begin(); }})"); page.wait_for_timeout(500); n0 = N(); ev(f"{G}.editor.takeApart()"); page.wait_for_timeout(500); n1 = N(); check(n1[0] == n0[0] + 12 and n1[3], f"{mid} comes apart as well ({n0} -> {n1})")
    real = [e for e in errors if "favicon" not in e]; check(not real, f"no page errors {real[:3]}"); b.close()
print("STADIUM BROWSER TEST " + ("FAILED" if fails else "PASS")); sys.exit(1 if fails else 0)
