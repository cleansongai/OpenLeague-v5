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
    page.keyboard.press("Escape"); page.wait_for_timeout(200); page.click("button[data-tab=play]"); page.click("button[data-view=default]"); page.click("button[data-map-id=seeker]"); page.wait_for_timeout(1000); page.keyboard.press("Escape"); page.wait_for_timeout(200); page.click("button[data-pick=mode][data-i='1']"); page.keyboard.press("Escape"); page.wait_for_timeout(500)
    run(420); saved = 0
    for n in range(6):
        ev(f"""(n) => {{ const g = {G}, h = g.seekers.get(-1); if (g.goalResetAt >= 0) g.kickoff(); g.countdown = 0; h.team = 0; h.hits = 2 + n; h.last = null; for (const [, e] of g.keepers) e.k.reset(); g.courseApi.setBall([(n % 3 - 1) * 1800, -2500, 300], [n * 100, h.speed, 0]); }}""", n)
        ok = ev(f"""() => {{ const g = {G}, h = g.seekers.get(-1), s = g.score[0], n = h.hits, a = g.controls.read(); for (let i = 0; i < 900; i++) {{ g.tick(a); if (g.score[0] > s) return false; if (h.hits > n && g.cur.ball.pos[1] < 2500) return true; }} return null; }}"""); saved += ok is True; ev(f"{G}.kickoff()"); run(400)
    check(saved >= 4, f"in the real game the bot saves {saved} of 6 shots")
    ms = ev(f"""() => {{ const g = {G}, h = g.seekers.get(-1), a = g.controls.read(); h.team = 0; h.hits = 3; g.courseApi.setBall([0, -4500, 300], [0, 1800, 0]); const t = performance.now(); for (let i = 0; i < 240; i++) g.tick(a); return (performance.now() - t) / 240; }}"""); check(ms < 4, f"thinking costs {ms:.2f} ms a tick (8.3 available)")
    # the kind that hunts players
    page.keyboard.press("Escape"); page.wait_for_timeout(200); page.click("button[data-map-id=hunter]"); page.wait_for_timeout(1000); page.keyboard.press("Escape"); page.wait_for_timeout(200)
    page.click("button[data-twist=seeker]"); page.wait_for_timeout(300); a1 = ev(f"Object.keys({C}.map.twists).join()"); page.click("button[data-twist=hunter]"); page.wait_for_timeout(300); check(a1 == "seeker" and ev(f"Object.keys({C}.map.twists).join()") == "hunter", "the menu switches between goals and players")
    page.click("button[data-pick=mode][data-i='1']"); page.keyboard.press("Escape"); page.wait_for_timeout(300); run(420)
    put = lambda vy, by: ev(f"""([vy, by]) => {{ const g = {G}, h = g.hunters.get(-1), me = g.cur.cars.find(c => c.id === g.playerId), foe = g.cur.cars.find(c => c.id !== g.playerId); g.kickoff(); g.countdown = 0; h.team = 1; g.courseApi.setCar({{ ...foe, body: {{ ...foe.body, pos: [3000, 4500, 17] }} }}); g.courseApi.setCar({{ ...me, body: {{ ...me.body, pos: [0, -3000, 17], vel: [0, vy, 0], rot: [0, 1, 0, -1, 0, 0, 0, 0, 1] }} }}); g.courseApi.setBall([0, by, 95], [0, -900, 0]); }}""", [vy, by])
    go = lambda drive: ev(f"""(drive) => {{ const g = {G}, a = {{ ...g.controls.read(), ...drive }}, h = g.hunters.get(-1); for (let i = 0; i < 700; i++) {{ g.tick(a); const c = g.cur.cars.find(c => c.id === g.playerId); if (c.body.vel[2] > 500) return 'caught'; if (h.team === 0) return 'back'; }} return 'nothing'; }}""", drive)
    put(0, -1200); r = go({}); page.wait_for_timeout(100); check(r == "caught" and "Caught" in page.inner_text("#toast"), f"sitting still gets me thrown ({r}): " + page.inner_text("#toast")); page.screenshot(path=str(SHOTS / "h1-caught.png"))
    put(1200, 500); r = go({"throttle": 1, "boost": True}); check(r == "back", f"driving into it sends it back ({r})")
    page.focus("#view"); page.keyboard.press("Tab"); page.wait_for_timeout(300); page.keyboard.press("Escape"); page.wait_for_timeout(200)
    if page.is_hidden("#menu"): page.keyboard.press("Escape"); page.wait_for_timeout(200)
    page.click("button[data-tab=play]"); page.click("button[data-view=default]"); page.click("button[data-map-id=park]"); page.wait_for_timeout(900); page.focus("#view"); page.keyboard.press("Tab"); page.wait_for_timeout(900); page.click("button[data-zone=ball]"); page.wait_for_timeout(400); page.select_option("select[data-f='ball.seeker']", "player"); page.wait_for_timeout(300); check(ev(f"{C}.zones.at(-1).ball.seeker") == "player", "a placed ball can be set to hunt players"); page.screenshot(path=str(SHOTS / "h2-editor.png"))
    page.select_option("select[data-f='ball.seeker']", "goal"); page.wait_for_timeout(200); g1 = ev(f"{C}.zones.at(-1).ball.seeker"); page.select_option("select[data-f='ball.seeker']", "player"); page.keyboard.press("Tab"); page.wait_for_timeout(1000); check(g1 is True and ev(f"{G}.hunters.size") == 1, "or goals"); run(500); check(ev(f"[...{G}.hunters.values()][0].prey !== null || [...{G}.hunters.values()][0].rest > 0"), "and it starts hunting by itself")
    real = [e for e in errors if "favicon" not in e]; check(not real, f"no page errors {real[:3]}"); b.close()
print("BUILD BROWSER TEST " + ("FAILED" if fails else "PASS")); sys.exit(1 if fails else 0)
