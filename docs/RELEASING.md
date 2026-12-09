# Releasing the editor

Release builds are made by GitHub Actions (`.github/workflows/release.yml`),
because Tauri can only build an installer for the OS it runs on. One run builds
all three platforms and attaches the installers to a **draft** GitHub Release.

| Platform | Files |
|---|---|
| Windows | `.msi` and `-setup.exe` (NSIS, installs for the current user) |
| macOS | `.dmg` with a universal `.app` (Apple Silicon and Intel) |
| Linux | `.AppImage`, `.deb`, `.rpm` |

## Making a release

1. Set the new version in `package.json`. `src-tauri/tauri.conf.json` reads
   its version from there, so that is the only place to change it.
2. Commit, tag and push:
   ```
   git commit -am "Release 0.2.0"
   git tag v0.2.0
   git push origin main v0.2.0
   ```
3. Watch the run under **Actions → Release** (about 15–20 minutes). The run
   first runs the tests and checks that the tag matches `package.json`.
4. Open **Releases**, check the draft and its files, then press **Publish**.

You can also start a run by hand from **Actions → Release → Run workflow**.
It then names the release after the version in `package.json`.

## Code signing (off for now)

Without signing the installers still work, but Windows SmartScreen and macOS
Gatekeeper warn users the first time. Each part below switches on by itself
once its secrets are added under **Settings → Secrets and variables → Actions**.
Nothing in the workflow needs to change for macOS or the updater.

### macOS (needs an Apple Developer account, $99/year)

| Secret | What it is |
|---|---|
| `APPLE_CERTIFICATE` | Your "Developer ID Application" certificate exported as `.p12`, base64-encoded |
| `APPLE_CERTIFICATE_PASSWORD` | The password you set when exporting the `.p12` |
| `APPLE_SIGNING_IDENTITY` | e.g. `Developer ID Application: Your Name (TEAMID)` |
| `APPLE_ID` | Your Apple ID email (for notarization) |
| `APPLE_PASSWORD` | An app-specific password from appleid.apple.com |
| `APPLE_TEAM_ID` | Your 10-character team ID |

With the first three the app is signed; with all six it is also notarized, so
Gatekeeper opens it without a warning.

### Windows

Windows signing needs a code-signing certificate (OV/EV from a CA, or Azure
Trusted Signing). It is not wired into the workflow yet, because how it is set
up depends on which kind you buy:

- **A `.pfx` file:** add secrets `WINDOWS_CERTIFICATE` (base64 of the `.pfx`)
  and `WINDOWS_CERTIFICATE_PASSWORD`, add a step before `tauri-action` that
  imports it into the certificate store, and put its thumbprint in
  `bundle.windows.certificateThumbprint` with
  `timestampUrl` set (e.g. `http://timestamp.digicert.com`).
  See https://v2.tauri.app/distribute/sign/windows/
- **Azure Trusted Signing or a cloud HSM:** set `bundle.windows.signCommand`
  to the vendor's signing tool instead.

### Auto-updates (Tauri updater)

The updater is off (`bundle.createUpdaterArtifacts: false`). To turn it on:

1. Make an updater key pair: `npm run tauri signer generate -- -w ~/.tauri/openbor-editor.key`
   (this is separate from OS code signing and free).
2. Add secrets `TAURI_SIGNING_PRIVATE_KEY` (the private key file's contents)
   and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
3. In `tauri.conf.json` set `bundle.createUpdaterArtifacts` to `true` and add
   ```json
   "plugins": {
     "updater": {
       "pubkey": "<contents of the .key.pub file>",
       "endpoints": ["https://github.com/Bocskay/openbor-editor/releases/latest/download/latest.json"]
     }
   }
   ```
4. Add the updater plugin to the app (`npm run tauri add updater`) and a
   "check for updates" call in the UI.

`tauri-action` then uploads `latest.json` with each release, which the
installed apps check. Note the endpoint only works if the repository (or at
least its releases) is public.
