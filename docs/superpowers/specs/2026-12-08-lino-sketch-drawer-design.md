# Lino Sketch Drawer - Design

Date: 2026-12-08
Status: waiting for approval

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
- Controls: detail level, number of tones or colors, hatching style per
  tone, line spacing and width, hatch angle, print size.
- Default: black and white, 4 tones (white, light hatch, dark cross-hatch,
  solid black).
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
   high sigma) plus optional mean-shift filtering for very low detail.
4. **Quantize.**
   - B/W mode: grayscale, split into N tone bands (2-6, default 4).
     Default thresholds: equal-count quantiles of the smoothed image;
     each threshold is adjustable.
   - Color mode: k-means in Lab space into N colors (2-6). Palette shown
     as swatches; each swatch color can be changed (it is the ink color),
     and the order of layers can be changed.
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
     the minimum line width, to keep shapes readable.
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
- **PDF:** generated from the same vector data (library: jsPDF +
  svg2pdf.js, both client-side). Page size = sketch size + 10 mm margin.
  B/W: one page. Color: one page per layer plus a first page with all
  layers combined.
- **Color layers:** an export option chooses between
  - separate blocks: each layer contains only its own color's regions;
  - reduction print: layer k contains every region printed at step k or
    later (cumulative, in layer order).
  Registration marks (corner crosses) on every layer, outside the image.

## UI

```
+-----------------------------+-----------------------------------+
| [Open photo]                |                                   |
| Print width   [150] mm      |            preview                |
| Detail        [----o----]   |    (sketch / original / overlay)  |
| Mode          [B/W | Color] |                                   |
| Tones         [4]           |                                   |
|   tone 2  [cross v] 2.0 mm  |                                   |
|   tone 3  [lines v] 3.0 mm  |                                   |
| Hatch angle   [45]          |                                   |
| Min line/gap  [0.8] mm      |                                   |
| Min area      [2] mm2       |                                   |
| Outlines      [x]           |                                   |
| Mirror        [ ]           |                                   |
| [Download SVG] [Download PDF]                                   |
+-----------------------------+-----------------------------------+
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
- Color mode uses flat colors only; hatching is B/W only in v1.
- Both separate-block and reduction-print layer exports, separate blocks
  as default.
- Mirror toggle, default off.
- PDF via jsPDF + svg2pdf.js (new libraries, client-side).
- Settings remembered in localStorage; photos never stored.

## Left to the builder

- Exact smoothing parameters per detail level, default thresholds and
  spacings (tune on sample photos).
- Debounce timing, caching granularity in the worker.
- Visual styling of the UI.
