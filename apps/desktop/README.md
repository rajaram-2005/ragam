# Desktop build dependencies

Install with `npm ci --prefix apps/desktop` from the repository root (or `npm ci`
inside this directory). Node 22.12 or later is required. The directory's `.npmrc`
is part of the build configuration and must accompany `package.json` and its lock.

## Explicit installer graph

Ragam builds **NSIS** on Windows, **DMG** on macOS, and **AppImage / deb** on Linux.
It does not build Squirrel.Windows installers.

`app-builder-lib` 26.18.0 declares `electron-builder-squirrel-windows` as a peer.
Modern npm auto-installs that peer even when only NSIS is requested, bringing in
`electron-winstaller → temp → rimraf → glob@7`. That unused legacy chain carries
GHSA-c6wh-w8c3-cv3g. Replacing its callback-based glob API with a current major would
break it rather than safely patch it.

This build-only package therefore uses project-local `legacy-peer-deps=true` to
resolve **explicit dependencies only**, excluding the unused Squirrel peer entirely.
DMG's builder is already an explicit dependency of electron-builder. This setting is
not `audit=false`, an advisory exclusion, or an override that claims the old glob is
patched. The lockfile contains no Squirrel, electron-winstaller, temp or rimraf tree;
its remaining modern glob is pinned to 14.0.6 through ASAR. Package upgrades must
recheck the complete explicit dependency graph because npm is not enforcing peer
contracts in this directory. Do not copy this setting into the Web or Core packages.

Compatible pinned overrides update cross-spawn, minimatch, tar and ASAR. Desktop
regressions exercise ASAR creation/extraction and the builder's ASAR reader, tar
round trips, argument-preserving spawn, NSIS target registration and loading the
configured macOS/Linux builder modules. They also assert the unused legacy chain
is absent. CI runs `npm audit --prefix apps/desktop --audit-level=low` before packaging,
so newly reported low/moderate/high/critical findings block the build.

A clean dependency install and module/unit tests are not native installer
qualification. The Desktop workflow must still build and smoke-test all target
platforms; the Founder Edition Windows installation/upgrade/recovery gates remain
separate. Adding Squirrel in the future is unsupported until its dependencies and
actual installer path have been reviewed and qualified.
