# abs-stats (ezekielrubio fork)

Independent fork of krzysztof-cloud/abs-stats. Code changes are written with Claude and reviewed by the repository owner.

## Working rules

- Never push to `main`. Work on a branch and open a pull request. The owner merging it is the approval step; `main` is protected by a ruleset.
- One concern per pull request. Explain in the description what changed, why, how it was tested, and anything that must be done when deploying.
- Before opening a PR: run abs-stats against `dev/fake_abs.py` (and `--xss` for any change to `static/`) and run `dev/check_ui.py`. See `dev/README.md`.
- The app must stay read-only against Audiobookshelf: GET requests only. Any new ABS call needs a note in the PR.
- History must never be deleted. `sessions`, `progress` and `users` rows are only added or updated; only `library_items`, `libraries` and `chapters` mirror the current library.
- Schema changes go through `MIGRATIONS` in `app.py` (additive columns only) so existing databases upgrade in place.
- Progress rows keep last-known book details (`title`, `author`, `narrator`, `series`, `duration`), filled by `remember_progress_details()` from `library_items` (or sessions) and never overwritten with blanks: the progress write is an upsert that leaves them alone. Queries show `COALESCE(i.title, p.title)`. `prefetch_covers()` caches covers for every book with progress. `dev/test_removal.sh` guards this; keep it passing.
- All text from Audiobookshelf is untrusted (book metadata comes from torrents and online lookups). In `static/app.js`, pass every value through `esc()` before it goes into HTML.
- Pages run under a strict Content-Security-Policy (`SECURITY_HEADERS` in `app.py`): no inline `<script>` or `on*=` handlers, and nothing loaded from other hosts. Bundle assets in `static/` (served flat, by file name).
- POST endpoints must keep the same-origin checks (`same_origin_write`), and the frontend must send `Content-Type: application/json`.
- Pin every GitHub Action to a full commit SHA with the version in a comment. No new third-party actions without saying so in the PR.

## Release flow

1. PR merged to `main` → the workflow builds, smoke-tests and scans the image, then publishes `ghcr.io/ezekielrubio/abs-stats:<commit sha>` and `:latest`. The run summary shows the digest.
2. Deployments pin the image by digest. Updating means changing that digest, recreating the container and verifying it.
3. Rollback: put the previous digest back.

## Upstream

Upstream is krzysztof-cloud/abs-stats. Check it monthly; review any new commits for security before merging them in.
