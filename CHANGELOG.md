<!--
evomedia.net Snippets — https://github.com/evomedia-net/evo.snippets
Created by Kelly Michels · kelly@evomedia.net
Licensed under the MIT License. See LICENSE.
-->

# Changelog

Notable changes to evo.snippets, newest first. Each entry links the pull request that made it.

Versions have five parts, `v{major}.{rc}.{beta}.{alpha}.{build}`, and the build number
advances once per release. New changes go under Unreleased in the same pull request,
and the release moves them under its version.

## Unreleased

### Added

- **wcag-sweep:** every failing element, and every box the reflow check finds clipping its text, carries the line its tag starts on in the page's HTML source; an element a script added has none ([#55](https://github.com/evomedia-net/evo.snippets/pull/55))
- **moderate-image:** refuse uploaded images that Amazon Rekognition flags (nudity, swimwear, hate symbols, violence), standard library only ([#53](https://github.com/evomedia-net/evo.snippets/pull/53))
- **wcag-sweep:** sweep a site behind its sign-in, and the whole of a site with no page cap ([#44](https://github.com/evomedia-net/evo.snippets/pull/44))
- **wcag-sweep:** whole-site WCAG 2.2 A/AA sweep with axe-core in headless Chrome, with crawl, sitemap, reflow check and an HTML report ([#36](https://github.com/evomedia-net/evo.snippets/pull/36))

### Fixed

- **wcag-sweep:** hold sitemaps to `--public-only`, refuse a host name with no dot, and test the ways the guard is usually got round ([#52](https://github.com/evomedia-net/evo.snippets/pull/52))
- **wcag-sweep:** sweep every width in one browser, and add `--restart-every` to start a new one every n pages ([#52](https://github.com/evomedia-net/evo.snippets/pull/52))
- **wcag-sweep:** fail a page whose browser stops answering, replace the browser, and end at once on abort ([#52](https://github.com/evomedia-net/evo.snippets/pull/52))
- **wcag-sweep:** keep reports from scrolling sideways at 320px, and give them their own focus ring ([#46](https://github.com/evomedia-net/evo.snippets/pull/46))
- **wcag-sweep:** send every request a page makes through a public-only egress filter ([#42](https://github.com/evomedia-net/evo.snippets/pull/42))
- **confetti-burst:** bring playground.js back in step with the site, with two accessibility fixes ([#40](https://github.com/evomedia-net/evo.snippets/pull/40))
- **wcag-sweep:** keep vendored files byte-for-byte on every checkout so the axe-core checksum holds on Windows ([#38](https://github.com/evomedia-net/evo.snippets/pull/38))

### Documentation

- **moderate-image:** INSTALL Step 2 follows the IAM console click by click: Next before the policy name, then the user and its access key, and steps for an EC2 instance role ([#54](https://github.com/evomedia-net/evo.snippets/pull/54))
- **changelog:** the fleet format, evo.polaris's with no date on version headings; the .txt twins underline a third-level heading with ~ ([#49](https://github.com/evomedia-net/evo.snippets/pull/49))

## v0.0.0.1.3

### Added

- security policy, and twins that are generated rather than remembered ([#29](https://github.com/evomedia-net/evo.snippets/pull/29))
- **confetti-burst:** sound controls, the pop/cheer technique, and the credit ([#25](https://github.com/evomedia-net/evo.snippets/pull/25))
- **confetti-burst:** add a "Walk the screen" preset ([#24](https://github.com/evomedia-net/evo.snippets/pull/24))
- **confetti-burst:** rename the panel to evo.confetti.html and brand it ([#20](https://github.com/evomedia-net/evo.snippets/pull/20))
- **confetti-burst:** a built-in "Natural" look, tuned against the readings ([#17](https://github.com/evomedia-net/evo.snippets/pull/17))
- **confetti-burst:** 5x5 phone-order pad, Acceleration, Loop, Random + custom palettes, aim arrows and per-cannon sound ([#10](https://github.com/evomedia-net/evo.snippets/pull/10))
- **confetti-burst:** the tuning panel becomes a mountable component ([#9](https://github.com/evomedia-net/evo.snippets/pull/9))
- **confetti-burst:** an optional sound, and a NOTICE for the clip that ships with it ([#8](https://github.com/evomedia-net/evo.snippets/pull/8))
- **javascript:** confetti-burst — a confetti burst that falls like paper, not like sparks ([#7](https://github.com/evomedia-net/evo.snippets/pull/7))
- add evo.snippets with find-oversized-input-limits scanner

### Changed

- group snippets by project, then language, and add a COMMAND reference to each ([#27](https://github.com/evomedia-net/evo.snippets/pull/27))
- **confetti-burst:** mirror the panel changes from the site ([#22](https://github.com/evomedia-net/evo.snippets/pull/22))
- **confetti-burst:** bring the renderer level with the site, add a setup guide ([#18](https://github.com/evomedia-net/evo.snippets/pull/18))
- group snippets by language folder (python/find-oversized-input-limits) ([#1](https://github.com/evomedia-net/evo.snippets/pull/1))

### Fixed

- **confetti-burst:** mirror the aim-panel column headers from the site ([#28](https://github.com/evomedia-net/evo.snippets/pull/28))
- **confetti-burst:** a looping burst went silent after the first round ([#26](https://github.com/evomedia-net/evo.snippets/pull/26))
- **confetti-burst:** the floating Fire button was invisible, behind the page, and blind to a sticky header ([#23](https://github.com/evomedia-net/evo.snippets/pull/23))
- **confetti-burst:** aim arrow turns the short way, Snap Angle 45 button, Loop gap control, and buffered sound ([#14](https://github.com/evomedia-net/evo.snippets/pull/14))
- scrub the local machine path from every usage example and add a check that refuses them ([#4](https://github.com/evomedia-net/evo.snippets/pull/4))

### Documentation

- **confetti-burst:** link the live playground with a Try it! line ([#34](https://github.com/evomedia-net/evo.snippets/pull/34))
- **confetti-burst:** add MATH.md, the derivations behind the fall ([#21](https://github.com/evomedia-net/evo.snippets/pull/21))
- **find-oversized-input-limits:** add a step-by-step setup guide to both twins ([#19](https://github.com/evomedia-net/evo.snippets/pull/19))
- note that no-local-paths is now a required check on main ([#6](https://github.com/evomedia-net/evo.snippets/pull/6))

### Maintenance

- **ci:** re-run a test run once when a job in it times out ([#33](https://github.com/evomedia-net/evo.snippets/pull/33))
- **ci:** stop a hung test run after 5 minutes instead of GitHub's 6 hours ([#32](https://github.com/evomedia-net/evo.snippets/pull/32))
- write the site name as evomedia.net, lowercase ([#31](https://github.com/evomedia-net/evo.snippets/pull/31))
- copyright to Evomedia.net LLC, authorship to Kelly Michels ([#30](https://github.com/evomedia-net/evo.snippets/pull/30))
- **ci:** make check_no_local_paths.py a merge gate on every push and pull request ([#5](https://github.com/evomedia-net/evo.snippets/pull/5))
