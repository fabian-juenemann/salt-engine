# Black Hole Stage (`saltkit-webgl/black-hole`)

`buildBlackHoleStage(lean, track)` renders a real-time geodesic-lensing black
hole stage in units of the Schwarzschild radius (`r_s = 1.0`, `M = 0.5`),
supporting both accreting and dormant (companion-star) configurations.

## Sign Convention and Relativistic Beaming

Rays are traced **backwards** from the camera origin `ro` along unit direction
`rd`. The ray's orbital angular momentum vector is `hVec = cross(ro, rd)`.
Because a physical photon travels in the opposite direction (`-rd`), its
conserved angular momentum about the `+y` disc axis is:

```glsl
float lam = -hVec.y;
```

The accretion disc rotates about `+y` (matching the animated spiral phase
`phi = atan(p.z, p.x) + uTime * 0.48 / r - log(r) * 4.2`). For a circular
equatorial emitter, the combined gravitational redshift and Doppler factor is:

```glsl
float Om = sqrt(0.5 / (r * r * r)); // M = 0.5 in r_s = 1 units
float g  = sqrt(max(0.0, 1.0 - 1.5 / r)) / clamp(1.0 - Om * lam, 0.40, 2.2);
```

- **Intensity:** `I_obs = g^3 * I_em` (Liouville's theorem, clipped for display
  at `3.0` with a `1.35` exposure factor).
- **Colour temperature:** `T_obs` shifts with `(g - 1.0) * 0.55`, so the side
  of the disc approaching the camera brightens and shifts bluer, while the
  receding side dims and reddens, and gravitational redshift darkens the inner
  edge.
- **Inner edge:** The illustrative inner edge sits near `1.5-2.0 r_s` (note the
  Schwarzschild ISCO is `3 r_s`; a smaller inner edge implies a spinning Kerr
  black hole).

## Dormant Black Holes

When `uAccreting < 0.5`, gravitational lensing conserves surface brightness and
no analytic Einstein glow is added. Only the geodesic-lensed background sky,
the analytic companion star, and a hairline photon-ring cue at `1.5 r_s`
(representing under-sampled stacked sky images) are drawn.
