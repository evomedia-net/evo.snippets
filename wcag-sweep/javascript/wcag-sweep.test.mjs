// evomedia.net Snippets — https://github.com/evomedia-net/evo.snippets
// Created by Kelly Michels · kelly@evomedia.net
// Licensed under the MIT License. See LICENSE.
//
// Unit tests for the parts of wcag-sweep that need no browser: argument
// parsing, URL canonicalisation, the public-address guard, the summary and
// the HTML report. Run with `node --test` from this folder.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer, request } from 'node:http'
import { parseArgs, UsageError, normalizeUrl, sameOrigin, looksLikePage, isPrivateAddress, assertPublicHost, chromeCandidates, startEgressFilter, Browser, findChrome, summarize, formatSummary, renderHtml, AXE_SHA256, AXE_VERSION, DEFAULT_TAGS, HELP } from './wcag-sweep.mjs'
import { parseHeader, SIGNED_IN_EXCLUDE, withHeaders, domainMatch, toCookieParams, seedStorageScript, writeSession, readSession, isSignInPage, sweep, captureSession } from './wcag-sweep.mjs'
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { publicAddresses, isLocalName, requestAt, readSitemap } from './wcag-sweep.mjs'
import { indexSource, lineFor } from './wcag-sweep.mjs'
import { createServer as createTcpServer } from 'node:net'
import { tmpdir } from 'node:os'

const HERE = dirname(fileURLToPath(import.meta.url))

test('arguments: positional URLs and every option', () => {
  const o = parseArgs(['https://a.test/', '--crawl', '--max-pages', '5', '--depth', '1', '--width', '1280, 375', '--html', 'data-a11y=on', '--tags', 'wcag2a,wcag2aa', '--reflow', '--public-only', '--json', 'r.json', '--report', 'r.html', '--quiet', '--fail-on', 'none', '--chrome', 'C:/x/chrome.exe', '--delay', '0'])
  assert.deepEqual(o.urls, ['https://a.test/'])
  assert.equal(o.crawl, true); assert.equal(o.maxPages, 5); assert.equal(o.depth, 1)
  assert.deepEqual(o.widths, [1280, 375]); assert.deepEqual(o.html, ['data-a11y', 'on'])
  assert.deepEqual(o.tags, ['wcag2a', 'wcag2aa']); assert.equal(o.reflow, true); assert.equal(o.publicOnly, true)
  assert.equal(o.json, 'r.json'); assert.equal(o.report, 'r.html'); assert.equal(o.quiet, true); assert.equal(o.failOn, 'none'); assert.equal(o.delay, 0)
})

test('arguments: defaults are WCAG 2.2 A/AA at 1280px, 25 pages, depth 2, fail on any', () => {
  const o = parseArgs(['https://a.test/'])
  assert.deepEqual(o.tags, DEFAULT_TAGS); assert.deepEqual(o.widths, [1280]); assert.equal(o.maxPages, 25); assert.equal(o.depth, 2); assert.equal(o.failOn, 'any'); assert.equal(o.publicOnly, false)
})

test('arguments: every help spelling, and usage errors name the flag', () => {
  for (const h of ['-help', '--help', '-h', '--h', '-?']) assert.equal(parseArgs([h]).help, true)
  assert.throws(() => parseArgs(['--width', 'wide']), UsageError)
  assert.throws(() => parseArgs(['--html', 'nope']), UsageError)
  assert.throws(() => parseArgs(['--fail-on', 'sometimes']), UsageError)
  assert.throws(() => parseArgs(['--bogus']), /unknown option --bogus/)
  assert.throws(() => parseArgs(['--json']), /needs a value/)
  assert.match(HELP, /--public-only/)
})

test('urls: one spelling per page', () => {
  assert.equal(normalizeUrl('https://A.test/index.html#top'), 'https://a.test/')
  assert.equal(normalizeUrl('https://a.test/docs/index.htm'), 'https://a.test/docs/')
  assert.equal(normalizeUrl('https://a.test'), 'https://a.test/')
  assert.equal(normalizeUrl('/about.html', 'https://a.test/blog/'), 'https://a.test/about.html')
  assert.equal(normalizeUrl('mailto:x@a.test'), null)
  assert.equal(normalizeUrl('javascript:void(0)', 'https://a.test/'), null)
  assert.equal(normalizeUrl('not a url'), null)
})

test('urls: same origin and page-shaped', () => {
  assert.equal(sameOrigin('https://a.test/x', 'https://a.test/y'), true)
  assert.equal(sameOrigin('https://a.test/x', 'https://b.test/x'), false)
  assert.equal(sameOrigin('https://a.test/x', 'http://a.test/x'), false)
  assert.equal(looksLikePage('https://a.test/page'), true)
  assert.equal(looksLikePage('https://a.test/page.html'), true)
  for (const f of ['brochure.pdf', 'photo.JPG', 'style.css', 'app.js', 'data.json', 'sitemap.xml', 'robots.txt', 'clip.mp4']) assert.equal(looksLikePage(`https://a.test/${f}`), false, f)
})

test('guard: private, loopback, link-local and CGNAT ranges, v4 and v6', () => {
  for (const ip of ['10.0.0.1', '172.16.0.1', '172.31.255.254', '192.168.50.1', '127.0.0.1', '169.254.169.254', '0.0.0.0', '100.64.0.1', '::1', 'fc00::1', 'fd12::1', 'fe80::1', '::ffff:192.168.1.2', 'not-an-ip']) assert.equal(isPrivateAddress(ip), true, ip)
  for (const ip of ['8.8.8.8', '52.1.28.159', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '::ffff:8.8.8.8']) assert.equal(isPrivateAddress(ip), false, ip)
})

test('guard: reserved and multicast ranges, and IPv4 carried inside IPv6 however it is written', () => {
  for (const ip of ['224.0.0.1', '239.255.255.250', '240.0.0.1', '255.255.255.255', '198.18.0.1', '198.19.255.254', '192.0.0.8', '::', '::ffff:c0a8:102', '::ffff:7f00:1', '::127.0.0.1', '64:ff9b::c0a8:101', '64:ff9b::10.0.0.1', '2002:c0a8:101::1', '2002:0a00:0001::', 'ff02::1', 'fe80::1%eth0']) assert.equal(isPrivateAddress(ip), true, ip)
  for (const ip of ['198.20.0.1', '192.0.1.1', '223.255.255.254', '64:ff9b::808:808', '2002:808:808::1', '2001:4860:4860::8888']) assert.equal(isPrivateAddress(ip), false, ip)
})

test('guard: localhost names and literal private hosts are refused without a lookup', async () => {
  await assert.rejects(assertPublicHost('http://localhost:5193/'), /not a public host/)
  await assert.rejects(assertPublicHost('http://dev.localhost/'), /not a public host/)
  await assert.rejects(assertPublicHost('http://router.local/'), /not a public host/)
  await assert.rejects(assertPublicHost('http://192.168.50.1/'), /not public/)
  await assert.rejects(assertPublicHost('http://[::1]/'), /not public/)
})

test('browser: candidates per platform, and the environment override comes first', () => {
  const win = chromeCandidates('win32', { PROGRAMFILES: 'C:/PF', 'PROGRAMFILES(X86)': 'C:/PF86', LOCALAPPDATA: 'C:/LA' })
  assert.ok(win.some((p) => /Google.Chrome.Application.chrome\.exe$/.test(p)))
  assert.ok(win.some((p) => /Microsoft.Edge.Application.msedge\.exe$/.test(p)))
  assert.equal(chromeCandidates('darwin', {})[0], '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
  assert.ok(chromeCandidates('linux', { PATH: '/usr/bin:/snap/bin' }).includes('/usr/bin/chromium'))
  assert.equal(chromeCandidates('linux', { PATH: '', WCAG_SWEEP_CHROME: '/opt/chrome' })[0], '/opt/chrome')
})

test('vendored axe-core matches the pinned version and checksum', () => {
  const src = readFileSync(join(HERE, 'vendor', 'axe-core', 'axe.min.js'), 'utf8')
  assert.equal(createHash('sha256').update(src).digest('hex'), AXE_SHA256)
  assert.match(src, new RegExp(`axe v${AXE_VERSION.replace(/\./g, '\\.')}`)) // the banner Deque ships
  assert.ok(src.includes(`axe.version="${AXE_VERSION}"`))
  assert.match(readFileSync(join(HERE, 'vendor', 'axe-core', 'VERSION.txt'), 'utf8'), new RegExp(`${AXE_VERSION}[\\s\\S]*${AXE_SHA256}`))
})

const sample = () => ({
  tool: 'wcag-sweep', version: 'test', generated: '2026-10-09T00:00:00.000Z', axe: 'axe-core test',
  options: { widths: [1280, 375], tags: DEFAULT_TAGS, html: null, crawl: false, maxPages: 25, depth: 2, reflow: true, publicOnly: false },
  skipped: [{ url: 'https://a.test/brochure.pdf', why: 'not a page by its extension' }],
  pages: [
    { url: 'https://a.test/', title: 'Home', results: [
      { width: 1280, violations: [{ id: 'color-contrast', impact: 'serious', help: 'Elements must meet minimum color contrast ratio thresholds', helpUrl: 'https://dequeuniversity.com/rules/axe/4.11/color-contrast', tags: ['wcag2aa', 'wcag143'], nodes: [{ target: '.hint', html: '<span class="hint">x</span>', fix: 'Fix any of the following:\n  Element has insufficient color contrast of 3.4' }] }], incomplete: [] },
      { width: 375, violations: [], incomplete: [] },
    ], reflow: { overflow: 0, clipped: [] } },
    { url: 'https://a.test/about', title: 'About <us>', results: [{ width: 1280, violations: [], incomplete: [] }, { width: 375, error: 'timed out after 30000 ms' }], reflow: { overflow: 42, clipped: [{ target: 'li.card', text: 'August' }] } },
  ],
})

test('summary: counts nodes, rules, pages, reflow problems, errors and skips', () => {
  const r = sample(); r.summary = summarize(r)
  assert.equal(r.summary.pages, 2); assert.equal(r.summary.violationNodes, 1); assert.equal(r.summary.rules.length, 1)
  assert.equal(r.summary.rules[0].pages, 1); assert.equal(r.summary.reflowPages, 1); assert.equal(r.summary.errors, 1); assert.equal(r.summary.skipped, 1)
  const text = formatSummary(r)
  assert.match(text, /2 pages at 1280, 375px — 1 node failing across 1 rule; reflow problems on 1; 1 page load failed; 1 skipped\./)
  assert.match(text, /color-contrast\s+serious\s+1 page/)
})

test('report: self-contained, escaped, and says what it checked', () => {
  const r = sample(); r.summary = summarize(r)
  const html = renderHtml(r)
  assert.match(html, /^<!DOCTYPE html>/)
  assert.doesNotMatch(html, /<script/)
  assert.doesNotMatch(html, /<link/)
  assert.match(html, /<title>WCAG sweep — a\.test<\/title>/)
  assert.match(html, /About &lt;us&gt;/)                      // titles are escaped
  assert.match(html, /id="r-color-contrast"/)                 // a section per rule
  assert.match(html, /WCAG: 1\.4\.3/)                         // the criterion, from the axe tag
  assert.match(html, /42px sideways overflow; 1 clipped under text spacing/)
  assert.match(html, /timed out after 30000 ms/)
  assert.match(html, /brochure\.pdf — not a page by its extension/)
  assert.match(html, /Skip to summary/)
  // Reflow (1.4.10): only long tokens (URLs, selectors) may break, each table
  // sits in its own sideways-scrolling box, and By rule is three columns.
  assert.match(html, /td a,td code,td small\{overflow-wrap:anywhere\}/)
  assert.doesNotMatch(html, /th,td\{[^}]*overflow-wrap/)
  assert.equal((html.match(/<div class="wide"><table>/g) || []).length, (html.match(/<table>/g) || []).length)
  assert.doesNotMatch(html, /tabindex/)
  assert.match(html, /<th scope="col">Rule<\/th><th scope="col">Found<\/th><th scope="col">What it means<\/th>/)
  assert.match(html, /<span class="impact serious">serious<\/span><\/td><td>1 element on 1 page<\/td>/)
  // Focus visible in both schemes, in the text's own colour, not left to the browser.
  assert.match(html, /:focus-visible\{outline:3px solid currentColor/)
  const clean = sample(); clean.pages[0].results[0].violations = []; clean.pages[1].reflow = { overflow: 0, clipped: [] }; clean.summary = summarize(clean)
  assert.match(renderHtml(clean), /No violations of the WCAG 2\.2 A and AA rules/)
})

// ── the egress filter ───────────────────────────────────────────────────────
const listen = (server, host = '127.0.0.1') => new Promise((r) => server.listen(0, host, () => r(server.address().port)))
function target(host = '127.0.0.1') {
  const hits = []
  const server = createServer((req, res) => { hits.push({ path: req.url, host: req.headers.host }); res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('reached') })
  return { server, hits, listen: () => listen(server, host) }
}
function viaProxy(proxyPort, url, hostHeader) {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: proxyPort, path: url, headers: { host: hostHeader } }, (res) => { let b = ''; res.on('data', (c) => { b += c }); res.on('end', () => resolve({ status: res.statusCode, body: b })) })
    req.on('error', reject); req.end()
  })
}
function tunnel(proxyPort, authority) {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: proxyPort, method: 'CONNECT', path: authority })
    req.on('connect', (res, socket) => resolve({ status: res.statusCode, socket }))
    req.on('response', (res) => resolve({ status: res.statusCode }))
    req.on('error', reject); req.end()
  })
}

test('egress filter: refuses private addresses by literal, by name and by what a name resolves to, for http and CONNECT', async () => {
  const t = target(); const port = await t.listen()
  const seen = []
  const f = await startEgressFilter({ resolve: async (h) => h === 'sneaky.test' ? [{ address: '8.8.8.8' }, { address: '127.0.0.1' }] : [{ address: '127.0.0.1' }], onRefuse: (host) => seen.push(host) })
  try {
    for (const host of ['127.0.0.1', 'localhost', 'sneaky.test', 'router.local']) {
      const r = await viaProxy(f.port, `http://${host}:${port}/x`, `${host}:${port}`)
      assert.equal(r.status, 403, host)
      assert.doesNotMatch(r.body, /127\.0\.0\.1/, 'the refusal does not echo what the name resolved to')
      assert.equal((await tunnel(f.port, `${host}:${port}`)).status, 403, `CONNECT ${host}`)
    }
    assert.equal((await tunnel(f.port, `[::1]:${port}`)).status, 403)
    assert.equal(t.hits.length, 0, 'nothing reached the private target')
    assert.equal(f.refused, 9)
    assert.deepEqual([...new Set(seen)].sort(), ['127.0.0.1', '::1', 'localhost', 'router.local', 'sneaky.test'])
  } finally { await f.close(); t.server.close() }
})

test('egress filter: passes public traffic to the address it checked, Host header intact, and tunnels CONNECT', async () => {
  const t = target(); const port = await t.listen()
  // ok.test does not exist in real DNS: reaching the target proves the filter
  // connected to the address it vetted rather than looking the name up again.
  const f = await startEgressFilter({ resolve: async () => [{ address: '127.0.0.1' }], isPrivate: () => false })
  try {
    const r = await viaProxy(f.port, `http://ok.test:${port}/page?q=1`, `ok.test:${port}`)
    assert.equal(r.status, 200); assert.equal(r.body, 'reached')
    assert.deepEqual(t.hits[0], { path: '/page?q=1', host: `ok.test:${port}` })
    const c = await tunnel(f.port, `ok.test:${port}`)
    assert.equal(c.status, 200)
    const body = await new Promise((resolve) => { let b = ''; c.socket.on('data', (d) => { b += d }); c.socket.on('end', () => resolve(b)); c.socket.write(`GET /tunnelled HTTP/1.1\r\nHost: ok.test\r\nConnection: close\r\n\r\n`) })
    assert.match(body, /^HTTP\/1\.1 200 [\s\S]*\r\n\r\n[\s\S]*reached/) // chunked: the body ends in its terminator, not the text
    assert.equal(t.hits[1].path, '/tunnelled')
    assert.equal(f.refused, 0)
    assert.equal((await tunnel(f.port, 'no-port.test')).status, 400)
    assert.equal((await viaProxy(f.port, '/relative', 'x')).status, 400)
  } finally { await f.close(); t.server.close() }
})

test('egress filter: close() ends open tunnels', async () => {
  const echo = createServer(); echo.on('connection', (s) => s.pipe(s))
  const port = await listen(echo)
  const f = await startEgressFilter({ resolve: async () => [{ address: '127.0.0.1' }], isPrivate: () => false })
  const c = await tunnel(f.port, `ok.test:${port}`)
  assert.equal(c.status, 200)
  const closed = new Promise((r) => c.socket.on('close', r))
  await f.close()
  await closed
  echo.close()
})

// The filter only helps if the browser really sends everything through it.
// A page served as page.test links to trap.test (127.0.0.2), to 127.0.0.2
// directly, to localhost, and fetches and frames the trap. With everything
// allowed the trap is reached - which proves this test can fail; with the
// filter's rules nothing private is.
let chrome = null
try { chrome = findChrome() } catch {}
test('egress filter: a real browser sends every request through it, loopback included', { skip: chrome ? false : 'no Chrome, Edge or Chromium here' }, async () => {
  const trap = target('127.0.0.2'); const trapPort = await trap.listen()
  const pageHits = []
  const page = createServer((req, res) => {
    pageHits.push(req.url)
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' })
      return res.end(`<!doctype html><html lang="en"><head><title>probe</title><link rel="stylesheet" href="/own.css"></head><body>
<img src="http://trap.test:${trapPort}/by-name" alt=""><img src="http://127.0.0.2:${trapPort}/by-address" alt="">
<img src="http://localhost:${page.address().port}/via-localhost" alt="">
<iframe title="frame" src="http://127.0.0.2:${trapPort}/frame"></iframe>
<script>fetch('http://trap.test:${trapPort}/fetch').catch(() => {})</script></body></html>`)
    }
    res.writeHead(200, { 'Content-Type': 'text/css' }); res.end('body{}')
  })
  const pagePort = await listen(page)
  const resolve = async (h) => { if (h === 'page.test') return [{ address: '127.0.0.1' }]; if (h === 'trap.test') return [{ address: '127.0.0.2' }]; throw new Error('offline in this test') }
  const visit = async (isPrivate) => {
    const f = await startEgressFilter({ resolve, isPrivate })
    const b = new Browser(chrome, 1280, f.chromeFlags())
    try {
      await b.start()
      const opened = await b.open(`http://page.test:${pagePort}/`, 15000)
      await new Promise((r) => setTimeout(r, 1500))
      return { title: opened.title, refused: f.refused }
    } finally { await b.close(); await f.close() }
  }
  try {
    const open = await visit(() => false)
    assert.equal(open.title, 'probe')
    assert.ok(trap.hits.length > 0, 'with everything allowed the trap is reached, so the guarded run below means something')
    trap.hits.length = 0; pageHits.length = 0

    const guarded = await visit((a) => a !== '127.0.0.1')
    assert.equal(guarded.title, 'probe', 'the page itself still loads')
    assert.ok(pageHits.includes('/own.css'), 'the page\'s own resources still load')
    assert.deepEqual(trap.hits, [], 'nothing reached a private address')
    assert.ok(!pageHits.includes('/via-localhost'), 'localhost was not reached either')
    assert.ok(guarded.refused >= 4, `refused ${guarded.refused}`)
  } finally { trap.server.close(); page.close() }
})

// ── signing in (#43) ────────────────────────────────────────────────────────

test('arguments: signing in, exclusions, and a whole site', () => {
  const o = parseArgs(['https://a.test/', '--login', 'https://a.test/login', '--session', 's.json', '--header', 'Authorization: Basic eDp5', '--header', 'X-Env:staging', '--exclude', '/calendar/', '--exclude', 'print=1', '--max-pages', '0'])
  assert.equal(o.login, 'https://a.test/login'); assert.equal(o.session, 's.json')
  assert.deepEqual(o.headers, [['Authorization', 'Basic eDp5'], ['X-Env', 'staging']])
  assert.deepEqual(o.exclude, ['/calendar/', 'print=1']); assert.equal(o.maxPages, 0)
  const d = parseArgs(['https://a.test/'])
  assert.equal(d.login, null); assert.equal(d.session, null); assert.deepEqual(d.headers, []); assert.deepEqual(d.exclude, [])
})

test('arguments: a header that is not "Name: value", a bad pattern, a sign-in page that is not a URL', () => {
  for (const bad of [['--header', 'no colon'], ['--header', ': empty name'], ['--header', 'Bad Name: v'], ['--exclude', '('], ['--login', 'not a url']]) {
    assert.throws(() => parseArgs(['https://a.test/', ...bad]), UsageError, bad.join(' '))
  }
  assert.throws(() => parseHeader('X-A: one\r\nX-B: two'), /line break/)
  assert.ok(HELP.includes('--login <url>') && HELP.includes('--session <file>') && HELP.includes('--header <h: v>') && HELP.includes('--exclude <regex>'))
})

test('log-out links are recognised by the word standing alone, and nothing else is', () => {
  for (const u of ['https://a.test/logout', 'https://a.test/log-out', 'https://a.test/auth/signout', 'https://a.test/sign-off?next=/', 'https://a.test/user/logoff', 'https://a.test/logout.php', 'https://a.test/?action=logout', 'https://a.test/LogOut']) {
    assert.ok(SIGNED_IN_EXCLUDE.test(u), u)
  }
  for (const u of ['https://a.test/catalog-outdoor', 'https://a.test/blog/outing', 'https://a.test/signup', 'https://a.test/login', 'https://a.test/logouts-and-more-reading']) {
    assert.ok(!SIGNED_IN_EXCLUDE.test(u), u)
  }
})

test("headers: ours replace the page's by name, case-insensitively, and the rest pass through", () => {
  assert.deepEqual(withHeaders({ Accept: 'text/html', authorization: 'old' }, [['Authorization', 'new']]),
    [{ name: 'Accept', value: 'text/html' }, { name: 'Authorization', value: 'new' }])
})

test("cookies: kept only for the swept hosts, and given back without a session cookie's expiry", () => {
  assert.ok(domainMatch('app.a.test', '.a.test') && domainMatch('a.test', 'a.test') && !domainMatch('a.test', 'b.test') && !domainMatch('evila.test', 'a.test'))
  assert.deepEqual(toCookieParams([{ name: 's', value: 'v', domain: 'a.test', path: '/', expires: -1, session: true, httpOnly: true, secure: true, sameSite: 'Lax', size: 2, priority: 'Medium' },
    { name: 'p', value: 'w', domain: '.a.test', path: '/x', expires: 2e9, session: false }]),
  [{ name: 's', value: 'v', domain: 'a.test', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' },
    { name: 'p', value: 'w', domain: '.a.test', path: '/x', secure: false, httpOnly: false, expires: 2e9 }])
})

test('local storage is put back for its own origin only, and never over a value the page has', () => {
  const src = seedStorageScript({ 'https://a.test': { token: 'abc' } })
  const run = (origin, store) => {
    const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v } }
    new Function('localStorage', 'location', src)(localStorage, { origin })
    return store
  }
  assert.deepEqual(run('https://a.test', {}), { token: 'abc' })
  assert.deepEqual(run('https://a.test', { token: 'newer' }), { token: 'newer' })
  assert.deepEqual(run('https://b.test', {}), {})
})

test('session file: round trip, owner-only on POSIX, and a clear error for anything else', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wcag-sweep-test-'))
  try {
    const f = join(dir, 's.json')
    const s = { tool: 'wcag-sweep', format: 1, captured: '2026-10-11T00:00:00Z', login: 'https://a.test/login', cookies: [{ name: 'sid', value: 'x', domain: 'a.test', path: '/' }], localStorage: {} }
    writeSession(f, s)
    assert.deepEqual(readSession(f), s)
    if (process.platform !== 'win32') assert.equal(statSync(f).mode & 0o777, 0o600)
    assert.throws(() => readSession(join(dir, 'missing.json')), /no such file/)
    writeSession(f, { not: 'a session' })
    assert.throws(() => readSession(f), /not a wcag-sweep session file/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('the sign-in page is recognised whatever its query says', () => {
  assert.ok(isSignInPage('https://a.test/login?next=%2Fprivate', 'https://a.test/login'))
  assert.ok(isSignInPage('https://a.test/login/', 'https://a.test/login'))
  assert.ok(!isSignInPage('https://a.test/private', 'https://a.test/login'))
  assert.ok(!isSignInPage('https://b.test/login', 'https://a.test/login'))
})

// A site with a page behind its sign-in. The kept session reaches it; the
// log-out link is never followed; the header reaches the site and not the
// other host its page loads an image from; localStorage is put back. Then a
// session the site no longer accepts: the sweep says it ended.
test('signed in: a real browser sweeps the private page with a kept session', { skip: chrome ? false : 'no Chrome, Edge or Chromium here' }, async () => {
  const other = { hits: [] }
  const otherServer = createServer((req, res) => { other.hits.push(req.headers['x-test'] || null); res.writeHead(200, { 'Content-Type': 'image/gif' }); res.end(Buffer.from('R0lGODlhAQABAAAAACw=', 'base64')) })
  const otherPort = await listen(otherServer)
  const site = { hits: [], headers: [] }
  const html = (title, body) => `<!doctype html><html lang="en"><head><title>${title}</title></head><body><main><h1>${title}</h1>${body}</main></body></html>`
  const siteServer = createServer((req, res) => {
    site.hits.push(req.url); site.headers.push(req.headers['x-test'] || null)
    const signedIn = /(^|; )sid=ok($|;)/.test(req.headers.cookie || '')
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' })
      return res.end(html('Home', `<p><a href="/private">Private</a> <a href="/logout">Log out</a></p><img src="http://localhost:${otherPort}/pixel.gif" alt=""><script>document.title = 'Home ' + (localStorage.getItem('token') || 'none')</script>`))
    }
    if (req.url === '/private') {
      if (!signedIn) { res.writeHead(302, { Location: '/login?next=%2Fprivate' }); return res.end() }
      res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(html('Private', '<p>Only for people signed in.</p>'))
    }
    if (req.url.startsWith('/login')) { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(html('Sign in', '<form><label>Email <input name="e"></label></form>')) }
    res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(html('Bye', ''))
  })
  const port = await listen(siteServer)
  const base = `http://127.0.0.1:${port}`
  const dir = mkdtempSync(join(tmpdir(), 'wcag-sweep-test-'))
  const sweepWith = async (sid) => {
    const f = join(dir, `s-${sid}.json`)
    writeSession(f, { tool: 'wcag-sweep', format: 1, captured: '2026-10-11T00:00:00Z', login: `${base}/login`, cookies: [{ name: 'sid', value: sid, domain: '127.0.0.1', path: '/', session: true }], localStorage: { [base]: { token: 'kept' } } })
    const o = parseArgs([`${base}/`, '--crawl', '--session', f, '--header', 'X-Test: yes', '--delay', '0', '--timeout', '15000', '--fail-on', 'none', '--chrome', chrome])
    return (await sweep(o, () => {})).report
  }
  try {
    const r = await sweepWith('ok')
    const titles = r.pages.map((p) => p.title)
    assert.ok(titles.includes('Private'), `the private page itself was swept: ${titles}`)
    assert.ok(titles.includes('Home kept'), `local storage was put back: ${titles}`)
    assert.ok(!site.hits.includes('/logout'), 'the log-out link was not followed')
    assert.ok(r.skipped.some((k) => k.url === `${base}/logout` && /log-out link/.test(k.why)))
    assert.ok(site.headers.every((h) => h === 'yes'), 'every request to the site carried the header')
    assert.ok(other.hits.length > 0 && other.hits.every((h) => h === null), 'the other host was reached, and never sent the header')
    assert.match(r.options.signedIn, /signed in with a session kept on 2026-10-11/)
    assert.equal(r.sessionLost, undefined)
    assert.ok(!JSON.stringify(r).includes('sid'), 'the report carries no cookie')

    const lost = await sweepWith('expired')
    assert.deepEqual(lost.sessionLost, { at: `${base}/private` })
    assert.match(formatSummary(lost), /the session ended at/)
    assert.match(renderHtml(lost), /The session ended/)
  } finally { siteServer.close(); otherServer.close(); rmSync(dir, { recursive: true, force: true }) }
})

// --login, played by the test: the "person" signs in on the page the capture
// opened (the site sets a session cookie and a localStorage token), and an
// identity provider's cookie is in the same browser. The capture keeps the
// site's cookie and token and not the other cookie.
test('--login: the capture keeps the swept site\'s cookies and local storage, and no one else\'s', { skip: chrome ? false : 'no Chrome, Edge or Chromium here' }, async () => {
  const siteServer = createServer((req, res) => {
    if (req.url === '/do-login') { res.writeHead(200, { 'Content-Type': 'text/html', 'Set-Cookie': 'sid=ok; Path=/; HttpOnly' }); return res.end('<!doctype html><title>in</title><script>localStorage.setItem("token", "t1")</script>') }
    res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><html lang="en"><title>page</title><p>page</p></html>')
  })
  const port = await listen(siteServer)
  const base = `http://127.0.0.1:${port}`
  const o = parseArgs([`${base}/`, '--login', `${base}/login`, '--timeout', '15000', '--chrome', chrome])
  let prompted = ''
  const person = async (prompt, b) => {
    prompted = prompt
    await b.open(`${base}/do-login`, 15000)
    await b.send('Storage.setCookies', { cookies: [{ name: 'idp', value: 'secret', domain: 'idp.test', path: '/' }] })
  }
  try {
    const s = await captureSession(chrome, o, new Map([[base, `${base}/`]]), () => {}, person, { headless: true })
    assert.match(prompted, /Sign in to 127\.0\.0\.1:\d+ in the browser window/)
    assert.deepEqual(s.cookies.map((c) => c.name), ['sid'], 'the site\'s cookie, and not the identity provider\'s')
    assert.deepEqual(s.localStorage, { [base]: { token: 't1' } })
    assert.equal(s.login, `${base}/login`); assert.equal(s.tool, 'wcag-sweep')
  } finally { siteServer.close() }
})

// ── a browser that stops answering (#47) ────────────────────────────────────
// The connection is played by the test, so these need no browser.
function wired(callTimeout = 60) {
  const b = new Browser('unused', 1280, [], { callTimeout })
  const sent = []
  b.ws = { send: (s) => sent.push(JSON.parse(s)), close() {} }
  b.wire(); b.session = 'S'
  return { b, sent, say: (d) => b.ws.onmessage({ data: JSON.stringify(d) }) }
}

test('a call the browser never answers is rejected within its timeout, and that browser is finished', async () => {
  const { b, sent } = wired(60)
  const t0 = Date.now()
  await assert.rejects(b.send('Runtime.evaluate', {}, 'S'), /timed out after 60 ms: the page stopped answering/)
  assert.ok(Date.now() - t0 < 2000, 'within its own timeout')
  assert.ok(b.dead, 'whatever stopped it answering is still there for the next call')
  await assert.rejects(b.send('Runtime.evaluate', {}, 'S'), /timed out after 60 ms/)
  assert.equal(sent.length, 1, 'a call on a finished browser is rejected at once and never sent')
  await assert.rejects(wired(40).b.send('Page.navigate', { url: 'http://x.test/' }, 'S'), /timed out after 40 ms: the page did not start to load/)
})

test('an answered call settles and its timer goes with it; an error answer rejects that call alone', async () => {
  const { b, sent, say } = wired(60)
  const ok = b.send('A.b', {}, 'S'), bad = b.send('C.d', {}, 'S')
  say({ id: sent[0].id, result: { v: 1 } }); say({ id: sent[1].id, error: { message: 'nope' } })
  assert.deepEqual(await ok, { v: 1 }); await assert.rejects(bad, /nope/)
  await new Promise((r) => setTimeout(r, 150))
  assert.equal(b.dead, null, 'no timer was left to fire')
})

test('a crashed tab, a detached tab, a closed connection and a kill each reject every call still waiting', async () => {
  const ways = [
    [(k) => k.say({ method: 'Inspector.targetCrashed', params: {}, sessionId: 'S' }), /the browser tab crashed/],
    [(k) => k.say({ method: 'Target.detachedFromTarget', params: { sessionId: 'S' } }), /the browser tab crashed/],
    [(k) => k.b.ws.onclose(), /the browser closed its connection/],
    [(k) => k.b.kill(new Error('the sweep was aborted')), /the sweep was aborted/],
  ]
  for (const [how, expected] of ways) {
    const k = wired(60000)
    const waiting = [k.b.send('Runtime.evaluate', {}, 'S'), k.b.evaluate('1')]
    how(k)
    for (const w of waiting) await assert.rejects(w, expected)
    await assert.rejects(k.b.evaluate('2'), expected, 'and every call after it')
  }
  const other = wired(60000)
  other.say({ method: 'Target.detachedFromTarget', params: { sessionId: 'another tab' } })
  assert.equal(other.b.dead, null, 'the detach of another tab is not this one')
  other.b.kill()
})

test('open(): the page timeout covers a look at the page that never comes back', async () => {
  const { b, sent, say } = wired(60000)
  b.ws.send = (s) => { const d = JSON.parse(s); sent.push(d); if (d.method === 'Page.navigate') queueMicrotask(() => say({ id: d.id, result: {} })) }
  const t0 = Date.now()
  await assert.rejects(b.open('http://x.test/', 150), /timed out after 150 ms: the page stopped answering/)
  assert.ok(Date.now() - t0 < 5000, 'the 150 ms the page was given, not the 60 s a call is otherwise allowed')
  assert.deepEqual(sent.map((d) => d.method), ['Page.navigate', 'Runtime.evaluate'])
})

test('the checks on a page get three times as long as a call, and say so when they run out', async () => {
  const { b, sent } = wired(50)
  const t0 = Date.now()
  await assert.rejects(b.work('axe.run()'), /timed out after 150 ms: the checks on the page did not finish/)
  assert.ok(Date.now() - t0 >= 140, 'not cut off at the 50 ms a call gets')
  assert.equal(sent[0].method, 'Runtime.evaluate')
})

// Rules that take longer to run than a page is allowed to load: slow work on a
// loaded page, not a page that has stopped answering. The copy of axe-core
// here answers after two seconds; the page timeout is one and a half.
test('sweep: rules that run for longer than the page timeout are still waited for', { skip: chrome ? false : 'no Chrome, Edge or Chromium here' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wcag-sweep-test-'))
  const slowAxe = join(dir, 'slow-axe.js')
  writeFileSync(slowAxe, 'window.axe = { run: () => new Promise((done) => setTimeout(() => done({ violations: [], incomplete: [] }), 2000)) }')
  const site = createServer((req, res) => { res.writeHead(req.url === '/' ? 200 : 404, { 'Content-Type': 'text/html' }); res.end(req.url === '/' ? doc('Home', '<p>One page.</p>') : '') })
  const base = `http://127.0.0.1:${await listen(site)}`
  try {
    const o = parseArgs([`${base}/`, '--delay', '0', '--timeout', '1500', '--axe', slowAxe, '--fail-on', 'none', '--quiet', '--chrome', chrome])
    const { report } = await sweep(o, () => {})
    assert.deepEqual(report.pages[0].results, [{ width: 1280, violations: [], incomplete: [] }])
    assert.equal(report.summary.errors, 0)
  } finally { site.close(); rmSync(dir, { recursive: true, force: true }) }
})

test('a real browser: a crashed tab and a killed browser each reject the call that was waiting', { skip: chrome ? false : 'no Chrome, Edge or Chromium here' }, async () => {
  const crashed = new Browser(chrome, 1280, [], { callTimeout: 20000 })
  await crashed.start()
  try {
    const waiting = crashed.evaluate('new Promise(() => {})')
    crashed.send('Page.crash', {}, crashed.session).catch(() => {})
    await assert.rejects(waiting, /the browser tab crashed/)
    await assert.rejects(crashed.evaluate('1'), /the browser tab crashed/)
  } finally { await crashed.close() }
  const killed = new Browser(chrome, 1280, [], { callTimeout: 20000 })
  await killed.start()
  try {
    const waiting = killed.evaluate('new Promise(() => {})')
    killed.proc.kill('SIGKILL')
    await assert.rejects(waiting, /the browser exited|the browser closed its connection|the connection to the browser failed/)
  } finally { await killed.close() }
})

const doc = (title, body) => `<!doctype html><html lang="en"><head><title>${title}</title></head><body><main><h1>${title}</h1>${body}</main></body></html>`

// A site whose second page wedges its tab (a script that never yields) and
// whose third crashes it, every time it is opened. Each is that page's failure
// and no one else's: the page after is audited by a browser started to replace
// the one that died. The page that crashes is tried twice before it is given up on.
test('sweep: a page that wedges and a page that crashes fail alone, and the sweep moves on with a new browser', { skip: chrome ? false : 'no Chrome, Edge or Chromium here' }, async () => {
  const started = []
  const start = Browser.prototype.start
  Browser.prototype.start = async function () { started.push(this); return start.call(this) }
  const site = createServer((req, res) => {
    // Never answered: the page is still loading when its tab dies.
    if (req.url === '/crash.png') { const b = started.at(-1); setTimeout(() => b.send('Page.crash', {}, b.session).catch(() => {}), 200); return }
    res.writeHead(200, { 'Content-Type': 'text/html' })
    if (req.url === '/') return res.end(doc('Home', '<p><a href="/a-wedge">a</a> <a href="/b-crash">b</a> <a href="/c-fine">c</a></p>'))
    if (req.url === '/a-wedge') return res.end(doc('Wedge', '<script>for (;;) {}</script>'))
    if (req.url === '/b-crash') return res.end(doc('Crash', '<img src="/crash.png" alt="">'))
    res.end(doc('Fine', '<p>Fine.</p>'))
  })
  const base = `http://127.0.0.1:${await listen(site)}`
  try {
    const o = parseArgs([`${base}/`, '--crawl', '--delay', '0', '--timeout', '3000', '--fail-on', 'none', '--quiet', '--chrome', chrome])
    const t0 = Date.now()
    const { report } = await sweep(o, () => {})
    const by = Object.fromEntries(report.pages.map((p) => [new URL(p.url).pathname, p.results[0]]))
    assert.deepEqual(Object.keys(by), ['/', '/a-wedge', '/b-crash', '/c-fine'])
    assert.match(by['/a-wedge'].error, /timed out after 3000 ms/)
    assert.match(by['/b-crash'].error, /the browser tab crashed/)
    assert.ok(Array.isArray(by['/'].violations) && Array.isArray(by['/c-fine'].violations), 'the pages before and after were audited')
    assert.equal(started.length, 4, 'one browser, one more for the page that wedged, and two for the page that crashed twice')
    assert.ok(started[0].dead && started[1].dead && started[2].dead)
    assert.ok(started[1].dead.died && !started[0].dead.died, 'a tab that crashed died; a page that stopped answering did not')
    assert.equal(report.summary.errors, 2)
    assert.ok(Date.now() - t0 < 40000, 'each failure cost its own timeout at most')
  } finally { Browser.prototype.start = start; site.closeAllConnections(); site.close() }
})

// A browser can die under a page that did nothing wrong: the tab left by the
// page before it, one that takes memory until it is killed, can go while the
// next page is still loading. So a page the browser dies under is tried once
// more in the new browser. Here the tab is crashed the first time the page's
// image is asked for, and never again.
test('sweep: a page the browser dies under is tried once more, and audited', { skip: chrome ? false : 'no Chrome, Edge or Chromium here' }, async () => {
  const started = []
  const start = Browser.prototype.start
  Browser.prototype.start = async function () { started.push(this); return start.call(this) }
  const asked = { next: 0, image: 0 }
  const site = createServer((req, res) => {
    if (req.url === '/held.png') {
      if (asked.image++) { res.writeHead(404); return res.end() }
      const b = started.at(-1); setTimeout(() => b.send('Page.crash', {}, b.session).catch(() => {}), 200); return // never answered
    }
    if (req.url !== '/' && req.url !== '/next') { res.writeHead(404); return res.end() }
    if (req.url === '/next') asked.next++
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end(req.url === '/' ? doc('Home', '<p><a href="/next">next</a></p>') : doc('Next', '<p>Fine.</p><img src="/held.png" alt="">'))
  })
  const base = `http://127.0.0.1:${await listen(site)}`
  try {
    const o = parseArgs([`${base}/`, '--crawl', '--delay', '0', '--timeout', '15000', '--fail-on', 'none', '--quiet', '--chrome', chrome])
    const { report } = await sweep(o, () => {})
    const next = report.pages.find((p) => p.url.endsWith('/next'))
    assert.ok(next && Array.isArray(next.results[0].violations), `the page was audited: ${JSON.stringify(next && next.results)}`)
    assert.equal(report.summary.errors, 0)
    assert.equal(asked.next, 2, 'opened twice: once as the browser died, once in the new one')
    assert.equal(started.length, 2)
    assert.ok(started[0].dead && started[0].dead.died)
  } finally { Browser.prototype.start = start; site.closeAllConnections(); site.close() }
})

test('sweep: an abort ends it in the middle of a page, with the pages before it', { skip: chrome ? false : 'no Chrome, Edge or Chromium here' }, async () => {
  const ac = new AbortController()
  const site = createServer((req, res) => {
    if (req.url !== '/' && req.url !== '/stuck') { res.writeHead(404); return res.end() } // the favicon
    res.writeHead(200, { 'Content-Type': 'text/html' })
    if (req.url === '/') return res.end(doc('Home', '<p><a href="/stuck">stuck</a></p>'))
    setTimeout(() => ac.abort(), 700)
    res.end(doc('Stuck', '<script>for (;;) {}</script>'))
  })
  const base = `http://127.0.0.1:${await listen(site)}`
  try {
    const o = parseArgs([`${base}/`, '--crawl', '--delay', '0', '--timeout', '120000', '--fail-on', 'none', '--quiet', '--chrome', chrome])
    const t0 = Date.now()
    const { report } = await sweep({ ...o, signal: ac.signal }, () => {})
    assert.equal(report.aborted, true)
    assert.deepEqual(report.pages.map((p) => new URL(p.url).pathname), ['/'], 'the page it was on is left out, not reported half done')
    assert.equal(report.capped, undefined)
    assert.ok(Date.now() - t0 < 30000, 'long before the two minutes the stuck page was allowed')
    await assert.rejects(sweep({ ...o, signal: ac.signal }, () => {}), /aborted before any page was audited/)
  } finally { site.closeAllConnections(); site.close() }
})

// ── one browser for every width (#50) ───────────────────────────────────────
// Every page here is clean at 1280px, shows an image with no alt text below
// 500px, and has a box 350px wide: so each width has its own answer, and a
// browser that was not really resized gives the wrong one.
test('sweep: one browser serves every width and the reflow check, and --restart-every replaces it between pages', { skip: chrome ? false : 'no Chrome, Edge or Chromium here' }, async () => {
  const started = []
  let alive = 0, most = 0
  const start = Browser.prototype.start, close = Browser.prototype.close
  Browser.prototype.start = async function () { started.push(this); most = Math.max(most, ++alive); return start.call(this) }
  Browser.prototype.close = async function () { if (!this.counted) { this.counted = true; alive-- } return close.call(this) }
  const paths = ['/', '/p2', '/p3', '/p4', '/p5']
  const site = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end(`<!doctype html><html lang="en"><head><title>Page ${req.url}</title><meta name="viewport" content="width=device-width, initial-scale=1">
<style>.narrow{display:none}@media (max-width:500px){.narrow{display:block}}.rigid{width:350px}</style></head>
<body><main><h1>Page ${req.url}</h1><ul>${paths.map((p) => `<li><a href="${p}">Page ${p}</a></li>`).join('')}</ul>
<img class="narrow" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><div class="rigid">A box 350px wide.</div></main></body></html>`)
  })
  const base = `http://127.0.0.1:${await listen(site)}`
  try {
    const o = parseArgs([`${base}/`, '--crawl', '--width', '1280,375', '--reflow', '--restart-every', '2', '--delay', '0', '--timeout', '15000', '--fail-on', 'none', '--quiet', '--chrome', chrome])
    assert.equal(o.restartEvery, 2); assert.equal(parseArgs([`${base}/`]).restartEvery, 0)
    const { report } = await sweep(o, () => {})
    assert.deepEqual(report.pages.map((p) => new URL(p.url).pathname), paths)
    for (const p of report.pages) {
      const [wide, phone] = p.results
      assert.equal(wide.width, 1280); assert.equal(phone.width, 375)
      assert.ok(!wide.violations.some((v) => v.id === 'image-alt'), `${p.url}: the image is hidden at 1280px`)
      assert.ok(phone.violations.some((v) => v.id === 'image-alt'), `${p.url}: and shown, with no alt text, at 375px`)
      assert.ok(p.reflow.overflow > 0, `${p.url}: 350px does not fit in 320px`)
    }
    assert.equal(most, 1, 'never more than one browser open at a time')
    assert.equal(started.length, 3, 'a new browser after every second page')
    assert.equal(alive, 0, 'and none left open')
    assert.ok(HELP.includes('--restart-every <n>'))
  } finally { Browser.prototype.start = start; Browser.prototype.close = close; site.close() }
})

// ── --public-only, by the ways it is usually got round (#51) ────────────────

test('guard: a name with no dot is refused whatever it resolves to, and a trailing dot changes nothing', async () => {
  const anywhere = { resolve: async () => [{ address: '8.8.8.8', family: 4 }] } // a resolver that calls everything public
  for (const h of ['db', 'redis', 'web_proxy', 'intranet', 'localhost', 'localhost.', 'LOCALHOST', 'dev.localhost.', 'printer.local.', '2130706433', '0x7f000001', '017700000001', '']) {
    await assert.rejects(publicAddresses(h, anywhere), /is not a public host/, h)
  }
  assert.deepEqual(await publicAddresses('example.com.', anywhere), [{ address: '8.8.8.8', family: 4 }])
  assert.ok(isLocalName('db') && isLocalName('a.localhost') && isLocalName('nas.local') && !isLocalName('example.com'))
  await assert.rejects(publicAddresses('gone.test', { resolve: async () => [] }), /did not resolve/)
})

test('guard: an IPv4 address written as a number, in octal, in hex or inside IPv6 is the address it means', async () => {
  for (const u of ['http://2130706433/', 'http://0x7f000001/', 'http://0177.0.0.1/', 'http://0x7f.0.0.1/', 'http://127.1/', 'http://017700000001/', 'http://3232235777/', 'http://0xa9fea9fe/',
    'http://[::1]/', 'http://[0:0:0:0:0:0:0:1]/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:7f00:1]/', 'http://[0:0:0:0:0:ffff:7f00:1]/', 'http://[::ffff:169.254.169.254]/', 'http://[::ffff:a9fe:a9fe]/',
    'http://[fe80::1]/', 'http://[fec0::1]/', 'http://[fd00:ec2::254]/', 'http://user:pass@127.0.0.1/', 'http://169.254.169.254/latest/meta-data/', 'http://127.0.0.1./']) {
    await assert.rejects(assertPublicHost(u), /not public/, u)
  }
  assert.equal(isPrivateAddress('fec0::1'), true); assert.equal(isPrivateAddress('feff::1'), true); assert.equal(isPrivateAddress('fe7f::1'), false)
  assert.deepEqual(await assertPublicHost('http://8.8.8.8/'), [{ address: '8.8.8.8', family: 4 }], 'and it answers with the addresses it checked')
})

test('egress filter: every spelling of a private address is refused, as a request and as a CONNECT', async () => {
  const t = target(); const port = await t.listen()
  const f = await startEgressFilter() // the real resolver and the real rules
  try {
    for (const host of ['2130706433', '0x7f000001', '0177.0.0.1', '0x7f.0.0.1', '127.1', '[::1]', '[::ffff:127.0.0.1]', '[::ffff:7f00:1]', '[0:0:0:0:0:0:0:1]', 'localhost.', 'LOCALHOST', 'db', 'web_proxy']) {
      assert.equal((await tunnel(f.port, `${host}:${port}`)).status, 403, `CONNECT ${host}`)
      assert.equal((await viaProxy(f.port, `http://${host}:${port}/x`, `${host}:${port}`)).status, 403, host)
    }
    assert.equal((await viaProxy(f.port, `http://user:pass@127.0.0.1:${port}/x`, 'x')).status, 403)
    assert.deepEqual(t.hits, [], 'nothing reached the private target')
  } finally { await f.close(); t.server.close() }
})

test('egress filter: a name whose answer changes is checked on every request, and each request goes where its own check pointed', async () => {
  const pub = target('127.0.0.1'); const port = await pub.listen()
  const trap = target('127.0.0.2'); await new Promise((r) => trap.server.listen(port, '127.0.0.2', r))
  let lookups = 0
  const f = await startEgressFilter({ resolve: async () => [{ address: ++lookups === 1 ? '127.0.0.1' : '127.0.0.2' }], isPrivate: (a) => a !== '127.0.0.1' })
  try {
    const first = await viaProxy(f.port, `http://flip.test:${port}/first`, `flip.test:${port}`)
    assert.equal(first.status, 200)
    assert.equal(lookups, 1, 'one lookup: the address that was checked is the address connected to')
    assert.equal((await viaProxy(f.port, `http://flip.test:${port}/second`, `flip.test:${port}`)).status, 403)
    assert.equal((await tunnel(f.port, `flip.test:${port}`)).status, 403)
    assert.deepEqual(pub.hits.map((h) => h.path), ['/first'])
    assert.deepEqual(trap.hits, [], 'the address it changed to was never connected to')
  } finally { await f.close(); pub.server.close(); trap.server.close() }
})

test('egress filter: it speaks http and CONNECT; ftp, ws and file addresses get nowhere, and an upgrade is a request like any other', async () => {
  const t = target(); const port = await t.listen()
  const f = await startEgressFilter()
  try {
    for (const url of [`ftp://127.0.0.1:${port}/x`, `ws://127.0.0.1:${port}/x`, `wss://127.0.0.1:${port}/x`, 'file:///etc/passwd', `gopher://127.0.0.1:${port}/x`]) assert.equal((await viaProxy(f.port, url, 'x')).status, 400, url)
    const upgrade = await new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: f.port, path: `http://127.0.0.1:${port}/socket`, headers: { host: `127.0.0.1:${port}`, connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==', 'sec-websocket-version': '13' } })
      req.on('response', (res) => { res.resume(); resolve(res.statusCode) }); req.on('upgrade', (res) => resolve(res.statusCode)); req.on('error', reject); req.end()
    })
    assert.equal(upgrade, 403)
    assert.deepEqual(t.hits, [])
  } finally { await f.close(); t.server.close() }
})

// Everything a page can ask a browser for, aimed at a listener on a private
// address (127.0.0.2). With every rule switched off each one arrives, which is
// what makes the second run mean something; with the rules on, none does - no
// request, and no connection either.
test('a real browser: no request a page can make reaches a private address - names with no dot, numbers, IPv6, redirects, WebSockets, a name that changes', { skip: chrome ? false : 'no Chrome, Edge or Chromium here' }, async () => {
  const pub = target('127.0.0.3'); const P = await pub.listen()
  const trap = { hits: [], conns: 0 }
  const trapServer = createServer((req, res) => { trap.hits.push(req.url); res.writeHead(200, { 'Content-Type': 'text/html', 'Access-Control-Allow-Origin': '*' }); res.end('<title>trap</title>reached') })
  trapServer.on('connection', () => { trap.conns++ })
  trapServer.on('upgrade', (req, socket) => { trap.hits.push(`ws ${req.url}`); socket.destroy() })
  await new Promise((r) => trapServer.listen(P, '127.0.0.2', r))
  const other = { conns: 0 } // anything that is not http: an ftp address
  const otherServer = createTcpServer((s) => { other.conns++; s.destroy() })
  const R = await listen(otherServer, '127.0.0.2')
  const site = createServer((req, res) => {
    const to = (location) => { res.writeHead(302, { Location: location }); res.end() }
    if (req.url.startsWith('/to-address/')) return to(`http://127.0.0.2:${P}/redirected-${req.url.slice(12)}`)
    if (req.url === '/to-name') return to(`http://sibling:${P}/redirected-to-a-name`)
    if (req.url !== '/') { res.writeHead(404); return res.end() }
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end(`<!doctype html><html lang="en"><head><title>probe</title></head><body>
<img src="http://sibling:${P}/img-no-dot" alt=""><img src="http://db_1:${P}/img-underscore" alt="">
<iframe title="a" src="http://sibling:${P}/frame-no-dot"></iframe><iframe title="b" src="http://127.0.0.2:${P}/frame-loopback"></iframe>
<img src="http://2130706434:${P}/img-decimal" alt=""><img src="http://0x7f.0.0.2:${P}/img-hex" alt=""><img src="http://0177.0.0.2:${P}/img-octal" alt=""><img src="http://127.2:${P}/img-short" alt="">
<img src="http://[::ffff:127.0.0.2]:${P}/img-mapped" alt=""><img src="http://[::1]:${P}/img-v6" alt=""><img src="http://localhost.:${P}/img-localhost-dot" alt="">
<img src="/to-address/img" alt=""><img src="/to-name" alt=""><iframe title="c" src="/to-address/frame"></iframe>
<img src="ftp://127.0.0.2:${R}/ftp" alt=""><iframe title="d" src="ftp://127.0.0.2:${R}/ftp-frame"></iframe><iframe title="e" src="file:///etc/hosts"></iframe>
<script>
const all = []
const ask = (url) => fetch(url, { mode: 'no-cors' })
all.push(ask('http://127.0.0.2:${P}/fetch-loopback'), ask('http://sibling:${P}/fetch-no-dot'), ask('/to-address/fetch'), ask('file:///etc/hosts'))
all.push(ask('http://flip.test:${P}/flip-1').then(() => ask('http://flip.test:${P}/flip-2')))
for (const url of ['ws://127.0.0.2:${P}/socket-loopback', 'ws://sibling:${P}/socket-no-dot']) all.push(new Promise((done) => { const w = new WebSocket(url); w.onopen = w.onerror = w.onclose = done }))
navigator.sendBeacon('http://127.0.0.2:${P}/beacon', 'x')
const stream = new EventSource('http://127.0.0.2:${P}/event-source'); stream.onerror = () => stream.close()
window.settled = Promise.allSettled(all).then(() => true)
</script></body></html>`)
  })
  const sitePort = await listen(site)
  let flips = 0
  const resolve = async (h) => {
    if (h === 'page.test') return [{ address: '127.0.0.1' }]
    if (h === 'sibling' || h === 'db_1') return [{ address: '127.0.0.2' }]
    if (h === 'flip.test') return [{ address: ++flips === 1 ? '127.0.0.3' : '127.0.0.2' }]
    throw new Error('offline in this test')
  }
  const visit = async (rules) => {
    trap.hits.length = 0; trap.conns = 0; other.conns = 0; pub.hits.length = 0; flips = 0
    const f = await startEgressFilter({ resolve, ...rules })
    const b = new Browser(chrome, 1280, f.chromeFlags(), { callTimeout: 20000 })
    try {
      await b.start()
      await b.open(`http://page.test:${sitePort}/`, 15000)
      await b.evaluate('window.settled')
      await new Promise((r) => setTimeout(r, 1500)) // the beacon, the event stream and the frames
      await b.open(`http://page.test:${sitePort}/to-address/page`, 15000).catch(() => {})
      return { hits: [...trap.hits], conns: trap.conns, other: other.conns, pub: pub.hits.map((h) => h.path), refused: f.refused }
    } finally { await b.close(); await f.close() }
  }
  try {
    const open = await visit({ isPrivate: () => false, localName: () => false })
    for (const reached of ['/img-no-dot', '/img-underscore', '/frame-no-dot', '/frame-loopback', '/img-decimal', '/img-hex', '/img-octal', '/img-short', '/img-mapped',
      '/redirected-img', '/redirected-frame', '/redirected-fetch', '/redirected-page', '/redirected-to-a-name', '/fetch-loopback', '/fetch-no-dot', 'ws /socket-loopback', 'ws /socket-no-dot', '/flip-2', '/beacon', '/event-source']) {
      assert.ok(open.hits.includes(reached), `with every rule off, ${reached} arrives: ${open.hits.join(' ')}`)
    }
    assert.equal(open.other, 0, 'an ftp address opens no connection even then: the browser no longer speaks it')

    const guarded = await visit({ isPrivate: (a) => a !== '127.0.0.1' && a !== '127.0.0.3' })
    assert.deepEqual(guarded.hits, [], 'no request reached the private address')
    assert.equal(guarded.conns, 0, 'and no connection was opened to it')
    assert.equal(guarded.other, 0)
    assert.deepEqual(guarded.pub, ['/flip-1'], 'the name was reached while it was public, and not after it changed')
    assert.ok(guarded.refused >= 20, `refused ${guarded.refused}`)
  } finally { site.close(); trapServer.close(); otherServer.close(); pub.server.close() }
})

test('requestAt: the request goes to the address it was given, not to a lookup of the name', async () => {
  const t = target(); const port = await t.listen()
  try {
    // nowhere.test is not in any DNS: an answer proves the name was never looked up.
    const r = await requestAt(`http://nowhere.test:${port}/page?q=1`, [{ address: '127.0.0.1' }], { method: 'HEAD' })
    assert.equal(r.status, 200)
    assert.deepEqual(t.hits, [{ path: '/page?q=1', host: `nowhere.test:${port}` }])
    assert.equal((await requestAt(`http://nowhere.test:${port}/again`, [{ address: '127.0.0.1', family: 4 }])).text, 'reached')
  } finally { t.server.close() }
})

test('sitemaps under --public-only: a private sitemap, a private child of a public index and a redirect to a private address are refused before they are asked for', async () => {
  const priv = target('127.0.0.2'); const privPort = await priv.listen()
  const asked = []
  const pubServer = createServer((req, res) => {
    asked.push(req.url)
    const xml = (body) => { res.writeHead(200, { 'Content-Type': 'application/xml' }); res.end(body) }
    const here = `http://pub.test:${pubServer.address().port}`
    if (req.url === '/pages.xml') return xml(`<urlset><url><loc>${here}/a</loc></url><url><loc>${here}/b</loc></url></urlset>`)
    if (req.url === '/index.xml') return xml(`<sitemapindex><sitemap><loc>${here}/pages.xml</loc></sitemap><sitemap><loc>http://127.0.0.2:${privPort}/child.xml</loc></sitemap></sitemapindex>`)
    if (req.url === '/hop.xml') { res.writeHead(301, { Location: '/pages.xml' }); return res.end() }
    if (req.url === '/moved.xml') { res.writeHead(302, { Location: `http://127.0.0.2:${privPort}/landing.xml` }); return res.end() }
    res.writeHead(404); res.end()
  })
  const pubPort = await listen(pubServer)
  const here = `http://pub.test:${pubPort}`
  // pub.test stands for a public host: it is "checked" to 127.0.0.1, and is in no DNS, so reaching it proves the fetch used the checked address.
  const held = { publicOnly: true, check: async (u) => (new URL(u).hostname === 'pub.test' ? [{ address: '127.0.0.1', family: 4 }] : assertPublicHost(u)) }
  try {
    assert.deepEqual(await readSitemap(`${here}/pages.xml`, held), [`${here}/a`, `${here}/b`])
    assert.deepEqual(await readSitemap(`${here}/hop.xml`, held), [`${here}/a`, `${here}/b`], 'a redirect that stays public is followed')
    await assert.rejects(readSitemap(`${here}/index.xml`, held), /127\.0\.0\.2, which is not public/)
    await assert.rejects(readSitemap(`${here}/moved.xml`, held), /127\.0\.0\.2, which is not public/)
    await assert.rejects(readSitemap(`http://127.0.0.2:${privPort}/sitemap.xml`, { publicOnly: true }), /not public/)
    await assert.rejects(readSitemap(`http://db:${privPort}/sitemap.xml`, { publicOnly: true }), /not a public host/)
    if (chrome) await assert.rejects(sweep(parseArgs(['--sitemap', `http://127.0.0.2:${privPort}/sitemap.xml`, '--public-only', '--quiet', '--chrome', chrome]), () => {}), /not public/)
    assert.deepEqual(priv.hits, [], 'the private address was never asked for anything')
    // Without --public-only the same sitemap is fetched: a dev server is the tool's commonest target.
    assert.deepEqual(await readSitemap(`http://127.0.0.2:${privPort}/sitemap.xml`), [])
    assert.equal(priv.hits.length, 1)
  } finally { pubServer.close(); priv.server.close() }
})

// ── the line in the page's source ────────────────────────────────────────────
test('source lines: start tags by kind, each at the line it starts on, passing over comments and what is inside scripts, styles, titles, noscript and templates', () => {
  const html = [
    '<!doctype html>',                                         // 1
    '<html lang="en">',                                        // 2
    '<head><title>A <b>title</b></title>',                     // 3
    '<script>const s = "<img src=x>"</script>',                // 4
    '<!-- <img src="commented.png"> -->',                      // 5
    '<style>p > a { color: red }</style></head><body>',        // 6
    '<noscript><img src="ns.gif"></noscript>',                 // 7
    '<template><p>in a template</p></template>',               // 8
    '<p class="lede x">Hello &amp; welcome</p>',               // 9
    '<img',                                                    // 10
    '  src="a&amp;b.png" alt=\'\'>',                           // 11
    '<A HREF="/x">Go</A>',                                     // 12
    '</body></html>',
  ].join('\n')
  const ix = indexSource(html)
  assert.deepEqual(ix.get('img').map((t) => t.line), [10], 'a tag over two lines is at the line it starts on')
  assert.equal(ix.get('img')[0].attrs.src, 'a&b.png'); assert.equal(ix.get('img')[0].attrs.alt, '')
  assert.deepEqual(ix.get('p').map((t) => [t.line, t.text, t.attrs.class]), [[9, 'Hello & welcome', 'lede x']])
  assert.deepEqual([ix.get('a')[0].line, ix.get('a')[0].attrs.href], [12, '/x'])
  assert.equal(ix.get('html')[0].line, 2)
  assert.equal(ix.has('b'), false, 'nothing inside <title> is an element')
})

test('source lines: the nth element of a kind is the nth tag when nothing was added; otherwise its attributes or text place it, or nothing does', () => {
  const ix = indexSource(['<body>', '<p>First</p>', '<p>Second</p>', '<a href="/a">A</a>', '<a href="/b">B</a>', '<p id="x"></p>', '</body>'].join('\n'))
  const at = (o) => ({ attrs: {}, text: '', twins: 1, rank: 0, ...o })
  assert.equal(lineFor(ix, at({ tag: 'p', nth: 1, count: 3, text: 'Second' })), 3, 'the page as served')
  assert.equal(lineFor(ix, at({ tag: 'p', nth: 2, count: 4, text: 'Second' })), 3, 'a script added a <p> above it: its text places it')
  assert.equal(lineFor(ix, at({ tag: 'p', nth: 3, count: 4, attrs: { id: 'x' } })), 6, 'and so does an id')
  assert.equal(lineFor(ix, at({ tag: 'a', nth: 0, count: 3, attrs: { href: '/b' }, text: 'B' })), 5, 'and an href')
  assert.equal(lineFor(ix, at({ tag: 'p', nth: 0, count: 4, attrs: { class: 'banner' }, text: 'Cookies?' })), null, 'the element a script added is nowhere in the source')
  assert.equal(lineFor(ix, at({ tag: 'img', nth: 0, count: 1 })), null, 'a kind the source does not have')
  assert.equal(lineFor(null, at({ tag: 'p', nth: 0, count: 3 })), null, 'a source that could not be read')
  assert.equal(lineFor(indexSource('<div class="a">x</div>'), at({ tag: 'div', nth: 0, count: 1, attrs: { class: 'a open' }, text: 'x' })), 1, 'a class a script added does not lose the element')
})

test('source lines: when a script copied an element the source has, no copy is given its line', () => {
  const ix = indexSource('<img src="a.png">\n<img src="b.png">')
  const copy = { tag: 'img', attrs: { src: 'a.png' }, text: '', count: 3, twins: 2 }
  assert.equal(lineFor(ix, { ...copy, nth: 0, rank: 0 }), null)
  assert.equal(lineFor(ix, { ...copy, nth: 1, rank: 1 }), null)
  assert.equal(lineFor(ix, { tag: 'img', attrs: { src: 'b.png' }, text: '', count: 3, twins: 1, rank: 0, nth: 2 }), 2, 'the element that is still one of a kind keeps its line')
})

test('sweep: every failing element carries the line its tag starts on in the page source, and one a script added carries none', { skip: chrome ? false : 'no Chrome, Edge or Chromium here' }, async () => {
  const page = [
    '<!doctype html>',                                                                     // 1
    '<html lang="en">',                                                                    // 2
    '<head><title>Lines</title>',                                                          // 3
    '<meta name="viewport" content="width=device-width, initial-scale=1"></head>',        // 4
    '<body><main>',                                                                        // 5
    '<h1>Lines</h1>',                                                                      // 6
    '<p>Before the image.</p>',                                                            // 7
    '<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">',                              // 8: no alt
    '<p style="color:#bbb;background:#fff">Too faint to read.</p>',                        // 9: contrast
    '<div class="tight" style="width:60px;height:18px;overflow:hidden">Clipped text here</div>', // 10: clips at 320px
    '<div id="slot"></div>',                                                               // 11
    '<script>const i = document.createElement("img"); i.src = "data:image/gif;base64,R0lGODlhAgACAAAAACw="; document.getElementById("slot").append(i); document.body.prepend(document.createElement("p"))</script>',
    '</main></body></html>',
  ].join('\n')
  const site = createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(page) })
  const base = `http://127.0.0.1:${await listen(site)}`
  try {
    const { report } = await sweep(parseArgs([`${base}/`, '--width', '1280', '--reflow', '--delay', '0', '--timeout', '15000', '--fail-on', 'none', '--quiet', '--chrome', chrome]), () => {})
    const [p] = report.pages
    const nodes = Object.fromEntries(p.results[0].violations.map((v) => [v.id, v.nodes]))
    const images = nodes['image-alt'].map((n) => n.line)
    assert.equal(images.length, 2)
    assert.ok(images.includes(8), 'the image in the source is at line 8')
    assert.ok(images.includes(null), 'the image a script added has no line')
    assert.deepEqual(nodes['color-contrast'].map((n) => n.line), [9], 'found by its text, although a script added a <p> above it')
    for (const v of p.results[0].violations) for (const n of v.nodes) assert.ok(!('at' in n), 'the locator is not kept in the report')
    assert.deepEqual(p.reflow.clipped.map((c) => c.line), [10])
    assert.match(renderHtml(report), /<code>img<\/code><br><small>line 8<\/small>|line 8<\/small>/)
  } finally { site.close() }
})
