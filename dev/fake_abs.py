#!/usr/bin/env python3
"""Fake Audiobookshelf API with made-up listening data, for developing and testing abs-stats.

Serves the read-only endpoints abs-stats calls, with ~5 months of invented listening
for two users, one book in progress each, one "playing now" session, two books that
were listened to and then removed from the library, and one book only marked finished.

    python3 dev/fake_abs.py                # http://127.0.0.1:9999
    python3 dev/fake_abs.py --xss          # also inject HTML/JS payloads into metadata
    python3 dev/fake_abs.py --remove li_000,li_003   # simulate deleting books from the library

Then run abs-stats against it:

    ABS_URL=http://127.0.0.1:9999 ABS_TOKEN=x DB_PATH=/tmp/abs-dev/abs-stats.db python3 app.py

Standard library only, so it runs in CI and on a bare machine. Covers are plain
coloured PNGs generated in pure Python.
"""
import argparse
import json
import random
import struct
import sys
import zlib
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

XSS = "<img src=x onerror=window.__xss=(window.__xss||0)+1>"
LIB = "lib_audio"

BOOKS = [
    ("Wool", "Hugh Howey", "Tim Gerard Reynolds", "Science Fiction", 18.5),
    ("Shift", "Hugh Howey", "Tim Gerard Reynolds", "Science Fiction", 17.0),
    ("Dust", "Hugh Howey", "Tim Gerard Reynolds", "Science Fiction", 16.2),
    ("Project Hail Mary", "Andy Weir", "Ray Porter", "Science Fiction", 16.1),
    ("The Martian", "Andy Weir", "R.C. Bray", "Science Fiction", 10.9),
    ("Threshold", "Jordan L. Hawk", "Kevin Fleming", "Fantasy", 8.4),
    ("Widdershins", "Jordan L. Hawk", "Kevin Fleming", "Fantasy", 8.9),
    ("Stormhaven", "Jordan L. Hawk", "Kevin Fleming", "Fantasy", 9.1),
    ("Dune", "Frank Herbert", "Simon Vance", "Science Fiction", 21.0),
    ("Educated", "Tara Westover", "Julia Whelan", "Memoir", 12.2),
    ("Atomic Habits", "James Clear", "James Clear", "Self-Help", 5.6),
    ("The Hobbit", "J.R.R. Tolkien", "Andy Serkis", "Fantasy", 10.4),
    ("Red Rising", "Pierce Brown", "Tim Gerard Reynolds", "Science Fiction", 16.2),
    ("Golden Son", "Pierce Brown", "Tim Gerard Reynolds", "Science Fiction", 18.6),
    ("Sapiens", "Yuval Noah Harari", "Derek Perkins", "History", 15.3),
    ("The Name of the Wind", "Patrick Rothfuss", "Nick Podehl", "Fantasy", 27.9),
    ("Mistborn", "Brandon Sanderson", "Michael Kramer", "Fantasy", 24.7),
    ("Recursion", "Blake Crouch", "Jon Lindstrom", "Thriller", 10.9),
    ("Dark Matter", "Blake Crouch", "Jon Lindstrom", "Thriller", 10.1),
    ("Born a Crime", "Trevor Noah", "Trevor Noah", "Memoir", 8.7),
]
# Listened to, then removed from ABS: sessions exist, library item doesn't.
REMOVED = [("Mickey7", "Edward Ashton", "Matt Paul", "Science Fiction", 9.6),
           ("The Long Way to a Small, Angry Planet", "Becky Chambers", "Patricia Rodriguez", "Science Fiction", 14.4)]

PALETTE = [(46, 64, 87), (122, 60, 48), (52, 92, 70), (88, 60, 110), (140, 104, 40), (40, 96, 112), (110, 48, 70)]


def build(xss, remove=()):
    random.seed(7)
    now = datetime.now(timezone.utc)
    ms = lambda d: int(d.timestamp() * 1000)
    tag = (lambda s: s + XSS) if xss else (lambda s: s)

    books = BOOKS + ([("Injected " + XSS + "\"'", "Author " + XSS, "Narrator " + XSS, "Genre " + XSS, 6.0)] if xss else [])
    items = [{"id": f"li_{i:03d}", "title": t, "author": a, "narrator": n, "genre": g, "duration": h * 3600,
              "addedAt": ms(now - timedelta(days=200 - i * 6)), "size": int(h * 3600 * 8000)}
             for i, (t, a, n, g, h) in enumerate(books)]
    removed = [{"id": f"li_rm{i}", "title": t, "author": a, "narrator": n, "genre": g, "duration": h * 3600}
               for i, (t, a, n, g, h) in enumerate(REMOVED)]
    by_id = {it["id"]: it for it in items + removed}

    users = {
        "u_reader1": {"username": "reader1", "type": "root", "ip": "100.70.1.10",
                 "queue": ["li_rm0", "li_001", "li_003", "li_009", "li_012", "li_013", "li_002", "li_008", "li_014"]},
        "u_reader2": {"username": tag("reader2"), "type": "user", "ip": "100.70.1.22",
                   "queue": (["li_020"] if xss else []) + ["li_rm1", "li_005", "li_006", "li_007", "li_004",
                                                          "li_017", "li_018", "li_010", "li_016", "li_015", "li_019", "li_011"]},
        "u_stats": {"username": "abs-stats", "type": "admin", "ip": None, "queue": []},
    }

    sessions, progress = [], {uid: [] for uid in users}
    for uid, u in users.items():
        if not u["queue"]:
            continue
        queue = list(u["queue"])
        book, pos, started = queue.pop(0), 0.0, {}
        day = now - timedelta(days=150)
        while day < now - timedelta(hours=3):
            if random.random() < 0.78:
                for _ in range(random.choice([1, 1, 2])):
                    start = day.replace(hour=random.choice([7, 8, 12, 17, 18, 21, 22]), minute=random.randint(0, 59),
                                        second=0, microsecond=0)
                    if start > now - timedelta(hours=3):
                        break
                    it = by_id[book]
                    cap = it["duration"] * (1 if queue else 0.62)  # the last book in each queue stays in progress
                    if pos >= cap:
                        break
                    mins = random.randint(20, 95)
                    end = min(cap, pos + mins * 60 * 1.2)
                    started.setdefault(book, start)
                    sessions.append({
                        "id": f"ps_{len(sessions):05d}", "userId": uid, "user": {"username": u["username"]},
                        "libraryId": LIB, "libraryItemId": book, "mediaType": "book",
                        "displayTitle": it["title"], "displayAuthor": it["author"],
                        "mediaMetadata": {"title": it["title"], "narrators": [it["narrator"]], "genres": [it["genre"]]},
                        "duration": it["duration"], "timeListening": mins * 60, "startTime": pos, "currentTime": end,
                        "playMethod": 0, "mediaPlayer": "AVPlayer",
                        "deviceInfo": {"clientName": tag("AudioBooth"), "clientVersion": "1.9.2",
                                       "model": tag("iPhone 14 Pro Max"), "osName": "iOS", "osVersion": "18.2",
                                       "ipAddress": u["ip"], "manufacturer": "Apple"},
                        "date": start.strftime("%Y-%m-%d"), "dayOfWeek": start.strftime("%A"),
                        "startedAt": ms(start), "updatedAt": ms(start + timedelta(minutes=mins)),
                        "serverVersion": "2.35.0"})
                    pos = end
                    if pos >= it["duration"] - 1:
                        if not book.startswith("li_rm"):
                            progress[uid].append({"libraryItemId": book, "episodeId": None, "progress": 1,
                                                  "isFinished": True, "startedAt": ms(started[book]),
                                                  "finishedAt": sessions[-1]["updatedAt"],
                                                  "lastUpdate": sessions[-1]["updatedAt"]})
                        book, pos = queue.pop(0), 0.0
            day += timedelta(days=1)
        it = by_id[book]
        if sessions and not book.startswith("li_rm"):
            progress[uid].append({"libraryItemId": book, "episodeId": None, "progress": round(pos / it["duration"], 3),
                                  "isFinished": False, "startedAt": ms(started.get(book, now)), "finishedAt": None,
                                  "lastUpdate": sessions[-1]["updatedAt"]})
        u["current"] = (book, pos)

    # Removed from "Continue Listening" just now: ABS bumps lastUpdate without any listening.
    for pr in progress["u_reader1"]:
        if not pr["isFinished"]:
            pr.update(lastUpdate=ms(now), hideFromContinueListening=True)

    # Marked finished in ABS without listening there (e.g. listened on Audible): progress, no sessions.
    progress["u_reader1"].append({"libraryItemId": "li_000", "episodeId": None, "progress": 1, "isFinished": True,
                             "startedAt": ms(now - timedelta(days=180)), "finishedAt": ms(now - timedelta(days=180)),
                             "lastUpdate": ms(now - timedelta(days=180))})
    # Marked finished 10 days ago without listening in ABS (counts toward listening time), and one
    # marked finished with no finish date (skipped).
    progress["u_reader2"].append({"libraryItemId": "li_008", "episodeId": None, "progress": 1, "isFinished": True,
                             "startedAt": ms(now - timedelta(days=10)), "finishedAt": ms(now - timedelta(days=10)),
                             "lastUpdate": ms(now - timedelta(days=10))})
    progress["u_reader2"].append({"libraryItemId": "li_001", "episodeId": None, "progress": 1, "isFinished": True,
                             "startedAt": None, "finishedAt": None, "lastUpdate": ms(now - timedelta(days=5))})

    sessions.sort(key=lambda s: s["updatedAt"], reverse=True)
    cbook, cpos = users["u_reader2"]["current"]
    cit = by_id[cbook]
    open_sessions = [{**next(s for s in sessions if s["userId"] == "u_reader2"), "id": "ps_open1",
                      "libraryItemId": cbook, "displayTitle": cit["title"], "displayAuthor": cit["author"],
                      "duration": cit["duration"], "startTime": cpos, "currentTime": cpos + 900, "timeListening": 900,
                      "startedAt": ms(now - timedelta(minutes=15)), "updatedAt": ms(now),
                      "date": now.strftime("%Y-%m-%d"), "dayOfWeek": now.strftime("%A")}]
    # Simulate deleting books from ABS: they leave the library (and covers 404), progress and sessions stay.
    items = [it for it in items if it["id"] not in set(remove)]
    return {"items": items, "by_id": by_id, "users": users, "sessions": sessions, "progress": progress,
            "open": open_sessions, "now": now, "library_name": tag("Audiobooks"), "chapter_title": tag("Chapter")}


def chapters(it, title):
    n = max(8, int(it["duration"] / 3600 * 2.2))
    step = it["duration"] / n
    return [{"id": k, "start": k * step, "end": (k + 1) * step, "title": f"{title} {k + 1}"} for k in range(n)]


def png(rgb, size=200):
    row = b"\x00" + bytes(rgb) * size
    raw = zlib.compress(row * size)
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", raw) + chunk(b"IEND", b""))


def make_handler(d):
    def item_json(it):
        ch = chapters(it, d["chapter_title"])
        return {"id": it["id"], "libraryId": LIB, "mediaType": "book", "addedAt": it["addedAt"],
                "updatedAt": it["addedAt"], "size": it["size"],
                "media": {"duration": it["duration"], "numChapters": len(ch), "size": it["size"], "chapters": ch,
                          "metadata": {"title": it["title"], "authorName": it["author"], "narratorName": it["narrator"],
                                       "genres": [it["genre"]], "seriesName": None, "publishedYear": "2015"}}}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def reply(self, data, code=200, ctype="application/json"):
            body = data if isinstance(data, bytes) else json.dumps(data).encode()
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.headers.get("Authorization", "")[:7] != "Bearer ":
                return self.reply({"error": "unauthorized"}, 401)
            u = urlparse(self.path)
            q = {k: v[0] for k, v in parse_qs(u.query).items()}
            p = [x for x in u.path.split("/") if x]
            if p == ["api", "libraries"]:
                return self.reply({"libraries": [{"id": LIB, "name": d["library_name"], "mediaType": "book"}]})
            if len(p) == 4 and p[:2] == ["api", "libraries"] and p[3] == "items":
                page, per = int(q.get("page", 0)), int(q.get("limit", 500))
                return self.reply({"results": [item_json(i) for i in d["items"][page * per:(page + 1) * per]],
                                   "total": len(d["items"])})
            if p == ["api", "users"]:
                return self.reply({"users": [{"id": k, "username": v["username"]} for k, v in d["users"].items()]})
            if len(p) == 3 and p[:2] == ["api", "users"] and p[2] in d["users"]:
                v = d["users"][p[2]]
                return self.reply({"id": p[2], "username": v["username"], "type": v["type"], "isActive": True,
                                   "createdAt": int((d["now"] - timedelta(days=300)).timestamp() * 1000),
                                   "lastSeen": int(d["now"].timestamp() * 1000), "mediaProgress": d["progress"][p[2]]})
            if p == ["api", "sessions", "open"]:
                return self.reply({"sessions": d["open"]})
            if p == ["api", "sessions"]:
                page, per = int(q.get("page", 0)), int(q.get("itemsPerPage", 100))
                s = d["sessions"]
                return self.reply({"sessions": s[page * per:(page + 1) * per], "numPages": (len(s) + per - 1) // per,
                                   "total": len(s)})
            if len(p) == 4 and p[:2] == ["api", "items"] and p[3] == "cover":
                it = next((x for x in d["items"] if x["id"] == p[2]), None)  # removed books have no cover
                if not it:
                    return self.reply({"error": "not found"}, 404)
                return self.reply(png(PALETTE[sum(map(ord, it["author"])) % len(PALETTE)]), ctype="image/png")
            if len(p) == 3 and p[:2] == ["api", "items"]:
                it = next((x for x in d["items"] if x["id"] == p[2]), None)
                return self.reply(item_json(it)) if it else self.reply({"error": "not found"}, 404)
            self.reply({"error": "not found"}, 404)

    return Handler


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--port", type=int, default=9999)
    ap.add_argument("--xss", action="store_true", help="inject HTML/JS payloads into every text field")
    ap.add_argument("--remove", default="", help="comma-separated item ids to leave out of the library")
    args = ap.parse_args()
    d = build(args.xss, [x for x in args.remove.split(",") if x])
    print(f"fake ABS on http://127.0.0.1:{args.port}: {len(d['items'])} items, {len(d['sessions'])} sessions"
          + (" (XSS payloads on)" if args.xss else ""), file=sys.stderr, flush=True)
    ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(d)).serve_forever()


if __name__ == "__main__":
    main()
