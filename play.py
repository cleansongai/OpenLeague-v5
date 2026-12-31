#!/usr/bin/env python3
"""OpenLeague launcher: keeps the game up to date and runs it in your browser.

    python3 play.py            (Windows: double-click it, or  py play.py)

The game is kept in a folder called "openleague-game" next to this file. Every start, and every few minutes while it
runs, this looks for a new version on GitHub, downloads only the files that changed, checks them, and switches over.
No internet? It plays the version you have. Your settings, maps and best times live in the browser and aren't touched.

    --no-update   play the version you have        --port N   use another port (your saves are kept per port!)
    --no-browser  don't open a browser window      --check    update, then stop
License: GPL-3.0. Needs Python 3.8 or newer and nothing else.
"""
import argparse, functools, hashlib, http.server, json, os, re, shutil, sys, threading, time, urllib.error, urllib.request, webbrowser
from pathlib import Path

REPO, BRANCH = "cleansongai/OpenLeague-v5", "play"
API = os.environ.get("OPENLEAGUE_API", f"https://api.github.com/repos/{REPO}/commits/{BRANCH}")
RAW = os.environ.get("OPENLEAGUE_RAW", f"https://raw.githubusercontent.com/{REPO}/")
ME = Path(__file__).resolve()
HOME = ME.parent / "openleague-game"
EVERY = float(os.environ.get("OPENLEAGUE_EVERY", 300))
SAFE = re.compile(r"[A-Za-z0-9_-][A-Za-z0-9._-]*(/[A-Za-z0-9_-][A-Za-z0-9._-]*)*")
BUILD = re.compile(r"[0-9a-f]{12}")


def get(url, limit=40_000_000, **headers):
    req = urllib.request.Request(url, headers={"User-Agent": "OpenLeague-launcher", **headers})
    with urllib.request.urlopen(req, timeout=20) as r:
        data = r.read(limit + 1)
    if len(data) > limit:
        raise ValueError("a file is bigger than expected")
    return data


def sha(data):
    return hashlib.sha256(data).hexdigest()


class Game:
    """The versions on this computer. Each has its own folder, so a half-finished download can't break the one you play."""

    def __init__(self):
        self.lock, self.build, self.fresh = threading.Lock(), None, True
        try:
            build = (HOME / "current.txt").read_text().strip()
            if BUILD.fullmatch(build) and (HOME / build / "index.html").is_file():
                self.build = build
        except OSError:
            pass

    @property
    def folder(self):
        return HOME / (self.build or "none")

    def update(self, say=print):
        """Returns True if there is a new version now."""
        with self.lock:
            try:  # one exact commit, so every file belongs to the same version
                ref = get(API, 1000, Accept="application/vnd.github.sha").decode().strip()
                if not re.fullmatch(r"[0-9a-f]{40}", ref):
                    raise ValueError("unexpected answer from GitHub")
            except urllib.error.HTTPError:  # GitHub's hourly limit: the branch itself is a few minutes behind at worst
                ref = BRANCH
            info = json.loads(get(f"{RAW}{ref}/version.json", 1_000_000))
            build, files = info["build"], info["files"]
            if not BUILD.fullmatch(build) or "index.html" not in files or len(files) > 2000 or not all(SAFE.fullmatch(p) and re.fullmatch(r"[0-9a-f]{64}", h) for p, h in files.items()):
                raise ValueError("the list of files looks wrong")
            self.launcher(ref, info.get("launcher"), say)
            if build == self.build:
                return False
            say("Getting the game…" if self.build is None else f"New version: {str(info.get('note', ''))[:300] or build}")
            tmp = HOME / "download"
            shutil.rmtree(tmp, ignore_errors=True)
            got = 0
            for path, want in files.items():
                old = self.folder / path
                data = old.read_bytes() if old.is_file() else b""
                if sha(data) != want:
                    data = get(f"{RAW}{ref}/{path}")
                    got += len(data)
                    if sha(data) != want:
                        raise ValueError(f"{path} didn't arrive in one piece")
                (tmp / path).parent.mkdir(parents=True, exist_ok=True)
                (tmp / path).write_bytes(data)
            (tmp / "version.json").write_text(json.dumps(info))
            shutil.rmtree(HOME / build, ignore_errors=True)
            tmp.rename(HOME / build)
            (HOME / "current.new").write_text(build)
            os.replace(HOME / "current.new", HOME / "current.txt")
            before, self.build, self.fresh = self.build, build, True
            for d in HOME.iterdir():  # keep the one before, in case a page still has it open
                if d.is_dir() and BUILD.fullmatch(d.name) and d.name not in (build, before):
                    shutil.rmtree(d, ignore_errors=True)
            say(f"Updated ({got / 1e6:.1f} MB).")
            return True

    @staticmethod
    def launcher(ref, want, say):
        """This file updates too. The new one is used from the next start."""
        if not want or (ME.parent / ".git").exists() or sha(ME.read_bytes()) == want:
            return
        data = get(f"{RAW}{ref}/play.py", 1_000_000)
        if sha(data) != want:
            return
        compile(data, "play.py", "exec")
        new = ME.with_name("play.py.new")
        new.write_bytes(data)
        os.replace(new, ME)
        say("The launcher was updated as well. That one starts next time.")


class Handler(http.server.SimpleHTTPRequestHandler):
    server_version = "OpenLeague"
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".wasm": "application/wasm", ".glb": "model/gltf-binary", ".json": "application/json"}

    def __init__(self, *a, game, **k):
        self.game, self.index = game, False
        super().__init__(*a, directory=str(game.folder), **k)

    def do_GET(self):
        self.index = self.path.split("?")[0] in ("/", "/index.html")
        super().do_GET()

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        if self.index and self.game.fresh:  # or the browser may mix in files it kept from an older version (saves are not cache)
            self.send_header("Clear-Site-Data", '"cache"')
            self.game.fresh = False
        super().end_headers()

    def log_message(self, *a):
        pass


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    def handle_error(self, *a):  # the browser hung up early, which is normal
        if not isinstance(sys.exc_info()[1], ConnectionError):
            super().handle_error(*a)

    allow_reuse_address = os.name != "nt"  # on Windows that would let two programs share the port


def main():
    ap = argparse.ArgumentParser(description="Update and play OpenLeague.")
    ap.add_argument("--port", type=int, default=8000)
    for f in ("--no-update", "--no-browser", "--check"):
        ap.add_argument(f, action="store_true")
    o = ap.parse_args()
    HOME.mkdir(exist_ok=True)
    game, url = Game(), f"http://localhost:{o.port}/"

    def update(quiet=False):
        try:
            if not game.update() and not quiet:
                print("You have the newest version.")
            return True
        except Exception as e:  # never let an update problem stop you from playing
            if not quiet:
                print(f"Couldn't check for updates ({e}).")
            return False

    server = None
    if not o.check:
        try:
            server = Server(("127.0.0.1", o.port), functools.partial(Handler, game=game))
        except OSError:
            try:
                with urllib.request.urlopen(url, timeout=3) as r:
                    ours = "OpenLeague" in r.headers.get("Server", "")
            except Exception:
                ours = False
            if ours:
                print("OpenLeague is already running. Opening it.")
                webbrowser.open(url)
                return 0
            print(f"Another program is using port {o.port}. If that's the old 'python3 -m http.server' window, close it and start this again.")
            return 1
    ok = True if o.no_update else update()
    if o.check:
        return 0 if ok else 1
    if game.build is None:
        print("There's no game here yet, and it couldn't be downloaded. Check your internet connection and try again.")
        return 1
    threading.Thread(target=server.serve_forever, daemon=True).start()
    print(f"Playing at {url}\nKeep this window open while you play. Ctrl+C stops it.")
    if not o.no_browser:
        webbrowser.open(url)
    try:
        while True:
            time.sleep(EVERY)
            if not o.no_update:
                update(quiet=True)
    except KeyboardInterrupt:
        print("\nBye!")
    return 0


if __name__ == "__main__":
    code = main()
    if code and os.name == "nt" and len(sys.argv) == 1:
        input("Press Enter to close.")
    sys.exit(code)
