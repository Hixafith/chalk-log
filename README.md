# Chalk Log

A bouldering log for iPhone. Snap the wall, pick the route color, tap one of its holds, and Chalk Log finds the rest of the route, lets you fix it in a few taps, and saves a clean diagram with the date and an estimated V-grade.

- Installable PWA: open the site in Safari → Share → **Add to Home Screen**. Works offline after the first load.
- Everything stays on the phone (IndexedDB). Back up with Settings → Export / Import.
- Plain HTML/CSS/JS, no build step.
- Set up for Bouldering Project (ABP): colors come pre-set to its grades (yellow V0, red V0–2, green V1–3, purple V2–4, orange V3–5, black V4–6, blue V5–7, pink V6–8, white V8–10, mint V11+), and the small route-colored arrow tags beside a climb's hand-start holds set the start automatically.

## Develop / test

No Node needed. The test harness drives headless Microsoft Edge over the DevTools Protocol from a .NET file-based app, with iPhone emulation:

```
dotnet run tools/cdp.cs -- . test tests/e2e.js out
dotnet run tools/cdp.cs -- . icons      # re-render icons/icon.svg to PNGs
CHALK_BASE=https://hixafith.github.io/chalk-log/ dotnet run tools/cdp.cs -- . test tests/e2e.js out   # test the live site
```

`tests/e2e.js` generates synthetic wall photos (textured gray wall, lighting gradient, holds in 10 colors, colored specks, volumes), checks detection for every color, then runs the whole app flow: add a climb, tap-to-fix, diagram, grade estimation and learning, timeline across years, filters, stats, export/import, delete, dark mode and offline reload.

The service worker serves from cache and refreshes it in the background, so an installed phone picks up a new deploy on the next launch after it has been online. Bump `VERSION` in `sw.js` when you add or rename app files.
