<!--
evomedia.net Snippets — https://github.com/evomedia-net/evo.snippets
Created by Kelly Michels · kelly@evomedia.net
Licensed under the MIT License. See LICENSE.
-->

# wcag-sweep (JavaScript)

Crawls a site and runs **axe-core's WCAG 2.2 Level A and AA rules on every
page**, in the Chrome or Edge already on your machine. One file, nothing to
install, no account, no page limit but the one you set.

Written because a whole-site accessibility sweep is the thing every online
checker charges for. The free ones check one page at a time; this one takes a
sitemap, a crawl or a list, audits each page at the widths you name, and hands
you a report you can read, send, or fail a build on.

[**INSTALL.md**](INSTALL.md) is a step-by-step setup guide that assumes no prior
experience: check your Node version, run one command, open the report.
Everything below is the reference.

## Run it

```bash
./run.sh https://example.com --crawl --report report.html
```

```powershell
.\run.ps1 https://example.com --crawl --report report.html
```

That follows every same-origin link from the home page, two levels deep, up to
25 pages, audits each at 1280px, prints a summary, and writes a self-contained
HTML report. Exit code 1 if anything failed a rule, 0 if clean, 2 if it could
not run.

Or call it directly, if Node 22+ is on your PATH:

```bash
node wcag-sweep.mjs --sitemap https://example.com/sitemap.xml --width 1280,375 --reflow
```

## What you get

- **On the console**, one line per page per width while it runs, then a summary:
  how many elements fail, grouped by rule, with how many pages each rule touches.
- **`--report file.html`**: a single HTML file with no scripts and no external
  resources. A summary, a table of rules, a table of pages, and for every rule
  the pages, the elements (as CSS selectors) and axe-core's own fix text. It is
  readable with a screen reader, in dark mode, and on a phone, which is the least
  an accessibility report can do: at 320px the page never scrolls sideways (only
  long URLs and selectors wrap, and a table that needs more room scrolls inside
  its own box, from the keyboard too), and focus shows in the report's own colours.
- **`--json file.json`**: everything, for your own tooling.
- **The line in the page's source** for every failing element: the line its tag
  starts on in the HTML the server sends, as `line` in the JSON and beside the
  selector in the report. The page is asked for once more, from inside the
  browser, with the page's own cookies and under `--public-only` through its
  filter. An element a script added, or one inside a frame or a shadow root, is
  not in that HTML, and has no line rather than a neighbour's.

## What it checks

The WCAG 2.0, 2.1 and 2.2 Level A and AA rules in axe-core, and nothing else:
no "best practice" rules, no experimental ones. A clean run means the automated
half of the standard is clean. It does not mean the site conforms: keyboard
order, meaningful names, captions and the sense of the text still need a
person. The report says so on its first screen.

`--reflow` adds two checks that axe does not make. At 320px, the narrowest width
WCAG 1.4.10 asks a page to work at, it measures sideways overflow of the whole
page, and it applies WCAG 1.4.12's text-spacing overrides and reports any box
that clips more of its text than it did before.

`--html data-a11y=on` sets an attribute on `<html>` before the rules run. If a
site has an accessibility mode keyed on such an attribute, that is how you audit
the mode as well as the default look.

## Where the pages come from

| Source | Flag | Notes |
| --- | --- | --- |
| Addresses you give | `<url> ...` | As many as you like. |
| A sitemap | `--sitemap <url>` | Reads every `<loc>`; follows a sitemap index. |
| A list | `--urls <file>` | One per line, `#` comments. |
| A crawl | `--crawl` | Follows same-origin links from each page audited, breadth first, until `--max-pages` (25; `0` for no cap) or `--depth` (2). |

They combine; duplicates are dropped, `/`, `/index.html` and `/#top` count once,
and anything whose extension says it is not a page (PDF, image, script, feed) is
skipped and listed. `--exclude <regex>` leaves out discovered pages by address.
`--list` prints the pages a run would audit and stops, which turns a crawl into
a `--urls` file you can keep.

## Signing in

`--login <url>` opens a visible browser at the site's sign-in page. You sign in
there, any way the site asks, and press Enter in the terminal. The sweep then
runs headless with that session: the site's cookies and local storage, put
into each browser before its first page. The tool never sees a password.
`--session <file>` keeps the session for later runs without a window, until
the site ends it, and anyone holding that file is signed in as you, so keep it
like a password. `--header` sends a header (a staging site's basic auth, say)
to the site's own origin only. While signed in, log-out links are not
followed, and if the site ends the session partway through, the report says
where. [`../COMMAND.md`](../COMMAND.md#signing-in) has the commands and the limits.

## For a scanner that takes addresses from strangers

`--public-only` resolves every hostname, before the first request and again
after any redirect, and refuses anything on a private, loopback, link-local,
carrier-grade NAT, multicast or reserved address (IPv4 carried inside IPv6
included), or named `localhost`, `*.localhost` or `*.local`, or with no dot in
its name at all: `db` and `intranet` are names on the network running the
scan, whatever they resolve to. Off by default,
because the commonest use of this tool is a dev server on `localhost`. On for
anything that lets other people choose the target.

Checking the page's address is only half of it: the page then loads what it
likes, and an image, script, frame, `fetch` or WebSocket pointed at
`192.168.1.1` is a request from inside whatever network runs the scan. So under
`--public-only` the browser reaches the network only through a small proxy on
loopback that the sweep starts and stops. The proxy resolves each host itself,
refuses the same addresses, and connects to the address it checked, so a DNS
answer cannot change between the check and the connection. Nothing bypasses
it, loopback included, and WebRTC is held to proxied traffic. The report counts
what was refused without naming it, because a public report listing the
internal names a page probed for would tell its author which ones exist.

Sitemaps are held to the same rule. Under `--public-only` the sitemap, every
child a sitemap index names and every redirect on the way is checked first,
and fetched at the address that was checked.

## The browser and axe-core

It finds Chrome, Edge or Chromium on Windows, macOS and Linux; `--chrome <path>`
or the `WCAG_SWEEP_CHROME` variable overrides. One headless instance serves the
whole sweep, with a throwaway profile that is deleted when the run ends: its
viewport is set to each width before a page is opened at it, so three widths
do not mean three browsers. `--restart-every <n>` starts a new one every n
pages, which gives a long crawl back the memory a browser has gathered.

A browser can stop answering: its tab crashes or is killed for memory, a
page's script never yields, the process dies. That is one page's failure and
not the sweep's. The page is recorded as failed at that width, the browser is
replaced, and the next page is audited as usual. A page has `--timeout` to
load, and the checks on it have three times that, because running the rules
on a large page is real work and not a tab that has stopped answering.
A page the browser dies under is tried once more in the new browser first,
because the page before it may have been the cause.

axe-core is vendored in `vendor/axe-core/` rather than fetched: version 4.11.4,
unmodified, with its MPL-2.0 licence beside it and its SHA-256 pinned in the
script. A copy that does not match the checksum refuses to run, because an audit
with rules nobody reviewed is not an audit. `--axe <path>` runs another copy and
the report records that it did. axe-core is © Deque Systems; this tool is not
affiliated with Deque.

## Every flag

[`../COMMAND.md`](../COMMAND.md) lists every option with a command you can
paste. `-help` prints the same from the tool.

## Tests

```bash
node --test
```

runs the tests beside the script: argument parsing, URL canonicalisation, the
public-address guard and its filter, the summary, the report, and what happens
when a browser stops answering. Most need no browser; the ones that drive a
real one skip themselves where no Chrome, Edge or Chromium is installed.
