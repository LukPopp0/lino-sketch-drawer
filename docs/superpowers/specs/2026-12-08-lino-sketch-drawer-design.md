# Lino Sketch Drawer - Design

Date: 2026-12-08
Status: approved 2026-12-08

## Intent

A website that turns a photo into a sketch that can be carved as a
linocut. The user sets the level of detail, the number of colors (default:
black and white) and how in-between tones are drawn. In black and white,
gray tones become parallel lines or cross-hatching, as in a real linocut.

The finished sketch is downloaded as SVG or PDF; what happens after that
(printing, transfer to the block) is outside the app. The app is for one
person (the owner), but it is built to the same quality as a public tool.

## Goals

- Photo in, carvable sketch out, entirely in the browser.
- The first choice is the mode: **black and white** (default) or
  **color**. Everything after depends on it (see "Modes").
- Controls: detail level, number of shades (B/W) or colors (color),
  hatching style per shade, line spacing and width, hatch angle, print
  size.
- Carvable output: no lines or gaps thinner than a set minimum (mm at the
  chosen print size), no specks smaller than a minimum area.
- Download as SVG and PDF, at true scale in millimeters.
- Live preview that updates within about a second of a change.

## Non-goals (v1)

- Accounts, server, storing photos or settings in the cloud.
- AI/ML style transfer.
- Editing tools on the sketch (brush, eraser, masking). Filed as an idea
  issue.
- Hatching inside color layers (color mode uses flat colors, see below).
- PNG export.

## Anti-goals

- A "pencil sketch filter" look: fine gray shading that cannot be carved.
- Photos leaving the device.

## Constraints

- Hosted on GitHub Pages (public repo LukPopp0/lino-sketch-drawer):
  static files only.
- Stack (decided): TypeScript + Vite + Svelte; OpenCV.js (WebAssembly,
  npm `@techstark/opencv-js`) running in a Web Worker.
- Target: current desktop Chrome and Firefox. Mobile should load and
  work but is not optimized.
- ASCII only in code and docs; no tool attribution in commits or PRs.

## Approaches

1. **Browser-only TypeScript + OpenCV.js (picked).** Static hosting on
   GitHub Pages, photos stay local, a real image library for smoothing,
   color reduction, morphology and contours; one language. Cost: about
   3.5 MB (gzipped) first download, cached afterwards.
2. Python in the browser via Pyodide (OpenCV, scikit-image, shapely).
   Richest toolbox, but 20-40 MB first load, seconds of startup, and two
   languages to maintain.
3. Plain TypeScript, no image library. Lightest page, but every filter is
   hand-written and good results take longer.
4. Python server with web UI. Dropped: needs a server, uploads photos,
   cannot run on GitHub Pages.

The owner wanted GitHub Pages hosting without giving up a strong image
library; option 1 meets both.

## Modes

The mode is picked first; the controls below it change with the mode.

### Black and white

- **Shades:** 2 to 8. 2 = pure black and white (one threshold, no
  hatching). From 3 up, the extra shades are hatched grays between white
  (carved away) and solid black. Default: 4 (white, light parallel lines,
  dark cross-hatch, black).
- The upper limit of 8 comes from carving: with the minimum line and gap
  in mm, only a handful of hatch densities still look different. If a
  print size makes two shades indistinguishable, the UI says so.
- Per shade: style (parallel lines / cross-hatch), spacing, line width;
  defaults derived from the shade's tone. One global hatch angle.
- Threshold between shades: automatic (multi-level Otsu: the split with
  the least tone variance inside each shade, so a large flat sky or
  background stays one shade; changed 2026-12-09 from equal-count
  quantiles, which cut through the largest flat area), each one
  adjustable.
- **Colour regions** (toggle, default on; added 2026-12-09, #34): shades
  are picked per region of similar colour instead of per pixel (see
  pipeline step 4). A gradient sky stays one shade, and a shape that
  differs from its surroundings in colour but not in brightness (a
  mountain against the sky, a fox in grass) keeps its own shade or an
  outline. Off: shades follow each pixel's gray.

### Color

- **Colors:** 2 to 6 inks. The paper color (default white) is separate
  and not counted: areas closest to it are carved away on every block
  (not printed).
- **Palette source**, per color:
  - automatic: k-means in Lab space picks the colors from the photo;
  - manual: type a hex value or use a color input;
  - eyedropper: click a point in the photo preview to take its color
    (averaged over a small area).
  Automatic fills all swatches first; any swatch can then be overridden
  by hand or eyedropper, and a "lock" keeps it fixed when the automatic
  colors are recomputed (e.g. after changing detail).
- Each pixel is assigned to the nearest palette color (or paper) in Lab
  space.
- Layer order (print order) can be changed by dragging swatches.
- Color layers are flat fills; no hatching in v1.

## Pipeline

All image work runs in a Web Worker. The UI sends the photo once and then
parameter changes; the worker re-runs from the first step that the change
affects (cached intermediate results), debounced.

1. **Load.** Decode with `createImageBitmap(file, {imageOrientation:
   'from-image'})` (respects EXIF rotation). Downscale to the working
   resolution: the long side is `print size (mm) * working ppmm`, capped
   at 2400 px (default working resolution 10 px/mm, so 150 mm -> 1500 px).
2. **Adjust.** Brightness, contrast, gamma; optional CLAHE for local
   contrast.
3. **Simplify (detail level).** Edge-preserving smoothing. Detail slider
   0-100 maps to bilateral filter strength (low detail = large diameter,
   high sigma) plus extra bilateral passes and a median blur for very low
   detail (OpenCV.js 5.0 has no mean-shift filter). Then a median at the
   carving scale (1.5 x the minimum line at detail 0 down to 0.25 x at
   detail 100) removes texture too fine to carve, so it does not flip
   between shades; a minimum line change therefore re-runs this step.
4. **Quantize** (see "Modes").
   - B/W: grayscale, split into N shade bands (2-8) at the thresholds.
   - B/W with colour regions (default): first segment the smoothed photo
     on a small Lab copy (4 px/mm): SLIC superpixels of about 2 mm, then
     merge neighbours while the mean Lab difference of the pixel pairs
     across their shared border (one pair per 0.25 mm) stays below 4 and
     their mean colours differ by at most 40 (a sky gradient merges; a
     real object edge, or a dark and a light area joined by a shading
     ramp, stays apart); regions under 4 mm2 are absorbed. This is a
     cached step that re-runs only with step 1-3. Every pixel takes its
     region's mean gray, and the thresholds (automatic or set by hand) are
     applied to those region tones. Two large regions (20 mm2 or more)
     that meet at a clear edge (mean Lab contrast 6 or more) but land in
     the same shade although their grays differ by 10 or more: the darker
     one moves one shade darker, unless that shade already holds another
     such neighbour of it (never lighter; two black ones stay black). So
     hand-set thresholds decide the shades of the region tones, and this
     step can still move a region one shade darker.
   - Color: palette (automatic k-means with N+1 clusters, one of which is
     matched to the paper color; manual and eyedropper colors replace
     clusters), then nearest-color assignment in Lab.
5. **Clean up.** Per band: morphological open and close with a kernel of
   the minimum feature size, then drop connected regions smaller than the
   minimum area. Dropped pixels go to the neighboring band that surrounds
   them.
6. **Render.**
   - B/W bands, darkest to lightest: solid black, then hatch styles, then
     white (carved away). Each middle band gets a style: parallel lines or
     cross-hatch (second angle at +90 degrees, option +60), a spacing (mm)
     and a line width (mm). Defaults derive from the band's mean tone:
     parallel darkness = w/s, cross-hatch darkness = 1 - (1 - w/s)^2;
     width is clamped to at least the minimum line width and the gap
     (s - w) to at least the minimum gap.
   - Hatch generation (own TypeScript code): rotate the band mask by the
     hatch angle, scan rows every `s` pixels, keep the runs inside the
     mask as segments, drop segments shorter than the minimum length,
     rotate the end points back. Lines are aligned to a global grid so
     hatching continues across neighboring regions with the same style.
   - Outlines (optional, default on): borders between bands as lines of
     the minimum line width, to keep shapes readable. Each border is drawn
     once, by its darker side, and only by hatched shades (a solid black
     fill already has a crisp edge). Contours enclosing less than 10 x the
     minimum area (small regions, and small holes in a hatched region) get
     no outline, so textured areas do not print as a black mass. With 2
     shades there is no hatched shade, so there are no band outlines.
     (Changed 2026-12-09; before, every region of every non-white band was
     outlined.) With colour regions, clear edges between two large regions
     that still share a shade after clean up (other than solid black) are
     outlined too, once per border.
   - Color mode: each color is a flat filled layer; no hatching.
7. **Vectorize.** Filled regions (solid black, color layers) via
   `findContours` with hierarchy (holes kept), simplified with
   `approxPolyDP` at a tolerance below the minimum feature size. Hatch
   lines and outlines stay as line segments / polylines.

## Output

- **Preview:** canvas in the main area; toggle sketch / original /
  overlay; zoom and pan.
- **Units:** print width in mm (default 150 mm), height from the photo's
  aspect ratio. All carving limits are in mm and converted with it.
- **Mirror:** toggle, default off (for transfer methods that need a
  mirrored image).
- **SVG:** `width`/`height` in mm with a matching `viewBox`; one `<g>` per
  layer (Inkscape layer attributes so layers show by name); filled regions
  as `<path>` with `fill-rule="evenodd"`, hatch lines as stroked paths
  with butt caps.
- **PDF:** generated from the same vector data (drawn directly with
  jsPDF, client-side). Page size = sketch size + 10 mm margin.
  B/W: one page. Color: one page per layer plus a first page with all
  layers combined.
- **Color layers:** an export option chooses between
  - separate blocks: each layer contains only its own color's regions;
  - reduction print: layer k contains every region printed at step k or
    later (cumulative, in layer order).
  Registration marks (corner crosses) on every layer, outside the image.

## UI

The panel is ordered top to bottom as the decisions are made: photo,
mode, then the mode's own settings, then shared settings, then download.

Black and white:

```
+-----------------------------+-----------------------------------+
| [Open photo]                |                                   |
| Mode    (*) B/W  ( ) Color  |            preview                |
| -- Black and white -------- |    (sketch / original / overlay)  |
| Shades        [4]  (2-8)    |                                   |
| [x] Colour regions          |                                   |
|   1 black     solid         |                                   |
|   2 dark      [cross v] 2.0 |                                   |
|   3 light     [lines v] 3.0 |                                   |
|   4 white     carved        |                                   |
| Hatch angle   [45]          |                                   |
| -- Shared ----------------- |                                   |
| Print width   [150] mm      |                                   |
| Detail        [----o----]   |                                   |
| Min line/gap  [0.8] mm      |                                   |
| Min area      [2] mm2       |                                   |
| Outlines [x]   Mirror [ ]   |                                   |
| [Download SVG] [Download PDF]                                   |
+-----------------------------+-----------------------------------+
```

Color (only the mode section differs):

```
| Mode    ( ) B/W  (*) Color  |
| -- Color ------------------ |
| Colors        [3]  (2-6)    |
| Paper         [#ffffff]     |
| [Pick automatically]        |
|   1 [##] #2b3a55  [pick] [lock] [eyedropper]
|   2 [##] #b0412e  [pick] [lock] [eyedropper]
|   3 [##] #e0c070  [pick] [lock] [eyedropper]
| Export layers (*) separate blocks ( ) reduction
```

Settings are kept in `localStorage` (not the photo), so the next visit
starts with the last settings. A "reset to defaults" button restores them.

## Architecture

- `src/worker/`: OpenCV.js pipeline (load, adjust, simplify, quantize,
  clean up, vectorize); typed message protocol with the UI.
- `src/hatch/`: hatch generation and tone math; pure TypeScript.
- `src/export/`: SVG writer, PDF writer; pure TypeScript on top of a
  shared vector model (layers of paths and polylines in mm).
- `src/ui/`: Svelte components and settings store.
- Tests: Vitest for pure modules and for the worker pipeline (OpenCV.js
  loads in Node) using synthetic images (gradients, shapes); one
  Playwright smoke test (open a sample photo, change a setting, download
  SVG).
- CI and deploy: GitHub Actions runs lint, type check and tests on PRs;
  on push to `main` it builds and publishes to GitHub Pages.

## Workflow

- Work is tracked in GitHub issues (owner's request): each task of the
  implementation plan becomes an issue; deferred ideas (editing tools,
  more hatch styles such as contour-following or wavy lines, hatching in
  color layers, PNG export) become issues labeled `idea`. Each PR
  references and closes its issue.

## Calls made without asking (please check)

- Default print width 150 mm, default min line/gap 0.8 mm, min area 2 mm2.
- B/W: 2-8 shades, default 4. Color: 2-6 inks plus a separate paper
  color; per-swatch lock so automatic picks do not overwrite chosen
  colors.
- Color mode uses flat colors only; hatching is B/W only in v1.
- Both separate-block and reduction-print layer exports, separate blocks
  as default.
- Mirror toggle, default off.
- PDF via jsPDF (new library, client-side).
- Settings remembered in localStorage; photos never stored.

## Left to the builder

- Exact smoothing parameters per detail level, default thresholds and
  spacings (tune on sample photos).
- Debounce timing, caching granularity in the worker.
- Visual styling of the UI.
