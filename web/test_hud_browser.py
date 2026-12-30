"""Headless browser check of the editor's tools: inventory, tool rail, paint, erase, groups, parts and mirror mode. Run after: node web/build.mjs"""
import http.server, threading, functools, pathlib, sys, json, tempfile
from playwright.sync_api import sync_playwright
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
    ctx = b.new_context(viewport={"width": 1280, "height": 720}); page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(str(e))); page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    cdn = "https://cdn.jsdelivr.net/npm/"
    page.route(cdn + "**", lambda r: r.fulfill(path=str(NM / r.request.url[len(cdn):].replace("@0.170.0", "").replace("@0.8.2", "").replace("@0.1.4", "")), content_type="text/javascript"))
    page.route("https://fonts.googleapis.com/**", lambda r: r.fulfill(body="", content_type="text/css"))
    ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=url.rsplit("/", 1)[0])
    def start():
        page.goto(url); page.wait_for_function("!document.getElementById('start').disabled", timeout=30000); page.click("#start"); page.wait_for_timeout(1200); page.focus("#view")
    start(); G = "openleague.game"; C = G + ".settings.creative"; ev = page.evaluate; sel = "#editor "
    ev(f"(() => {{ Object.assign({C}, {{ pieces: [], zones: [], assets: [], name: 'Hud', map: {{ ...{C}.map, mode: 'default', base: 'open', sky: 'day', killZ: -3000, ball: false }} }}); }})()")
    page.keyboard.press("Tab"); page.wait_for_timeout(1200)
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
    P = lambda: ev(f"{C}.pieces.map(p => [p.kind, p.x, p.y, p.z, p.rot])"); shot = lambda n: page.screenshot(path=str(SHOTS / f"h{n}.png")); vis = lambda q: page.locator(sel + q).first.is_visible() if page.locator(sel + q).count() else False
    def tab(c): page.click(f"{sel}[data-cat={c}]"); page.wait_for_timeout(120)
    def at(x, y, z, shift=False):
        page.mouse.move(*scr(x, y, z)); page.wait_for_timeout(120)
        if shift: page.keyboard.down("Shift")
        page.mouse.down(); page.mouse.up()
        if shift: page.keyboard.up("Shift")
        page.wait_for_timeout(300)
    # ---- layout
    scene(block(w=3000, l=3000)); cam(-3400, 0, 2300, 0, -0.55); shot(1)
    check(not vis(".ed-ins") and not vis(".ed-add") and vis(".ed-dock") and vis(".ed-rail"), "opens with only the tools and the inventory showing")
    cats = ev("[...document.querySelectorAll('#editor [data-cat]')].map(b => b.dataset.cat)"); every = ev("import('./src/pieces.js').then(m => [m.PIECE_KINDS.map(k => k.kind), m.ZONE_KINDS.map(k => k.kind)])"); seen = [[], []]
    for i, c in enumerate(cats):
        tab(c); page.wait_for_timeout(80); shot(f"2-{c}")
        seen[0] += [e.get_attribute("data-add") for e in page.locator(sel + "[data-add]:visible").all()]; seen[1] += [e.get_attribute("data-zone") for e in page.locator(sel + "[data-zone]:visible").all()]
    check(sorted(seen[0]) == sorted(every[0]) and sorted(seen[1]) == sorted(every[1]), f"every object is in exactly one tab ({len(seen[0])} shapes, {len(seen[1])} zones)")
    over = ev("(() => { const r = q => document.querySelector('#editor ' + q).getBoundingClientRect(), a = r('.ed-rail'), d = r('.ed-dock'); return [a.bottom, d.top, d.left, d.right, innerWidth]; })()"); check(over[0] <= over[1] and over[2] >= 0 and over[3] <= over[4], f"nothing overlaps at 1280 x 720 {over}")
    page.click(sel + "[data-act=map]"); page.wait_for_timeout(200); check(vis("[data-map=mode]"), "Map opens the game and world settings"); shot(3); page.click(sel + "[data-act=map]"); page.wait_for_timeout(200); check(not vis(".ed-ins"), "and closes them")
    tab("builders"); page.click(sel + "[data-build=sports]"); page.wait_for_timeout(200); shot(4); check(vis("[data-run=pitch]"), "a builder opens its panel"); page.click(sel + ".head [data-build=free]"); page.wait_for_timeout(150); check(not vis(".ed-add"), "and it closes")
    # ---- mirror
    page.focus("#view"); page.keyboard.press("m"); page.wait_for_timeout(200); page.click(sel + "[data-mirror=y]"); page.wait_for_timeout(200); tab("blocks")
    drag(btn("[data-add=pillar]"), scr(0, 800, 100), "h5-mirror.png"); p = P(); check(len(p) == 3 and near(p[1][1:4], [0, 800, 100], 60) and near([p[2][1], p[2][2]], [p[1][1], -p[1][2]]), f"mirror: a pillar on one side puts one on the other ({p[1:]})")
    page.keyboard.press("ArrowUp"); page.wait_for_timeout(250); q = P(); check(q[1][1] == p[1][1] + 50 and q[2][1] == q[1][1], "arrow keys nudge it, and its twin follows"); page.keyboard.press("Control+z"); page.wait_for_timeout(200); check(P() == p, "one undo takes back both")
    page.mouse.move(*scr(0, -800, 600)); at(0, -800, 600); page.keyboard.press("x"); page.wait_for_timeout(250); check(len(P()) == 1, "deleting either one deletes both"); page.keyboard.press("m"); page.wait_for_timeout(150)
    # ---- group
    boxes = [block(w=300, l=300, h=300, x=x, y=y, z=100) for x, y in ((-600, -500), (-600, 500), (600, 0))]; scene(block(w=3000, l=3000), *boxes)
    a, z = scr(-900, 900, 100), scr(900, -900, 700); page.mouse.move(a[0], z[1]); page.mouse.down(); page.mouse.move(640, 300, steps=3); page.mouse.move(z[0], a[1], steps=4); page.wait_for_timeout(100); shot(6); page.mouse.up(); page.wait_for_timeout(300)
    g = ev(f"{G}.editor.group.length"); shot(7); print("      boxed", g)
    ev(f"{G}.editor.select([])"); page.wait_for_timeout(200); at(-600, -500, 400); at(-600, 500, 400, True); at(600, 0, 400, True); check(ev(f"{G}.editor.group.length") == 3, "Shift+click adds to the selection"); check(vis("[data-g=color]") and "3 things" in page.inner_text(sel + ".ed-ins"), "and the panel is about all of them"); shot(8)
    b0 = P(); f, t = scr(-750, -560, 200), scr(-450, -560, 200); page.mouse.move(*f); page.mouse.down(); page.mouse.move(f[0], f[1] - 10, steps=2); page.mouse.move(*t, steps=5); page.wait_for_timeout(350); shot(9); page.mouse.up(); page.wait_for_timeout(350); b1 = P(); d = [b1[1][1] - b0[1][1], b1[1][2] - b0[1][2]]
    check(250 <= d[0] <= 350 and abs(d[1]) <= 50 and all(near([b1[i][1] - b0[i][1], b1[i][2] - b0[i][2], b1[i][3]], [*d, 100]) for i in (1, 2, 3)) and b1[0] == b0[0], f"dragging one moves the group, in line ({d})")
    page.click(sel + "[data-turn='90']"); page.wait_for_timeout(250); c = P(); m = lambda l: [(min(v[k] for v in l[1:]) + max(v[k] for v in l[1:])) / 2 for k in (1, 2)]; check(near([(v[4]) % 360 for v in c[1:]], [90] * 3) and near(m(c), m(b1), 60), "turning turns them around their middle")
    page.keyboard.press("Shift+D"); page.wait_for_timeout(250); check(len(P()) == 7 and ev(f"{G}.editor.group.length") == 3, "copying copies them all"); page.keyboard.press("x"); page.wait_for_timeout(250); check(len(P()) == 4, "deleting deletes them all")
    # ---- parts
    at(-600 + d[0], -500, 400) if False else ev(f"{G}.editor.select([1, 2, 3].map(index => ({{ type: 'piece', index }})))"); page.wait_for_timeout(200); page.click(sel + ".keep summary"); page.fill(sel + "[data-partname]", "Trio"); page.click(sel + "[data-act=save-part]"); page.wait_for_timeout(300); check(vis("[data-part]") and "Trio" in page.inner_text(sel + "[data-part]"), "a selection saves as a part, with its picture"); shot(10)
    scene(block(w=3000, l=3000)); drag(btn("[data-part]"), scr(0, 0, 100), "h11-part.png"); p = P(); check(len(p) == 4 and all(v[3] == 100 for v in p[1:]) and near(m(p), [0, 0], 60), f"dragging it in lays all of it on the deck ({p[1:]})")
    # ---- flying
    H = lambda: ev(f"{G}.editor.cam.position.y"); X = lambda: ev(f"{G}.editor.cam.position.x")
    def hold(ms, *ks):
        for k in ks: page.keyboard.down(k)
        page.wait_for_timeout(ms)
        for k in reversed(ks): page.keyboard.up(k)
        page.wait_for_timeout(250)
    page.focus("#view"); h0 = H(); hold(600, "Space"); h1 = H(); hold(900, "Control"); h2 = H(); check(h1 > h0 + 300 and h2 < h1 - 300, f"Space flies up, Ctrl flies down ({h0:.0f}, {h1:.0f}, {h2:.0f})")
    x0 = X(); hold(700, "Control", "s"); check(X() < x0 - 200 and H() < h2 - 200, "Ctrl and S together fly down and back")
    h3 = H(); c0 = len(P()); page.keyboard.press("Control+z"); page.wait_for_timeout(300); z = len(P()); page.keyboard.press("Control+y"); page.wait_for_timeout(300); check(abs(H() - h3) < 1 and z == c0 - 3 and len(P()) == c0, "Ctrl+Z and Ctrl+Y don't move the camera"); cam(-3400, 0, 2300, 0, -0.55)
    # ---- paint and erase
    page.keyboard.press("4"); page.wait_for_timeout(200); page.click(sel + "[data-paint='#22c55e']"); at(p[1][1], p[1][2], 400); shot(12); col = ev(f"{C}.pieces[1].color"); page.click(sel + "[data-paint=lava]"); at(p[2][1], p[2][2], 400); check(col == "#22c55e" and ev(f"{C}.pieces[2].lava") is True, "paint colours a shape, or makes it lava")
    page.keyboard.press("5"); page.wait_for_timeout(200); at(p[3][1], p[3][2], 400); check(len(P()) == 3 and ev(f"{G}.editor.sel") is None, "erase removes what you click"); page.keyboard.press("Escape"); page.wait_for_timeout(150); check(ev(f"{G}.editor.tool") is None and vis(".ed-dock"), "Escape puts the tool away")
    ev(f"{G}.editor.select([{{ type: 'piece', index: 1 }}]); {G}.editor.nudge([0, 0, 700])"); page.wait_for_timeout(200); page.keyboard.press("End"); page.wait_for_timeout(250); check(P()[1][3] == 100, "End sets a floating thing down")
    page.keyboard.press("h"); page.wait_for_timeout(200); hid = not vis(".ed-dock"); page.keyboard.press("h"); page.wait_for_timeout(200); check(hid and vis(".ed-dock"), "H hides the tools and brings them back")
    page.reload(); page.wait_for_function("!document.getElementById('start').disabled", timeout=30000); page.click("#start"); page.wait_for_timeout(1200); page.focus("#view"); page.keyboard.press("Tab"); page.wait_for_timeout(900); tab("mine"); check(vis("[data-part]"), "saved parts are still there after a reload")
    page.hover(sel + "[data-part]"); page.click(sel + "[data-unpart]"); page.wait_for_timeout(200); check(not vis("[data-part]"), "and can be removed")
    page.set_viewport_size({"width": 800, "height": 900}); page.wait_for_timeout(300); shot(13)
    real = [e for e in errors if "favicon" not in e]; check(not real, f"no page errors {real[:3]}"); b.close()
print("HUD BROWSER TEST " + ("FAILED" if fails else "PASS")); sys.exit(1 if fails else 0)
