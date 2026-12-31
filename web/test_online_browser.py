"""Two (then three) real browsers playing together over WebRTC: join by code and by text, a match, map changes, Knockout, leaving."""
import http.server, threading, functools, pathlib, sys, json, subprocess, socket, time
from playwright.sync_api import sync_playwright
HERE = pathlib.Path(__file__).parent; DIST, SHOTS, NM = HERE / "dist", HERE / "test-shots", HERE / "node_modules"; SHOTS.mkdir(exist_ok=True)
class Quiet(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".wasm": "application/wasm", ".js": "text/javascript"}
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(DIST))); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{srv.server_address[1]}/index.html"; errors, fails = [], []
def check(ok, msg):
    print(("ok   " if ok else "FAIL ") + msg, flush=True); fails.extend([] if ok else [msg])
s = socket.socket(); s.bind(("127.0.0.1", 0)); PORT = s.getsockname()[1]; s.close()
broker = subprocess.Popen(["node", str(NM / "peer/dist/bin/peerjs.js"), "--port", str(PORT), "--path", "/", "--host", "127.0.0.1"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
G = "openleague.game"; cdn = "https://cdn.jsdelivr.net/npm/"
def lib(r):
    p = NM / r.request.url[len(cdn):].replace("@0.170.0", "").replace("@0.8.2", "").replace("@0.1.4", "").replace("@1.5.5", ""); r.fulfill(path=str(p), content_type="text/javascript", headers={"access-control-allow-origin": "*", "content-type": "text/javascript"})
try:
  with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-features=WebRtcHideLocalIpsWithMdns", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"])
    def player(name, broker_on=True, hash=""):
        ctx = b.new_context(viewport={"width": 760, "height": 520}); pg = ctx.new_page(); pg.set_default_timeout(90000); pg.on("pageerror", lambda e: errors.append(f"{name}: {e}")); pg.on("console", lambda m: errors.append(f"{name}: {m.text}") if m.type == "error" else None)
        pg.route(cdn + "**", lib); pg.route("https://fonts.googleapis.com/**", lambda r: r.fulfill(body="", content_type="text/css"))
        pg.add_init_script(f"localStorage.setItem('openleague.broker', '{f'http://127.0.0.1:{PORT}/' if broker_on else 'http://127.0.0.1:9/'}'); if (!localStorage.getItem('openleague.settings.v1')) localStorage.setItem('openleague.settings.v1', JSON.stringify({{ name: '{name}' }}))")
        pg.goto(url + hash); pg.wait_for_function("!document.getElementById('start').disabled", timeout=30000); pg.click("#start"); pg.wait_for_timeout(500); return pg
    def online(pg): pg.focus("#view"); pg.keyboard.press("Escape"); pg.wait_for_timeout(200); pg.click("[data-tab=online]"); pg.wait_for_timeout(150)
    def until(pg, js, ms=60000):
        try: pg.wait_for_function(js, timeout=max(ms, 60000)); return True
        except Exception: return False
    H = player("Ann"); online(H); H.screenshot(path=str(SHOTS / "n1-menu.png")); H.click("[data-net=host]"); check(until(H, f"{G}.online.room"), "hosting gives a code: " + H.inner_text(".netstatus")); code = H.evaluate(f"{G}.online.room.code"); H.screenshot(path=str(SHOTS / "n2-host.png"))
    J = player("Ben"); online(J); J.fill("#net-code", "WRONG9"); J.click("[data-net=join]"); check(until(J, "document.querySelector('.netstatus .bad')"), "a wrong code says so: " + J.inner_text(".netstatus")); J.fill("#net-code", code.lower()); J.click("[data-net=join]")
    check(until(J, f"{G}.guest?.ready && {G}.guest.seen > 0"), "a friend joins with it"); H.wait_for_timeout(500)
    cars = lambda pg: pg.evaluate(f"{G}.cur.cars.map(c => [c.id, c.team, ...c.body.pos.map(Math.round)])"); names = lambda pg: pg.evaluate(f"[...{G}.cars.values()].map(c => c.name)"); check(len(cars(H)) == 2 and names(H) == names(J) == ["Ann", "Ben"], f"both see both cars {names(J)}")
    H.focus("#view"); H.keyboard.press("Escape"); J.focus("#view")
    # driving: the guest's own car answers at once, and both games agree
    def drive(pg, *k):
        for q in k: pg.keyboard.down(q)
    a0 = cars(J)[1]; drive(J, "w"); J.wait_for_timeout(1500); J.keyboard.up("w"); lead = J.evaluate(f"Number({G}.cur.tick) - {G}.guest.seen"); H.wait_for_timeout(1200); a, c = cars(H), cars(J); far = max(abs(x - y) for x, y in zip(a[1][2:], a0[2:])); off = max(abs(x - y) for i in (0, 1) for x, y in zip(a[i][2:], c[i][2:]))
    check(far > 100 and off < 60, f"the guest drives {far} uu, and both games agree within {off} uu (guessing {lead} ticks ahead)")
    st = J.evaluate(f"""new Promise(ok => {{ const g = {G}, err = [], rec = g.reconcile.bind(g); let n = 0; g.reconcile = (q, p) => {{ const w = g.cur; rec(q, p); if (Number(g.cur.tick) === Number(w.tick)) {{ const i = g.playerId, a = w.cars.find(c => c.id === i), b = g.cur.cars.find(c => c.id === i); err.push(Math.hypot(...a.body.pos.map((v, k) => v - b.body.pos[k]))); }} n++; }}; setTimeout(() => {{ delete g.reconcile; err.sort((x, y) => x - y); ok([n, err.length, err[err.length >> 1], err[Math.floor(err.length * .95)]]); }}, 4000); }})""") if not drive(J, "w", "a") else None
    J.keyboard.up("w"); J.keyboard.up("a"); check(st[0] > 8 and (st[2] or 0) < 3, f"corrections to your own car are tiny: {st[2]:.2f} uu typical, {st[3]:.1f} uu at worst ({st[0]} updates in 4 s on this slow machine)")
    H.screenshot(path=str(SHOTS / "n3-host-play.png")); J.screenshot(path=str(SHOTS / "n4-guest-play.png"))
    # a match, with bots in the empty seats
    H.keyboard.press("Escape"); H.wait_for_timeout(200); H.click("[data-tab=play]"); H.click("text=Match vs bots"); H.wait_for_timeout(200); H.click("[data-pick=teamSize][data-i='1']"); H.keyboard.press("Escape"); check(until(J, f"{G}.settings.mode === 'match' && {G}.cur.cars.length === 4 && {G}.guest.seen > 0"), "a 2v2 match: two people, two bots"); t = [c[1] for c in cars(J)]; check(t[0] != t[1] and sorted(t) == [0, 0, 1, 1], f"on opposite sides {t}")
    until(H, f"{G}.countdown === 0", 30000); H.evaluate(f"{G}.arena.setBall({{ ...{G}.cur.ball, pos: [0, 5000, 300], vel: [0, 2500, 0] }})"); check(until(J, f"{G}.score[0] === 1", 20000), "a goal counts on both screens"); check(until(J, "/^[0-4]:/.test(document.getElementById('clock').textContent)", 60000), "and so does the clock"); check(J.evaluate("JSON.parse(localStorage.getItem('openleague.settings.v1')).mode ?? 'freeplay'") == "freeplay", "the guest's own settings are untouched")
    # changing the map
    H.focus("#view"); H.keyboard.press("Escape"); H.wait_for_timeout(200); H.click("[data-tab=play]"); H.click("[data-view=mini]"); H.click("[data-map-id=thornring]"); check(until(J, f"{G}.settings.creative.name.includes('Thorn') && {G}.guest.ready && {G}.guest.seen > 0", 25000), "picking a map sends it to everyone"); J.wait_for_timeout(1500); n = len(cars(J)); check(n == 6 and J.evaluate("document.querySelectorAll('#players div').length") == 6, f"Knockout with two people and four bots ({n})")
    until(H, f"{G}.round.t > 60", 40000); H.wait_for_timeout(1500); H.screenshot(path=str(SHOTS / "n5-ko-host.png")); J.screenshot(path=str(SHOTS / "n6-ko-guest.png")); a, c = cars(H), cars(J); check([x[0] for x in a] == [x[0] for x in c], "the same cars on both")
    H.evaluate(f"(() => {{ const r = {G}.round, f = r.fighters.get({G}.online.people[0].car); f.lives = 1; const c = {G}.cur.cars.find(q => q.id === f.id); {G}.arena.setCar({{ ...c, body: {{ ...c.body, pos: [0, 0, -3000] }} }}); }})()"); check(until(J, f"!{G}.cur.cars.some(c => c.id === {G}.playerId) && !document.getElementById('watching').hidden", 20000), "out of lives, you watch the others: " + J.inner_text("#watching"))
    # building while someone waits
    H.focus("#view"); H.keyboard.press("Tab"); check(until(J, "/building/.test(document.getElementById('banner').textContent)"), "when the host opens the editor, friends are told"); H.evaluate(f"{G}.settings.creative.pieces[0].color = '#ff00aa'"); H.keyboard.press("Tab"); check(until(J, f"{G}.guest.ready && {G}.settings.creative.pieces[0].color === '#ff00aa' && {G}.guest.seen > 0", 25000), "and get the changed map when it closes")
    # a third player, by text only (their code server is unreachable), while two are in
    T = player("Cy", False); online(H); H.click(".nettext summary"); H.click("[data-net=invite]"); until(H, "document.querySelector('#net-invite')"); inv = H.input_value("#net-invite"); online(T); T.click(".nettext summary"); T.fill("#net-paste", inv[:40]); T.click("[data-net=answer]"); check(until(T, "document.querySelector('.netstatus .bad')"), "half an invite is refused kindly: " + T.inner_text(".netstatus")); T.fill("#net-paste", inv); T.click("[data-net=answer]"); until(T, "document.querySelector('#net-answer')"); H.fill("#net-reply", T.input_value("#net-answer")); H.click("[data-net=accept]")
    check(until(T, f"{G}.guest?.ready && {G}.guest.seen > 0", 30000) and until(J, f"[...{G}.cars.values()].some(c => c.name === 'Cy')", 20000), f"a third player joins with an invite text ({len(inv)} characters), seen by all"); H.screenshot(path=str(SHOTS / "n7-lobby.png"))
    # leaving
    T.context.close(); check(until(H, f"{G}.online.people.length === 1", 30000), "someone closing their browser leaves the game"); online(J); J.click("[data-net=leave]"); J.wait_for_timeout(800); check(J.evaluate(f"!{G}.guest && {G}.settings.creative.name !== 'Knockout: Thorn Ring' && {G}.cur.cars.length === 1"), "leaving brings your own map back"); check(until(H, f"{G}.online.people.length === 0"), "and the host plays on")
    # a link with the code in it
    K = player("Dee", hash=f"#join={code}"); check(until(K, f"{G}.guest?.ready && {G}.guest.seen > 0", 60000), "a link with the code joins by itself"); H.keyboard.press("Escape"); H.wait_for_timeout(200); online(H); H.click("[data-net=leave]"); check(until(K, f"!{G}.guest"), "the host closing the game sends everyone home")
    real = [e for e in errors if "favicon" not in e and "peer" not in e.lower() and "ERR_CONNECTION" not in e and "WebSocket" not in e]; check(not real, f"no page errors {real[:4]}"); b.close()
finally: broker.kill()
print("ONLINE BROWSER TEST " + ("FAILED" if fails else "PASS")); sys.exit(1 if fails else 0)
