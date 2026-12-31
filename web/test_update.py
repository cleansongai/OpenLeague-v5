"""play.py from nothing: first download, updates, damaged or hostile releases, offline, a busy port, and the page's notice."""
import functools, hashlib, http.server, json, os, pathlib, shutil, socket, subprocess, sys, tempfile, threading, time, urllib.request
HERE = pathlib.Path(__file__).parent; DIST, SHOTS, NM = HERE / "dist", HERE / "test-shots", HERE / "node_modules"; SHOTS.mkdir(exist_ok=True); fails = []
def check(ok, m): print(("ok   " if ok else "FAIL ") + m, flush=True); fails.extend([] if ok else [m])
T = pathlib.Path(tempfile.mkdtemp()); HUB, HOME = T / "hub", T / "me"; HUB.mkdir(); HOME.mkdir(); shutil.copy(HERE.parent / "play.py", HOME); G = HOME / "openleague-game"
state = {"ref": "a" * 40, "limit": False, "asked": []}
class Hub(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        state["asked"].append(self.path)
        if self.path == "/api":
            if state["limit"]: return self.send_error(403)
            self.send_response(200); self.end_headers(); self.wfile.write(state["ref"].encode()); return
        super().do_GET()
    def log_message(self, *a): pass
hub = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Hub, directory=str(HUB))); threading.Thread(target=hub.serve_forever, daemon=True).start(); base = f"http://127.0.0.1:{hub.server_address[1]}"
sha = lambda b: hashlib.sha256(b).hexdigest()
def release(ref, change=None, note="", extra=None, launcher=None):
    d = HUB / ref; shutil.copytree(DIST, d); shutil.copy(HERE.parent / "play.py", d); v = json.loads((d / "version.json").read_text()); v["note"] = note or v["note"]
    if change: b = sha(ref.encode())[:12]; p = d / "index.html"; p.write_text(p.read_text().replace(v["build"], b).replace("</title>", f" {change}</title>")); v["files"]["index.html"] = sha(p.read_bytes()); v["build"] = b
    if launcher: (d / "play.py").write_text((d / "play.py").read_text() + launcher); v["launcher"] = sha((d / "play.py").read_bytes())
    if extra: extra(d, v)
    (d / "version.json").write_text(json.dumps(v)); state["ref"] = ref; return v["build"]
s = socket.socket(); s.bind(("127.0.0.1", 0)); PORT = s.getsockname()[1]; s.close()
env = {**os.environ, "OPENLEAGUE_API": base + "/api", "OPENLEAGUE_RAW": base + "/", "OPENLEAGUE_EVERY": "2", "PYTHONUNBUFFERED": "1", "NO_PROXY": "127.0.0.1,localhost", "no_proxy": "127.0.0.1,localhost"}
run = lambda *a, e=env: subprocess.run([sys.executable, str(HOME / "play.py"), "--port", str(PORT), "--no-browser", *a], env=e, capture_output=True, text=True, timeout=60)
now = lambda: (G / "current.txt").read_text() if (G / "current.txt").exists() else None
r = run("--check", e={**env, "OPENLEAGUE_API": "http://127.0.0.1:9/", "OPENLEAGUE_RAW": "http://127.0.0.1:9/"}); check(r.returncode == 1 and "Traceback" not in r.stderr, "no internet and no game yet: says so " + r.stdout.strip()[:80])
one = release("1" * 40); r = run("--check"); same = all((G / one / p).read_bytes() == (DIST / p).read_bytes() for p in json.loads((DIST / "version.json").read_text())["files"]); check(r.returncode == 0 and now() == one and same, "the first start downloads the whole game: " + r.stdout.strip().replace("\n", " / ")); r = run("--check"); check("newest" in r.stdout, "then there's nothing to do")
two = release("2" * 40, "two", "Second version"); state["asked"].clear(); r = run("--check"); check(now() == two and "Second version" in r.stdout and sum("/src/" in p or ".glb" in p for p in state["asked"]) == 0, f"an update fetches only what changed ({len(state['asked'])} requests)")
def broken(d, v): (d / "src/game.js").write_text("oops"); v["files"]["src/game.js"] = "0" * 64
release("3" * 40, "three", extra=broken); r = run("--check"); check(now() == two and r.returncode == 1 and "Traceback" not in r.stderr, "a damaged file: stays on the version that works. " + r.stdout.strip().split("\n")[-1])
for k, bad in enumerate(["../evil.txt", "/etc/evil", "a/../../evil", "C:\\evil", "a//b", ".hidden/x"]):
    release(str(k) * 39 + "b", f"bad{k}", extra=lambda d, v: v["files"].__setitem__(bad, sha(b"x"))); r = run("--check"); check(now() == two and "looks wrong" in r.stdout, f"a file list with {bad!r} is refused")
release("4" * 40, "four"); r = run("--check", e={**env, "OPENLEAGUE_API": "http://127.0.0.1:9/", "OPENLEAGUE_RAW": "http://127.0.0.1:9/"}); check(now() == two, "offline: keeps what's there")
shutil.copytree(HUB / ("4" * 40), HUB / "play"); state["limit"] = True; r = run("--check"); check(now() != two, "GitHub's hourly limit: still updates, straight from the branch"); state["limit"] = False
five = release("5" * 40, "five", launcher="\n# newer launcher\n"); r = run("--check"); check((HOME / "play.py").read_text().endswith("# newer launcher\n") and now() == five and len([d for d in G.iterdir() if d.is_dir()]) == 2, "the launcher updates itself, and old versions are cleaned up"); r = run("--check"); check(r.returncode == 0 and "newest" in r.stdout, "the new launcher runs"); shutil.copy(HERE.parent / "play.py", HUB / ("5" * 40) / "play.py")
def bad_py(d, v): (d / "play.py").write_text("def ("); v["launcher"] = sha(b"def (")
release("6" * 40, "six", extra=bad_py); before = (HOME / "play.py").read_bytes(); run("--check"); check((HOME / "play.py").read_bytes() == before, "a launcher that can't run is never installed")
six = release("7" * 40, "seven", launcher="\n# newer launcher\n")
blocker = socket.socket(); blocker.bind(("127.0.0.1", PORT)); blocker.listen(); threading.Timer(20, blocker.close).start(); r = run(); check(r.returncode == 1 and "http.server" in r.stdout and "Traceback" not in r.stderr, "the port is taken: explains it"); blocker.close()
# play, get an update while playing, and restart into it
p = subprocess.Popen([sys.executable, str(HOME / "play.py"), "--port", str(PORT), "--no-browser"], env=env, stdout=subprocess.PIPE, text=True)
try:
    get = lambda q: urllib.request.urlopen(f"http://127.0.0.1:{PORT}{q}", timeout=5)
    for _ in range(60):
        try: r = get("/"); break
        except OSError: time.sleep(.5)
    check(r.headers["Clear-Site-Data"] == '"cache"' and r.headers["Cache-Control"] == "no-cache" and "Clear-Site-Data" not in get("/").headers and get("/openleague_sim.wasm").headers["Content-Type"] == "application/wasm", "files are served right, and old cached ones are dropped once")
    codes = []
    for q in ("/../play.py", "/..%2fplay.py", "/%2e%2e/current.txt", "/current.txt"):
        try: codes.append(get(q).status)
        except urllib.error.HTTPError as e: codes.append(e.code)
    check(set(codes) == {404}, f"nothing outside the game is served {codes}"); r = run(); check(r.returncode == 0 and "already running" in r.stdout, "a second start just opens the first")
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]); pg = b.new_page(viewport={"width": 900, "height": 600}); errs = []; pg.on("pageerror", lambda e: errs.append(str(e))); cdn = "https://cdn.jsdelivr.net/npm/"
        pg.route(cdn + "**", lambda r: r.fulfill(path=str(NM / r.request.url[len(cdn):].replace("@0.170.0", "").replace("@0.8.2", "").replace("@0.1.4", "")), content_type="text/javascript", headers={"access-control-allow-origin": "*"})); pg.route("https://fonts.googleapis.com/**", lambda r: r.fulfill(body="", content_type="text/css"))
        pg.goto(f"http://localhost:{PORT}/?update-every=500"); pg.wait_for_function("!document.getElementById('start').disabled", timeout=60000); pg.evaluate("localStorage.setItem('keep', 'me')"); pg.click("#start"); pg.wait_for_timeout(1500); check(pg.locator("#update").is_hidden(), "no notice while there's nothing new")
        eight = release("8" * 40, "eight", "Rocket boots for everyone", launcher="\n# newer launcher\n"); pg.wait_for_selector("#update:not([hidden])", timeout=30000); check("Rocket boots" in pg.inner_text("#update"), "an update during play shows a notice: " + pg.inner_text("#update").replace("\n", " ")); pg.screenshot(path=str(SHOTS / "u1-update.png"))
        pg.click("#update >> text=Restart game"); pg.wait_for_function("document.title.includes('eight')", timeout=30000); pg.wait_for_function("!document.getElementById('start').disabled", timeout=60000); check(pg.evaluate("localStorage.getItem('keep')") == "me" and pg.locator("#update").is_hidden(), "one click restarts into it, with saves intact"); check(not errs, f"no page errors {errs[:3]}"); b.close()
finally: p.terminate(); shutil.rmtree(T, ignore_errors=True)
print("UPDATE TEST " + ("FAILED" if fails else "PASS")); sys.exit(1 if fails else 0)
