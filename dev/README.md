# Development tools

Nothing here is part of the image. These let you run and check abs-stats without a real Audiobookshelf server.

## Fake Audiobookshelf

`fake_abs.py` serves the read-only endpoints abs-stats uses, with about five months of invented listening for two users (`reader1` and `reader2`). It includes:

- one book in progress per user, and one "playing now" session
- two books that were listened to and then removed from the library (sessions only)
- one book that was only marked finished, with no sessions (listened elsewhere, e.g. Audible)

```sh
python3 dev/fake_abs.py                 # http://127.0.0.1:9999
python3 dev/fake_abs.py --xss           # inject HTML/JS payloads into every text field
```

Standard library only. CI uses it for the smoke test.

## Run abs-stats against it

```sh
mkdir -p /tmp/abs-dev
ABS_URL=http://127.0.0.1:9999 ABS_TOKEN=x TZ=UTC DB_PATH=/tmp/abs-dev/abs-stats.db python3 app.py
# open http://127.0.0.1:8484
```

## UI check

`check_ui.py` loads every page in headless Chromium, saves screenshots, and fails if a page logs a console error or if an injected payload ran. Run it against `fake_abs.py --xss` after any change to `static/`.

```sh
pip install playwright && playwright install chromium
python3 dev/check_ui.py --out /tmp/abs-shots [--phone]
```
