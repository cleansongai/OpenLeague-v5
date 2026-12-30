"""Headless browser check of the build modes, twists, power-ups, page API and the live link to the MCP server."""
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
    empty(); page.keyboard.press("Tab"); page.wait_for_timeout(1000); check(page.locator("button[data-build]").count() == 4, "four builders"); shot("1-free")
    # rings
    mode("rings"); page.fill("[data-cmd=ring_run][data-arg=count]", "8"); page.click("button[data-run=ring_run]"); page.wait_for_timeout(600); check(ev(f"{C}.pieces.filter(p => p.kind === 'ring').length") == 8, "ring run: " + toast()); shot("2-rings")
    page.click("button[data-run=ring_run]"); page.wait_for_timeout(500); check(ev(f"{C}.pieces.filter(p => p.kind === 'ring').length") == 16 and page.input_value("[data-cmd=ring_run][data-arg=count]") == "8", "next level keeps my settings: " + toast())
    ev("document.activeElement.blur()"); page.keyboard.press("KeyP"); page.wait_for_timeout(400); check(ev(f"{C}.pieces.filter(p => p.kind === 'ring').length") == 17, "P drops a ring where I am: " + toast())
    page.click("[data-act=check]"); page.wait_for_timeout(500); check(page.locator(".report li").count() > 0, "map check: " + page.inner_text(".report").replace("\n", " | "))
    page.keyboard.press("Tab"); page.wait_for_timeout(1500); check("0/" in page.inner_text("#clock") and page.inner_text("#boost-num") == "∞", "it plays as a time trial with unlimited boost: " + page.inner_text("#clock")); run(200); shot("3-ringplay")
    ev(f"(() => {{ const g = {G}, r = {C}.pieces.find(p => p.kind === 'ring'), z = {C}.zones.find(q => q.kind === 'checkpoint'); const a = z.rot * Math.PI / 180; g.courseApi.setCar({{ ...g.cur.cars[0], body: {{ ...g.cur.cars[0].body, pos: [z.x - Math.sin(a) * (r.w / 2 - 60), z.y + Math.cos(a) * (r.w / 2 - 60), z.z + z.h / 2] }} }}); }})()"); run(3)
    p0 = ev(f"{G}.cur.cars[0].body.pos"); s0 = ev(f"(() => {{ const z = {C}.zones.find(q => q.kind === 'start'); return [z.x, z.y]; }})()"); check(abs(p0[0] - s0[0]) + abs(p0[1] - s0[1]) < 300, "touching a ring sends me back")
    # road drawing
    empty(); page.keyboard.press("Tab"); page.wait_for_timeout(800); ev(f"(() => {{ const e = {G}.editor; e.cam.position.set(0, 5000, -5000); e.yaw = Math.PI / 2; e.pitch = -0.8; }})()"); page.wait_for_timeout(300)
    page.click("[data-act=road-start]"); page.wait_for_timeout(200)
    for x, y in [(400, 540), (420, 400), (640, 280), (860, 400), (880, 540)]: page.mouse.click(x, y); page.wait_for_timeout(250)
    check(ev(f"{C}.pieces.length") == 1 and ev(f"{C}.pieces[0].points.length") == 5, "a road follows five clicks"); shot("4-drawing"); page.keyboard.press("Backspace"); page.wait_for_timeout(200); check(ev(f"{C}.pieces[0].points.length") == 4, "Backspace takes a point back"); page.keyboard.press("Enter"); page.wait_for_timeout(400)
    page.click("button[data-run=gates]"); page.wait_for_timeout(400); check(ev(f"{C}.zones.filter(z => z.kind === 'finish').length") == 1, "gates: " + toast()); page.locator("details[data-tool=obstacles] summary").click(); page.click("button[data-run=obstacles]"); page.wait_for_timeout(500); shot("5-race"); check(ev(f"{C}.pieces.filter(p => p.move).length") == 5, "obstacles: " + toast())
    page.keyboard.press("Tab"); page.wait_for_timeout(1500); run(120); car = ev(f"{G}.cur.cars[0].body.pos"); check(car[2] > -100, f"the car stands on the road (z {car[2]:.0f})"); shot("6-raceplay")
    # sports, party
    empty(); page.keyboard.press("Tab"); page.wait_for_timeout(600); mode("sports"); shot("7-sports-panel"); page.select_option("[data-cmd=pitch][data-arg=sport]", "basketball"); page.click("button[data-run=pitch]"); page.wait_for_timeout(700); shot("8-pitch"); check("asketball" in toast(), toast())
    page.keyboard.press("Control+z"); page.wait_for_timeout(300); check(ev(f"{C}.pieces.length") == 0, "one undo removes the whole pitch"); mode("party"); page.click("button[data-run=sumo]"); page.wait_for_timeout(700); shot("9-sumo"); page.keyboard.press("Tab"); page.wait_for_timeout(1500); check("Get ready" in page.inner_text("#clock") and ev(f"{G}.cur.cars.length") == 6, "sumo starts: " + page.inner_text("#clock")); run(1200); shot("10-sumoplay"); check(ev(f"{G}.finished") or "left" in page.inner_text("#clock"), "...and runs: " + page.inner_text("#clock"))
    empty(); page.keyboard.press("Tab"); page.wait_for_timeout(600); page.click("button[data-run=building]"); page.wait_for_timeout(900); shot("11-building"); check("16 rooms" in toast(), toast())
    # twists, in the editor and in a match
    mode("twists"); shot("12-twists"); page.check("[data-twist=dark]"); page.wait_for_timeout(200); page.check("[data-twist=powers]"); page.wait_for_timeout(200); check(sorted(ev(f"Object.keys({C}.map.twists)")) == ["dark", "powers"], "twists switch on in the editor"); page.keyboard.press("Tab"); page.wait_for_timeout(500)
    page.keyboard.press("Escape"); page.wait_for_timeout(200); page.click("button[data-tab=play]"); page.click("button[data-view=default]"); page.click("button[data-map-id=powerups]"); page.wait_for_timeout(1200); page.keyboard.press("Escape"); page.wait_for_timeout(200); shot("13-menu"); page.click("button[data-pick=mode][data-i='1']"); page.keyboard.press("Escape"); page.wait_for_timeout(300)
    run(1100); check(not page.is_hidden("#power") and "use" in page.inner_text("#power"), "power-ups in a match: " + page.inner_text("#power").replace("\n", " ")); shot("14-powers"); held = ev(f"{G}.powers.state({G}.playerId).power?.id"); ev(f"{G}.powers.give({G}.playerId, 'dash')"); ev(f"{G}.usePower = true"); run(2); check(ev(f"{G}.powers.state({G}.playerId).power") is None, f"the button uses it (had {held}): " + page.inner_text("#power").replace("\n", " "))
    ev(f"{G}.powers.give({G}.playerId, 'dash')"); page.focus("#view"); page.mouse.move(600, 400); page.mouse.down(button="middle"); page.wait_for_timeout(600); page.mouse.up(button="middle"); check(ev(f"{G}.powers.state({G}.playerId).power") is None, "middle mouse is the power-up button")
    page.keyboard.press("Escape"); page.wait_for_timeout(200); page.click("button[data-map-id=seeker]"); page.wait_for_timeout(1000); ev(f"{G}.world.burst([0, 0, 50], 'punch')"); run(5); ev(f"(() => {{ const g = {G}, h = g.seekers.get(-1); h.team = 0; h.hits = 1; g.twistApi.setBall({{ ...g.cur.ball, pos: [1500, 0, 300], vel: [500, 900, 0] }}); }})()"); run(500); check(ev(f"{G}.score[0]") >= 1 or ev(f"{G}.cur.ball.pos[1]") > 2500, f"seeker ball heads for the goal (ball y {ev(f'{G}.cur.ball.pos[1]'):.0f}, score {ev(f'{G}.score')})"); shot("15-seeker")
    ev("openleague.api.run('twist_dark')"); page.wait_for_timeout(800); shot("16-dark"); check("only see the ball" in page.inner_text("#mode"), page.inner_text("#mode"))
    for m in ["ringflight", "tumble", "house", "hoops"]:
        page.keyboard.press("Escape"); page.wait_for_timeout(150); page.click("button[data-tab=creative]"); page.click("button[data-sub=arena]"); page.click(f"button[data-map-id={m}]"); page.wait_for_timeout(1200); run(20); shot("t-" + m)
    # live link with the MCP server
    d = tempfile.mkdtemp(); srvp = subprocess.Popen(["node", "--experimental-strip-types", "--no-warnings", str(HERE.parent / "mcp/server.ts"), "--port", "18990", "--file", d + "/a.olmod", "--keep"], stderr=subprocess.PIPE, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL); base = re.search(r"http://127[^ ]+", srvp.stderr.readline().decode()).group(0)
    def api(t, a={}):
        r = urllib.request.Request(f"{base}/api/{t}", json.dumps(a).encode(), {"content-type": "application/json"}); return json.loads(urllib.request.urlopen(r, timeout=20).read())
    try:
        page.goto(base); page.wait_for_function("!document.getElementById('start').disabled", timeout=30000); page.click("#start"); page.wait_for_timeout(1500); api("clear"); api("sumo", {"rivals": 3}); page.wait_for_timeout(1500); check(ev(f"{C}.map.rules.rivals") == 3 and ev(f"{G}.cur.cars.length") == 4, "a tool call shows up in the open game")
        page.focus("#view"); page.keyboard.press("Tab"); page.wait_for_timeout(800); page.click("button[data-add=block]"); page.wait_for_timeout(1500); check(any(q["kind"] == "block" for q in api("describe_map")["result"]["pieces"]), "and what I build in the editor reaches the helper")
        import base64, threading; pic = {}; t = threading.Thread(target=lambda: pic.update(api("picture"))); t.start()
        for _ in range(40):
            page.wait_for_timeout(250)
            if not t.is_alive(): break
        img = base64.b64decode(pic.get("jpeg", "")); (SHOTS / "b17-mcp-picture.jpg").write_bytes(img); check(len(img) > 5000, f"the helper can take a picture ({len(img) // 1024} KB)")
    finally: srvp.kill()
    real = [e for e in errors if "favicon" not in e]; check(not real, f"no page errors {real[:3]}"); b.close()
print("BUILD BROWSER TEST " + ("FAILED" if fails else "PASS")); sys.exit(1 if fails else 0)
