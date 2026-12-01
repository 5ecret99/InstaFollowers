#!/usr/bin/env python3
"""See who doesn't follow you back on Instagram, using only your data export.

No login and no Instagram API: point it at the ZIP Instagram emails you,
an extracted folder, or the followers/following files themselves.

    python3 InstaStats.py                       # looks in the current folder
    python3 InstaStats.py instagram-export.zip
    python3 InstaStats.py followers_1.json following.json --csv unfollowers.csv
    python3 InstaStats.py export.zip --show fans
"""

import argparse
import csv
import html
import json
import re
import sys
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import unquote, urlparse

KINDS = {
    "followers": re.compile(r"^followers(_\d+)?\.(json|html)$"),
    "following": re.compile(r"^following\.(json|html)$"),
    "pending": re.compile(r"^pending_follow_requests\.(json|html)$"),
}


def classify(name):
    base = name.replace("\\", "/").rsplit("/", 1)[-1].lower()
    for kind, pattern in KINDS.items():
        if pattern.match(base):
            return kind
    return None


def username_from_href(href):
    if not href:
        return None
    parts = [p for p in urlparse(href).path.split("/") if p]
    if parts and parts[0] == "_u":
        parts = parts[1:]
    return unquote(parts[0]) if parts else None


def make_account(username, timestamp=None):
    username = (username or "").strip().lstrip("@")
    if not username:
        return None
    return {
        "username": username,
        "href": f"https://www.instagram.com/{username}/",
        "timestamp": timestamp if isinstance(timestamp, (int, float)) and timestamp > 0 else None,
    }


def parse_json(text):
    data = json.loads(text)
    if isinstance(data, dict):
        lists = [v for k, v in data.items() if k.startswith("relationships_") and isinstance(v, list)]
        lists = lists or [v for v in data.values() if isinstance(v, list)]
        data = lists[0] if lists else []
    accounts = []
    for entry in data:
        items = entry.get("string_list_data") or [{}]
        for item in items:
            name = item.get("value") or entry.get("title") or username_from_href(item.get("href"))
            account = make_account(name, item.get("timestamp"))
            if account:
                accounts.append(account)
    return accounts


ANCHOR = re.compile(r'<a\b[^>]*href="(https?://(?:www\.)?instagram\.com/[^"]+)"[^>]*>(.*?)</a>', re.I | re.S)


def parse_html(text):
    accounts = []
    for href, label in ANCHOR.findall(text):
        name = username_from_href(html.unescape(href)) or re.sub(r"<[^>]*>", "", label).strip()
        account = make_account(name)
        if account:
            accounts.append(account)
    return accounts


def parse_file(name, text):
    return parse_html(text) if name.lower().endswith((".html", ".htm")) else parse_json(text)


def load_export(paths):
    lists = {kind: [] for kind in KINDS}
    found = set()

    def add(name, text):
        kind = classify(name)
        if kind:
            lists[kind].extend(parse_file(name, text))
            found.add(kind)

    for path in paths:
        path = Path(path)
        if path.is_dir():
            for file in sorted(path.rglob("*")):
                if file.is_file() and file.suffix.lower() == ".zip":
                    paths.append(file)
                elif file.is_file() and classify(file.name):
                    add(file.name, file.read_text(encoding="utf-8"))
        elif zipfile.is_zipfile(path):
            with zipfile.ZipFile(path) as zf:
                for info in zf.infolist():
                    if classify(info.filename):
                        add(info.filename, zf.read(info).decode("utf-8"))
        elif path.is_file():
            add(path.name, path.read_text(encoding="utf-8"))
        else:
            raise FileNotFoundError(f"{path} does not exist")

    for kind, accounts in lists.items():
        unique = {}
        for a in accounts:
            unique.setdefault(a["username"].lower(), a)
        lists[kind] = list(unique.values())
    return lists, found


def analyze(followers, following):
    follower_set = {a["username"].lower() for a in followers}
    following_set = {a["username"].lower() for a in following}
    return {
        "unfollowers": [a for a in following if a["username"].lower() not in follower_set],
        "fans": [a for a in followers if a["username"].lower() not in following_set],
        "mutuals": [a for a in following if a["username"].lower() in follower_set],
    }


def fmt_date(ts):
    return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%d") if ts else ""


def main(argv=None):
    parser = argparse.ArgumentParser(description="See who doesn't follow you back on Instagram, offline.")
    parser.add_argument("paths", nargs="*", default=["."],
                        help="Instagram export ZIP, extracted folder, or followers/following files (default: current folder)")
    parser.add_argument("--show", choices=["unfollowers", "fans", "mutuals"], default="unfollowers",
                        help="which list to print (default: unfollowers)")
    parser.add_argument("--sort", choices=["recent", "oldest", "az"], default="az", help="sort order (default: az)")
    parser.add_argument("--csv", metavar="FILE", help="also write the list to a CSV file")
    parser.add_argument("--no-links", action="store_true", help="print usernames only")
    args = parser.parse_args(argv)

    try:
        lists, found = load_export(list(args.paths))
    except (OSError, ValueError, zipfile.BadZipFile) as err:
        print(f"Error: {err}", file=sys.stderr)
        return 1

    missing = [k for k in ("followers", "following") if k not in found]
    if missing:
        print(f"Error: could not find your {' and '.join(missing)} list. "
              "Pass the export ZIP, or followers_1.json and following.json.", file=sys.stderr)
        return 1

    groups = analyze(lists["followers"], lists["following"])
    accounts = groups[args.show]
    if args.sort == "az":
        accounts.sort(key=lambda a: a["username"].lower())
    else:
        accounts.sort(key=lambda a: a["timestamp"] or 0, reverse=args.sort == "recent")

    print(f"Followers:          {len(lists['followers'])}")
    print(f"Following:          {len(lists['following'])}")
    print(f"Not following back: {len(groups['unfollowers'])}")
    print(f"Fans:               {len(groups['fans'])}")
    print(f"Mutuals:            {len(groups['mutuals'])}")
    if lists["pending"]:
        print(f"Requests pending:   {len(lists['pending'])}")
    print()
    title = {"unfollowers": "Not following you back", "fans": "Fans (you don't follow back)", "mutuals": "Mutuals"}
    print(f"{title[args.show]}:")
    for a in accounts:
        print(a["username"] if args.no_links else f"{a['username']:<32} {a['href']}")

    if args.csv:
        with open(args.csv, "w", newline="", encoding="utf-8") as f:
            writer = csv.writer(f)
            writer.writerow(["username", "profile_url", "date"])
            for a in accounts:
                writer.writerow([a["username"], a["href"], fmt_date(a["timestamp"])])
        print(f"\nSaved {len(accounts)} rows to {args.csv}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
