# InstaFollowers

Find out who doesn't follow you back on Instagram **without giving anything your password**.
Everything runs from the data export Instagram gives you, so there is no login, no API, and no risk of your account getting flagged.

There are two ways to use it:

- **Web app** (easiest): open the page, drop your export ZIP, done. Runs 100% in your browser, so your data never leaves your device.
- **Command line**: `python3 InstaStats.py instagram-export.zip`

## 1. Get your Instagram export

1. Go to [Accounts Center → Download your information](https://accountscenter.instagram.com/info_and_permissions/dyi/).
2. **Download or transfer information** → pick your Instagram account → **Some of your information**.
3. Tick only **Followers and following** (under *Connections*).
4. **Download to device**, date range **All time**, format **JSON** (HTML also works), media quality **Low**.
5. Instagram emails you when it's ready, usually within minutes. Download the ZIP. No need to unzip it.

## 2a. Web app

Open the hosted page (see *Hosting* below) or run it locally:

```bash
python3 -m http.server 8000 -d web
# then open http://localhost:8000
```

Drop the ZIP onto the page (or pick `followers_1.json` + `following.json`). You get:

| Tab | Meaning |
| --- | --- |
| **Not following back** | You follow them, they don't follow you |
| **Fans** | They follow you, you don't follow them |
| **Mutuals** | You follow each other |
| **Requests sent** | Pending follow requests to private accounts (if in your export) |
| **Unfollowed you** | Who left since your last saved snapshot |

Other features: search, sort by date followed or name, a ★ whitelist for accounts you're happy to follow anyway (celebrities, brands), "reviewed" marks when you open a profile, copy usernames, and CSV export. Whitelist, reviewed marks and snapshots are stored only in your browser's local storage.

The ZIP is read in place with the browser's built-in decompression, so even a large export (with photos) only reads the few files it needs.

## 2b. Command line

Requires Python 3.8+, no extra packages.

```bash
python3 InstaStats.py                                 # looks in the current folder
python3 InstaStats.py instagram-export.zip            # the ZIP as-is
python3 InstaStats.py followers_1.json following.json # or individual files
python3 InstaStats.py export.zip --show fans          # unfollowers | fans | mutuals
python3 InstaStats.py export.zip --sort recent --csv unfollowers.csv
```

## Hosting (GitHub Pages)

The workflow in `.github/workflows/pages.yml` runs the tests and publishes the `web/` folder.
To turn it on: repository **Settings → Pages → Source: GitHub Actions**, then push to `main` (or run the workflow manually).
The site will be at `https://<your-username>.github.io/InstaFollowers/`.

The web app is plain HTML/CSS/JS with no build step and no dependencies, so it can be hosted anywhere static.

## Supported export formats

- JSON and HTML exports
- The ZIP itself, an extracted folder, or individual files
- Both the older layout and the 2024+ layout (where usernames moved into `title`)
- Multiple follower files (`followers_1.json`, `followers_2.json`, …) for large accounts

## Tests

```bash
node --test tests/*.test.mjs
python3 -m unittest discover -s tests
```

## Disclaimer

Not affiliated with Instagram or Meta. Provided as-is; I can't assume liability for any damages from its use.
