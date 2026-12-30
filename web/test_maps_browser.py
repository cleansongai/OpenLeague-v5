"""Headless browser check of maps and the in-world editor: built-in map, editor tools, undo, file import
(UCX_ collision, OL_ zones), instant play, sharing, saving. Run after: node web/build.mjs"""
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
    start(); G = "openleague.game"; C = G + ".settings.creative"; ev = page.evaluate
    # built-in map
    page.keyboard.press("Escape"); page.wait_for_timeout(200); page.click("button[data-tab=creative]"); page.wait_for_timeout(200)
    page.screenshot(path=str(SHOTS / "m1-maps-menu.png"))
    page.click("button[data-map-id=skyline]"); page.wait_for_timeout(2500)
    page.screenshot(path=str(SHOTS / "m2-skyline.png"))
    check("Skyline" in page.inner_text("#mode") and "0/4" in page.inner_text("#clock"), "Skyline Run loads with a course clock: " + page.inner_text("#clock").replace("\n", " "))
    page.keyboard.down("KeyW"); page.wait_for_function("openleague.game.cur.cars[0].body.pos[1] > 300", timeout=30000); page.keyboard.up("KeyW")
    y = ev(f"{G}.cur.cars[0].body.pos[1]"); check(y > 200 and not page.inner_text("#clock").startswith("0:00.00"), f"driving starts the clock ({page.inner_text('#clock').split()[0]}, y={y:.0f})")
    # editor round trip
    page.keyboard.press("Tab"); page.wait_for_timeout(1500)
    check(not page.is_hidden(".ed-bar"), "Tab opens the editor"); n = ev(f"{C}.pieces.length")
    page.screenshot(path=str(SHOTS / "m3-editor.png"))
    # middle-mouse drag: the spot under the cursor should follow the mouse, at the same height and angle
    PICK = "([x, y]) => { const e = openleague.game.editor; e.cam.updateMatrixWorld(true); const h = e.hit(x, y).find(h => h.object.isMesh); return h && h.point.toArray(); }"
    CAM = "(() => { const e = openleague.game.editor; return [...e.cam.position.toArray(), e.yaw, e.pitch]; })()"
    spot = ev(PICK, [560, 560]); c0 = ev(CAM)
    page.mouse.move(560, 560); page.mouse.down(button="middle"); page.mouse.move(660, 600, steps=5); page.mouse.up(button="middle"); page.wait_for_timeout(400)
    c1 = ev(CAM); after = ev(PICK, [660, 600]); off = ((spot[0]-after[0])**2 + (spot[2]-after[2])**2) ** .5; moved = ((c1[0]-c0[0])**2 + (c1[2]-c0[2])**2) ** .5
    check(moved > 50 and abs(c1[1]-c0[1]) < 1 and c1[3:] == c0[3:], f"middle-mouse drag slides the camera level ({moved:.0f} uu)")
    check(off < moved * 0.05 + 2, f"the ground follows the cursor (off by {off:.0f} uu of {moved:.0f})")
    page.mouse.move(400, 400); page.wait_for_timeout(200); check(ev(CAM) == c1, "and stops when the button is released"); page.mouse.move(640, 360)
    page.click("#editor button[data-add=ring]"); page.wait_for_timeout(300)
    check(ev(f"{C}.pieces.length") == n + 1, "add a ring")
    page.fill("#editor input[data-f=h]", "1000"); page.keyboard.press("Tab"); page.wait_for_timeout(300)
    check(ev(f"{C}.pieces.at(-1).h") == 1000 and not page.is_hidden(".ed-bar"), "typing a size and tabbing to the next field works")
    page.click("#editor button[data-act=motion]"); page.wait_for_timeout(300); page.fill("#editor input[data-f='move.rpm']", "10"); page.keyboard.press("Enter"); page.wait_for_timeout(300)
    check(ev(f"{C}.pieces.at(-1).move.rpm") == 10, "make it move and spin")
    page.focus("#view"); page.keyboard.press("Shift+D"); page.wait_for_timeout(300); check(ev(f"{C}.pieces.length") == n + 2, "Shift+D duplicates")
    page.keyboard.press("x"); page.wait_for_timeout(300); check(ev(f"{C}.pieces.length") == n + 1, "X deletes")
    page.keyboard.press("Control+z"); page.wait_for_timeout(300); check(ev(f"{C}.pieces.length") == n + 2, "Ctrl+Z undoes")
    for _ in range(5): page.keyboard.press("Control+z"); page.wait_for_timeout(120)
    check(ev(f"{C}.pieces.length") == n, "undo back to the start")
    # gizmo drag: put a block straight ahead, then drag its handle
    page.click("#editor button[data-add=block]"); page.wait_for_timeout(500)
    ax = ev("""() => { const e = openleague.game.editor, g = e.gizmo.getHelper(); g.updateMatrixWorld(true); const o = e.node().position.clone(), r = document.getElementById('view').getBoundingClientRect();
        const dist = e.cam.position.distanceTo(o), k = dist * Math.min(1.9 * Math.tan(Math.PI * e.cam.fov / 360) / e.cam.zoom, 7) / 4 ; const h = o.clone(); h.y += k * 0.4; o.project(e.cam); h.project(e.cam);
        const s = v => [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; return [s(o), s(h)]; }""")
    z0 = ev(f"{C}.pieces.at(-1).z"); hx, hy = ax[1]
    page.mouse.move(hx, hy); page.wait_for_timeout(150); page.mouse.down(); page.mouse.move(hx, hy - 60, steps=6); page.mouse.up(); page.wait_for_timeout(400)
    z1 = ev(f"{C}.pieces.at(-1).z"); check(z1 > z0, f"dragging the up handle raises the block ({z0:.0f} -> {z1:.0f})")
    page.screenshot(path=str(SHOTS / "m4-gizmo.png"))
    page.mouse.click(640, 200); page.wait_for_timeout(200)
    # start a fresh map and import a Blender file
    ev(f"(() => {{ Object.assign({C}, {{ pieces: [], zones: [], assets: [], name: 'Import test', map: {{ ...{C}.map, mode: 'default', base: 'open', sky: 'day', killZ: -800, ball: false }} }}); {G}.editor.sel = null; {G}.editor.refresh(); {G}.editor.panel(); }})()"); page.wait_for_timeout(200)
    page.set_input_files("#editor input[type=file]", str(glb)); page.wait_for_timeout(1500)
    page.screenshot(path=str(SHOTS / "m5-import.png"))
    info = ev(f"(() => {{ const c = {C}; return {{ p: c.pieces.map(p => [p.kind, p.w, p.l, p.h, p.z]), z: c.zones.map(z => [z.kind, z.x, z.y, z.z, z.w, z.h, z.rot]), a: c.assets.length }}; }})()")
    check(info["a"] == 1 and info["p"][0][:3] == ["mesh", 4000, 3000], f"imported at real size: {info['p']}")
    check([z[0] for z in info["z"]] == ["start", "checkpoint", "finish"] and abs(info["z"][1][3] - 200) < 1 and abs(info["z"][1][4] - 900) < 1, f"OL_ objects became zones: {info['z']}")
    page.focus("#view"); page.keyboard.press("Tab"); page.wait_for_timeout(1500)
    pos = ev(f"{G}.cur.cars[0].body.pos"); check(abs(pos[0] + 1500) < 40 and abs(pos[2] - 217) < 5, f"Tab: standing on the imported platform straight away ({[round(v) for v in pos]})")
    page.keyboard.down("KeyW"); page.wait_for_timeout(300)
    for _ in range(60):
        page.wait_for_timeout(200)
        if ev(f"{G}.course.done"): break
    page.keyboard.up("KeyW"); page.screenshot(path=str(SHOTS / "m6-import-drive.png"))
    best = ev(f"{G}.course.best"); check(ev(f"{G}.course.done") and best > 0, f"checkpoint then finish recorded a time ({(best or 0) / 120:.2f} s); the UCX box collides, the statue doesn't")
    page.keyboard.press("KeyR"); page.wait_for_timeout(800); page.keyboard.down("KeyW"); page.wait_for_timeout(1200); page.keyboard.up("KeyW")
    check(ev(f"!!({G}.world.ghost && {G}.world.ghost.root.visible)"), "ghost of the best run is on track"); page.screenshot(path=str(SHOTS / "m7-ghost.png"))
    # share as text, wipe, paste back
    page.keyboard.press("Escape"); page.wait_for_timeout(200); page.click("button[data-tab=creative]"); page.click("button[data-sub=mod]"); page.click("button[data-copymod]"); page.wait_for_timeout(1000)
    text = ev("navigator.clipboard.readText()"); page.click("button[data-resetcreative]"); page.wait_for_timeout(500)
    check(ev(f"{C}.pieces.length") == 0, "creative reset"); page.fill("#mod-text", text); page.click("button[data-pastemod]"); page.wait_for_timeout(1200)
    check(ev(f"[{C}.pieces.length, {C}.zones.length, {C}.assets.length].join()") == "1,3,1", f"map with its 3D file shared as text ({len(text)//1024} KB) and loaded back: {page.inner_text('#mod-status')}")
    # survives a reload (3D file comes back from browser storage)
    start(); page.wait_for_timeout(1500); pos = ev(f"{G}.cur.cars[0].body.pos"); check(abs(pos[2] - 217) < 5, f"after a page reload the imported map is still there (z={pos[2]:.0f})")
    # park with ball
    page.keyboard.press("Escape"); page.wait_for_timeout(200); page.click("button[data-tab=creative]"); page.wait_for_timeout(200); page.click("button[data-map-id=park]"); page.wait_for_timeout(2500); page.screenshot(path=str(SHOTS / "m8-park.png"))
    ev(f"{G}.courseApi.setBall([0, 2600, 100], [0, 1500, 0])")
    for _ in range(40):
        page.wait_for_timeout(250)
        if ev(f"{G}.score[0]"): break
    check(ev(f"{G}.score[0]") == 1, "ball into a placed goal scores for blue")
    b.close()
real = [e for e in errors if "fonts.g" not in e]; check(not real, "no page errors" + ("" if not real else ": " + json.dumps(real[:5]))); srv.shutdown(); sys.exit(1 if fails else 0)
