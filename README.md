<!--
evomedia.net Snippets — https://github.com/evomedia-net/evo.snippets
Created by Kelly Michels · kelly@evomedia.net
Licensed under the MIT License. See LICENSE.
-->

# evomedia.net Snippets

Small, self-contained tools that solve one problem well and run anywhere. Each
snippet is a folder you can copy into a project, or run in place against any
codebase — no install step, no framework, no shared runtime between them.

## Layout

Snippets are grouped by what they do, then by the language each implementation
is written in:

```
<what-it-does>/<language>/
```

A snippet that exists in more than one language keeps its implementations side
by side under the one folder, so you find the tool first and pick a runtime
second. The language folder is about the runtime you need installed, not the
snippet's reach — the Python scanner below reads TypeScript, PHP, Go, and Java
codebases just fine, and the JavaScript one needs only a browser you already
have.

## Snippets

### find-oversized-input-limits

Finds every declared user-input character limit above a threshold, across every
common fullstack — HTML, React, Angular, Django, Pydantic, Zod, Laravel, Rails,
Go, Spring, .NET, SQL.

| Language | Folder | What you need installed |
| --- | --- | --- |
| Python | [`find-oversized-input-limits/python/`](find-oversized-input-limits/python/) | Python 3.9+ on PATH. The launchers pick the first available `python`, `python3`, or `py`. |
| TypeScript | [`find-oversized-input-limits/typescript/`](find-oversized-input-limits/typescript/) | Node 22.6+. Node runs TypeScript directly from 23.6 on; 22.6–23.5 gets `--experimental-strip-types` added by the launchers. No build step, no `package.json` — the `.ts` file is the program. |

The two are twins: same flags, same exit codes, byte-identical output. Pick by
what your machine already has.

Every flag, with a command you can paste:
[`find-oversized-input-limits/COMMAND.md`](find-oversized-input-limits/COMMAND.md).

### confetti-burst

A confetti burst that falls like paper rather than sparks — air drag,
tumble-driven flutter, and a numpad grid of firing positions.

**Try it!** [evomedia.net/evo-confetti.html](https://www.evomedia.net/evo-confetti.html)
— the live playground, nothing to download.

| Language | Folder | What you need installed |
| --- | --- | --- |
| JavaScript | [`confetti-burst/javascript/`](confetti-burst/javascript/) | A browser. Nothing to install and nothing to serve: open the snippet's `evo.confetti.html` and it runs. |

Every option, with a call you can paste:
[`confetti-burst/COMMAND.md`](confetti-burst/COMMAND.md).

### wcag-sweep

Crawls a site and runs axe-core's WCAG 2.2 Level A and AA rules on every page,
in the Chrome or Edge already on your machine. A sitemap, a crawl or a list in;
a console summary, a JSON file and a self-contained HTML report out; exit 1 when
anything fails, so it gates a build. Signs in when the pages are behind a login:
you sign in once in a browser window, and the sweep runs with that session. The
whole-site sweep every online checker charges for, free and local.

| Language | Folder | What you need installed |
| --- | --- | --- |
| JavaScript | [`wcag-sweep/javascript/`](wcag-sweep/javascript/) | Node 22+ and Chrome, Edge or Chromium. axe-core 4.11.4 is vendored beside the script, pinned by checksum, under its own MPL-2.0 licence; nothing to download. |

Every flag, with a command you can paste:
[`wcag-sweep/COMMAND.md`](wcag-sweep/COMMAND.md).

### moderate-image

Refuses an uploaded image that shows nudity, swimwear or underwear, rude
gestures, hate symbols, violence or disturbing scenes, using Amazon Rekognition
DetectModerationLabels. Written for profile pictures in a workplace app. The
AWS request is signed in the script, so there is no SDK to install; an app that
already has boto3 can use just the block-list logic.

| Language | Folder | What you need installed |
| --- | --- | --- |
| Python | [`moderate-image/python/`](moderate-image/python/) | Python 3.9+ and an AWS key allowed `rekognition:DetectModerationLabels`. Unlike the other snippets, this one calls out: each image is sent to AWS once. |

Every option, with a command you can paste:
[`moderate-image/COMMAND.md`](moderate-image/COMMAND.md).

## Twins

Where the same snippet exists in two languages, the two are kept **behaviorally
identical**, not merely similar: same rules, same flags, same exit codes, and
byte-identical output verified by diffing both across every mode. Pick by what
your machine already has installed, not by what the snippet can do.

That guarantee is load-bearing enough to shape the code — the TypeScript twin
sorts with a codepoint comparator rather than `localeCompare` specifically so
its ordering matches Python's `sorted()`.

## Conventions

Every snippet in this repo follows the same shape, so knowing one means knowing
all of them:

- **A folder per snippet**, named for what it does.
- **`README.md` plus a plain-text `README.txt` twin**, kept in sync.
- **`COMMAND.md` at the snippet root** — every option the snippet takes, what it
  does, and a sample of its use, with a `COMMAND.txt` twin.
- **`run.ps1` and `run.sh` launchers** that pass every argument straight through,
  so the same command line works on Windows and Linux.
- **Standard library only.** No dependencies to install, no lockfile to drift. The
  one exception is vendored, not fetched: wcag-sweep carries axe-core beside the
  script, pinned by version and checksum, with its own licence in the folder.
  moderate-image signs its AWS request itself rather than depend on boto3.
- **Exit code 0 when clean, 1 when the tool found something**, so any snippet can
  be dropped into CI as a gate without a wrapper.
- **`-help` works**, alongside `--help`, `--h`, `-h`, and `-?`.

## License

Authored by Kelly Michels. Copyright Evomedia.net LLC, licensed MIT — see
[LICENSE](LICENSE). Use them, fork them, ship them in your own work.

## Checks

There is one, and it runs with nothing installed:

```
python check_no_local_paths.py
```

CI also runs the twin check (`python check_md_twins.py --check`) and the
offline tests of moderate-image (`python -m unittest test_moderate_image.py`
in its folder).

CI runs it on every push to `main` and every pull request
([`.github/workflows/checks.yml`](.github/workflows/checks.yml)), and it is a
required check on `main` - a pull request with a red run cannot merge.

It refuses any tracked file that contains a path from a developer's own
machine — a drive-letter path, a WSL mount, a Windows profile directory. Usage examples use
`C:\path\to\project` or `/path/to/project` instead — an example that only
works on the author's disk is an example that works nowhere.

## Contact

Kelly Michels · [kelly@evomedia.net](mailto:kelly@evomedia.net) ·
[evomedia.net](https://evomedia.net)

Issues and pull requests are welcome. If a snippet misses a pattern in a stack
you use, that is worth reporting — coverage breadth is the whole point.
