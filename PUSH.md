# Push & deploy

This repository is already connected to
**<https://github.com/Benkhelifafarouk/german-vocab-master>** and publishes to
GitHub Pages automatically. Every push to `main` runs the included workflow
(install → typecheck → test → build → publish) and updates the live app at:

**https://benkhelifafarouk.github.io/german-vocab-master/**

## Deploy a new change

```bash
git checkout main
npm install
npm run typecheck && npm test && npm run build
git add -A
git commit -m "Describe your change"
git push origin main
```

If you cloned the project somewhere new, point it at the remote first:

```bash
git remote set-url origin https://github.com/Benkhelifafarouk/german-vocab-master.git
```

(SSH: `git@github.com:Benkhelifafarouk/german-vocab-master.git`.)

## Watch the deployment

Open the **Actions** tab on GitHub and watch the latest
“Deploy PWA to GitHub Pages” run. When it finishes, the live URL is printed in
the deploy step and shown under **Settings → Pages**.

The workflow publishes the `dist/` build artifact directly, so **Settings →
Pages → Build and deployment → Source** should stay on **GitHub Actions**.

## Install it on your phone

Open <https://benkhelifafarouk.github.io/german-vocab-master/> on your phone:

- **iPhone (Safari):** Share → *Add to Home Screen*
- **Android (Chrome):** ⋮ menu → *Install app* / *Add to Home screen*

It then launches fullscreen with its own icon and works with **no internet** —
your vocabulary lives in IndexedDB on the device.

---

## Notes

- The build uses a relative `base` (`./`), so the same `dist/` works on the
  GitHub Pages sub-path and on any static host.
- Every later `git push` to `main` redeploys automatically.
- To build locally instead: `npm install && npm run build`, then serve `dist/`
  over HTTPS (installability requires HTTPS).

## Android APK release

The Android app (Capacitor) is built and published by
`.github/workflows/android-release.yml`. Push a version tag or run the workflow
manually from the **Actions** tab:

```bash
git tag v1.2.0
git push origin v1.2.0
```

The workflow builds the web app, syncs `android/`, runs Gradle
`assembleRelease`, and attaches `German-Vocab-Master-<tag>.apk` (+ SHA-256) to
the GitHub Release. See the **Android app** section of `README.md` for local
build and signing details.
