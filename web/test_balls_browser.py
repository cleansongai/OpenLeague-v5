"""Headless browser check of balls, ball models, clear buttons and tooltips in the map editor. Run after: node web/build.mjs"""
import http.server, threading, functools, pathlib, sys, json, tempfile, numpy as np, trimesh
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
# A Blender-style file: metres, Y up. Platform 40 x 30 m with its top at 2 m, simple UCX collision, a detailed ghost, three zones
T = trimesh.transformations.translation_matrix; sc = trimesh.Scene()
sc.add_geometry(trimesh.creation.box((40, 2, 30)), node_name="platform", geom_name="platform", transform=T((0, 1, 0)))
sc.add_geometry(trimesh.creation.box((40, 2, 30)), node_name="UCX_platform", geom_name="UCX_platform", transform=T((0, 1, 0)))
sc.add_geometry(trimesh.creation.icosphere(4, 3), node_name="statue", geom_name="statue", transform=T((0, 5, 8)))
sc.add_geometry(trimesh.creation.box((2, 1.5, 2)), node_name="OL_start", geom_name="OL_start", transform=T((-15, 2.75, 0)))
sc.add_geometry(trimesh.creation.box((1, 7, 9)), node_name="OL_checkpoint_1", geom_name="OL_checkpoint_1", transform=T((0, 5.5, 0)))
sc.add_geometry(trimesh.creation.box((1, 7, 9)), node_name="OL_finish", geom_name="OL_finish", transform=T((14, 5.5, 0)))
glb = pathlib.Path(tempfile.mkdtemp()) / "My Platform.glb"; sc.export(str(glb))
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
    # a ball "model": an off-centre 2 x 1 x 1 box in metres
    sc2 = trimesh.Scene(); sc2.add_geometry(trimesh.creation.box((2, 1, 1)), node_name="crate", geom_name="crate", transform=T((5, 3, 0))); crate = glb.parent / "Crate Ball.glb"; sc2.export(str(crate))
    ev(f"(() => {{ Object.assign({C}, {{ pieces: [], zones: [], assets: [], name: 'Balls', map: {{ ...{C}.map, mode: 'default', base: 'arena', sky: 'night', killZ: -3000, ball: true }} }}); }})()")
    page.keyboard.press("Tab"); page.wait_for_timeout(1200)
    # tooltips
    names = ev("[...document.querySelectorAll('#editor [data-add]')].map(b => b.dataset.add)"); bad = []
    for k in names:
        page.hover(f"{sel}button[data-add={k}]"); page.wait_for_timeout(60)
        i = ev("(() => { const t = document.getElementById('ed-tip'), r = t.getBoundingClientRect(); return [t.hidden, t.querySelectorAll('path').length, t.innerText.length, r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight]; })()")
        if i[0] or i[1] < 5 or i[2] < 60 or not i[3]: bad.append((k, i))
        if k == "halfpipe": page.screenshot(path=str(SHOTS / "b1-tooltip.png"))
    check(len(names) == 11 and not bad, f"all {len(names)} shapes show a tooltip with a drawing, inside the window {bad or ''}")
    page.mouse.move(640, 500); page.wait_for_timeout(150); check(page.is_hidden("#ed-tip"), "tooltip goes away")
    # a ball with its own physics
    page.click(sel + "button[data-zone=ball]"); page.wait_for_timeout(400)
    page.select_option(sel + "select[data-f=preset]", "beach"); page.wait_for_timeout(300)
    page.fill(sel + "input[data-f='ball.bounce']", "0.9"); page.keyboard.press("Enter"); page.wait_for_timeout(300)
    z = ev(f"{C}.zones[1]"); check(z["ball"]["mass"] == 8 and z["ball"]["bounce"] == 0.9 and z["w"] == 320, f"beach-ball preset, then own bounce ({z['ball']})")
    page.set_input_files(sel + "input[data-ballmodel=sel]", str(crate)); page.wait_for_timeout(1000)
    page.screenshot(path=str(SHOTS / "b2-ball-inspector.png"))
    r = ev(f"(async () => {{ const T = await import('three'); const n = {G}.editor.node(); const b = new T.Box3().setFromObject(n), s = b.getSize(new T.Vector3()), c = b.getCenter(new T.Vector3()); return [s.x, s.y, s.z, c.y - n.position.y]; }})()")
    check(max(r[:3]) < 321 and max(r[:3]) > 318 and abs(r[3] - 160) < 1, f"uploaded model fits the ball and is centred ({[round(v) for v in r]})")
    # spawner on a trigger zone
    page.click(sel + "button[data-zone=trigger]"); page.wait_for_timeout(300); page.fill(sel + "input[data-f=name]", "door"); page.keyboard.press("Enter"); page.wait_for_timeout(300)
    page.click(sel + "button[data-zone=ballspawn]"); page.wait_for_timeout(300); page.select_option(sel + "select[data-f=target]", "door"); page.wait_for_timeout(300)
    page.fill(sel + "input[data-f=power]", "1500"); page.keyboard.press("Enter"); page.wait_for_timeout(300); page.screenshot(path=str(SHOTS / "b3-spawner.png"))
    ev(f"(() => {{ const z = {C}.zones; Object.assign(z[1], {{ x: 1200, y: -1500, z: 0 }}); Object.assign(z[2], {{ x: 0, y: -1500, z: 0, rot: 0 }}); Object.assign(z[3], {{ x: 0, y: 1500, z: 0, rot: 0 }}); {G}.editor.sel = {{ type: 'zone', index: 2 }}; {G}.editor.refresh(); {G}.editor.panel(); }})()"); page.wait_for_timeout(200)
    page.fill(sel + "input[data-f=name]", "gate A"); page.keyboard.press("Enter"); page.wait_for_timeout(300); check(ev(f"{C}.zones[3].target") == "gate A", "renaming a zone keeps the spawner linked to it")
    # main ball model
    page.keyboard.press("Escape"); page.focus("#view"); ev(f"(() => {{ const e = {G}.editor; e.sel = null; e.panel(); }})()"); page.wait_for_timeout(200)
    aid = ev(f"{C}.assets[0].id"); page.select_option(sel + "select[data-map=ballAsset]", aid); page.wait_for_timeout(300)
    page.focus("#view"); page.keyboard.press("Tab"); page.wait_for_timeout(1500)
    st = ev(f"{G}.cur.balls.map(b => b.active)"); check(st == [True, False, False, False], f"playing: placed ball is in, spawner is waiting ({st})")
    ev(f"(() => {{ const g = {G}, c = g.cur.cars[0]; g.arena.setCar({{ ...c, body: {{ ...c.body, pos: [0, -1500, 20], vel: [0, 0, 0], rot: [1, 0, 0, 0, 1, 0, 0, 0, 1] }} }}); }})()"); page.wait_for_timeout(800); page.screenshot(path=str(SHOTS / "b4-play.png"))
    st = ev(f"{G}.cur.balls.map(b => b.active)"); check(st[1] and not st[2], f"driving into the zone spawns a ball ({st})")
    vis = ev(f"[{G}.world.extra.filter(b => b.mesh.visible).length, {G}.world.ball.look.includes('{aid}')]"); check(vis == [2, True], f"both extra balls are drawn, and the main ball wears the upload ({vis})")
    # clear buttons
    page.keyboard.press("Tab"); page.wait_for_timeout(900); page.click(sel + "button[data-add=block]"); page.wait_for_timeout(300); ev(f"(() => {{ const e = {G}.editor; e.sel = null; e.panel(); }})()"); page.wait_for_timeout(200)
    page.hover(sel + "button[data-wipe=all]"); page.wait_for_timeout(150); page.screenshot(path=str(SHOTS / "b5-clear.png"))
    cnt = lambda: ev(f"[{C}.pieces.length, {C}.zones.filter(z => !z.main).length, {C}.assets.length, {C}.map.ball]"); full = cnt()
    def wipe(w): page.click(f"{sel}button[data-wipe={w}]"); page.wait_for_timeout(300); r = cnt(); page.focus("#view"); page.keyboard.press("Control+z"); page.wait_for_timeout(300); return r, cnt() == full
    a, u1 = wipe("balls"); c_, u2 = wipe("objects"); d, u3 = wipe("all")
    check(full == [1, 3, 1, True] and a == [1, 1, 1, False] and u1, f"All balls: {full} -> {a}, undo works"); check(c_ == [0, 2, 1, True] and u2, f"All objects: -> {c_}, undo works"); check(d == [0, 0, 0, False] and u3, f"Everything: -> {d}, undo works")
    # share round trip with a ball model
    text = ev(f"(async () => {{ const m = await import('./src/mod.js'), a = await import('./src/assets.js'); const b = await m.exportMod({C}, 'p', {{ bytes: a.assetBytes, add: a.addAsset }}); const r = await m.importMod(b, {{ bytes: a.assetBytes, add: a.addAsset }}); return [JSON.stringify(r.zones) === JSON.stringify({C}.zones), r.map.ballAsset === {C}.map.ballAsset, r.assets.length]; }})()"); check(text == [True, True, 1], f"balls, spawners and ball models survive sharing ({text})")
    # play with no balls at all
    page.click(sel + "button[data-wipe=all]"); page.wait_for_timeout(200); page.focus("#view"); page.keyboard.press("Tab"); page.wait_for_timeout(1200)
    q = ev(f"[{G}.world.ball.mesh.visible, {G}.cur.balls.length, {G}.cur.ball.pos[2] < -500]"); check(q == [False, 0, True], f"with every ball removed there's no hidden ball to hit ({q})")
    page.keyboard.press("KeyF"); page.keyboard.press("KeyN"); page.wait_for_timeout(500); page.keyboard.press("KeyN"); page.wait_for_timeout(300)
    b.close()
real = [e for e in errors if "fonts.g" not in e]; check(not real, "no page errors" + ("" if not real else ": " + json.dumps(real[:5]))); srv.shutdown(); sys.exit(1 if fails else 0)
