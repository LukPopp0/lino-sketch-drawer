# Lino Sketch Drawer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A static web app (GitHub Pages) that turns a photo into a carvable linocut sketch (B/W with hatched shades, or flat color layers) and downloads it as true-scale SVG or PDF.

**Architecture:** Svelte UI in the main thread; an OpenCV.js pipeline in a Web Worker turns the photo into label maps and masks; pure TypeScript modules turn masks into a vector model in millimeters (`SketchDoc`), which the preview, the SVG writer and the PDF writer all consume.

**Tech Stack:** TypeScript 6, Vite 8, Svelte 5, `@techstark/opencv-js` 5.0.0-release.1, jsPDF 4, Vitest 5, Playwright 1.65, ESLint (typescript-eslint flat config), svelte-check.

**Spec:** `docs/superpowers/specs/2026-12-08-lino-sketch-drawer-design.md`

## Global Constraints

- Static files only, served from `https://lukpopp.com/lino-sketch-drawer/` (custom domain; lukpopp0.github.io redirects) (Vite `base: '/lino-sketch-drawer/'`).
- Photos never leave the device; no network calls except loading the app's own assets.
- All carving limits and output sizes in millimeters; working resolution 10 px/mm, long side capped at 2400 px.
- Defaults: mode `bw`, print width 150 mm, detail 50, 4 shades, hatch angle 45, cross angle 90, min line/gap 0.8 mm, min area 2 mm2, outlines on, mirror off, 3 colors, paper `#ffffff`, color export `separate`.
- Ranges: shades 2-8, colors 2-6 (paper not counted), detail 0-100.
- Target browsers: current desktop Chrome and Firefox.
- ASCII only in code, comments and docs. No tool attribution in commits, PRs or issues.
- Each task maps to one GitHub issue; its commits/PR reference it (`Closes #N`).

## Deviations from the spec (decided while planning)

- OpenCV.js 5.0 has no `pyrMeanShiftFiltering`; very low detail uses repeated `bilateralFilter` passes plus a median blur instead.
- PDF is drawn directly with jsPDF from `SketchDoc` (paths with even-odd fill, stroked lines); `svg2pdf.js` is not needed.
- Automatic hatching derives from the shade index, not the band's mean tone: shade i of N gets the evenly spaced target darkness 1 - i / (N - 1). Manual shades keep their values, but a line or gap below the min line/gap is raised to it when drawn, with a warning.
- Registration marks (ruling R10): a cross centered 6 mm outside each image corner along the diagonal, arms 6 mm long in total (+-3 mm), 0.3 mm stroke, so they fit the 10 mm margin that SVG and PDF add when marks are present.
- Outlines leave out the image border (ruling R13): only borders between bands are outlined, not the edge of the picture.
- Automatic inks are sorted light to dark (ruling R14), so the default print order is lightest ink first, the usual order for reduction and separate-block printing.

## Review Focus

- Very large phone photo (e.g. 6000x4000): must be downscaled to the 2400 px cap before any filtering, no out-of-memory. Test in Task 5.
- Flat or low-contrast photo (all pixels one gray): quantile thresholds collapse; must still return N bands without NaN or a crash. Test in Task 5.
- PNG with transparency: transparent pixels count as paper/white, not black. Test in Task 5.
- Asking for more colors than the photo has (k-means K > distinct colors): no crash; empty layers are kept but marked empty. Test in Task 6.
- Dragging a slider fast: results of older requests must never replace newer ones in the preview. Test in Task 10.

---

## File Structure

```
index.html, vite.config.ts, tsconfig.json, eslint.config.js, playwright.config.ts
.github/workflows/ci.yml          lint, check, unit tests, build, e2e on PRs
.github/workflows/deploy.yml      build and publish to Pages on push to main
src/main.ts                       mounts App
src/model/vector.ts               SketchDoc, Layer, FillShape, StrokeLine, Pt
src/model/mask.ts                 Mask type and pure helpers
src/model/settings.ts             Settings type, defaults, clamp/validate
src/model/color.ts                hex <-> rgb, rgb -> Lab, Lab distance
src/hatch/tone.ts                 darkness math, default hatch per shade
src/hatch/hatch.ts                hatch segments from a mask
src/pipeline/cv.ts                OpenCV loader (browser and Node)
src/pipeline/prepare.ts           downscale, adjust, simplify
src/pipeline/quantize-gray.ts     B/W shade bands
src/pipeline/quantize-color.ts    palette + assignment
src/pipeline/cleanup.ts           morphology + min area on label maps
src/pipeline/trace.ts             contours -> FillShape / outline StrokeLine
src/pipeline/compose.ts           masks -> SketchDoc (mirror, marks, reduction)
src/pipeline/run.ts               staged pipeline with cache
src/worker/protocol.ts            message types
src/worker/pipeline.worker.ts     worker entry
src/engine/engine.ts              main-thread client, stale-result guard
src/export/svg.ts                 SketchDoc -> SVG string
src/export/pdf.ts                 SketchDoc -> PDF bytes
src/ui/settings-store.ts          Svelte store + localStorage
src/ui/draw.ts                    SketchDoc -> canvas
src/ui/eyedropper.ts              average color at a point
src/ui/App.svelte, PhotoInput.svelte, ModeSwitch.svelte, BwPanel.svelte,
  ColorPanel.svelte, SharedPanel.svelte, Preview.svelte, Downloads.svelte
tests/...                         mirrors src/
tests/helpers/cv.ts               shared OpenCV instance for tests
tests/helpers/images.ts           synthetic ImageData builders
e2e/smoke.spec.ts                 Playwright smoke test
```

## Shared types (defined in Tasks 2-3, used everywhere)

```ts
// src/model/vector.ts
export type Pt = [number, number];                       // mm, origin top-left
export interface FillShape { kind: 'fill'; rings: Pt[][] } // even-odd
export interface StrokeLine { kind: 'stroke'; points: Pt[]; widthMm: number; closed: boolean }
export interface Layer { id: string; name: string; colorHex: string; items: (FillShape | StrokeLine)[]; empty: boolean }
export interface SketchDoc { widthMm: number; heightMm: number; layers: Layer[]; marks: StrokeLine[] }

// src/model/mask.ts
export interface Mask { width: number; height: number; data: Uint8Array } // 1 = inside
export interface LabelMap { width: number; height: number; data: Uint8Array; count: number }

// src/model/settings.ts
export type Mode = 'bw' | 'color';
export type HatchStyle = 'parallel' | 'cross';
export interface ShadeSetting { style: HatchStyle; spacingMm: number; widthMm: number; auto: boolean }
export interface Swatch { hex: string; locked: boolean }
export interface Settings {
  mode: Mode;
  printWidthMm: number; detail: number;
  brightness: number; contrast: number; gamma: number; clahe: boolean; // -100..100, -100..100, 0.3..3
  minLineMm: number; minAreaMm2: number; outlines: boolean; mirror: boolean;
  bw: { shades: number; thresholds: number[] | null; shadeSettings: ShadeSetting[]; hatchAngleDeg: number; crossAngleDeg: 90 | 60 };
  color: { count: number; paperHex: string; swatches: Swatch[]; layerExport: 'separate' | 'reduction'; order: number[] };
}
```

Label convention: B/W label 0 = darkest (solid black), label `shades-1` = white. Color label 0 = paper, labels 1..count = inks in palette order.

---

### Task 1: Scaffold, CI and Pages deploy

**Files:**
- Create: `package.json`, `index.html`, `vite.config.ts`, `tsconfig.json`, `eslint.config.js`, `playwright.config.ts`, `src/main.ts`, `src/ui/App.svelte`, `.github/workflows/ci.yml`, `.github/workflows/deploy.yml`, `e2e/smoke.spec.ts`
- Modify: `README.md` (what it is, `npm run dev`, link to the site)

**Interfaces:**
- Produces: npm scripts `dev`, `build`, `preview`, `lint`, `check` (svelte-check + tsc), `test` (vitest run), `e2e` (playwright test against `vite preview`).

- [ ] **Step 1:** `npm create vite@latest` equivalent by hand: Svelte 5 + TS, `base: '/lino-sketch-drawer/'`, `worker: { format: 'es' }`, `optimizeDeps.exclude: ['@techstark/opencv-js']`. Install dev deps: vitest, @playwright/test, eslint, typescript-eslint, eslint-plugin-svelte, svelte-check. Vitest config: `environment: 'node'`, `testTimeout: 30000`.
- [ ] **Step 2: Write the failing e2e test** `e2e/smoke.spec.ts`: `test('app loads', ...)` navigates to `/lino-sketch-drawer/`, expects heading text `Lino Sketch Drawer` and a button `Open photo`.
- [ ] **Step 3:** Run `npx playwright install chromium && npm run build && npm run e2e`. Expected: FAIL (no heading).
- [ ] **Step 4:** `App.svelte` with the heading and a disabled `Open photo` button.
- [ ] **Step 5:** Run `npm run lint && npm run check && npm run build && npm run e2e`. Expected: all pass.
- [ ] **Step 6:** `ci.yml`: on `pull_request` (concurrency group per ref): Node 22, `npm ci`, lint, check, `npm test`, build, Playwright chromium e2e. `deploy.yml`: on push to `main`: build, `actions/upload-pages-artifact` (path `dist`), `actions/deploy-pages`, permissions `pages: write, id-token: write`.
- [ ] **Step 7:** Enable Pages with Actions as source: `gh api -X POST repos/LukPopp0/lino-sketch-drawer/pages -f build_type=workflow` (ignore "already exists").
- [ ] **Step 8: Commit** `feat: scaffold Vite + Svelte app with CI and Pages deploy`.

### Task 2: Model types, settings and color helpers

**Files:**
- Create: `src/model/vector.ts`, `src/model/mask.ts`, `src/model/settings.ts`, `src/model/color.ts`
- Test: `tests/model/settings.test.ts`, `tests/model/color.test.ts`, `tests/model/mask.test.ts`

**Interfaces:**
- Produces: the shared types above; `DEFAULT_SETTINGS: Settings`; `clampSettings(s: unknown): Settings` (fills missing fields from defaults, clamps ranges, resizes `bw.shadeSettings` to `shades` and `color.swatches`/`order` to `count`); `hexToRgb(hex): [r,g,b]`, `rgbToHex(rgb): string`, `rgbToLab(rgb): [L,a,b]`, `deltaE(lab1, lab2): number` (CIE76); `maskFromLabels(map: LabelMap, pred: (label: number) => boolean): Mask`; `maskArea(m: Mask): number`.

- [ ] **Step 1: Write failing tests:**
  - `clampSettings({})` deep-equals `DEFAULT_SETTINGS`; `clampSettings({bw:{shades: 12}}).bw.shades === 8`; `clampSettings({color:{count: 1}}).color.count === 2`; `clampSettings('garbage')` equals defaults; after `shades: 6`, `bw.shadeSettings.length === 6`.
  - `rgbToLab([255,255,255])` ~ `[100, 0, 0]` (+-0.5); `rgbToLab([0,0,0])` ~ `[0,0,0]`; `hexToRgb('#b0412e')` -> `[176,65,46]`; round trip `rgbToHex(hexToRgb(x)) === x` for lower-case hex.
  - `maskFromLabels` on a 2x2 map `[0,1,1,2]` with `l => l === 1` -> data `[0,1,1,0]`.
- [ ] **Step 2:** `npm test -- tests/model` -> FAIL (modules missing).
- [ ] **Step 3:** Implement. `DEFAULT_SETTINGS` uses the Global Constraints defaults; `shadeSettings` entries default to `{ style: 'parallel', spacingMm: 2, widthMm: 0.8, auto: true }` (real values come from Task 3 when `auto`); `swatches` default `{ hex: '#000000', locked: false }`; `order` default `[0..count-1]`; brightness/contrast 0, gamma 1, clahe false.
- [ ] **Step 4:** `npm test -- tests/model` -> PASS.
- [ ] **Step 5: Commit** `feat: add vector model, settings and color helpers`.

### Task 3: Tone math

**Files:**
- Create: `src/hatch/tone.ts`
- Test: `tests/hatch/tone.test.ts`

**Interfaces:**
- Produces: `parallelDarkness(widthMm, spacingMm): number` (= w/s); `crossDarkness(widthMm, spacingMm): number` (= 1-(1-w/s)^2); `shadeTargetDarkness(index, shades): number` (= 1 - index/(shades-1)); `hatchForDarkness(d, minLineMm, minGapMm): { style, spacingMm, widthMm }`; `effectiveDarkness(h: ShadeSetting): number`; `indistinguishableShades(settings: ShadeSetting[], threshold = 0.08): number[]` (indices i where |eff(i) - eff(i+1)| < threshold).

`hatchForDarkness` rule: `w = minLineMm`; if `d <= 0.5` parallel with `r = d`, else cross with `r = 1 - sqrt(1 - d)`; `s = w / r`; if `s - w < minGapMm` then `s = w + minGapMm`.

- [ ] **Step 1: Write failing tests:** `hatchForDarkness(0.25, 0.8, 0.8)` -> `{style:'parallel', widthMm:0.8, spacingMm:3.2}`; `hatchForDarkness(0.75, 0.8, 0.8)` -> `{style:'cross', widthMm:0.8, spacingMm:1.6}`; `hatchForDarkness(0.9, 0.8, 0.8).spacingMm === 1.6` (gap clamp); `shadeTargetDarkness(0,4) === 1`, `shadeTargetDarkness(3,4) === 0`; `crossDarkness(0.8,1.6) === 0.75`; `indistinguishableShades` flags a pair with darkness 0.50 and 0.55.
- [ ] **Step 2:** run -> FAIL.
- [ ] **Step 3:** Implement (floating compare in tests with `toBeCloseTo(x, 6)`).
- [ ] **Step 4:** run -> PASS.
- [ ] **Step 5: Commit** `feat: add hatch tone math`.

### Task 4: Hatch generation

**Files:**
- Create: `src/hatch/hatch.ts`
- Test: `tests/hatch/hatch.test.ts`

**Interfaces:**
- Consumes: `Mask` (Task 2).
- Produces: `type Segment = [Pt, Pt]` (px); `hatchMask(mask: Mask, opts: { angleDeg: number; spacingPx: number; minLenPx: number }): Segment[]`; `crossHatch(mask, opts & { crossAngleDeg: 90 | 60 }): Segment[]` (= hatch at angle plus at angle + crossAngle).

Algorithm (global grid so neighboring regions line up): direction `u = (cos a, sin a)`, normal `n = (-sin a, cos a)`. Lines are `{p : p.n = k*spacing}` for integer k between min and max of `p.n` over the image corners. For each line, walk along `u` in 0.5 px steps over the image's extent, sample `mask` at the rounded point, collect runs of inside samples, emit a segment per run if its length >= `minLenPx`.

- [ ] **Step 1: Write failing tests:**
  - empty 50x50 mask -> `[]`.
  - full 100x100 mask, angle 0, spacing 10 -> 10 horizontal segments (y = 0,10,...,90), each length >= 99.
  - full 100x100, angle 90, spacing 10 -> every segment has `x0 === x1`.
  - two masks: left half and right half of 100x100, angle 45, spacing 7 -> the union of their segment line offsets `round(p.n / 7)` equals that of the full mask (grid alignment).
  - a 3x3 square in a 50x50 mask with `minLenPx: 5` -> `[]`.
  - `crossHatch` with full mask, angle 0, cross 90, spacing 10 -> 20 segments.
- [ ] **Step 2:** run -> FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** run -> PASS; also `hatchMask` on a 2400x1600 full mask, spacing 16 finishes in < 200 ms (assert with `performance.now()`).
- [ ] **Step 5: Commit** `feat: add hatch line generation`.

### Task 5: OpenCV loader, prepare, B/W quantize, cleanup

**Files:**
- Create: `src/pipeline/cv.ts`, `src/pipeline/prepare.ts`, `src/pipeline/quantize-gray.ts`, `src/pipeline/cleanup.ts`, `tests/helpers/cv.ts`, `tests/helpers/images.ts`
- Test: `tests/pipeline/prepare.test.ts`, `tests/pipeline/quantize-gray.test.ts`, `tests/pipeline/cleanup.test.ts`

**Interfaces:**
- Produces:
  - `loadCv(): Promise<CV>` (handles both the Promise export and `onRuntimeInitialized`; caches the instance). `type CV = typeof import('@techstark/opencv-js')`.
  - `prepare(cv, img: ImageData, p: { printWidthMm; detail; brightness; contrast; gamma; clahe }): { rgb: Mat; pxPerMm: number; widthMm: number; heightMm: number }` - caller deletes `rgb`.
  - `quantizeGray(cv, rgb: Mat, shades: number, thresholds: number[] | null): { labels: LabelMap; thresholds: number[] }`.
  - `cleanupLabels(cv, labels: LabelMap, minFeaturePx: number, minAreaPx: number): LabelMap`.
  - test helpers: `gradientImage(w, h): ImageData` (left black to right white), `solidImage(w, h, rgba)`, `shapesImage(w, h)`.

Details:
- prepare: composite alpha over white first; scale so the long side is `min(2400, 10 * longSideMm)` where `longSideMm` follows from `printWidthMm` and the aspect ratio; `pxPerMm = longSidePx / longSideMm`; brightness/contrast via `convertTo(alpha = 1 + contrast/100, beta = brightness * 1.28)`, gamma via LUT, CLAHE on L channel when on; detail `d`: `bilateralFilter(d9 = round(3 + (100 - d) / 10), sigma = 10 + (100 - d))`, plus for `d < 25` two more bilateral passes and `medianBlur(5)`.
- quantizeGray: grayscale; when `thresholds` is null use quantiles `i/shades` of the histogram, then force strictly increasing (`t[i] = max(t[i], t[i-1] + 1)`, cap 255); label of a pixel = number of thresholds `t` with `gray >= t`, so 0 is darkest.
- cleanup: for each label, `morphologyEx` open then close with an ellipse kernel of `minFeaturePx`; then `connectedComponentsWithStats` per label, components smaller than `minAreaPx` take the most common label on their 1-px border ring.

- [ ] **Step 1: Write failing tests:**
  - prepare on `solidImage(6000, 4000, ...)` with width 150 mm -> `rgb.cols === 1500`, `rgb.rows === 1000`, `pxPerMm === 10`; with width 400 mm -> `rgb.cols === 2400`, `pxPerMm === 6`. (Review Focus: large photo.)
  - prepare on a fully transparent image -> all pixels >= 250. (Review Focus: transparency.)
  - quantizeGray(gradient 400x10, 4) -> labels use all of 0..3, label at x=0 is 0, at x=399 is 3, thresholds strictly increasing.
  - quantizeGray(solid gray 100x100, 4) -> no throw, thresholds length 3 strictly increasing, every label in 0..3. (Review Focus: flat photo.)
  - cleanupLabels: 200x200 label 1 background with a 3x3 label-0 speck, `minAreaPx: 50` -> speck gone; a 30x30 label-0 square survives.
- [ ] **Step 2:** run -> FAIL.
- [ ] **Step 3:** Implement. Free every `Mat` in `finally`.
- [ ] **Step 4:** run -> PASS.
- [ ] **Step 5: Commit** `feat: add OpenCV prepare, B/W quantization and cleanup`.

### Task 6: Color quantization

**Files:**
- Create: `src/pipeline/quantize-color.ts`
- Test: `tests/pipeline/quantize-color.test.ts`

**Interfaces:**
- Consumes: `loadCv`, `prepare` output (Task 5), color helpers (Task 2).
- Produces: `quantizeColor(cv, rgb: Mat, opts: { count: number; paperHex: string; swatches: Swatch[] }): { labels: LabelMap; palette: string[]; empty: boolean[] }` - `palette[i]` is the hex of label `i + 1`; `empty[i]` true when no pixel got label `i + 1`.

Rule: run `cv.kmeans` on Lab pixels (subsample to at most 50k pixels, `K = count + 1`, 3 attempts, `KMEANS_PP_CENTERS`, `cv.setRNGSeed(1)` before each run for determinism; subsample with a fixed stride, not randomly). The center closest (deltaE) to paper is dropped; the remaining `count` centers sorted by L ascending become automatic colors. Locked swatches keep their hex; unlocked swatches take the automatic color at their index. Assignment: each pixel to the nearest of `[paper, ...palette]` in Lab.

- [ ] **Step 1: Write failing tests:**
  - image with three flat areas (white, `#b0412e`, `#2b3a55`), count 2 -> palette contains colors within deltaE 3 of both inks, each ink area has the matching label, white area label 0.
  - same image, swatch 0 locked to `#00ff00` -> `palette[0] === '#00ff00'`.
  - solid red image, count 4 -> no throw, `palette.length === 4`, at least 2 `empty` flags true. (Review Focus: K > distinct colors.)
  - running twice gives identical labels (determinism).
- [ ] **Step 2:** run -> FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** run -> PASS.
- [ ] **Step 5: Commit** `feat: add color quantization with locked swatches`.

### Task 7: Tracing and composition

**Files:**
- Create: `src/pipeline/trace.ts`, `src/pipeline/compose.ts`
- Test: `tests/pipeline/trace.test.ts`, `tests/pipeline/compose.test.ts`

**Interfaces:**
- Consumes: `Mask`, `LabelMap`, `hatchMask`/`crossHatch`, `SketchDoc`.
- Produces:
  - `traceFills(cv, mask: Mask, pxPerMm: number, tolPx: number): FillShape[]` (`RETR_CCOMP`, outer ring + its holes per shape, `approxPolyDP(tolPx)`, coordinates / pxPerMm).
  - `traceOutlines(cv, labels: LabelMap, skipLabel: number, pxPerMm, widthMm, tolPx): StrokeLine[]` (closed contours of every label except `skipLabel`).
  - `colorLayerMasks(labels: LabelMap, order: number[], mode: 'separate' | 'reduction'): Mask[]` (pure; `order` lists ink indices 0-based in print order; reduction mask k = OR of masks for `order[k..]`).
  - `segmentsToStrokes(segs: Segment[], pxPerMm, widthMm): StrokeLine[]`.
  - `composeDoc(p: { widthMm; heightMm; layers: Layer[]; mirror: boolean; registration: boolean }): SketchDoc` - mirror maps x to `widthMm - x` on all points; registration adds 4 corner crosses (10 mm arms, 0.3 mm stroke) centered 7 mm outside each image corner.

- [ ] **Step 1: Write failing tests:**
  - traceFills of a 100x100 mask with a filled 60x60 square containing a 20x20 hole, pxPerMm 10 -> one FillShape with 2 rings; outer ring bbox ~ 6x6 mm.
  - colorLayerMasks with labels of 3 inks, order `[0,1,2]`, reduction -> mask 0 area = sum of all ink areas, mask 2 area = ink 2 area; separate -> areas equal each ink's own.
  - composeDoc mirror: a point (1, 2) in a 10 mm wide doc becomes (9, 2); registration -> `marks.length === 8` (2 strokes per cross).
- [ ] **Step 2:** run -> FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** run -> PASS.
- [ ] **Step 5: Commit** `feat: add contour tracing and sketch composition`.

### Task 8: Staged pipeline with cache

**Files:**
- Create: `src/pipeline/run.ts`
- Test: `tests/pipeline/run.test.ts`

**Interfaces:**
- Consumes: Tasks 3-7.
- Produces:
  - `type Stage = 'prepare' | 'quantize' | 'cleanup' | 'render'`; `dirtyFrom(prev: Settings | null, next: Settings): Stage | null` (`null` = nothing changed). Mapping: `printWidthMm, detail, brightness, contrast, gamma, clahe` -> prepare; `mode, bw.shades, bw.thresholds, color.count, color.paperHex, color.swatches` -> quantize; `minLineMm, minAreaMm2` -> cleanup; everything else -> render.
  - `class Pipeline { constructor(cv); setImage(img: ImageData): void; run(s: Settings): PipelineResult; dispose(): void }`.
  - `interface PipelineResult { doc: SketchDoc; thresholds: number[] | null; palette: string[] | null; empty: boolean[] | null; resolvedShades: ShadeSetting[] | null; warnings: string[] }`.

Render rules: B/W - layer `shades` (black) fills from label 0; for each middle label i, shade setting = given one, or `hatchForDarkness(shadeTargetDarkness(i, shades), minLineMm, minLineMm)` when `auto`; hatch mask with spacing/width in px, `minLenPx = 2 * minLineMm * pxPerMm`; outlines (label of white skipped) when on; one layer named `Sketch`, color `#000000`. Color - one layer per ink in `order`, named `Color 1..n`, fills from `colorLayerMasks`, registration on. `warnings` includes `"Shades i and i+1 look alike at this size"` for each `indistinguishableShades` index. Fill tolerance `tolPx = 0.25 * minLineMm * pxPerMm`.

- [ ] **Step 1: Write failing tests:**
  - `dirtyFrom(null, D)` -> `'prepare'`; changing `detail` -> `'prepare'`; `bw.hatchAngleDeg` -> `'render'`; `minLineMm` -> `'cleanup'`; identical -> `null`.
  - Pipeline on `gradientImage(800, 400)` with defaults -> doc 150 x 75 mm, one layer with fills and strokes, `resolvedShades.length === 4`.
  - Pipeline in color mode, count 2, on the 3-area image (white, `#b0412e`, `#2b3a55`) -> 2 layers, 8 marks.
  - Calling `run` again with only `hatchAngleDeg` changed does not call `prepare` (spy via injected stage functions or a counter exported for tests).
- [ ] **Step 2:** run -> FAIL.
- [ ] **Step 3:** Implement; cache per stage output; dispose Mats when a stage reruns.
- [ ] **Step 4:** run -> PASS.
- [ ] **Step 5: Commit** `feat: add staged pipeline with cache`.

### Task 9: SVG and PDF export

**Files:**
- Create: `src/export/svg.ts`, `src/export/pdf.ts`
- Test: `tests/export/svg.test.ts`, `tests/export/pdf.test.ts`

**Interfaces:**
- Consumes: `SketchDoc`.
- Produces: `toSvg(doc: SketchDoc): string`; `toPdf(doc: SketchDoc): Uint8Array`; `exportFileName(ext: 'svg' | 'pdf', date: Date): string` -> `lino-sketch-YYYYMMDD-HHMM.<ext>`.

SVG: root `width="{w}mm" height="{h}mm" viewBox="0 0 {w} {h}"`; one `<g inkscape:groupmode="layer" inkscape:label="{name}">` per non-empty layer plus one `Registration` group when marks exist; fills as `<path fill="{color}" fill-rule="evenodd" d="M..Z ...">`, strokes as `<path fill="none" stroke="{color}" stroke-width="{w}" stroke-linecap="butt">`; numbers with 3 decimals.
PDF: jsPDF `unit: 'mm'`, page = doc size + 10 mm margin per side. B/W: one page. Color: page 1 all layers, then one page per non-empty layer with its marks. Fills via `path()` + `fillEvenOdd()`, strokes via `setLineWidth` + lines.

- [ ] **Step 1: Write failing tests:**
  - toSvg of a doc 100x50 with one fill and one stroke -> contains `width="100mm"`, `viewBox="0 0 100 50"`, `fill-rule="evenodd"`, `stroke-width="0.8"`, one `inkscape:groupmode="layer"`, and as many `<g ` as `</g>`.
  - toSvg skips layers with `empty: true`.
  - toPdf -> bytes start with `%PDF`; color doc with 2 layers -> text contains `/Count 3`.
  - exportFileName('svg', new Date(2026,11,8,9,5)) -> `lino-sketch-20261208-0905.svg`.
- [ ] **Step 2:** run -> FAIL.
- [ ] **Step 3:** `npm i jspdf`; implement.
- [ ] **Step 4:** run -> PASS.
- [ ] **Step 5: Commit** `feat: add SVG and PDF export`.

### Task 10: Worker and engine client

**Files:**
- Create: `src/worker/protocol.ts`, `src/worker/pipeline.worker.ts`, `src/engine/engine.ts`
- Test: `tests/engine/engine.test.ts`

**Interfaces:**
- Consumes: `Pipeline`, `loadCv`.
- Produces:
  - protocol: `Req = { type: 'image'; id: number; image: ImageData } | { type: 'render'; id: number; settings: Settings }`; `Res = { type: 'ready' } | { type: 'result'; id: number; result: PipelineResult } | { type: 'error'; id: number; message: string }`.
  - `createEngine(worker: Pick<Worker, 'postMessage' | 'addEventListener'>, opts?: { debounceMs?: number }): Engine` with `setImage(img: ImageData): void`, `render(s: Settings): void` (debounced, default 150 ms), `onResult(cb: (r: PipelineResult) => void)`, `onError(cb: (m: string) => void)`, `onBusy(cb: (busy: boolean) => void)`. Results whose `id` is lower than the newest sent render id are dropped.

- [ ] **Step 1: Write failing tests** with a fake worker (records posted messages, lets the test emit responses):
  - three `render` calls within 50 ms with `debounceMs: 100` -> one `render` message posted.
  - responses for id 1 arriving after id 2 -> only id 2's result reaches `onResult`. (Review Focus: stale results.)
  - error response -> `onError` called with the message, busy false.
- [ ] **Step 2:** run -> FAIL.
- [ ] **Step 3:** Implement engine; worker entry calls `loadCv()`, posts `ready`, handles messages with a `Pipeline`, catches errors into `error` messages.
- [ ] **Step 4:** run -> PASS; `npm run build` succeeds with the worker bundled.
- [ ] **Step 5: Commit** `feat: add pipeline worker and engine client`.

### Task 11: UI

**Files:**
- Create: `src/ui/settings-store.ts`, `src/ui/draw.ts`, `src/ui/eyedropper.ts`, `src/ui/PhotoInput.svelte`, `src/ui/ModeSwitch.svelte`, `src/ui/BwPanel.svelte`, `src/ui/ColorPanel.svelte`, `src/ui/SharedPanel.svelte`, `src/ui/Preview.svelte`, `src/ui/Downloads.svelte`
- Modify: `src/ui/App.svelte`, `e2e/smoke.spec.ts`
- Test: `tests/ui/settings-store.test.ts`, `tests/ui/eyedropper.test.ts`

**Interfaces:**
- Consumes: `createEngine`, `toSvg`, `toPdf`, `exportFileName`, `clampSettings`, `DEFAULT_SETTINGS`.
- Produces: `createSettingsStore(storage: Pick<Storage, 'getItem' | 'setItem'>, key = 'lino-sketch-settings')` (Svelte writable; loads via `clampSettings(JSON.parse(...))`, falls back to defaults on any error, saves on change, `reset()`); `averageColor(img: ImageData, x: number, y: number, radius = 2): string`; `drawSketch(ctx: CanvasRenderingContext2D, doc: SketchDoc, pxPerMm: number): void`.

Layout per the spec's UI section: left panel in decision order (Open photo, mode switch, mode section, shared section, downloads), preview on the right with Sketch / Original / Overlay toggle, wheel zoom, drag pan, a busy indicator, and the pipeline's `warnings` listed under the shade list. Photo decoded with `createImageBitmap(file, { imageOrientation: 'from-image' })`, drawn to an OffscreenCanvas to get ImageData. B/W panel: shades 2-8, one row per shade (black: "solid", white: "carved", middle: style select, spacing mm, width mm, "auto" checkbox showing resolved values), one slider per threshold (starts at the pipeline's automatic `thresholds`; moving one sets `bw.thresholds`; "auto thresholds" sets it back to null), hatch angle, cross angle. Shared panel: print width, detail, brightness, contrast, gamma, CLAHE, min line/gap, min area, outlines, mirror, "Reset to defaults". Color panel: count 2-6, paper color input, "Pick automatically" (unlocks nothing, recomputes unlocked), per swatch: color input, hex text field, lock toggle, eyedropper toggle (next click on the preview picks `averageColor` from the original photo), drag to reorder, empty swatches marked "not in photo"; export layers radio. Downloads disabled until a result exists.

- [ ] **Step 1: Write failing tests:**
  - settings store with a fake storage holding `'{bad json'` -> value equals `DEFAULT_SETTINGS`; after `update(s => ({...s, detail: 10}))` storage holds JSON with `"detail":10`; `reset()` restores defaults.
  - `averageColor` on a 10x10 image, left half `#000000`, right half `#ffffff`, at (1,5) -> `#000000`; at (5,5) radius 2 -> a mid gray.
- [ ] **Step 2:** run -> FAIL.
- [ ] **Step 3:** Implement store, eyedropper helper, draw helper, components.
- [ ] **Step 4: Extend e2e** `e2e/smoke.spec.ts`: build a 400x300 PNG in the page (canvas gradient + a dark circle) -> `setInputFiles` on the photo input -> wait for the preview to show a result -> set shades to 3 -> click `Download SVG` -> downloaded file content contains `viewBox`; switch to Color, set 2 colors -> `Download PDF` -> file starts with `%PDF`.
- [ ] **Step 5:** `npm run lint && npm run check && npm test && npm run build && npm run e2e` -> all pass. Manually check in `npm run dev` with a real photo: sliders update the preview within about a second.
- [ ] **Step 6: Commit** `feat: add UI for B/W and color modes with downloads`.

## Done criteria

- All tasks merged to `main`, CI green, site live at `https://lukpopp.com/lino-sketch-drawer/` (custom domain; lukpopp0.github.io redirects).
- Idea issues filed for: editing tools on the sketch, more hatch styles (contour-following, wavy), hatching in color layers, PNG export.
