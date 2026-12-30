"""Headless browser check of drag-to-place and surface snapping in the map editor. Run after: node web/build.mjs"""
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
    ev(f"(() => {{ Object.assign({C}, {{ pieces: [], zones: [], assets: [], name: 'Drag', map: {{ ...{C}.map, mode: 'default', base: 'open', sky: 'day', killZ: -3000, ball: false }} }}); }})()")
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
    def btn(q): page.reveal(sel + q); page.locator(sel + q).scroll_into_view_if_needed(); page.wait_for_timeout(60); bb = page.locator(sel + q).bounding_box(); return (bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2)
    last = lambda: ev(f"(() => {{ const p = {C}.pieces.at(-1); return [p.kind, p.x, p.y, p.z, p.rot, p.pitch, p.roll]; }})()")
    n = lambda: ev(f"[{C}.pieces.length, {C}.zones.length]"); near = lambda a, b, t=1: all(abs(p - q) <= t for p, q in zip(a, b))
    scene(block()); cam(-2600, 0, 1500, 0, -0.5)
    drag(btn("button[data-add=ramp]"), scr(-200, 100, 100), "d1-drag.png"); p = last(); check(p[0] == "ramp" and p[3] == 100 and abs(p[1] + 200) <= 60 and abs(p[2] - 100) <= 110, f"dragging Ramp from the panel stands it on the deck under the cursor ({p})")
    check(page.is_hidden("#ed-hint") and n() == [2, 0], "one object added, hint gone"); page.focus("#view"); page.keyboard.press("Control+z"); page.wait_for_timeout(300); check(n() == [1, 0], "one undo removes it")
    # block beside a tall block: flush against its side
    scene(block(), block(x=300, y=0, z=100, w=400, l=600, h=600)); drag(btn("button[data-add=block]"), scr(100, 40, 400), "d2-wall.png"); p = last(); check(near(p[1:4], [-200, 0, 100], 1) or (near(p[1:3], [-200, 0], 1) and p[3] >= 100), f"dropped on a wall face it presses flat and lines up ({p})")
    # past the edge of the deck: level with it and touching
    scene(block(w=600, l=600, h=300)); drag(btn("button[data-add=block]"), scr(20, 590, 300), "d3-extend.png"); p = last(); check(near(p[1:4], [0, 600, 0], 1), f"past the edge it carries the deck on, flush ({p})")
    # turned deck
    scene(block(rot=30)); drag(btn("button[data-add=wall]"), scr(0, 0, 100)); p = last(); check(abs((p[4] - 30) % 90) < 0.1 or abs((p[4] - 30) % 90 - 90) < 0.1, f"squares up with a turned deck ({p[4]})")
    # tilt to a slope, wheel turn, cancel, back onto the panel
    ramp = block(kind="ramp", w=1600, l=2000, h=800, rot=-90); scene(ramp); drag(btn("button[data-add=block]"), scr(0, 0, 400), "d4-tilt.png", mods=["Shift"]); p = last(); tilt = ev(f"(async () => {{ const m = await import('./src/pieces.js'); const r = m.rotation({C}.pieces.at(-1)); return [r[2], r[5], r[8]]; }})()"); check(near([abs(v) for v in tilt], [0.371, 0, 0.928], 0.02) and near(p[1:4], [0, 0, 400], 12), f"Shift tilts it to the slope ({[round(v, 2) for v in tilt]})")
    scene(block()); drag(btn("button[data-add=wall]"), scr(0, 0, 100)); r0 = last()[4]; scene(block()); drag(btn("button[data-add=wall]"), scr(0, 0, 100), wheel=2); check(abs((last()[4] - r0) % 360 - 30) < 0.1, f"wheel turns it while dragging ({r0} -> {last()[4]})")
    scene(block()); c0 = n(); drag(btn("button[data-add=ring]"), scr(0, 0, 100), drop=False); page.keyboard.press("Escape"); page.wait_for_timeout(200); page.mouse.up(); page.wait_for_timeout(300); check(n() == c0 and not ev(f"!!{G}.editor.drag"), "Esc cancels")
    page.wait_for_timeout(200); f = btn("button[data-add=ring]"); page.mouse.move(*f); page.mouse.down(); page.mouse.move(700, 400, steps=4); page.wait_for_timeout(200); page.mouse.move(f[0], f[1] + 3, steps=4); page.wait_for_timeout(200); page.mouse.up(); page.wait_for_timeout(300); check(n() == c0, "dropping it back on the panel adds nothing")
    page.click(sel + "button[data-add=ring]"); page.wait_for_timeout(300); check(n() == [2, 0], "a plain click still adds one")
    # free placement with Ctrl
    scene(block()); drag(btn("button[data-add=pillar]"), scr(133, 77, 100), mods=["Control"]); p = last(); check(near(p[1:4], [133, 77, 100], 8), f"Ctrl places exactly at the cursor ({p})")
    # zones and balls
    drag(btn("button[data-zone=ball]"), scr(-300, -300, 100)); z = ev(f"{C}.zones.at(-1)"); check(z["kind"] == "ball" and z["z"] == 100, f"a ball rests on the deck (z={z['z']})")
    drag(btn("button[data-zone=checkpoint]"), scr(-550, 20, 100)); z = ev(f"{C}.zones.at(-1)"); check(z["kind"] == "checkpoint" and z["z"] == 100 and z["y"] == 0, f"a checkpoint centres itself on the road ({z['x']}, {z['y']}, {z['z']})")
    # slide an existing object: must be selected first
    scene(block(), block(x=-400, y=-400, z=100, w=300, l=300, h=200), block(x=300, y=300, z=100, w=400, l=400, h=200)); a = scr(-400, -400, 300); drag(a, scr(-100, 0, 100)); check(ev(f"{C}.pieces[1].x") == -400, "an unselected object isn't moved by accident")
    page.mouse.click(*a); page.wait_for_timeout(300); check(ev(f"{G}.editor.sel?.index") == 1, "click selects it")
    a = scr(-480, -480, 300); drag(a, scr(290, 260, 300), "d5-slide.png"); q = ev(f"(() => {{ const p = {C}.pieces[1]; return [p.x, p.y, p.z]; }})()"); check(q[2] == 300, f"dragging it onto another block stacks it ({q})")
    page.focus("#view"); page.keyboard.press("Control+z"); page.wait_for_timeout(300); check(ev(f"{C}.pieces[1].x") == -400, "and undo puts it back")
    # moving pieces keep the pose you drag them to
    mv = block(x=0, y=0, z=100, w=400, l=400, h=300, move=dict(dx=0, dy=0, dz=600, period=4, phase=0.5, axis="z", rpm=0)); scene(block(), mv); page.mouse.click(*scr(0, 0, 200)); page.wait_for_timeout(400)
    y0 = ev(f"{G}.editor.node().position.y"); check(ev(f"{G}.editor.sel?.index") != 1 or y0 == 100, f"a selected moving piece rests at its own place ({y0})")
    ev(f"(() => {{ const e = {G}.editor; e.sel = {{ type: 'piece', index: 1 }}; e.attach(); }})()"); page.wait_for_timeout(200); drag(scr(-150, -150, 400), scr(330, 330, 100)); q = ev(f"(() => {{ const p = {C}.pieces[1]; return [p.x, p.y, p.z, p.move.dz]; }})()"); check(q[0] > 100 and q[1] > 100 and q[2] == 100 and q[3] == 600, f"dragging a moving piece works and it still moves ({q})")
    # stadium: floor and wall, also from outside
    ev(f"{C}.map.base = 'arena'"); scene(); cam(0, -1500, 700, 0, -0.2); drag(btn("button[data-add=wall]"), scr(1500, -1500, 0)); p = last(); check(p[3] == 0, f"stadium floor ({p})")
    drag(btn("button[data-add=block]"), scr(4096, -1500, 900), "d6-stadium-wall.png"); p = last(); ex = ev(f"(async () => {{ const m = await import('./src/pieces.js'); const t = m.pieceTriangles({C}.pieces.at(-1)); let x = -1e9; for (let i = 0; i < t.length; i += 3) x = Math.max(x, t[i]); return x; }})()"); check(abs(ex - 4096) < 2 and p[3] > 300, f"side wall: its face touches the glass (edge at {ex:.0f}, z {p[3]})")
    cam(-7000, 0, 3500, 0, -0.45); drag(btn("button[data-add=pillar]"), scr(0, 0, 0)); p = last(); check(p[3] == 0 and abs(p[1]) < 100, f"from outside the stadium it lands on the floor, not the outer wall ({p})")
    b.close()
real = [e for e in errors if "fonts.g" not in e]; check(not real, "no page errors" + ("" if not real else ": " + json.dumps(real[:5]))); srv.shutdown(); sys.exit(1 if fails else 0)
