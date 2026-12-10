# lino-sketch-drawer

Turn photos into carvable linocut sketches (hatching, cross-hatching, tone layers) in the browser.
Everything runs on your device; photos are never uploaded.

Live app: https://lukpopp.com/lino-sketch-drawer/

## How to use

1. **Open a photo** with "Open photo" or drop it on the preview. Faces, buildings and plants with
   clear light and shadow work best.
2. **Choose a mode.**
   - **Black and white:** pick 2 to 8 shades. The darkest is solid black, the lightest is carved
     away, and the ones in between are hatched (lines or cross-hatch). Leave "Auto" on, or set
     style, spacing and line width per shade by hand. Move the threshold sliders to change which
     tones fall into which shade. "Colour regions" (on by default) gives each area of similar
     colour one shade, so a gradient sky stays one shade and a shape that differs from its
     surroundings only in colour keeps its outline; switch it off to shade every pixel by its gray.
   - **Color:** pick 2 to 6 inks plus the paper color. The inks are taken from the photo; type a
     color, use the color picker or take one from the photo with the eyedropper to lock it.
     Swatches are numbered in print order, lightest ink first; the arrows change the order.
3. **Set the carving limits** under "Shared": print width in mm, min line/gap (the thinnest line
   or gap your tools can cut) and min area (smaller specks are merged away). Detail and the photo
   adjustments simplify or sharpen the result.
4. **Mirror** the sketch if your transfer method needs a mirrored image on the block.
5. **Separate blocks or reduction print** (color mode): separate gives one block per ink with only
   that ink's areas; reduction gives one block carved in steps, where each step keeps the areas of
   that ink and of every ink printed after it.
6. **Download** an SVG or PDF, sized in mm. In color mode the PDF has all colors on page 1, then one
   page per block, with registration marks.

Use Sketch, Original and Overlay above the preview to compare the result with the photo.

## Privacy

Photos never leave your device: decoding, image processing and export all happen in the browser.
Only your settings are kept (in the browser's local storage), never the photo.

## Supported browsers

Current desktop Chrome and Firefox.

## Development

```
npm install
npm run dev      # start the dev server
npm test         # unit tests (vitest)
npm run e2e      # end-to-end tests (playwright, chromium and firefox)
```

Run `npx playwright install chromium firefox` once before the first `npm run e2e`.

### Output quality checks

`scripts/refs/` holds public-domain reference photos (see `SOURCES.md`). To judge a change to
the pipeline, render them on `main` and on your branch and compare:

```
node scripts/refs.mjs render /tmp/before [extra photo ...]   # on main
node scripts/refs.mjs render /tmp/after  [extra photo ...]   # on the branch
node scripts/refs.mjs compare /tmp/before /tmp/after /tmp/compare.png
```

Use a new folder for each render (or one an earlier render made; its old renders are replaced).
`scripts/stages.render.ts` dumps the stages of one photo (prepared image, labels before and
after cleanup, thresholds); see the comment at its top.
