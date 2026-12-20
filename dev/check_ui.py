#!/usr/bin/env python3
"""Load every abs-stats page in a headless browser: screenshots, console errors and an XSS check.

Run abs-stats against dev/fake_abs.py first (use --xss there to test escaping), then:

    pip install playwright && playwright install chromium
    python3 dev/check_ui.py --url http://127.0.0.1:8484 --out /tmp/abs-shots

Exits non-zero if any page logs a console error or if an injected payload executed.
Requests to outside hosts (e.g. web fonts) are blocked, so pages are checked as they render offline.
"""
import argparse
import pathlib
import sys
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

PAGES = [("home", "#/"), ("history", "#/history"), ("graphs", "#/graphs"), ("users", "#/users"),
         ("user-reader2", "#/user/u_reader2"), ("user-reader1", "#/user/u_reader1"), ("book-removed", "#/item/li_rm1"),
         ("book-marked-finished", "#/item/li_000"),
         ("books", "#/books"), ("books-user-finished", "#/books?user=u_reader1&status=fin&sort=finished"),
         ("books-none-anyone", "#/books?status=none_all"), ("books-date-30", "#/books?date=30"), ("books-this-year", "#/books?date=this_year"), ("books-last-year", "#/books?date=last_year"),
         ("books-date-custom", "#/books?date=custom&from=2026-01-01&to=2026-12-31"), ("libraries", "#/libraries"), ("backups", "#/backups"), ("library", "#/library/lib_audio")]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://127.0.0.1:8484")
    ap.add_argument("--out", default="/tmp/abs-shots")
    ap.add_argument("--phone", action="store_true", help="also take phone-width screenshots")
    args = ap.parse_args()
    out = pathlib.Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    host = urlparse(args.url).netloc
    failed = False

    with sync_playwright() as p:
        browser = p.chromium.launch()
        views = [("desktop", {"viewport": {"width": 1400, "height": 900}})]
        if args.phone:
            views.append(("phone", {"viewport": {"width": 400, "height": 860}, "device_scale_factor": 2,
                                    "is_mobile": True, "has_touch": True}))
        for label, opts in views:
            ctx = browser.new_context(color_scheme="dark", **opts)
            page = ctx.new_page()
            page.route("**/*", lambda r: r.continue_() if urlparse(r.request.url).netloc == host else r.abort())
            errors, bad_responses = [], []
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("response", lambda r: bad_responses.append((r.status, urlparse(r.url).path)) if r.status >= 400 else None)
            page.goto(args.url + "/#/")
            page.wait_for_timeout(1000)
            page.select_option("#home-range", "0")  # all time (shared by Home, History and Graphs)
            page.wait_for_timeout(1000)
            for name, frag in PAGES:
                errors.clear()
                bad_responses.clear()
                page.goto(f"{args.url}/{frag}")
                page.wait_for_timeout(1500)
                fired = page.evaluate("window.__xss || 0")
                page.screenshot(path=str(out / f"{label}-{name}.png"), full_page=True)
                # Blocked outside requests show up as console errors; they aren't app errors.
                real = [e for e in errors if "net::ERR_FAILED" not in e and "ERR_BLOCKED" not in e]
                # A missing cover is normal (book removed from ABS before its cover was cached); the page hides it.
                if bad_responses and all(s == 404 and p.startswith("/cover/") for s, p in bad_responses):
                    real = [e for e in real if "status of 404" not in e]
                real += [f"HTTP {s} {p}" for s, p in bad_responses if not (s == 404 and p.startswith("/cover/"))]
                status = "ok" if not fired and not real else "FAIL"
                failed |= status == "FAIL"
                print(f"{status:4} {label:7} {name:22} xss_fired={fired} console_errors={real[:3]}")
            ctx.close()
        browser.close()
    print(f"screenshots in {out}")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
