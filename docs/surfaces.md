# Offline Procedural PBR Surfaces & Live HDR Canvas (`saltkit-webgl/surfaces`)

Zero-asset, deterministic procedural PBR material generators producing exact-sRGB albedo, bump and roughness `CanvasTexture` maps in under 35 ms offline - no external files, no network, and no catalog access required.

Every generator wraps `material.dispose()` so calling `stage.own(makeConcreteMaterial(...))` automatically disposes all generated textures too.

## Generators

| Function | Maps Generated | Visual Character |
| --- | --- | --- |
| `makeConcreteMaterial(opts)` | Albedo + Bump + Roughness | Architectural board-form concrete with panel seams, subtle tie-rod pits, cracks & anti-tiling `macroVariation`. |
| `makeBrushedMetal(opts)` | Albedo + Bump + Roughness | Directional brushed steel, anodized aluminum, warm brass or rusted iron plates. |
| `makeSandMaterial(opts)` | Albedo + Bump | Wind-rippled granular earth, gravel beds or fine mineral terrain with `macroVariation`. |
| `makeHazardMaterial(opts)` | Albedo + World-Space Stripes | Weathered 45 deg diagonal safety striping (`worldScale: true` default so long beams never smear UVs!). |
| `makePlasterMaterial(opts)` | Albedo + Bump | Warm hand-troweled lime plaster / gallery fresco walls with `macroVariation`. |
| `makeCeramicMaterial(opts)` | Albedo + Bump + Roughness | Glazed porcelain, conservatory or terracotta tiles with subtle kiln sheen & grout lines. |
| `makeLivingCanvas(opts)` | Live HDR `CanvasTexture` + `Mesh` | One-line dynamic 3D display, gauge, redaction wall or projector canvas with HDR emissive glow & `.redraw()`. |

## Quick Usage

```js
import {
  makeConcreteMaterial,
  makeBrushedMetal,
  makeSandMaterial,
  makeHazardMaterial,
  makePlasterMaterial,
  makeCeramicMaterial,
  makeLivingCanvas
} from 'saltkit-webgl/surfaces';

const concrete = stage.own(makeConcreteMaterial({
  tint: '#c7beb0', panels: [2, 4], cracks: 0.3, macroVariation: 0.22, repeat: [8, 8]
}));

const hazard = stage.own(makeHazardMaterial({
  colorA: '#e2a628', colorB: '#1e1c1a', worldScale: true, stripeWidth: 0.35
}));

const plaster = stage.own(makePlasterMaterial({ color: '#ece3d5', trowel: 0.5, repeat: [4, 4] }));
const ceramic = stage.own(makeCeramicMaterial({ color: '#d7e3e8', tiles: [4, 4], roughness: 0.22 }));

const display = stage.own(makeLivingCanvas({
  width: 4, height: 2.25, pxWidth: 1024, pxHeight: 576,
  emissive: true, emissiveIntensity: 0.9,
  draw(ctx, w, h, count = 0) {
    ctx.fillStyle = '#0e1620'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#4ad4ff'; ctx.font = 'bold 96px sans-serif';
    ctx.fillText(`COUNT: ${count}`, 80, 320);
  }
}));
stage.scene.add(display.mesh);
display.redraw(42); // updates texture immediately
```

## Stacking with `WorldWarp` and `RealitySwap`

All materials produced by `saltkit-webgl/surfaces` are standard Three.js `MeshStandardMaterial` instances, so they compose directly with `applyTriplanar`, `WorldWarp.patchMaterial`, and `RealitySwap.patchMaterial`:

```js
const mat = stage.own(makeConcreteMaterial({ tint: '#bfb6a8', repeat: [10, 10], macroVariation: 0.25 }));
warp.patchMaterial(mat);
swap.patchMaterial(mat);
```
