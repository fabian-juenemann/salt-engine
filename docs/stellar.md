# Stellar (`saltkit-webgl/stellar`)

Use `saltkit-webgl/stellar` for physically grounded, multi-spectral 3D stars and
stellar phenomena built on Salt Engine's shared periodic 3D convection volume
(`turbulenceVolume`).

## Spectral True Color (Harre & Heller 2021)

Stars default to `true` (broadband visible light from space), calibrated to
Harre & Heller (2021, *Astronomische Nachrichten*, Table 5, PHOENIX/TLUSTY + CIE
gamma sRGB) with linear HDR photosphere radiances kept below the ACES Filmic
desaturation knee (`~1.0` to `2.1` linear):

- **O5V (40,000 K):** `#5b7bff`
- **B5V (15,700 K):** `#6988ff`
- **A0V:** `#cadcff`
- **G2V (5,772 K Sun):** `#ffede6` (neutral warm-white, never orange or red)
- **K5V (4,400 K):** `#ffb177`
- **M2V / M5.5V (3,000 K, Proxima):** `#ffa153` / `#ffa349` (warm tangerine-orange, never blood-red)

## Canonical Sun (`applyCanonicalSun`)

Whenever a scene renders our Sun (Solar System, scale comparisons, hero stages),
call `applyCanonicalSun(asset, { near })` instead of hand-tuning uniforms. It
locks the hydrostatic sphere, granulation seed, 7 mid-latitude bipolar sunspots,
wavelength-dependent Claret-style quadratic limb darkening, and spectral filter
state so the Sun is pixel-consistent across every view.

## Three Spectral Filter Modes

Switch all live star assets cleanly without resetting active flare, pulsation,
or tidal state:

```js
import {
  makeStarAsset,
  applyCanonicalSun,
  setGlobalStarFilter,
  getGlobalStarFilter,
  onStarFilterChange,
} from 'saltkit-webgl/stellar';

const sun = makeStarAsset({ radius: 1.0, track });
applyCanonicalSun(sun, { near: 0.92 });
scene.add(sun.root);

setGlobalStarFilter('coronagraph'); // 'true' | 'halpha' | 'coronagraph'
const unsub = onStarFilterChange((mode) => {
  // Sync optional companion shells, plumes, or camera distance here.
});
```

1. **`true` (broadband visible):** Crisp limb darkening (`uColorRim = 0`), dark
   fractal starspot umbrae (`~10-18%` linear photosphere), whisper-soft optical
   glare only (zero spiky eclipse streamers, zero visible prominences).
2. **`halpha` (656.3 nm narrowband):** Monochrome ruby-crimson chromosphere,
   velvety dark absorption filaments on convective stars, bright rose
   prominence arcades on coronal stars, razor-thin chromospheric rim on a black
   sky. Secondary heating, gravity darkening, and hotspots drop chroma so no
   blue/cyan leaks into narrowband.
3. **`coronagraph` (occulted disc, ESA Proba-3 ASPIICS / SOHO LASCO style):**
   Analytic anti-aliased matte-black occulting disc (`1.055 R*`) with a faint
   dashed `1.00 R*` hidden-photosphere ring and 5 distinct physical regimes:
   - **Sun / FGK:** Pearly-white K-corona, sculpted cusped equatorial helmet
     streamers, dipole-fanned polar plumes, subtle rose eclipse prominences, and
     a gentle periodic Three-Part CME.
   - **Active flare M dwarfs:** Extended multipolar warm corona + dramatic
     Three-Part CME (bright leading edge, dark flux-rope cavity, rose core).
     Drive explicitly with `asset.setCmePhase(phase, dir)`.
   - **Cool giants / supergiants / carbon stars:** Silky asymmetric 3D billowing
     silicate dust nebula (VLT/SPHERE and VISIR style, zero radial spokes, zero
     Voronoi tiles, zero magnetic loops).
   - **Hot O/B/A radiative stars:** Smooth spherical blue-white line-driven wind
     with gentle CIR spiral bands (zero helmet streamers).
   - **White dwarfs:** Pitch-black sky with a minimal whisper rim.

## Linsky-Haisch Dividing Line

Cool evolved giants and supergiants (`Teff < 4,800 K` and `BP-RP >= 1.25`, or
`giantMix > 0.45`, or `carbon-star`) sit on the non-coronal side of the
Linsky-Haisch dividing line. Never attach hot solar-like magnetic prominence
loops or spiky helmet streamers to them, even in `halpha` or `coronagraph`.

## Common Agent Pitfalls (Already Guarded Here)

1. **Never set `body.visible = false` in coronagraph mode:** `corona` and
   `loops` are children of `body`. Mask the photosphere in `BODY_FS` and draw
   `occulter` at `renderOrder = coronaOrder + 2` (`depthTest: true`,
   `depthWrite: false`, `NormalBlending`) so it masks additive `corona` and
   `loops` while letting foreground spacecraft/planets pass cleanly in front.
2. **Always scale `CORONA_VS` vertices by `uMeshScale`:** When scaling
   `corona.scale` up (e.g. `3.0` in coronagraph), pass `position * uMeshScale`
   into `vLocalPoint` and clamp `effFadeOut` inside `2.15 * uMeshScale / maxAxis`
   so ray height matches `uEye` and never shows a hard spherical cutoff.
3. **Never add `uColorRim` in True Color:** Additive rim light cancels Claret
   limb darkening and makes the disc edge brighter than the center.
4. **Never multiply spot darkness by `uSpotActivity`:** Threshold per-slot
   visibility instead so sunspot umbrae remain genuinely dark (`~10-18%`) rather
   than turning into muddy grey bruises.
5. **Never sample `uField.a` for diffuse dust clouds:** Channel `.a` is the
   Voronoi cell field (polygonal tiles). Use the smooth `.rgb` FBM channels for
   circumstellar dust shells, and sample at 3D `strandCentre` rather than
   normalized `radial` to avoid radial starburst spokes.

## K-Corona, RSG Cells and `bpRpToHex` (v2.1.0)

- **Baumbach-Allen K-corona (regime 2, Sun/FGK):** Uses a Baumbach-Allen radial
  density profile with cusped equatorial helmet streamers, an asymmetric
  mid-latitude wing, thin polar plumes, a lower-density coronal-hole floor, and
  a flat dust-scattered F-corona (`~ r^-1.2`). Because Thomson scattering is
  wavelength-independent, `makeStarAsset` derives the K-corona inner tint from
  the star's own photosphere (`profile.cMid`) and reddens the outer F-corona
  slightly; `applyCanonicalSun` locks the G2V pair `[1.00, 0.97, 0.92]` and
  `[1.00, 0.90, 0.78]`. CME leading edges dilute with height as the ejecta
  expands.
- **RSG super-cells (CO5BOLD):** As `uGiantMix` approaches `1`, fine solar
  granulation fades out and large convective cells blend smoothly through the
  FBM channels (`gSoft = smoothstep(0.55, 1.0, uGiantMix)`), with broad cool
  downflow patches instead of crisp umbral/penumbral sunspots.
- **Hot radiative stars (`Teff > 7,500 K`):** Suppress dark magnetic starspots
  and rely on smooth radiative envelope shimmer.
- **Single-source hex swatches (`bpRpToHex`):** Import `bpRpToHex(bpRp)` from
  `saltkit-webgl/stellar` (backed by `sampleSpectralRamp(bpRp)`) so UI badges,
  diagrams, and 3D star shaders never drift onto conflicting colour tables.
