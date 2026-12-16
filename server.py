"""Authenticated local HTTP API, portable map validation, and Git snapshots."""
import base64
import binascii
from contextlib import contextmanager
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import math
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import threading
import uuid
from urllib.parse import urlsplit

DATA = Path(os.environ.get("MINDMAP_DATA", "/data"))
STATIC = Path(__file__).resolve().parent / "static"
LIMIT = 48 * 1024 * 1024
USER = os.environ["MINDMAP_USER"]
PASSWORD = base64.b64decode(os.environ.pop("MINDMAP_PASSWORD_B64"), validate=True).decode()
if not USER or ":" in USER or not PASSWORD:
    raise SystemExit("Set a valid username and password")
AUTH = "Basic " + base64.b64encode(f"{USER}:{PASSWORD}".encode()).decode()
REMOTE = os.getenv("MINDMAP_GIT_REMOTE", "")
GIT_LOCK = threading.Lock()
HEX = re.compile(r"#[0-9a-fA-F]{6}")
IDENTIFIER = re.compile(r"[a-zA-Z0-9_-]{1,80}")
IMAGE = re.compile(r"data:image/(?:png|jpeg|gif|webp);base64,([a-zA-Z0-9+/]+={0,2})")

DEMO = {
    "title": "Plan a weekend", "version": 1,
    "nodes": [
        {"id": key, "x": x, "y": y, "text": label, "fill": fill,
         "color": "#172033", "shape": shape}
        for key, x, y, label, fill, shape in [
            ("root", 0, 0, "Plan a weekend", "#ded8ff", "round"),
            ("a", -290, -105, "Get outside", "#ccf4e6", "round"),
            ("b", 290, -105, "Make something", "#ffe3bd", "round"),
            ("c", 290, 105, "Recharge", "#ffdcdf", "ellipse"),
            ("d", -290, 105, "Catch up with friends", "#d7e8ff", "box"),
            ("e", -560, -170, "Explore a new trail", "#effaf6", "box"),
            ("f", 560, -170, "Try a new recipe", "#fff4e6", "box"),
        ]
    ],
    "edges": [
        {"source": a, "target": b, "label": ""}
        for a, b in [("root", "a"), ("root", "b"), ("root", "c"),
                     ("root", "d"), ("a", "e"), ("b", "f")]
    ],
}


@contextmanager
def database():
    connection = sqlite3.connect(DATA / "maps.sqlite3", timeout=15)
    try:
        with connection:
            yield connection
    finally:
        connection.close()


def portable(value):
    """Normalize untrusted JSON before rendering, storing or committing it."""
    def string(item, key, limit, default=None):
        val = item.get(key, default)
        if not isinstance(val, str) or len(val) > limit:
            raise ValueError(f"Invalid {key}")
        return val

    def identifier(item, key):
        val = string(item, key, 80)
        if not IDENTIFIER.fullmatch(val):
            raise ValueError(f"Invalid {key}")
        return val

    if not isinstance(value, dict) or value.get("version") != 1:
        raise ValueError("Expected a version 1 mind map")
    title = string(value, "title", 160).strip() or "Untitled map"
    nodes, edges = value.get("nodes"), value.get("edges")
    if not isinstance(nodes, list) or not isinstance(edges, list) or len(nodes) > 20000 or len(edges) > 60000:
        raise ValueError("Map exceeds the supported node or connection limit")
    clean_nodes, clean_edges, ids, links = [], [], set(), set()
    for node in nodes:
        if not isinstance(node, dict):
            raise ValueError("Invalid node")
        key = identifier(node, "id")
        if key in ids:
            raise ValueError("Duplicate node ID")
        ids.add(key)
        result = {"id": key, "text": string(node, "text", 10000, "")}
        for axis in ("x", "y"):
            coord = node.get(axis)
            if type(coord) not in (int, float) or not -1000000 <= coord <= 1000000 or not math.isfinite(coord):
                raise ValueError("Invalid node coordinates")
            result[axis] = coord
        shape = string(node, "shape", 12, "round")
        if shape not in ("box", "round", "ellipse", "diamond", "note"):
            raise ValueError("Invalid shape")
        result["shape"] = shape
        for field, default in (("fill", "#ded8ff"), ("color", "#172033")):
            color = string(node, field, 7, default)
            if not HEX.fullmatch(color):
                raise ValueError(f"Invalid {field}")
            result[field] = color
        attachment = string(node, "image", 11 * 1024 * 1024, "")
        if attachment:
            match = IMAGE.fullmatch(attachment)
            if not match or len(base64.b64decode(match[1], validate=True)) > 8 * 1024 * 1024:
                raise ValueError("Invalid image attachment")
            result["image"] = attachment
        if node.get("collapsed") is True:
            result["collapsed"] = True
        clean_nodes.append(result)
    for edge in edges:
        if not isinstance(edge, dict):
            raise ValueError("Invalid connection")
        source, target = identifier(edge, "source"), identifier(edge, "target")
        if source not in ids or target not in ids or source == target or (source, target) in links:
            raise ValueError("Invalid or duplicate connection")
        links.add((source, target))
        clean_edges.append({"source": source, "target": target, "label": string(edge, "label", 160, "")})
    return {"version": 1, "title": title, "nodes": clean_nodes, "edges": clean_edges}


def git(*args):
    """Use fixed arguments and a bounded lifetime for all Git processes."""
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0", GIT_CONFIG_NOSYSTEM="1",
               GIT_CONFIG_GLOBAL="/dev/null", GIT_SSH_COMMAND=(
                   "ssh -F /dev/null -o BatchMode=yes -o IdentitiesOnly=yes "
                   "-o StrictHostKeyChecking=yes -o UserKnownHostsFile=/run/mindmap/known_hosts "
                   "-i /run/mindmap/key"))
    result = subprocess.run(
        ["git", "-c", "core.hooksPath=/dev/null", "-c", "protocol.allow=never",
         "-c", "protocol.ssh.allow=always", "-C", str(DATA / "history"), *args],
        capture_output=True, text=True, timeout=30, env=env,
    )
    if result.returncode:
        raise ValueError("Git command failed. Check remote access and repository history." if args[0] == "push"
                         else "Git history is unavailable for this action.")
    return result.stdout


def snapshot_path(key):
    return f"maps/{key}.json"


def git_action(action, key, value, bundle):
    with GIT_LOCK:
        path = snapshot_path(key)
        if action == "history":
            rows = git("log", "--format=%H%x09%cI%x09%s", "-50", "--", path).splitlines()
            return {"commits": [dict(zip(("id", "date", "message"), row.split("\t", 2))) for row in rows]}
        if action == "snapshot":
            message = value.get("message", "")
            if not isinstance(message, str) or len(message) > 160 or not message.strip() or "\n" in message:
                raise ValueError("Enter a one-line version message")
            dest = DATA / "history" / path
            dest.write_text(json.dumps(bundle, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            git("add", "--", path)
            if git("diff", "--cached", "--name-only", "--", path):
                git("-c", "user.name=Mind Map", "-c", "user.email=mindmap@localhost",
                    "commit", "-m", message, "--", path)
                return {"message": "Version saved"}
            return {"message": "This version is already saved"}
        if action == "restore":
            revision = value.get("commit")
            if not isinstance(revision, str) or not re.fullmatch(r"[0-9a-f]{40}", revision):
                raise ValueError("Invalid commit")
            return portable(json.loads(git("show", f"{revision}:{path}")))
        if action == "push" and REMOTE:
            git("push", "--", REMOTE, "HEAD:refs/heads/mindmap")
            return {"message": "Versions pushed to mindmap branch"}
        raise ValueError("Git action is unavailable")


class Handler(BaseHTTPRequestHandler):
    # Require authentication for assets and data. Same-origin JSON requests protect writes.
    def log_message(self, *_args):
        pass

    def reply(self, code, payload, content_type="application/json; charset=utf-8"):
        if not isinstance(payload, bytes):
            payload = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(code)
        if code == 401:
            self.send_header("WWW-Authenticate", 'Basic realm="Mindmap", charset="UTF-8"')
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(payload)

    def dispatch(self):
        if not hmac.compare_digest(self.headers.get("Authorization", "").encode(), AUTH.encode()):
            self.reply(401, {"error": "Sign in to Mindmap"})
            return
        try:
            self.route()
        except (ValueError, TypeError, RecursionError, binascii.Error) as error:
            self.reply(400, {"error": str(error)[:240]})
        except subprocess.TimeoutExpired:
            self.reply(504, {"error": "Git operation timed out"})
        except (OSError, sqlite3.Error):
            self.reply(500, {"error": "Storage operation failed"})

    do_GET = do_POST = do_PUT = do_DELETE = dispatch

    def body(self):
        if self.headers.get_content_type() != "application/json":
            raise ValueError("Expected application/json")
        origin = self.headers.get("Origin")
        if origin and urlsplit(origin).netloc != self.headers.get("Host"):
            raise ValueError("Cross-origin requests are disabled")
        length = int(self.headers.get("Content-Length", "0"))
        if not 0 < length <= LIMIT:
            raise ValueError("Request must be between 1 byte and 48 MiB")
        result = json.loads(self.rfile.read(length))
        if type(result) is not dict:
            raise ValueError("Expected a JSON object")
        return result

    def route(self):
        path = urlsplit(self.path).path
        method = self.command
        assets = {"/": ("index.html", "text/html"), "/app.js": ("app.js", "text/javascript"),
                  "/style.css": ("style.css", "text/css")}
        if method == "GET" and path in assets:
            file, mime = assets[path]
            self.reply(200, (STATIC / file).read_bytes(), mime + "; charset=utf-8")
            return
        if path == "/api/maps":
            with database() as db:
                if method == "GET":
                    rows = db.execute("SELECT id, title FROM maps ORDER BY updated DESC, id").fetchall()
                    self.reply(200, {"maps": [{"id": i, "title": t} for i, t in rows], "remote": bool(REMOTE)})
                    return
                if method == "POST":
                    doc = portable(self.body())
                    key = uuid.uuid4().hex
                    db.execute("INSERT INTO maps VALUES (?, ?, ?, 1, unixepoch())",
                               (key, doc["title"], json.dumps(doc, ensure_ascii=False)))
            if method == "POST":
                self.reply(201, {"id": key, "revision": 1, "map": doc})
                return
        match = re.fullmatch(r"/api/maps/([a-f0-9]{32})(?:/(history|snapshot|restore|push))?", path)
        if not match:
            self.reply(404, {"error": "Page unavailable"})
            return
        key, action = match.groups()
        with database() as db:
            row = db.execute("SELECT document, revision FROM maps WHERE id=?", (key,)).fetchone()
        if row is None:
            self.reply(404, {"error": "Map unavailable"})
            return
        doc, revision = json.loads(row[0]), row[1]
        if action == "history" and method == "GET":
            self.reply(200, git_action(action, key, {}, doc))
        elif action in ("snapshot", "restore", "push") and method == "POST":
            self.reply(200, git_action(action, key, self.body(), doc))
        elif not action and method == "GET":
            self.reply(200, {"id": key, "map": doc, "revision": revision})
        elif not action and method in ("PUT", "DELETE"):
            body = self.body()
            expected = body.get("revision")
            if type(expected) is not int:
                raise ValueError("Expected a numeric revision")
            with database() as db:
                if method == "PUT":
                    doc = portable(body.get("map"))
                    cursor = db.execute("UPDATE maps SET title=?, document=?, revision=revision+1, "
                                        "updated=unixepoch() WHERE id=? AND revision=?",
                                        (doc["title"], json.dumps(doc, ensure_ascii=False), key, expected))
                else:
                    cursor = db.execute("DELETE FROM maps WHERE id=? AND revision=?", (key, expected))
            if cursor.rowcount:
                self.reply(200, {"revision": expected + 1})
            else:
                self.reply(409, {"error": "Another tab changed this map. Export your edits before reopening it."})
        else:
            self.reply(405, {"error": "Method unavailable"})


def main():
    """Initialize storage once, including a starter map on the first launch."""
    DATA.mkdir(parents=True, exist_ok=True)
    with database() as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("CREATE TABLE IF NOT EXISTS maps "
                   "(id TEXT PRIMARY KEY, title TEXT, document TEXT, revision INTEGER, updated INTEGER)")
        db.execute("CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY)")
        if db.execute("INSERT OR IGNORE INTO settings VALUES ('initialized')").rowcount:
            db.execute("INSERT INTO maps VALUES (?, ?, ?, 1, unixepoch())",
                       (uuid.uuid4().hex, DEMO["title"], json.dumps(DEMO)))
    history = DATA / "history"
    (history / "maps").mkdir(parents=True, exist_ok=True)
    if not (history / ".git").exists():
        git("init", "-b", "mindmap")
        git("-c", "user.name=Mind Map", "-c", "user.email=mindmap@localhost",
            "commit", "--allow-empty", "-m", "Initialize mind map history")
    if REMOTE:
        parsed = urlsplit(REMOTE)
        if parsed.scheme != "ssh" or not parsed.hostname or not parsed.path.strip("/") or parsed.password or parsed.query or parsed.fragment:
            raise SystemExit("MINDMAP_GIT_REMOTE must be an ssh:// repository URL")
        key = base64.b64decode(os.environ.pop("MINDMAP_GIT_SSH_KEY_B64"), validate=True)
        known_hosts = os.environ["MINDMAP_GIT_KNOWN_HOSTS"]
        if not key or not known_hosts:
            raise SystemExit("Configure the Git SSH key and verified host key")
        private = Path("/run/mindmap/key")
        private.touch(mode=0o600, exist_ok=True)
        private.write_bytes(key)
        Path("/run/mindmap/known_hosts").write_text(known_hosts + "\n")
    ThreadingHTTPServer(("0.0.0.0", int(os.getenv("MINDMAP_HTTP_PORT", "8080"))), Handler).serve_forever()


if __name__ == "__main__":
    main()
