# Claude-Mem for Mac (DMG)

`build-dmg.sh` packages `Claude-Mem.app` and an Applications shortcut into `dist/mac/Claude-Mem-<version>-<build>.dmg`, plus `dist/mac/latest.json` (size, sha256, date).

```bash
./scripts/mac/build-dmg.sh
DEVELOPER_ID="Developer ID Application: …" NOTARY_PROFILE=<profile> ./scripts/mac/build-dmg.sh   # signed + notarized
```

Without `DEVELOPER_ID`, the app has an ad-hoc signature. That's fine for testing on the Mac that built it, but Gatekeeper blocks it everywhere else. Only release a signed, notarized DMG.

## The app

`Claude-Mem.applescript` is a small launcher:

- If `~/.claude-mem` exists and the worker answers on :37777, it opens the dashboard.
- If Node.js 20+ is missing, it offers nodejs.org.
- Otherwise it opens Terminal and runs `npx -y claude-mem@latest install --setup browser`. It uses a `.command` file, so it needs no Automation permission.

## Releasing

Attach the DMG to a published (non-prerelease) GitHub Release. Keep the name exactly `Claude-Mem-<x.y.z>-<build>.dmg`. cmem.ai/download and cmem.ai/api/download/mac serve the newest release that has one.
