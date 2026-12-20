# abs-stats

> **This is an independent fork** of [krzysztof-cloud/abs-stats](https://github.com/krzysztof-cloud/abs-stats). Images are published to `ghcr.io/ezekielrubio/abs-stats`; each build is smoke-tested and scanned for known vulnerabilities before it's published. GitHub also rebuilds and rescans the image automatically every week, so a newly found vulnerability fails a build and sends an email; a server pinned to a digest only changes when you deploy a new one. See `CLAUDE.md` for how changes are made and `dev/` for local testing tools.

A Tautulli-style stats dashboard for [Audiobookshelf](https://www.audiobookshelf.org/). It syncs listening data from your Audiobookshelf server into a local SQLite database and serves its own web UI.

## Features

- **Activity:** Tautulli-style cards for everyone who listened since the last sync: what they're listening to, the current chapter and time left in it, where in the book they started, how long they've listened, client, device, stream type and IP address. Refreshes on its own after each sync
- **Home:** listening totals, most listened and most popular titles, top authors, listeners, clients and genres, recent activity, recently added and finished books
- **History:** searchable, filterable session log with start and end position, the chapter each session ended in (and time left in it), and calculated playback speed
- **Graphs:** listening by hour, day or month (stacked by user), day of week, hour of day, client, device, genre and play method
- **Users and titles:** per-user and per-book pages with progress, totals and history
- **Libraries:** item counts, runtime, size and listening per library
- **Backups:** daily consistent copies of the database (time and number kept are set on the Backups page), a Back up now button, and downloads. See [Backups](#backups)
- **Themes:** several light and dark themes, plus holiday themes that can switch on automatically
- **Notifications (optional):** Discord or ntfy messages when someone finishes a book or new items are added

History is stored locally, so it survives Audiobookshelf cleanups and migrations.

## Requirements

- Audiobookshelf 2.x
- Docker (Docker Compose, Portainer, Synology Container Manager, etc.)

## Setup

1. **Create a service account** in Audiobookshelf: Settings > Users > add a user named `abs-stats` with type **Admin** (needed to read every user's sessions). Don't listen to anything with it.
2. **Get its API token** from that user's page (or log in as it and check its Account page). Newer Audiobookshelf versions have an API Keys page under Settings instead.
3. **Configure:**
   ```sh
   git clone <this repo> abs-stats && cd abs-stats
   cp .env.example .env                              # then fill in ABS_URL and ABS_TOKEN
   cp docker-compose.example.yml docker-compose.yml  # then set user and TZ
   mkdir data                                        # must be writable by the user in the compose file
   ```
4. **Start:** `docker compose up -d --build`

   Or skip building: a prebuilt image (amd64 and arm64) is published to `ghcr.io/ezekielrubio/abs-stats` on every push to `main`, tagged `latest` and with the commit SHA. Replace the `build:` section with `image: ghcr.io/ezekielrubio/abs-stats@sha256:<digest>` (the digest is in each build's run summary). Pinning by digest means an update only happens when you change it.
5. **Open** `http://<host>:8484`. The first sync runs on startup and imports existing history.

## Configuration

| Variable | Default | Description |
|---|---|---|
| `ABS_URL` | required | Audiobookshelf URL reachable from the container |
| `ABS_TOKEN` | required | API token of the admin service account |
| `POLL_INTERVAL` | `300` | Default seconds between syncs of sessions, progress and activity. Can be changed in the web UI (1 minute to 1 hour), which takes priority. Failed syncs retry after 60 seconds |
| `ITEMS_INTERVAL` | `1800` | Seconds between full library scans (new items, metadata) |
| `ACTIVE_WINDOW` | `300` | Seconds since last activity before a reader drops off the Activity panel. Stretches to the sync interval when syncs are slower |
| `STATS_USERNAME` | `abs-stats` | Service account name, excluded from user stats |
| `TZ` | `America/New_York` | Timezone for daily and hourly grouping |
| `WEB_PORT` | `8484` | Port the web UI listens on |
| `ALLOWED_HOSTS` | empty | Comma-separated hostnames or IPs the web UI answers to, without ports (e.g. `100.64.0.1,stats.example.ts.net`). `localhost` is always allowed. Requests for any other hostname get 403, which blocks DNS-rebinding attacks from web pages. Empty accepts any hostname and logs a warning |
| `DB_PATH` | `/data/abs-stats.db` | Database location inside the container |
| `DISCORD_WEBHOOK_URL` | empty | Optional Discord notifications |
| `NTFY_URL` | empty | Optional ntfy topic URL |

## Security

- The web UI has **no login**. Keep it on your LAN or put it behind a reverse proxy with authentication.
- Set `ALLOWED_HOSTS` to the address you open the dashboard at, so web pages on other sites can't read it through your browser.
- State-changing requests (Sync now, sync interval, Back up now, backup settings) are accepted only from the app's own pages: JSON body, same origin.
- Pages are served with a strict Content-Security-Policy, and fonts are bundled, so the browser loads nothing from other sites.
- The container runs as an unprivileged user (uid 1000) by default.
- The API token gives admin access to Audiobookshelf. It lives only in `.env`, which is git-ignored. Never commit it.

## Notes

- **Playback speed** is calculated as book time covered divided by real listening time. Sessions where the listener skipped or rewound show `n/a`.
- **Activity** shows anyone Audiobookshelf heard from in the last `ACTIVE_WINDOW` seconds (default 5 minutes, plus a minute for sync lag). Cards drop off on their own once someone stops. Open sessions that are still being updated are marked "Listening now". It is not a live position tracker.
- **Chapters** are fetched once per listened book (up to 40 books per sync, so the first backfill is spread out) and refreshed when the book's metadata changes.
- Covers are fetched from Audiobookshelf and cached in `data/covers`.

## Backups

abs-stats keeps history that Audiobookshelf may no longer have, so back it up. The Backups page makes a copy of the database every day (02:30 server time by default) with SQLite's online backup API, checks it with `PRAGMA integrity_check`, and keeps the newest 7 (configurable). Copies are written to `data/backups/` and are safe to make while a sync is running.

If you back up the `data` folder with a file-level tool (restic, rsync, a NAS snapshot), restore from a file in `data/backups/` rather than from the live `abs-stats.db`, which can be caught mid-write.

To restore: stop the container, replace `data/abs-stats.db` with the backup copy, delete `data/abs-stats.db-wal` and `data/abs-stats.db-shm` if present, and start it again. There's deliberately no restore button: the web UI has no login.

## License

MIT. Bundles [Chart.js](https://www.chartjs.org/) (MIT).

## Changelog

- **1.3:** Sync interval picker (1 minute to 1 hour), current chapter in Activity, chapter ended in (and time left) in History, progress % next to the bar on title pages
- **1.2.1:** Activity only shows readers active in the last 5 minutes and clears itself; abandoned open sessions no longer stick
- **1.2:** Activity panel with connection details, 5-minute syncs (library scans stay at 30 minutes), page refreshes itself after each sync
- **1.1:** 24 and 48 hour ranges, hourly graphs, start/end position and speed in History, circular logo, themes and holiday themes
- **1.0:** First release
