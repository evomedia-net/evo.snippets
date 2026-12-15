#!/usr/bin/env node
// evomedia.net Snippets — https://github.com/evomedia-net/evo.snippets
// Created by Kelly Michels · kelly@evomedia.net
// Licensed under the MIT License. See LICENSE.
//
// wcag-sweep — crawl a site and run axe-core's WCAG 2.2 A and AA rules on
// every page, in the Chrome or Edge already on the machine.
//
//   node wcag-sweep.mjs https://example.com --crawl
//   node wcag-sweep.mjs --sitemap https://example.com/sitemap.xml --width 1280,375
//   node wcag-sweep.mjs https://example.com/a https://example.com/b --report report.html
//   node wcag-sweep.mjs -help
//
// Nothing to install. Node 22 or newer (built-in fetch and WebSocket) and a
// Chromium-family browser. axe-core is vendored beside this file, pinned by
// version and checksum, under its own MPL-2.0 licence (see vendor/axe-core/).
//
// Exit codes: 0 clean, 1 violations found, 2 usage or environment error.

import { spawn } from 'node:child_process'
import { createServer, request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { createHash } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { connect, isIP } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, posix, resolve, win32 } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

export const VERSION = '1.4.0'
const HERE = dirname(fileURLToPath(import.meta.url))

// ── axe-core, vendored and pinned ───────────────────────────────────────────
// The checksum is the contract: a swapped file fails loudly rather than
// auditing with rules nobody reviewed. --axe <path> runs any other copy and
// says so in the report.
export const AXE_VERSION = '4.11.4'
export const AXE_SHA256 = 'fb83a4378d978ecb7d2dae48a3a3778a84c971ac692f3afd45d714fba89c0f0d'
const AXE_PATH = join(HERE, 'vendor', 'axe-core', 'axe.min.js')

// WCAG 2.2 A and AA, as axe-core tags: every A and AA rule from 2.0, 2.1 and
// 2.2. No best-practice or experimental rules - those are advice, not the
// standard, and mixing them in makes "clean" mean something other than WCAG.
export const DEFAULT_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

// ── arguments ───────────────────────────────────────────────────────────────
export const HELP = `wcag-sweep ${VERSION} — WCAG 2.2 A/AA sweep of a site with axe-core in headless Chrome.

Usage
  wcag-sweep <url> [<url> ...] [options]
  wcag-sweep --sitemap <url> [options]
  wcag-sweep --urls <file> [options]

Where the pages come from (combine freely; duplicates are dropped)
  <url> ...            Pages to audit, as given.
  --sitemap <url>      Every <loc> in a sitemap.xml (or sitemap index).
  --urls <file>        One URL per line; # starts a comment.
  --crawl              Follow same-origin links from each page audited, breadth
                       first, until --max-pages or --depth is reached.
  --max-pages <n>      Page cap for the whole run (default 25). 0 is no cap: the
                       whole site, as far as --depth reaches.
  --depth <n>          How many links deep a crawl goes from a start page (default 2).
  --exclude <regex>    Skip discovered pages whose URL matches (case-insensitive).
                       Repeatable.
  --list               Print the pages that WOULD be audited, then exit 0. Turn a
                       crawl into a --urls file once and stop depending on it.

Signing in (a site's pages behind its login)
  --login <url>        Open a visible browser at this sign-in page, sign in there
                       however the site asks (password, passkey, SSO, MFA), then
                       press Enter in this terminal. The sweep runs with that
                       session; the tool never sees a password.
  --session <file>     With --login, keep the session in this file. Without it,
                       sweep with a session kept earlier - unattended, until the
                       site expires it. Treat the file like a password.
  --header <h: v>      Send this request header to the site's own origin only
                       (never to other hosts a page loads from), e.g. a staging
                       site's basic auth. Repeatable.
  While signed in, links that look like log-out links are skipped, so a crawl
  does not end its own session.

How each page is rendered
  --width <list>       Viewport widths, comma separated (default 1280). Each page
                       is audited once per width; 375 is a phone, 320 the WCAG floor.
                       One browser serves them all, resized before each page.
  --html <attr=value>  Set an attribute on <html> before the rules run, e.g.
                       --html data-a11y=on to audit a site's accessibility mode.
  --timeout <ms>       How long a page may take to load (default 30000). The
                       checks on a loaded page get three times as long. Past
                       either, that page is recorded as failed and the sweep
                       moves on; a browser that crashed or stopped answering is
                       replaced first.
  --delay <ms>         Pause between page loads, politeness for the target (default 500).
  --restart-every <n>  Start a new browser every n pages, so a long crawl gives
                       back the memory a browser has gathered (default 0, never).
                       A signed-in sweep goes back to the session it started
                       with at each restart.
  --user-agent <s>     Override the User-Agent (default names this tool and its repo).

What is checked
  --tags <list>        axe-core tags to run (default ${DEFAULT_TAGS.join(',')}).
  --reflow             Also check 1.4.10 Reflow and 1.4.12 Text Spacing at 320px:
                       sideways overflow, and text that clips when WCAG's spacing
                       overrides are applied.
  --public-only        Refuse any page whose host resolves to a private, loopback or
                       link-local address, or has no dot in its name, including
                       after redirects, and send every request a page makes
                       (images, scripts, frames, fetch, WebSockets) through a
                       filter that refuses the same. Sitemaps are held to it too.
                       For a scanner that takes addresses from strangers; off by
                       default so a dev server on localhost can be audited.

Where the result goes
  --json <file>        Full machine-readable report.
  --report <file>      Self-contained HTML report, readable by anyone, no network needed.
  --quiet              Only the summary on the console.
  --fail-on <any|none> Exit 1 on any violation (default any), or always exit 0.

The browser
  --chrome <path>      Chrome, Edge or Chromium executable. Found automatically on
                       Windows, macOS and Linux; WCAG_SWEEP_CHROME overrides too.
                       WCAG_SWEEP_CHROME_FLAGS adds launch flags (space separated).
  --axe <path>         Use another copy of axe.min.js instead of the vendored,
                       checksum-pinned ${AXE_VERSION}. The report records which ran.

  -help, --help, -h, --h, -?    This text.     --version    The version.

Exit codes: 0 clean, 1 violations found (see --fail-on), 2 usage or environment error.`

export function parseArgs(argv) {
  const o = { urls: [], sitemap: [], urlFiles: [], crawl: false, maxPages: 25, depth: 2, list: false, widths: [1280], html: null, timeout: 30000, delay: 500, restartEvery: 0, userAgent: null, tags: DEFAULT_TAGS, reflow: false, publicOnly: false, json: null, report: null, quiet: false, failOn: 'any', chrome: null, axe: null, login: null, session: null, headers: [], exclude: [], help: false, version: false }
  const takes = new Set(['--sitemap', '--urls', '--max-pages', '--depth', '--width', '--html', '--timeout', '--delay', '--restart-every', '--user-agent', '--tags', '--json', '--report', '--fail-on', '--chrome', '--axe', '--login', '--session', '--header', '--exclude'])
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (['-help', '--help', '-h', '--h', '-?'].includes(a)) { o.help = true; continue }
    if (a === '--version') { o.version = true; continue }
    if (takes.has(a)) {
      const v = argv[++i]
      if (v === undefined) throw new UsageError(`${a} needs a value`)
      switch (a) {
        case '--sitemap': o.sitemap.push(v); break
        case '--urls': o.urlFiles.push(v); break
        case '--max-pages': o.maxPages = positiveInt(a, v, true); break
        case '--depth': o.depth = positiveInt(a, v, true); break
        case '--width': o.widths = v.split(',').map((w) => positiveInt(a, w.trim())); break
        case '--html': { const eq = v.indexOf('='); if (eq < 1) throw new UsageError(`--html wants attr=value, got ${v}`); o.html = [v.slice(0, eq), v.slice(eq + 1)]; break }
        case '--timeout': o.timeout = positiveInt(a, v); break
        case '--delay': o.delay = positiveInt(a, v, true); break
        case '--restart-every': o.restartEvery = positiveInt(a, v, true); break
        case '--user-agent': o.userAgent = v; break
        case '--tags': o.tags = v.split(',').map((t) => t.trim()).filter(Boolean); break
        case '--json': o.json = v; break
        case '--report': o.report = v; break
        case '--fail-on': if (!['any', 'none'].includes(v)) throw new UsageError(`--fail-on wants any or none, got ${v}`); o.failOn = v; break
        case '--chrome': o.chrome = v; break
        case '--axe': o.axe = v; break
        case '--login': if (!normalizeUrl(v)) throw new UsageError(`--login wants the sign-in page's http(s) URL, got ${v}`); o.login = normalizeUrl(v); break
        case '--session': o.session = v; break
        case '--header': o.headers.push(parseHeader(v)); break
        case '--exclude': try { new RegExp(v, 'i') } catch (e) { throw new UsageError(`--exclude wants a regular expression: ${e.message}`) } o.exclude.push(v); break
      }
      continue
    }
    switch (a) {
      case '--crawl': o.crawl = true; break
      case '--list': o.list = true; break
      case '--reflow': o.reflow = true; break
      case '--public-only': o.publicOnly = true; break
      case '--quiet': o.quiet = true; break
      default:
        if (a.startsWith('-')) throw new UsageError(`unknown option ${a} (try -help)`)
        o.urls.push(a)
    }
  }
  return o
}

export class UsageError extends Error {}

// ── signing in ──────────────────────────────────────────────────────────────
// A session is the cookies the site set while the person signed in, plus each
// origin's localStorage (where single-page apps keep their tokens). It is
// captured once in a visible browser and installed into every headless one.

// "Name: value", validated: an HTTP token for the name, no line breaks in the
// value (a header that carried one could smuggle a second header).
export function parseHeader(s) {
  const i = s.indexOf(':')
  const name = i > 0 ? s.slice(0, i).trim() : ''
  const value = i > 0 ? s.slice(i + 1).trim() : ''
  if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) throw new UsageError(`--header wants "Name: value", got ${s}`)
  if (/[\r\n]/.test(value)) throw new UsageError(`--header ${name}: the value cannot contain a line break`)
  return [name, value]
}

// A log-out link, by its path: /logout, /log-out, /signout, /auth/sign-off?next=,
// logout.php. The word has to stand alone in the URL, so /catalog-outdoor is
// not one. Followed while signed in, it ends the session the sweep runs on.
export const SIGNED_IN_EXCLUDE = /(^|[/_.?=&-])(log-?out|log-?off|sign-?out|sign-?off)($|[/_.?=&#-])/i

// The request headers a page asks to send, with ours merged in. Ours win, by
// name and case-insensitively, so --header replaces a value rather than
// doubling it. Shaped for Fetch.continueRequest.
export function withHeaders(requestHeaders, extra) {
  const ours = new Set(extra.map(([n]) => n.toLowerCase()))
  return [...Object.entries(requestHeaders || {}).filter(([n]) => !ours.has(n.toLowerCase())).map(([name, value]) => ({ name, value: String(value) })),
    ...extra.map(([name, value]) => ({ name, value }))]
}

// Does a cookie for `domain` reach `host`? (RFC 6265 domain-match.)
export function domainMatch(host, domain) {
  const d = String(domain || '').replace(/^\./, '').toLowerCase()
  const h = String(host || '').toLowerCase()
  return !!d && (h === d || h.endsWith('.' + d))
}

// From what the browser reports (Network.Cookie) to what it accepts
// (Network.CookieParam). A session cookie has no expiry to give back.
export function toCookieParams(cookies) {
  return (cookies || []).map((c) => {
    const p = { name: c.name, value: c.value, domain: c.domain, path: c.path || '/', secure: !!c.secure, httpOnly: !!c.httpOnly }
    if (c.sameSite) p.sameSite = c.sameSite
    if (!c.session && typeof c.expires === 'number' && c.expires > 0) p.expires = c.expires
    return p
  })
}

// Runs before any of the page's own scripts, on every page: puts back each
// localStorage item the page does not already have, for its own origin only.
export function seedStorageScript(byOrigin) {
  return `(() => { const items = (${JSON.stringify(byOrigin)})[location.origin]; if (!items) return;
  for (const [k, v] of Object.entries(items)) { try { if (localStorage.getItem(k) === null) localStorage.setItem(k, v) } catch (e) {} } })()`
}

// The session file: cookies and localStorage, owner-read-only where the file
// system has the notion. The cookies ARE the signed-in session; anyone holding
// the file is signed in as that person until the site expires it.
export function writeSession(file, session) {
  writeFileSync(file, JSON.stringify(session, null, 1), { mode: 0o600 })
}

export function readSession(file) {
  let s
  try { s = JSON.parse(readFileSync(file, 'utf8')) } catch (e) { throw new UsageError(`--session ${file}: ${e.code === 'ENOENT' ? 'no such file - make one with --login and --session' : e.message}`) }
  if (!s || s.tool !== 'wcag-sweep' || !Array.isArray(s.cookies)) throw new UsageError(`--session ${file} is not a wcag-sweep session file`)
  return s
}

// The same page as the sign-in page, ignoring the query: where a site sends
// someone whose session has ended.
export function isSignInPage(url, login) {
  try { const a = new URL(url), b = new URL(login); return a.origin === b.origin && a.pathname.replace(/\/$/, '') === b.pathname.replace(/\/$/, '') } catch { return false }
}

function waitForEnter(prompt) {
  const rl = createInterface({ input: process.stdin, output: process.stderr })
  return new Promise((done) => rl.question(prompt, () => { rl.close(); done() }))
}

// Open the sign-in page in a VISIBLE browser and wait for the person to sign
// in. Then keep the cookies that reach the sites being swept - not the
// identity provider's or anyone else's, which the sweep would never send
// anyway - and each swept origin's localStorage.
// `ask` is handed the browser too, so a test can play the person signing in;
// `headless` is for that test only - a person needs a window.
export async function captureSession(chrome, o, starts, log = console.error, ask = waitForEnter, { headless = false } = {}) {
  if (ask === waitForEnter && !process.stdin.isTTY) throw new UsageError('--login opens a browser for you to sign in in, and waits here for Enter, so it needs a terminal. To run unattended, sign in once with --login and --session <file>, then run with --session <file>.')
  const b = new Browser(chrome, 1280, [], { headless })
  await b.start()
  try {
    await b.send('Page.navigate', { url: o.login }, b.session)
    await ask(`\nSign in to ${new URL(o.login).host} in the browser window that opened, then press Enter here to start the sweep. `, b)
    const hosts = [...starts.keys()].map((origin) => new URL(origin).hostname)
    let all
    try { all = (await b.send('Storage.getCookies', {})).cookies } catch { await b.send('Network.enable', {}, b.session); all = (await b.send('Network.getAllCookies', {}, b.session)).cookies }
    const cookies = all.filter((c) => hosts.some((h) => domainMatch(h, c.domain)))
    const localStorage = {}
    for (const [origin, first] of starts) {
      try { await b.open(first, o.timeout); localStorage[origin] = await b.evaluate('Object.fromEntries(Object.entries(localStorage))') } catch (e) { log(`could not read ${origin}'s local storage: ${e.message}`) }
    }
    if (!cookies.length && !Object.values(localStorage).some((v) => v && Object.keys(v).length)) log('warning: no cookies or local storage for the site were set - the sweep will run signed out')
    return { tool: 'wcag-sweep', format: 1, captured: new Date().toISOString(), login: o.login, cookies, localStorage }
  } finally { await b.close() }
}

function positiveInt(flag, v, allowZero = false) {
  const n = Number(v)
  if (!Number.isInteger(n) || n < (allowZero ? 0 : 1)) throw new UsageError(`${flag} wants a whole number, got ${v}`)
  return n
}

// ── URLs ────────────────────────────────────────────────────────────────────
const NOT_PAGES = /\.(pdf|zip|gz|tar|7z|rar|png|jpe?g|gif|webp|avif|svg|ico|bmp|mp4|webm|mp3|wav|ogg|m4a|css|js|mjs|json|xml|txt|csv|woff2?|ttf|otf|eot|map|wasm|exe|dmg|msi|apk)$/i

/** One canonical spelling per page, so / and /index.html and /#top count once. */
export function normalizeUrl(input, base) {
  let u
  try { u = new URL(input, base) } catch { return null }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  u.hash = ''
  u.hostname = u.hostname.toLowerCase()
  if (/\/index\.html?$/i.test(u.pathname)) u.pathname = u.pathname.replace(/index\.html?$/i, '')
  if (u.pathname === '') u.pathname = '/'
  return u.href
}

export function sameOrigin(a, b) {
  try { return new URL(a).origin === new URL(b).origin } catch { return false }
}

export function looksLikePage(url) {
  try { return !NOT_PAGES.test(new URL(url).pathname) } catch { return false }
}

// RFC 1918, loopback, link-local, CGNAT, "this network", and their IPv6
// counterparts, plus IPv4-mapped IPv6. Anything a request from inside a
// network could reach that the public could not.
export function isPrivateAddress(ip) {
  const v = isIP(ip)
  if (v === 4) {
    const [a, b, c] = ip.split('.').map(Number)
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
      || (a === 192 && b === 0 && c === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224 // IETF, benchmarking, multicast, reserved, broadcast
  }
  if (v === 6) {
    const g = ipv6Groups(ip)
    const v4 = (hi, lo) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`
    if (g.slice(0, 6).every((x) => x === 0)) return isPrivateAddress(v4(g[6], g[7])) // ::, ::1 and IPv4-compatible
    if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return isPrivateAddress(v4(g[6], g[7])) // IPv4-mapped
    if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return isPrivateAddress(v4(g[6], g[7])) // NAT64
    if (g[0] === 0x2002) return isPrivateAddress(v4(g[1], g[2])) // 6to4
    return (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0 || (g[0] & 0xff00) === 0xff00 // unique local, link-local, site-local (deprecated, still routed in places), multicast
  }
  return true // not an address at all: refuse
}

// Eight 16-bit groups, whichever way the address was written (::, a dotted
// IPv4 tail, a zone), so an IPv4 address inside an IPv6 one can be read.
function ipv6Groups(ip) {
  let s = ip.toLowerCase().replace(/%.*$/, '')
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(s)
  if (dotted) { const [a, b, c, d] = dotted.slice(1).map(Number); s = s.slice(0, dotted.index) + ((a << 8) | b).toString(16) + ':' + ((c << 8) | d).toString(16) }
  const [head, tail] = s.split('::')
  const h = head ? head.split(':') : [], tl = tail ? tail.split(':') : []
  const fill = tail === undefined ? [] : Array(8 - h.length - tl.length).fill('0')
  return [...h, ...fill, ...tl].map((x) => parseInt(x, 16))
}

// A name that is local whatever it resolves to: localhost and its subdomains,
// mDNS names, and any name with no dot in it. `db` or `intranet` is a name on
// the network running the scan, never a host on the public internet, and its
// address is only as private as that network's addressing happens to be - a
// container network with routable IPv6 hands out public-looking ones.
export function isLocalName(host) {
  return host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || !host.includes('.')
}

// Is this host on the public internet? One lookup, here, and the answer is the
// addresses that were checked, so a caller can connect to exactly those:
// looking the name up again may get a different answer. A trailing dot is
// dropped first, so `localhost.` is `localhost`. `resolve`, `isPrivate` and
// `localName` are parameters for the tests.
export async function publicAddresses(hostname, { resolve = (h) => lookup(h, { all: true }), isPrivate = isPrivateAddress, localName = isLocalName } = {}) {
  const host = String(hostname).replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  const literal = isIP(host)
  if (!literal && localName(host)) throw new Error(`${host || 'an empty name'} is not a public host`)
  const addrs = literal ? [{ address: host, family: literal }] : await resolve(host)
  if (!addrs.length) throw new Error(`${host} did not resolve`)
  for (const { address } of addrs) if (isPrivate(address)) throw new Error(`${host} resolves to ${address}, which is not public`)
  return addrs
}

/** Resolves to the addresses that were checked; rejects if the host is not public. */
export async function assertPublicHost(url) {
  return publicAddresses(new URL(url).hostname)
}

// One request to a host that has just been checked, sent to the addresses
// that were checked: the name is not looked up a second time, where it could
// answer differently. No redirect is followed - the next host is the caller's
// to check first.
export function requestAt(url, addresses, { method = 'GET', headers = {}, signal, maxBytes = 64 * 1024 * 1024 } = {}) {
  const u = new URL(url)
  const pinned = addresses.map((a) => ({ address: a.address, family: a.family || isIP(a.address) }))
  const lookupPinned = (host, options, done) => (options && options.all ? done(null, pinned) : done(null, pinned[0].address, pinned[0].family))
  return new Promise((resolve, reject) => {
    const req = (u.protocol === 'https:' ? httpsRequest : httpRequest)(u, { method, headers, signal, lookup: lookupPinned }, (res) => {
      const chunks = []
      let size = 0
      res.on('data', (c) => { size += c.length; if (size > maxBytes) req.destroy(new Error('the answer is too large')); else chunks.push(c) })
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }))
      res.on('error', reject)
    })
    req.on('error', reject)
    req.end()
  })
}

// A GET that stays on the public internet: every hop is checked before it is
// connected to, and connected to at the address that was checked.
async function getPublic(url, limit, check) {
  let current = url
  for (let hop = 0; hop <= 5; hop++) {
    if (!/^https?:$/.test(new URL(current).protocol)) throw new Error(`${current} is not an http(s) address`)
    const r = await requestAt(current, await check(current), { headers: { 'user-agent': ua(null) }, signal: limit() })
    const location = r.status >= 300 && r.status < 400 && r.headers.location
    if (!location) { if (r.status < 200 || r.status > 299) throw new Error(`HTTP ${r.status}`); return r.text }
    current = new URL(location, current).href
  }
  throw new Error('too many redirects')
}

// ── the egress filter ───────────────────────────────────────────────────────
// Checking a page's address is not enough: the page then loads what it likes,
// and an image, script, frame, fetch or WebSocket pointed at 192.168.1.1 or a
// container's name is a request from inside the network running the scan. So
// under --public-only every request the browser makes goes through this proxy
// on loopback. It resolves each host itself, refuses the addresses
// isPrivateAddress refuses, and connects to the address it checked, so a DNS
// answer cannot change between the check and the connection.
//
// What it refused is counted, not listed: a public report naming the internal
// hosts a page probed for would tell whoever wrote the page which ones exist.
// `resolve`, `isPrivate` and `localName` are parameters for the tests.
export async function startEgressFilter({ resolve, isPrivate, localName, onRefuse = null } = {}) {
  let refused = 0
  const open = new Set()
  const track = (s) => { open.add(s); s.on('close', () => open.delete(s)) }
  // One lookup per request, and the request goes to the address it returned.
  const vet = async (raw) => {
    try { return (await publicAddresses(raw, { resolve, isPrivate, localName }))[0].address } catch (e) {
      refused++
      if (onRefuse) onRefuse(raw.replace(/^\[|\]$/g, '').toLowerCase(), e.message)
      throw e
    }
  }
  // Plain http: the request line carries the whole URL.
  const server = createServer(async (req, res) => {
    let target
    try { target = new URL(req.url) } catch { res.writeHead(400); return res.end() }
    if (target.protocol !== 'http:') { res.writeHead(400); return res.end() }
    let address
    try { address = await vet(target.hostname) } catch { res.writeHead(403, { 'Content-Type': 'text/plain' }); return res.end('refused by wcag-sweep: not a public address') }
    const headers = { ...req.headers }
    delete headers['proxy-connection']; delete headers['proxy-authorization']
    const up = httpRequest({ host: address, port: target.port || 80, method: req.method, path: target.pathname + target.search, headers, setHost: false }, (r) => {
      res.writeHead(r.statusCode, r.statusMessage, r.headers)
      r.pipe(res)
    })
    up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end() })
    req.pipe(up)
  })
  // https and wss: CONNECT host:port, then bytes both ways. A plain ws://
  // upgrade has no listener, and Node closes those.
  server.on('connect', async (req, socket, head) => {
    track(socket); socket.on('error', () => {})
    const m = /^(\[[^\]]+\]|[^:/\s]+):(\d{1,5})$/.exec(req.url || '')
    if (!m) return socket.end('HTTP/1.1 400 Bad Request\r\n\r\n')
    let address
    try { address = await vet(m[1]) } catch { return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n') }
    const up = connect(Number(m[2]), address, () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head && head.length) up.write(head)
      up.pipe(socket); socket.pipe(up)
    })
    track(up)
    up.on('error', () => socket.destroy())
    socket.on('close', () => up.destroy())
  })
  server.on('connection', track)
  server.on('clientError', (e, socket) => socket.destroy())
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  return {
    port,
    get refused() { return refused },
    // The flags that send everything through it: nothing bypasses, loopback
    // included, and WebRTC may not open UDP of its own.
    chromeFlags: () => [`--proxy-server=http://127.0.0.1:${port}`, '--proxy-bypass-list=<-loopback>', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--disable-quic'],
    close: () => new Promise((r) => { for (const s of open) s.destroy(); server.close(() => r()) }),
  }
}

// `limit()` gives each request its own AbortSignal: the page timeout, and the
// sweep's own signal, so a sitemap server that never answers cannot hold a
// sweep that has not opened a page yet. Under --public-only (`publicOnly`) a
// sitemap is a request like any other the scan makes for a stranger: the
// sitemap, every child an index names and every redirect on the way are
// checked first and fetched at the address that was checked. `check` is a
// parameter for the tests.
export async function readSitemap(url, { limit = () => AbortSignal.timeout(30000), publicOnly = false, check = assertPublicHost } = {}, seen = new Set()) {
  if (seen.has(url) || seen.size > 50) return []
  seen.add(url)
  let xml
  try {
    if (publicOnly) xml = await getPublic(url, limit, check)
    else {
      const r = await fetch(url, { headers: { 'user-agent': ua(null) }, signal: limit() })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      xml = await r.text()
    }
  } catch (e) { throw new Error(`sitemap ${url}: ${e.name === 'TimeoutError' ? 'no answer in time' : e.message}`) }
  const locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1].trim())
  if (/<sitemapindex/i.test(xml)) {
    const out = []
    for (const child of locs) out.push(...(await readSitemap(child, { limit, publicOnly, check }, seen)))
    return out
  }
  return locs
}

function readUrlFile(path) {
  return readFileSync(path, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
}

export function ua(custom) {
  return custom || `wcag-sweep/${VERSION} (+https://github.com/evomedia-net/evo.snippets)`
}

// ── the browser ─────────────────────────────────────────────────────────────
export function chromeCandidates(platform = process.platform, env = process.env) {
  // Joined with the TARGET platform's separator, so the list is right when a
  // test asks about Linux from Windows, and the other way round.
  const c = []
  if (env.WCAG_SWEEP_CHROME) c.push(env.WCAG_SWEEP_CHROME)
  if (platform === 'win32') {
    const roots = [env['PROGRAMFILES'], env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean)
    for (const r of roots) c.push(win32.join(r, 'Google', 'Chrome', 'Application', 'chrome.exe'), win32.join(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), win32.join(r, 'Chromium', 'Application', 'chrome.exe'))
  } else if (platform === 'darwin') {
    c.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium')
  } else {
    for (const dir of (env.PATH || '').split(':')) if (dir) for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'microsoft-edge-stable']) c.push(posix.join(dir, name))
  }
  return c
}

export function findChrome(explicit) {
  if (explicit) { if (existsSync(explicit)) return explicit; throw new UsageError(`no browser at ${explicit}`) }
  for (const p of chromeCandidates()) if (existsSync(p)) return p
  throw new UsageError('no Chrome, Edge or Chromium found; pass --chrome <path> or set WCAG_SWEEP_CHROME')
}

// A browser can stop answering: its tab crashes or is killed for memory, a
// page's script never yields, the process dies. None of those sends a reply to
// the call that was waiting, so nothing here waits without a limit. Every call
// has `callTimeout` ms to be answered, and the checks run on a loaded page,
// which are real work on a large one, have three times that; a crashed tab, a
// closed connection or an exited process rejects every call still waiting at
// once. Either way the
// browser is `dead` from then on: whatever stopped it answering is still
// there for the next call, so the sweep replaces it before its next page.
export class Browser {
  constructor(exe, width, flags = [], { headless = true, callTimeout = 30000 } = {}) { this.exe = exe; this.width = width; this.flags = flags; this.headless = headless; this.callTimeout = callTimeout; this.dead = null; this.id = 0; this.pending = new Map(); this.listeners = new Map() }
  async start() {
    this.profile = mkdtempSync(join(tmpdir(), 'wcag-sweep-'))
    this.port = 9222 + Math.floor(Math.random() * 20000)
    // WCAG_SWEEP_CHROME_FLAGS adds flags a container may need, such as
    // --disable-dev-shm-usage, or --no-sandbox where the kernel sandbox is
    // unavailable. Space separated.
    const extra = (process.env.WCAG_SWEEP_CHROME_FLAGS || '').split(/\s+/).filter(Boolean)
    // Headed only to let a person sign in (--login): a window they can use.
    const mode = this.headless ? ['--headless=new', '--hide-scrollbars'] : []
    this.proc = spawn(this.exe, [...mode, `--remote-debugging-port=${this.port}`, `--user-data-dir=${this.profile}`, '--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-extensions', '--mute-audio', `--window-size=${this.width},900`, ...this.flags, ...extra, 'about:blank'], { stdio: 'ignore' })
    this.proc.on('exit', () => this.fail(died('the browser exited')))
    this.proc.on('error', (e) => this.fail(new Error(`the browser could not be started: ${e.message}`)))
    let wsUrl
    for (let i = 0; i < 150 && !wsUrl; i++) {
      if (this.dead) throw this.dead
      try { const r = await fetch(`http://127.0.0.1:${this.port}/json/version`, { signal: AbortSignal.timeout(2000) }); if (r.ok) wsUrl = (await r.json()).webSocketDebuggerUrl } catch {}
      if (!wsUrl) await sleep(200)
    }
    if (!wsUrl) throw new Error('the browser did not come up')
    this.ws = new WebSocket(wsUrl)
    await new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = () => rej(new Error('the browser did not accept a connection')) })
    this.wire()
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank' })
    this.session = (await this.send('Target.attachToTarget', { targetId, flatten: true })).sessionId
    await this.send('Page.enable', {}, this.session)
    await this.send('Runtime.enable', {}, this.session)
    if (this.headless) await this.send('Emulation.setDeviceMetricsOverride', { width: this.width, height: 900, deviceScaleFactor: 1, mobile: this.width < 768 }, this.session)
  }
  // What the connection brings: an answer to a call, the tab's death, or an
  // event someone listens for. Apart from start() so the tests can drive it.
  wire() {
    this.ws.onmessage = (m) => {
      const d = JSON.parse(m.data)
      if (d.id && this.pending.has(d.id)) { const p = this.pending.get(d.id); this.pending.delete(d.id); clearTimeout(p.timer); d.error ? p.reject(new Error(d.error.message)) : p.resolve(d.result) }
      else if (d.method === 'Inspector.targetCrashed' || (d.method === 'Target.detachedFromTarget' && d.params && d.params.sessionId === this.session)) this.fail(died('the browser tab crashed'))
      else if (d.method && this.listeners.has(d.method)) for (const fn of this.listeners.get(d.method)) fn(d.params, d.sessionId)
    }
    this.ws.onclose = () => this.fail(died('the browser closed its connection'))
    this.ws.onerror = () => this.fail(died('the connection to the browser failed'))
  }
  // The end of this browser, for whatever reason: every call still waiting is
  // rejected with it now, and every later call at once.
  fail(err) {
    if (this.dead) return
    this.dead = err
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(err) }
    this.pending.clear()
  }
  // Fail and end the process without waiting on anything, so it can be called
  // from an abort. SIGKILL: a browser that has stopped answering may not
  // answer a polite signal either, and its profile is thrown away regardless.
  kill(err = new Error('the browser was closed')) {
    this.fail(err)
    try { this.proc.kill('SIGKILL') } catch {}
  }
  // One browser serves every width: the viewport is set before a page is
  // opened in it, so each page is laid out from scratch at that width.
  async resize(width) {
    if (width === this.width) return
    await this.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 }, this.session)
    this.width = width
  }
  on(method, fn) { if (!this.listeners.has(method)) this.listeners.set(method, []); this.listeners.get(method).push(fn) }
  // Before the first page: the signed-in session, and any --header. The
  // headers go only to the swept origins: requests to them are paused and
  // continued with the headers added, and nothing else is touched - a
  // staging site's credentials never reach a CDN or an analytics host.
  async prepare({ cookies = [], storageScript = null, headers = [], origins = new Set() } = {}) {
    if (cookies.length) {
      try { await this.send('Storage.setCookies', { cookies }) } catch { await this.send('Network.enable', {}, this.session); await this.send('Network.setCookies', { cookies }, this.session) }
    }
    if (storageScript) await this.send('Page.addScriptToEvaluateOnNewDocument', { source: storageScript }, this.session)
    if (headers.length && origins.size) {
      this.on('Fetch.requestPaused', (p, sessionId) => {
        let ours = false
        try { ours = origins.has(new URL(p.request.url).origin) } catch {}
        const params = ours ? { requestId: p.requestId, headers: withHeaders(p.request.headers, headers) } : { requestId: p.requestId }
        this.send('Fetch.continueRequest', params, sessionId).catch(() => {})
      })
      await this.send('Fetch.enable', { patterns: [...origins].map((origin) => ({ urlPattern: `${origin}/*`, requestStage: 'Request' })) }, this.session)
    }
  }
  // `timeout` is how long this call may wait; `of` is the limit the caller
  // was given, when this call has only what is left of it.
  send(method, params = {}, sessionId, timeout = this.callTimeout, of = timeout, what = method === 'Page.navigate' ? 'the page did not start to load' : 'the page stopped answering') {
    if (this.dead) return Promise.reject(this.dead)
    const id = ++this.id
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.fail(new Error(`timed out after ${of} ms: ${what}`)), timeout)
      this.pending.set(id, { resolve, reject, timer })
      try { this.ws.send(JSON.stringify({ id, method, params, sessionId })) } catch { this.fail(new Error('the browser closed its connection')) }
    })
  }
  async setUserAgent(s) { await this.send('Network.setUserAgentOverride', { userAgent: s }, this.session) }
  async evaluate(expression, timeout, of, what) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, this.session, timeout, of, what)
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
    return r.result.value
  }
  // The checks themselves: running the rules, measuring the reflow. On a large
  // page these keep the tab busy for a while, which from here looks the same
  // as a tab that has stopped answering, so they are given three times as long
  // as a load before the page is given up on.
  work(expression) { return this.evaluate(expression, this.callTimeout * 3, undefined, 'the checks on the page did not finish') }
  // `timeout` covers the whole load: the navigation and every look at whether
  // the page has finished share it, so a call that never comes back is inside
  // the limit and not beside it.
  async open(url, timeout) {
    const t0 = Date.now()
    const left = () => Math.max(1, timeout - (Date.now() - t0))
    await this.send('Page.navigate', { url }, this.session, left(), timeout)
    let complete = false
    while (!complete && Date.now() - t0 < timeout) { complete = (await this.evaluate('document.readyState', left(), timeout)) === 'complete'; if (!complete) await sleep(100) }
    if (!complete) throw new Error(`timed out after ${timeout} ms`)
    await sleep(500) // fonts and late scripts
    return { url: await this.evaluate('location.href'), type: await this.evaluate('document.contentType'), title: await this.evaluate('document.title') }
  }
  async close() {
    this.kill()
    try { this.ws.close() } catch {}
    // The profile cannot be removed while the browser still holds files in it.
    if (this.proc && this.proc.exitCode === null && this.proc.signalCode === null) await Promise.race([new Promise((r) => this.proc.once('exit', r)), sleep(3000)])
    try { rmSync(this.profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch {}
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
// The browser or its tab died, as against a call that went unanswered: the
// difference decides whether a page is worth one more try (see the sweep).
const died = (message) => Object.assign(new Error(message), { died: true })

// ── the checks ──────────────────────────────────────────────────────────────
// Where a failing element is in the page's source. axe-core names an element
// by a CSS selector, which says nothing a developer can open a file at; a line
// number does. In the page, each failing element is described by what can find
// it again in the HTML the server sent: its kind, its place among elements of
// that kind, the attributes that tell it apart, and the text it starts with.
// How many elements share that description, and which of them it is, are kept
// too, because a script can add a copy of an element the source already has.
const PLACE_KEYS = ['id', 'name', 'for', 'href', 'src', 'action', 'type', 'role', 'alt', 'title', 'aria-label', 'class']
const PIN_KEYS = ['id', 'name', 'for', 'href', 'src', 'action']
const LOCATE = `(() => {
  const keys = ${JSON.stringify(PLACE_KEYS)}, pins = ${JSON.stringify(PIN_KEYS)}
  const firstText = (e) => { for (const c of e.childNodes) if (c.nodeType === 3 && c.textContent.trim()) return c.textContent.trim().replace(/\\s+/g, ' ').slice(0, 40); return '' }
  const pin = (e) => pins.map((k) => e.getAttribute(k) ?? '').join('\\u0000') + '\\u0000' + firstText(e)
  const kinds = new Map()
  return (el) => {
    if (!el || !el.tagName) return null
    const tag = el.tagName.toLowerCase()
    if (!kinds.has(tag)) { const all = [...document.getElementsByTagName(tag)]; kinds.set(tag, { all, pinned: all.map(pin) }) }
    const { all, pinned } = kinds.get(tag)
    const nth = all.indexOf(el), mine = pin(el)
    const same = []
    pinned.forEach((p, i) => { if (p === mine) same.push(i) })
    const attrs = {}
    for (const k of keys) if (el.hasAttribute(k)) attrs[k] = el.getAttribute(k)
    return { tag, nth, count: all.length, attrs, text: firstText(el), twins: same.length, rank: same.indexOf(nth) }
  }
})()`

const AXE_RUN = (tags) => `axe.run(document, { runOnly: { type: 'tag', values: ${JSON.stringify(tags)} }, resultTypes: ['violations', 'incomplete'] }).then((r) => {
  const locate = ${LOCATE}
  // One selector is one element in this document; more than one is inside a frame or a shadow root, which the page's own HTML does not hold.
  const at = (t) => { if (t.length !== 1 || typeof t[0] !== 'string') return null; try { return locate(document.querySelector(t[0])) } catch { return null } }
  return {
    violations: r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, helpUrl: v.helpUrl, tags: v.tags.filter((t) => /^wcag/.test(t)), nodes: v.nodes.map((n) => ({ target: n.target.join(' '), html: n.html.slice(0, 300), fix: n.failureSummary, at: at(n.target) })) })),
    incomplete: r.incomplete.map((v) => ({ id: v.id, help: v.help, count: v.nodes.length })),
  }
})`

// The page's HTML as the server sends it, read from inside the page so it goes
// the way the page's own requests go: with its cookies, and under
// --public-only through the egress filter. Up to 5 MB; a larger page, or one
// that is not HTML when asked again, has no line numbers.
const SOURCE = `fetch(location.href, { credentials: 'same-origin', cache: 'force-cache' }).then((r) => r.ok && /html/i.test(r.headers.get('content-type') || '') ? r.text() : null).then((t) => t && t.length <= 5000000 ? t : null).catch(() => null)`

const LINKS = `[...document.links].map((a) => a.href)`

// 1.4.10: does the page scroll sideways at 320px? 1.4.12: with WCAG's spacing
// overrides applied, does any box that clips its content clip MORE than it
// did before? Only clipping the spacing causes counts - a ticker or carousel
// that hides its off-screen entries on purpose clips at every spacing and is
// not a text-spacing failure.
const REFLOW = `(() => {
  const locate = ${LOCATE}
  const doc = document.documentElement
  const out = { overflow: Math.max(0, doc.scrollWidth - doc.clientWidth), clipped: [] }
  const boxes = []
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el)
    if (cs.overflow !== 'hidden' && cs.overflowX !== 'hidden' && cs.overflowY !== 'hidden') continue
    if (el.closest('pre, table, svg, video, canvas, math, iframe')) continue
    if (!el.textContent.trim()) continue
    // A 1px box with its text clipped is the visually-hidden pattern for
    // screen-reader-only text; it is meant to clip at every spacing.
    if (el.clientWidth <= 2 || el.clientHeight <= 2) continue
    boxes.push({ el, w: el.scrollWidth - el.clientWidth, h: el.scrollHeight - el.clientHeight })
  }
  const style = document.createElement('style')
  style.textContent = '*{line-height:1.5!important;letter-spacing:0.12em!important;word-spacing:0.16em!important} p{margin-bottom:2em!important}'
  document.head.appendChild(style)
  for (const b of boxes) {
    const w = b.el.scrollWidth - b.el.clientWidth, h = b.el.scrollHeight - b.el.clientHeight
    if ((w > 2 && w > b.w + 2) || (h > 2 && h > b.h + 2)) {
      const el = b.el
      const tag = el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\\s+/)[0] : '')
      out.clipped.push({ target: tag, text: el.textContent.trim().replace(/\\s+/g, ' ').slice(0, 60), at: locate(el) })
      if (out.clipped.length >= 20) break
    }
  }
  style.remove()
  return out
})()`

// The page's start tags by kind, in order, each with the line it starts on, its
// attributes and the text that follows it. Comments are passed over, and so is
// whatever is inside an element whose contents the browser does not parse as
// elements of the document: a script's code, a style sheet, a <title>, a
// <noscript> (with scripts on), a <template>.
const SKIP_INSIDE = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'noscript', 'iframe', 'noembed', 'noframes', 'template'])
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m
    try { return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) } catch { return m }
  })
}
function parseAttributes(s) {
  const out = {}
  for (const m of s.matchAll(/([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    const k = m[1].toLowerCase()
    if (!(k in out)) out[k] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '')
  }
  return out
}
export function indexSource(html) {
  const kinds = new Map()
  const lower = html.toLowerCase()
  const TAG = /<([a-z][a-z0-9:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/iy
  let i = 0, line = 1, counted = 0
  const lineAt = (pos) => { for (; counted < pos; counted++) if (html.charCodeAt(counted) === 10) line++; return line }
  while (i < html.length) {
    const lt = html.indexOf('<', i)
    if (lt < 0) break
    i = lt
    if (html.startsWith('<!--', i)) { const end = html.indexOf('-->', i + 4); i = end < 0 ? html.length : end + 3; continue }
    TAG.lastIndex = i
    const m = TAG.exec(html)
    if (!m) { i++; continue } // an end tag, a doctype, or a "<" that is only text
    const tag = m[1].toLowerCase(), after = TAG.lastIndex
    const next = html.indexOf('<', after)
    const text = decodeEntities(html.slice(after, Math.min(next < 0 ? html.length : next, after + 400))).trim().replace(/\s+/g, ' ').slice(0, 40)
    if (!kinds.has(tag)) kinds.set(tag, [])
    kinds.get(tag).push({ line: lineAt(i), attrs: parseAttributes(m[2]), text })
    i = after
    if (SKIP_INSIDE.has(tag)) { const close = lower.indexOf(`</${tag}`, i); i = close < 0 ? html.length : close }
  }
  return kinds
}

// The line a failing element starts on, or null when the source cannot say.
// Where no script added or removed elements of its kind, the nth element in the
// page is the nth tag in the source. Where one did, the element is found by the
// attributes and text that tell it apart; and where a script made copies of
// it, so that more elements fit than the source has, there is no telling which
// is which, and no line is given rather than a guess.
export function lineFor(index, at) {
  if (!index || !at || !at.tag) return null
  const list = index.get(at.tag)
  if (!list || !list.length) return null
  const same = (a, b) => a === undefined || b === undefined || a === b
  const tokens = (s) => String(s || '').split(/\s+/).filter(Boolean)
  // A script may add attributes and classes, so only a value both sides have is compared.
  const agrees = (c) => PLACE_KEYS.every((k) => k === 'class' || same(at.attrs[k], c.attrs[k]))
    && (!at.attrs.class || !c.attrs.class || tokens(c.attrs.class).every((t) => tokens(at.attrs.class).includes(t)))
    && (!at.text || !c.text || at.text === c.text)
  const pinned = (c) => PIN_KEYS.some((k) => at.attrs[k] !== undefined && c.attrs[k] === at.attrs[k]) || (at.text.length >= 4 && c.text === at.text)
  const guess = list[at.nth]
  if (guess && agrees(guess) && (list.length === at.count || (pinned(guess) && at.twins === 1))) return guess.line
  const fits = list.map((c, k) => ({ c, k })).filter(({ c }) => agrees(c) && pinned(c))
  if (!fits.length) return null
  if (fits.length === at.twins && at.rank >= 0) return fits[at.rank].c.line
  if (at.twins !== 1) return null
  fits.sort((a, b) => Math.abs(a.k - at.nth) - Math.abs(b.k - at.nth))
  return fits[0].c.line
}

// ── the run ─────────────────────────────────────────────────────────────────
// `o.onPage(page, state)` is called as each page starts ('start') and ends
// ('done'), and `o.onQueue(audited, queued)` after each page, so a host that
// shows a report while it is being made has something to show. `o.signal` is
// an AbortSignal: once aborted the sweep ends at once, in the middle of a page
// if need be. Its browser is killed, the page it was on is left out, and the
// report of the pages before it comes back with `aborted: true`.
//
// A page that cannot be audited is that page's failure and no one else's: a
// load that times out, a tab that crashes, a browser that stops answering is
// an `error` in `page.results` for that width, and the next page gets a
// browser that works.
export async function sweep(o, log = console.error) {
  const chrome = findChrome(o.chrome)
  let axeSource, axeNote
  if (o.axe) { axeSource = readFileSync(o.axe, 'utf8'); axeNote = `${o.axe} (not the vendored copy)` }
  else {
    if (!existsSync(AXE_PATH)) throw new UsageError(`vendored axe-core is missing at ${AXE_PATH}`)
    axeSource = readFileSync(AXE_PATH, 'utf8')
    const sha = createHash('sha256').update(axeSource).digest('hex')
    if (sha !== AXE_SHA256) throw new UsageError(`vendored axe-core does not match the pinned checksum (${sha.slice(0, 12)}… vs ${AXE_SHA256.slice(0, 12)}…); refusing to audit with rules nobody reviewed`)
    axeNote = `axe-core ${AXE_VERSION}, vendored, checksum verified`
  }

  // Seed pages.
  const seeds = []
  for (const u of o.urls) { const n = normalizeUrl(u); if (!n) throw new UsageError(`not an http(s) URL: ${u}`); seeds.push(n) }
  const limit = () => (o.signal ? AbortSignal.any([o.signal, AbortSignal.timeout(o.timeout)]) : AbortSignal.timeout(o.timeout))
  for (const s of o.sitemap) for (const u of await readSitemap(s, { limit, publicOnly: o.publicOnly })) { const n = normalizeUrl(u); if (n) seeds.push(n) }
  for (const f of o.urlFiles) for (const u of readUrlFile(f)) { const n = normalizeUrl(u); if (n) seeds.push(n) }
  if (!seeds.length) throw new UsageError('no pages: give URLs, --sitemap or --urls (try -help)')
  const queue = [...new Set(seeds)].map((url) => ({ url, depth: 0 }))
  const seen = new Set(queue.map((q) => q.url))
  const report = { tool: 'wcag-sweep', version: VERSION, generated: new Date().toISOString(), axe: axeNote, options: { widths: o.widths, tags: o.tags, html: o.html, crawl: o.crawl, maxPages: o.maxPages, depth: o.depth, reflow: o.reflow, publicOnly: o.publicOnly, exclude: o.exclude || [], signedIn: null }, pages: [], skipped: [] }

  if (o.list && !o.crawl) { for (const q of queue) console.log(q.url); return { report, exit: 0 } }

  // Signed in: a session captured now in a visible browser (--login), or one
  // kept earlier (--session), and/or request headers (--header).
  const headers = o.headers || []
  const starts = new Map()
  for (const q of queue) { const origin = new URL(q.url).origin; if (!starts.has(origin)) starts.set(origin, q.url) }
  let session = null
  if (o.login) {
    session = await captureSession(chrome, o, starts, log, o.ask)
    if (o.session) { writeSession(o.session, session); log(`Session kept in ${o.session}. Anyone with this file is signed in as you until the site ends the session: keep it out of shared folders and repositories.`) }
  } else if (o.session) session = readSession(o.session)
  const signedIn = Boolean(session || headers.length)
  if (session) report.options.signedIn = o.login ? `signed in at ${o.login}` : `signed in with a session kept on ${String(session.captured).slice(0, 10)}`
  else if (headers.length) report.options.signedIn = `with the ${headers.map(([n]) => n).join(', ')} header${headers.length === 1 ? '' : 's'}`
  const exclude = [...(o.exclude || []).map((x) => new RegExp(x, 'i')), ...(signedIn ? [SIGNED_IN_EXCLUDE] : [])]
  const prepared = signedIn ? {
    cookies: session ? toCookieParams(session.cookies) : [],
    storageScript: session && Object.values(session.localStorage || {}).some((v) => v && Object.keys(v).length) ? seedStorageScript(session.localStorage) : null,
    headers, origins: new Set(starts.keys()),
  } : null

  // Under --public-only the browser reaches the network only through the filter.
  const egress = o.publicOnly ? await startEgressFilter({ onRefuse: o.quiet ? null : (host, why) => log(`refused a request: ${why}`) }) : null
  const flags = egress ? egress.chromeFlags() : []
  const aborted = () => Boolean(o.signal && o.signal.aborted)
  // One browser for the whole sweep, set to each width before a page is opened
  // at it. A browser per width held three open for a sweep at two widths with
  // --reflow, a dozen processes each, for as long as the crawl ran.
  let browser = null, pagesOnIt = 0, everStarted = false
  const retire = async () => { const old = browser; browser = null; if (old) await old.close() }
  // A browser that died - its tab crashed, it stopped answering - is replaced
  // here, before the next page that needs it.
  const browserAt = async (width) => {
    if (aborted()) throw new Error('the sweep was aborted')
    if (browser && browser.dead) await retire()
    if (!browser) {
      const b = new Browser(chrome, width, flags, { callTimeout: o.timeout })
      browser = b; pagesOnIt = 0
      try { await b.start(); await b.setUserAgent(ua(o.userAgent)); if (prepared) await b.prepare(prepared); everStarted = true } catch (e) { if (browser === b) browser = null; await b.close(); throw e }
    }
    await browser.resize(width)
    return browser
  }
  // An abort ends the sweep now, not at the next page: killing the browser
  // rejects whatever call the sweep is waiting on.
  const onAbort = () => { if (browser) browser.kill(new Error('the sweep was aborted')) }
  if (o.signal) o.signal.addEventListener('abort', onAbort, { once: true })

  try {
    let audited = 0
    while (queue.length && (o.maxPages === 0 || audited < o.maxPages)) {
      const { url, depth } = queue.shift()
      if (!looksLikePage(url)) { report.skipped.push({ url, why: 'not a page by its extension' }); continue }
      if (o.publicOnly) { try { await assertPublicHost(url) } catch (e) { report.skipped.push({ url, why: e.message }); continue } }
      if (aborted()) break
      audited++
      // --restart-every: a new browser between pages, never between the widths
      // of one, so what the old one had gathered goes back to the machine.
      if (browser && o.restartEvery && pagesOnIt >= o.restartEvery) await retire()
      const page = { url, title: '', results: [] }
      if (o.onPage) o.onPage(page, 'start')
      let discovered = null
      // The page's source is read once, at the first width that gets as far as
      // the checks, and every failing element on the page is given its line.
      let index
      const place = async (b, items) => {
        if (index === undefined) { let html = null; try { html = await b.evaluate(SOURCE) } catch {} index = html ? indexSource(html) : null }
        for (const n of items) { n.line = n.at ? lineFor(index, n.at) : null; delete n.at }
      }
      // A browser that dies under a page may have been brought down by the
      // page before it, whose tab was still open while this one began to
      // load. So the first time it happens to a page, that width is tried
      // once more in the new browser: an innocent page is then audited, and
      // one that kills its own tab does so again and is recorded.
      let triedAgain = false
      for (let i = 0; i < o.widths.length; i++) {
        const width = o.widths[i]
        if (aborted()) break
        try {
          const b = await browserAt(width)
          const opened = await b.open(url, o.timeout)
          if (!/html/i.test(opened.type)) { report.skipped.push({ url, why: `content type ${opened.type}` }); page.results = []; break }
          if (!sameOrigin(opened.url, url)) { report.skipped.push({ url, why: `redirected off-site to ${opened.url}` }); page.results = []; break }
          if (o.publicOnly && opened.url !== url) { try { await assertPublicHost(opened.url) } catch (e) { report.skipped.push({ url, why: e.message }); page.results = []; break } }
          page.title = opened.title
          // The site sent a signed-in sweep to its sign-in page: the session has
          // ended (expired, or signed out elsewhere). Said once, loudly, and in
          // the report - every page after this is a signed-out page.
          if (session && session.login && !report.sessionLost && isSignInPage(opened.url, session.login) && !isSignInPage(url, session.login)) {
            report.sessionLost = { at: url }
            log(`warning: ${url} opened the sign-in page - the session has ended, and pages from here on are swept signed out`)
          }
          if (o.html) await b.evaluate(`document.documentElement.setAttribute(${JSON.stringify(o.html[0])}, ${JSON.stringify(o.html[1])}); true`)
          if (o.list) { if (!discovered) discovered = await b.evaluate(LINKS); continue }
          const axe = await b.work(`${axeSource};\n${AXE_RUN(o.tags)}`)
          await place(b, axe.violations.flatMap((v) => v.nodes))
          // The links come from the first width that gets this far, so a page
          // that fails at one width still leads the crawl on.
          if (o.crawl && !discovered) discovered = await b.evaluate(LINKS)
          page.results.push({ width, violations: axe.violations, incomplete: axe.incomplete })
          if (!o.quiet) log(`${url} @${width}: ${axe.violations.length} rule${axe.violations.length === 1 ? '' : 's'} / ${axe.violations.reduce((n, v) => n + v.nodes.length, 0)} nodes failing`)
        } catch (e) {
          // This page at this width and nothing more: a load that timed out, a
          // tab that crashed, a browser that stopped answering. It is recorded
          // and the sweep moves on. A browser that has never once started is
          // not a page's fault, and there is nothing to move on with.
          if (aborted()) break
          if (!everStarted) throw e
          if (e.died && !triedAgain) { triedAgain = true; i--; continue }
          page.results.push({ width, error: e.message })
        }
      }
      for (let attempt = 0; o.reflow && page.results.length && !aborted() && attempt < 2; attempt++) {
        try {
          const b = await browserAt(320)
          const opened = await b.open(url, o.timeout)
          if (o.html) await b.evaluate(`document.documentElement.setAttribute(${JSON.stringify(o.html[0])}, ${JSON.stringify(o.html[1])}); true`)
          if (/html/i.test(opened.type)) { page.reflow = await b.work(REFLOW); await place(b, page.reflow.clipped); if (!o.quiet && (page.reflow.overflow || page.reflow.clipped.length)) log(`${url} @320 reflow: overflow ${page.reflow.overflow}px, ${page.reflow.clipped.length} clipped`) }
          break
        } catch (e) {
          if (e.died && !triedAgain && !aborted()) { triedAgain = true; continue }
          page.reflow = { error: e.message }
          break
        }
      }
      if (aborted()) break // the page it was on is not reported half done
      pagesOnIt++
      if (o.list && o.crawl) console.log(url)
      if (page.results.length || o.list) report.pages.push(page)
      if (o.onPage) o.onPage(page, 'done')
      if (o.onQueue) o.onQueue(audited, queue.length)
      if (o.crawl && depth < o.depth) {
        for (const href of discovered || []) {
          const n = normalizeUrl(href, url)
          if (!n || seen.has(n) || !sameOrigin(n, url) || !looksLikePage(n)) continue
          seen.add(n)
          const hit = exclude.find((r) => r.test(n))
          if (hit) { report.skipped.push({ url: n, why: hit === SIGNED_IN_EXCLUDE ? 'a log-out link, not followed while signed in' : `matches --exclude ${hit.source}` }); continue }
          queue.push({ url: n, depth: depth + 1 })
        }
      }
      if (o.delay) await sleep(o.delay)
    }
    if (aborted()) report.aborted = true
    else if (queue.length && o.maxPages) report.capped = { atPages: o.maxPages, left: queue.length }
  } finally {
    if (o.signal) o.signal.removeEventListener('abort', onAbort)
    await retire()
    if (egress) { report.refused = egress.refused; await egress.close() }
  }
  if (o.list) return { report, exit: 0 }
  if (!report.pages.length) {
    if (report.aborted) throw new Error('the sweep was aborted before any page was audited')
    const why = report.skipped.map((k) => `  ${k.url} — ${k.why}`).join('\n')
    throw new Error(`no page was audited${why ? ':\n' + why : ''}`)
  }

  report.summary = summarize(report)
  if (o.json) writeFileSync(o.json, JSON.stringify(report, null, 1))
  if (o.report) writeFileSync(o.report, renderHtml(report))
  const found = report.summary.violationNodes > 0 || report.summary.reflowPages > 0
  return { report, exit: found && o.failOn === 'any' ? 1 : 0 }
}

export function summarize(report) {
  const byRule = new Map()
  let violationNodes = 0, reflowPages = 0, errors = 0
  for (const p of report.pages) {
    for (const r of p.results) {
      if (r.error) { errors++; continue }
      for (const v of r.violations) {
        violationNodes += v.nodes.length
        const e = byRule.get(v.id) || { id: v.id, impact: v.impact, help: v.help, helpUrl: v.helpUrl, tags: v.tags, nodes: 0, pages: new Set() }
        e.nodes += v.nodes.length; e.pages.add(p.url); byRule.set(v.id, e)
      }
    }
    if (p.reflow && !p.reflow.error && (p.reflow.overflow > 0 || p.reflow.clipped.length)) reflowPages++
  }
  const rules = [...byRule.values()].map((e) => ({ ...e, pages: e.pages.size })).sort((a, b) => b.nodes - a.nodes)
  return { pages: report.pages.length, widths: report.options.widths, violationNodes, rules, reflowPages, errors, skipped: report.skipped.length }
}

export function formatSummary(report) {
  const s = report.summary
  const lines = [`${s.pages} page${s.pages === 1 ? '' : 's'} at ${s.widths.join(', ')}px — ${s.violationNodes} node${s.violationNodes === 1 ? '' : 's'} failing across ${s.rules.length} rule${s.rules.length === 1 ? '' : 's'}${report.options.reflow ? `; reflow problems on ${s.reflowPages}` : ''}${s.errors ? `; ${s.errors} page load${s.errors === 1 ? '' : 's'} failed` : ''}${s.skipped ? `; ${s.skipped} skipped` : ''}${report.refused ? `; ${report.refused} request${report.refused === 1 ? '' : 's'} to non-public addresses refused` : ''}${report.capped ? `; stopped at ${report.capped.atPages} pages with ${report.capped.left} left` : ''}${report.options.signedIn ? `; ${report.options.signedIn}` : ''}${report.sessionLost ? `; the session ended at ${report.sessionLost.at}` : ''}.`]
  for (const r of s.rules) lines.push(`  ${String(r.nodes).padStart(5)}  ${r.id.padEnd(32)} ${r.impact.padEnd(9)} ${r.pages} page${r.pages === 1 ? '' : 's'}  ${r.help}`)
  return lines.join('\n')
}

// ── the HTML report ─────────────────────────────────────────────────────────
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

export function renderHtml(report) {
  const s = report.summary || summarize(report)
  const host = (() => { try { return new URL(report.pages[0]?.url || 'http://-').host } catch { return '' } })()
  const when = new Date(report.generated).toUTCString()
  const ruleSections = s.rules.map((r) => {
    const rows = []
    for (const p of report.pages) for (const res of p.results) if (!res.error) for (const v of res.violations) if (v.id === r.id) for (const n of v.nodes) rows.push(`<tr><td><a href="${esc(p.url)}">${esc(p.url)}</a></td><td>${res.width}</td><td><code>${esc(n.target)}</code>${n.line ? `<br><small>line ${n.line}</small>` : ''}</td><td><pre>${esc(n.fix)}</pre></td></tr>`)
    return `<section aria-labelledby="r-${esc(r.id)}"><h3 id="r-${esc(r.id)}">${esc(r.id)} <span class="impact ${esc(r.impact)}">${esc(r.impact)}</span></h3>
<p>${esc(r.help)}. ${r.nodes} element${r.nodes === 1 ? '' : 's'} on ${r.pages} page${r.pages === 1 ? '' : 's'}. <a href="${esc(r.helpUrl)}">How to fix it (axe-core)</a>. WCAG: ${esc(r.tags.filter((t) => /^wcag\d{3,}$/.test(t)).map((t) => t.replace(/^wcag(\d)(\d)(\d+)$/, '$1.$2.$3')).join(', ') || 'A/AA')}.</p>
<div class="wide"><table><caption>Where ${esc(r.id)} fails</caption><thead><tr><th scope="col">Page</th><th scope="col">Width</th><th scope="col">Element</th><th scope="col">What to change</th></tr></thead><tbody>${rows.join('')}</tbody></table></div></section>`
  }).join('\n')
  const pageRows = report.pages.map((p) => {
    const counts = p.results.map((res) => res.error ? `${res.width}px: failed to load (${esc(res.error)})` : `${res.width}px: ${res.violations.reduce((n, v) => n + v.nodes.length, 0)}`).join('<br>')
    const reflow = p.reflow ? (p.reflow.error ? 'not checked' : (p.reflow.overflow ? `${p.reflow.overflow}px sideways overflow` : 'fits') + (p.reflow.clipped.length ? `; ${p.reflow.clipped.length} clipped under text spacing` : '')) : ''
    return `<tr><td><a href="${esc(p.url)}">${esc(p.title || p.url)}</a><br><small>${esc(p.url)}</small></td><td>${counts}</td>${report.options.reflow ? `<td>${reflow}</td>` : ''}</tr>`
  }).join('')
  const skipped = report.skipped.length ? `<h2 id="skipped">Skipped</h2><ul>${report.skipped.map((k) => `<li>${esc(k.url)} — ${esc(k.why)}</li>`).join('')}</ul>` : ''
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>WCAG sweep — ${esc(host)}</title>
<style>
:root{color-scheme:light dark;--ink:#1a2d42;--bg:#fff;--line:#d5dde6;--muted:#4d5c6b;--crit:#8b1a1a;--ser:#8a4b00;--mod:#5b5b00;--min:#2a5580}
@media(prefers-color-scheme:dark){:root{--ink:#e8eef5;--bg:#0f1a26;--line:#2d3b4b;--muted:#aab6c4;--crit:#ff9a9a;--ser:#ffc98a;--mod:#e6e68a;--min:#9ec4ea}}
body{margin:0;padding:1.5rem 1rem 4rem;font:16px/1.5 system-ui,sans-serif;color:var(--ink);background:var(--bg);max-width:72rem;margin-inline:auto}
h1{font-size:1.6rem;margin:.2rem 0}h2{margin-top:2.2rem;border-top:1px solid var(--line);padding-top:1rem}h3{margin:1.8rem 0 .3rem}
table{border-collapse:collapse;width:100%;margin:.6rem 0}th,td{text-align:left;vertical-align:top;border:1px solid var(--line);padding:.4rem .5rem;font-size:.92rem}th{background:color-mix(in srgb,var(--ink) 6%,var(--bg))}
caption{text-align:left;font-weight:600;padding:.3rem 0}pre{white-space:pre-wrap;margin:0;font-size:.85rem}code{font-size:.85rem;overflow-wrap:anywhere}
.impact{font-size:.75rem;text-transform:uppercase;letter-spacing:.05em;padding:.1rem .45rem;border:1px solid currentColor;border-radius:.3rem;vertical-align:middle}
.critical{color:var(--crit)}.serious{color:var(--ser)}.moderate{color:var(--mod)}.minor{color:var(--min)}
.lede{color:var(--muted)}.ok{font-weight:600}a{color:inherit}
td a,td code,td small{overflow-wrap:anywhere}.wide{overflow-x:auto}.wide>table{margin:.6rem 0}td .impact{display:inline-block;margin-top:.25rem}
.skip{position:absolute;left:-999px}.skip:focus{position:static}
:focus-visible{outline:3px solid currentColor;outline-offset:2px}
</style>
</head>
<body>
<a class="skip" href="#summary">Skip to summary</a>
<header><h1>WCAG 2.2 sweep of ${esc(host)}</h1><p class="lede">${esc(when)} · ${s.pages} page${s.pages === 1 ? '' : 's'} at ${esc(s.widths.join(', '))}px · ${esc(report.axe)} · rules ${esc(report.options.tags.join(', '))}${report.options.html ? ` · with <code>&lt;html ${esc(report.options.html[0])}="${esc(report.options.html[1])}"&gt;</code>` : ''}${report.options.signedIn ? ` · ${esc(report.options.signedIn)}` : ''}</p></header>
<main>
<h2 id="summary">Summary</h2>
${s.violationNodes === 0 ? `<p class="ok">No violations of the WCAG 2.2 A and AA rules axe-core can test, on any page at any width.</p>` : `<p><strong>${s.violationNodes}</strong> element${s.violationNodes === 1 ? '' : 's'} fail${s.violationNodes === 1 ? 's' : ''} across <strong>${s.rules.length}</strong> rule${s.rules.length === 1 ? '' : 's'}.</p>`}
${report.options.reflow ? `<p>Reflow at 320px: ${s.reflowPages === 0 ? 'every page fits and nothing clips under WCAG text spacing.' : `<strong>${s.reflowPages}</strong> page${s.reflowPages === 1 ? '' : 's'} with sideways overflow or clipped text.`}</p>` : ''}
${report.refused ? `<p>The pages asked for ${report.refused} resource${report.refused === 1 ? '' : 's'} at addresses that are not on the public internet. Those were refused and not loaded, so anything they would have added to a page was not audited.</p>` : ''}
${report.sessionLost ? `<p><strong>The session ended</strong> at <a href="${esc(report.sessionLost.at)}">${esc(report.sessionLost.at)}</a>, which opened the sign-in page: that page and those after it were swept signed out. Sign in again and sweep from there.</p>` : ''}
${report.capped ? `<p>The sweep stopped at ${report.capped.atPages} pages with ${report.capped.left} more discovered. Raise <code>--max-pages</code> to go further.</p>` : ''}
<p class="lede">What a machine can test is necessary, not sufficient: keyboard order, meaningful names, captions and the sense of the text still need a person. A clean run here means the automated half is clean.</p>
${s.rules.length ? `<div class="wide"><table><caption>By rule</caption><thead><tr><th scope="col">Rule</th><th scope="col">Found</th><th scope="col">What it means</th></tr></thead><tbody>${s.rules.map((r) => `<tr><td><a href="#r-${esc(r.id)}">${esc(r.id)}</a><br><span class="impact ${esc(r.impact)}">${esc(r.impact)}</span></td><td>${r.nodes} element${r.nodes === 1 ? '' : 's'} on ${r.pages} page${r.pages === 1 ? '' : 's'}</td><td>${esc(r.help)}</td></tr>`).join('')}</tbody></table></div>` : ''}
<h2 id="pages">Pages</h2>
<div class="wide"><table><caption>Failing elements per page and width</caption><thead><tr><th scope="col">Page</th><th scope="col">Failing elements</th>${report.options.reflow ? '<th scope="col">Reflow at 320px</th>' : ''}</tr></thead><tbody>${pageRows}</tbody></table></div>
${s.rules.length ? `<h2 id="findings">Findings</h2>${ruleSections}` : ''}
${skipped}
</main>
<footer><p class="lede">Generated by <a href="https://github.com/evomedia-net/evo.snippets/tree/main/wcag-sweep">wcag-sweep ${esc(VERSION)}</a>, an evomedia.net snippet, MIT. axe-core is © Deque Systems, MPL-2.0.</p></footer>
</body>
</html>
`
}

// ── main ────────────────────────────────────────────────────────────────────
const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  let o
  try { o = parseArgs(process.argv.slice(2)) } catch (e) { console.error(`wcag-sweep: ${e.message}`); process.exit(2) }
  if (o.help) { console.log(HELP); process.exit(0) }
  if (o.version) { console.log(VERSION); process.exit(0) }
  try {
    const { report, exit } = await sweep(o)
    if (!o.list) {
      console.log(formatSummary(report))
      if (o.json) console.log(`JSON: ${o.json}`)
      if (o.report) console.log(`Report: ${o.report}`)
    }
    process.exit(exit)
  } catch (e) {
    console.error(`wcag-sweep: ${e.message}`)
    process.exit(2)
  }
}
