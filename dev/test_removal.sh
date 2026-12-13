#!/bin/bash
# Checks that finished books stay readable after they're removed from Audiobookshelf.
#   1. sync abs-stats against the full fake library
#   2. restart the fake ABS with two books removed (li_000: only marked finished, no sessions;
#      li_003: listened to in ABS) and sync again
#   3. assert both still show their title, author and cached cover, and no history was lost
# Usage: dev/test_removal.sh [port]   (runs app.py from this checkout with a temporary database)
set -euo pipefail
cd "$(dirname "$0")/.."
PORT=${1:-8484}
WORK=$(mktemp -d)
FAKE_PID=""; APP_PID=""
cleanup() { kill $FAKE_PID $APP_PID 2>/dev/null || true; rm -rf "$WORK"; }
trap cleanup EXIT

start_fake() { python3 dev/fake_abs.py --port 9999 "$@" >/dev/null 2>&1 & FAKE_PID=$!; sleep 2; }
status() { curl -fsS "http://127.0.0.1:$PORT/api/status" 2>/dev/null | python3 -c "import json,sys;print(json.load(sys.stdin)['last_sync'] or 0)" 2>/dev/null || echo 0; }
sync_now() {
  local before; before=$(status)
  curl -fsS -o /dev/null -X POST -H 'Content-Type: application/json' --data '{}' "http://127.0.0.1:$PORT/api/sync"
  for _ in $(seq 1 60); do [ "$(status)" != "$before" ] && return 0; sleep 1; done
  echo "sync did not finish"; return 1
}

start_fake
ABS_URL=http://127.0.0.1:9999 ABS_TOKEN=t TZ=UTC ITEMS_INTERVAL=1 WEB_PORT=$PORT DB_PATH="$WORK/abs-stats.db" \
  python3 -u app.py > "$WORK/app.log" 2>&1 & APP_PID=$!
for _ in $(seq 1 60); do [ "$(status)" != "0" ] && break; sleep 1; done
sync_now
before=$(python3 -c "import sqlite3,sys;d=sqlite3.connect(sys.argv[1]);print(d.execute('select count(*) from sessions').fetchone()[0], d.execute('select count(*) from progress').fetchone()[0])" "$WORK/abs-stats.db")

kill $FAKE_PID; wait $FAKE_PID 2>/dev/null || true
start_fake --remove li_000,li_003
sync_now

python3 - "$PORT" "$WORK/abs-stats.db" "$before" <<'EOF'
import json, sqlite3, sys, urllib.request
port, db_path, before = sys.argv[1], sys.argv[2], sys.argv[3].split()
get = lambda p: urllib.request.urlopen(f"http://127.0.0.1:{port}{p}")
fails = []
for iid, title, author in (("li_000", "Wool", "Hugh Howey"), ("li_003", "Project Hail Mary", "Andy Weir")):
    it = json.load(get(f"/api/item/{iid}"))
    ok = it.get("title") == title and it.get("author") == author and it.get("removed") is True
    cover = get(f"/cover/{iid}")
    ok = ok and cover.status == 200 and len(cover.read()) > 0
    print(("ok  " if ok else "FAIL"), iid, it.get("title"), it.get("author"), "removed" if it.get("removed") else "")
    if not ok:
        fails.append(iid)
fin = {r["item_id"]: r["title"] for r in json.load(get("/api/user/u_reader1"))["finished"]}
if fin.get("li_000") != "Wool":
    fails.append("finished list"); print("FAIL finished list:", fin.get("li_000"))
else:
    print("ok   finished list shows Wool")
db = sqlite3.connect(db_path)
after = [str(db.execute("select count(*) from sessions").fetchone()[0]), str(db.execute("select count(*) from progress").fetchone()[0])]
print(("ok  " if after == before else "FAIL"), "history kept: sessions/progress before", before, "after", after)
if after != before:
    fails.append("counts")
sys.exit(1 if fails else 0)
EOF
