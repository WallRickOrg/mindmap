"""Dependency-free terminal outline editor for the Mindmap HTTP API."""
import argparse
import base64
import curses
import getpass
import json
from pathlib import Path
import sys
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
import uuid

LIMIT = 48 * 1024 * 1024


class NoRedirect(HTTPRedirectHandler):
    """Keep credentials scoped to the server the user selected."""

    def redirect_request(self, *_args, **_kwargs):
        return None


class API:
    def __init__(self, url, user, password):
        self.url = url.rstrip("/") + "/api/maps"
        token = base64.b64encode(f"{user}:{password}".encode()).decode()
        self.headers = {"Authorization": "Basic " + token, "Content-Type": "application/json"}
        self.opener = build_opener(NoRedirect())

    def request(self, path="", method="GET", value=None):
        data = json.dumps(value, ensure_ascii=False).encode() if value is not None else None
        request = Request(self.url + path, data, self.headers, method=method)
        try:
            with self.opener.open(request, timeout=40) as response:
                return json.load(response)
        except HTTPError as error:
            with error:
                if error.headers.get_content_type() == "application/json":
                    raise ValueError(json.load(error).get("error", str(error))) from error
            raise ValueError(str(error)) from error


def topic(text, x=0, y=0):
    return {"id": uuid.uuid4().hex, "text": text, "x": x, "y": y,
            "shape": "round", "fill": "#ded8ff", "color": "#172033"}


def outline(doc):
    """List every topic once, retaining a readable hierarchy in linked graphs."""
    nodes = {node["id"]: node for node in doc["nodes"]}
    children = {key: [] for key in nodes}
    incoming = set()
    for edge in doc["edges"]:
        children[edge["source"]].append(edge["target"])
        incoming.add(edge["target"])
    result, visited = [], set()
    for seed in [key for key in nodes if key not in incoming] + list(nodes):
        stack = [(seed, 0)]
        while stack:
            key, depth = stack.pop()
            if key in visited:
                continue
            visited.add(key)
            result.append((nodes[key], depth))
            stack.extend((child, depth + 1) for child in reversed(children[key]))
    return result


class Editor:
    def __init__(self, screen, api):
        self.screen = screen
        self.api = api
        self.current = None
        self.maps = []
        self.cursor = 0
        self.dirty = False
        self.message = ""
        self.remote = False

    def refresh_maps(self):
        value = self.api.request()
        self.maps = value["maps"]
        self.remote = value["remote"]

    def line(self, row, value, attr=0):
        height, width = self.screen.getmaxyx()
        if 0 <= row < height and width > 2:
            # Keep imported control characters out of the curses display.
            safe = "".join(c if c.isprintable() else " " for c in str(value))
            try:
                self.screen.addnstr(row, 0, safe, width - 1, attr)
            except curses.error:
                pass

    def prompt(self, label, initial=""):
        """Read editable Unicode input with backspace and cancellation."""
        buffer = list(initial)
        while True:
            row, width = self.screen.getmaxyx()
            self.screen.move(row - 1, 0)
            self.screen.clrtoeol()
            room = max(1, width - len(label) - 3)
            self.line(row - 1, label + " " + "".join(buffer[-room:]), curses.A_REVERSE)
            key = self.screen.get_wch()
            if key in ("\n", "\r", curses.KEY_ENTER):
                return "".join(buffer)
            if key == "\x1b":
                return None
            if key in ("\b", "\x7f", curses.KEY_BACKSPACE):
                if buffer:
                    buffer.pop()
            elif key == "\x15":
                buffer.clear()
            elif isinstance(key, str) and key.isprintable() and len(buffer) < 10000:
                buffer.append(key)

    def save(self):
        if self.dirty:
            value = self.api.request("/" + self.current["id"], "PUT", {
                "map": self.current["map"], "revision": self.current["revision"]
            })
            self.current["revision"] = value["revision"]
            self.dirty = False
        self.message = "Saved"

    def leave(self):
        if not self.dirty:
            return True
        answer = self.prompt("Unsaved changes. s save, d discard, Esc cancel")
        if answer == "s":
            self.save()
            return True
        if answer == "d":
            self.dirty = False
            return True
        return False

    def display(self, rows):
        self.screen.erase()
        doc = self.current["map"] if self.current else None
        title = doc["title"] + (" *" if self.dirty else "") if doc else "Your maps"
        self.line(0, " Mindmap  /  " + title, curses.A_BOLD)
        height, _ = self.screen.getmaxyx()
        size = max(1, height - 6)
        start = max(0, self.cursor - size + 1)
        for index, line in enumerate(rows[start:start + size], start):
            self.line(2 + index - start, (" › " if index == self.cursor else "   ") + line,
                      curses.A_REVERSE if index == self.cursor else 0)
        if not rows:
            self.line(2, "No topics yet" if doc else "No maps yet")
        if doc:
            self.line(height - 4, "↑↓ Move   e Edit   a Topic   b Branch   d Delete topic   t Title")
            self.line(height - 3, "s Save   x Export   v Versions   Esc Maps   q Quit")
        else:
            self.line(height - 3, "↑↓ Move   Enter Open   n New   i Import JSON   q Quit")
        self.line(height - 2, self.message)
        self.screen.refresh()

    def browse(self, key):
        if key in ("\n", "\r", curses.KEY_ENTER) and self.maps:
            self.current = self.api.request("/" + self.maps[self.cursor]["id"])
        elif key == "n":
            title = self.prompt("Map title")
            if title:
                self.current = self.api.request("", "POST", {
                    "version": 1, "title": title, "nodes": [topic("Central topic")], "edges": []
                })
        elif key == "i":
            source = self.prompt("JSON file")
            if source:
                path = Path(source).expanduser()
                if path.stat().st_size > LIMIT:
                    raise ValueError("JSON files must be smaller than 48 MiB")
                self.current = self.api.request("", "POST", json.loads(path.read_text(encoding="utf-8")))
        if self.current:
            self.cursor = 0

    def versions(self):
        endpoint = "/" + self.current["id"]
        commits = self.api.request(endpoint + "/history")["commits"]
        rows = [f"{i + 1}. {item['date'][:10]}  {item['message']}" for i, item in enumerate(commits)]
        self.display(rows)
        help_text = "s Snapshot, number Restore" + (", p Push all versions" if self.remote else "")
        action = self.prompt(help_text)
        if action == "s":
            message = self.prompt("Version message")
            if message:
                self.save()
                self.message = self.api.request(endpoint + "/snapshot", "POST", {"message": message})["message"]
        elif action == "p" and self.remote and self.prompt("Push all saved versions? Type yes") == "yes":
            self.message = self.api.request(endpoint + "/push", "POST", {})["message"]
        elif action and action.isascii() and action.isdigit() and 1 <= int(action) <= len(commits):
            if self.prompt("Replace current map with this version? Type yes") == "yes":
                self.current["map"] = self.api.request(
                    endpoint + "/restore", "POST", {"commit": commits[int(action) - 1]["id"]}
                )
                self.dirty = True
                self.message = "Version loaded. Press s to save."

    def edit(self, key, items):
        doc = self.current["map"]
        node = items[self.cursor][0] if items else None
        if key == "s":
            self.save()
        elif key == "v":
            self.versions()
        elif key == "x":
            destination = self.prompt("Export JSON to", "mindmap.json")
            if destination:
                with Path(destination).expanduser().open("x", encoding="utf-8") as output:
                    json.dump(doc, output, ensure_ascii=False, indent=2)
                    output.write("\n")
                self.message = "Exported JSON"
        elif key == "\x1b" and self.leave():
            self.refresh_maps()
            self.current = None
            self.cursor = 0
        elif key == "t":
            title = self.prompt("Title", doc["title"])
            if title and title != doc["title"]:
                doc["title"] = title
                self.dirty = True
        elif key == "e" and node:
            value = self.prompt("Topic text (Ctrl+U clears)", node["text"])
            if value is not None and value != node["text"]:
                node["text"] = value
                self.dirty = True
        elif key in ("a", "b"):
            value = self.prompt("New topic")
            if value:
                if key == "b" and node:
                    siblings = sum(edge["source"] == node["id"] for edge in doc["edges"])
                    child = topic(value, min(node["x"] + 245, 1000000),
                                  min(node["y"] + 85 * siblings, 1000000))
                    doc["edges"].append({"source": node["id"], "target": child["id"], "label": ""})
                    node.pop("collapsed", None)
                else:
                    child = topic(value, 0, min(85 * len(doc["nodes"]), 1000000))
                doc["nodes"].append(child)
                self.dirty = True
        elif key == "d" and node and self.prompt("Delete selected topic? Type yes") == "yes":
            key = node["id"]
            doc["nodes"].remove(node)
            doc["edges"] = [edge for edge in doc["edges"] if key not in (edge["source"], edge["target"])]
            self.dirty = True

    def run(self):
        try:
            curses.curs_set(0)
        except curses.error:
            pass
        self.refresh_maps()
        while True:
            items = outline(self.current["map"]) if self.current else []
            rows = [
                "  " * min(depth, 20) + (node["text"] or "Image topic") for node, depth in items
            ] if self.current else [item["title"] for item in self.maps]
            self.cursor = max(0, min(self.cursor, len(rows) - 1))
            self.display(rows)
            key = self.screen.get_wch()
            try:
                if key in (curses.KEY_UP, curses.KEY_DOWN):
                    self.cursor += 1 if key == curses.KEY_DOWN else -1
                elif key == "q":
                    if self.leave():
                        return
                elif self.current:
                    self.edit(key, items)
                else:
                    self.browse(key)
            except (OSError, ValueError) as error:
                self.message = str(error)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url", help="Mindmap server URL")
    parser.add_argument("--user", default="mindmap", help="Mindmap username")
    args = parser.parse_args()
    url = urlsplit(args.url)
    if url.scheme not in ("http", "https") or not url.hostname or url.username or url.path.rstrip("/") or url.query or url.fragment:
        parser.error("Enter a server origin such as http://127.0.0.1:8093")
    password = getpass.getpass("Mindmap password: ")
    try:
        curses.wrapper(lambda screen: Editor(screen, API(args.url, args.user, password)).run())
    except (OSError, ValueError, curses.error) as error:
        sys.exit(str(error))


if __name__ == "__main__":
    main()
