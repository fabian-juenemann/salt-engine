import * as T from 'three'
import { groundSettings, generateGroundMaps, groundSample } from './ground.js'
import { random } from './rules.js'

// Limits are per tile, independent of the requested area or density. Each
// blade ends at a single tip so even the cheapest tier avoids a blunt quad.
const budgets = { mobile: [1200, 4, 2], balanced: [3200, 6, 3], high: [6400, 8, 4] }
const tau = Math.PI * 2
const clamp = (x) => Math.min(1, Math.max(0, x))

export function grassGeometry(input = {}, single = false) {
  const p = groundSettings(input)
  const [budget, blades, steps] = budgets[p.quality]
  const n = single ? 1 : Math.floor(Math.sqrt(Math.min(budget, p.size * p.size * p.density)))
  const max = n * n * blades,
    capacity = max * (2 * steps + 1)
  const pos = new Float32Array(capacity * 3),
    nor = new Float32Array(capacity * 3),
    color = new Float32Array(capacity * 3)
  const uv = new Float32Array(capacity * 2),
    index = new (capacity > 65534 ? Uint32Array : Uint16Array)(max * (2 * steps - 1) * 3)
  const green = new T.Color(p.green),
    tips = new T.Color(p.tips),
    straw = new T.Color('#cfaa60'),
    dryTips = new T.Color('#e4cd8f')
  const root = new T.Color(),
    tip = new T.Color(),
    c = new T.Color()
  const cell = random(p.seed + 339),
    sample = {}
  let v = 0,
    k = 0,
    count = 0
  for (let i = 0; i < n * n; i++) {
    const u = ((i % n) + 0.07 + 0.86 * cell()) / n,
      t = (Math.floor(i / n) + 0.07 + 0.86 * cell()) / n
    groundSample(p, u, t, sample)
    if (!single && cell() > sample.cover) continue
    const x = single ? 0 : (u - 0.5) * p.size,
      z = single ? 0 : (0.5 - t) * p.size
    const rand = random(Math.imul(i + 1, 15991) + p.seed),
      angle = rand() * tau
    const vigor = single ? 1 : 0.64 + 0.6 * sample.vigor
    const patchHeight = p.height * (1 + (vigor - 0.95 + (rand() - 0.5) * 0.48) * p.variation)
    const phase = rand(),
      spread = Math.min(0.074, patchHeight * 0.27)
    const stems = blades - Math.floor(rand() * blades * 0.32)
    for (let j = 0; j < stems; j++) {
      const a = angle + j * 2.399963 + rand() * 0.39,
        dx = Math.cos(a),
        dz = Math.sin(a)
      const length = patchHeight * (0.66 + rand() * 0.6) * (1 - (0.21 * j) / blades)
      const width = p.width * (0.33 + rand() * 0.35)
      const bend = p.bend * (0.28 + 0.81 * rand() + (0.29 * j) / blades)
      const twist = (rand() - 0.5) * 1.74,
        slant = rand() * 0.16
      const x0 = x + spread * dx * rand(),
        z0 = z + spread * dz * rand()
      const dry = single ? p.dryness : clamp(sample.dry + (rand() - 0.5) * p.variation * 0.61)
      const shade = 1 + p.variation * (rand() - 0.5) * 0.57
      root
        .copy(green)
        .lerp(straw, dry * dry)
        .multiplyScalar(shade)
      tip.copy(tips).lerp(dryTips, dry).multiplyScalar(shade)
      const start = v
      for (let row = 0; row <= steps; row++) {
        const f = row / steps
        const along = length * f * (slant + bend * f * 0.74),
          y = length * f * (1 - bend * bend * f * f * 0.33)
        const half = width * (1 - f ** 1.28),
          side = a + twist * f
        const sx = -Math.sin(side),
          sz = Math.cos(side)
        const slope = 0.38 + bend * f
        const inv = 1 / Math.sqrt(1 + slope * slope)
        c.copy(root)
          .lerp(tip, f * f * 0.9)
          .multiplyScalar(0.19 + 0.84 * Math.sqrt(f))
        for (let h = -1; h <= (row === steps ? -1 : 1); h += 2) {
          const q = v * 3
          pos[q] = x0 + dx * along + sx * half * h
          pos[q + 1] = y
          pos[q + 2] = z0 + dz * along + sz * half * h
          nor[q] = -dx * inv
          nor[q + 1] = slope * inv
          nor[q + 2] = -dz * inv
          const tint = h === 1 ? 1.08 : 0.92
          color[q] = c.r * tint
          color[q + 1] = c.g * tint
          color[q + 2] = c.b * tint
          uv[v * 2] = phase
          uv[v * 2 + 1] = f
          v++
        }
        if (row) {
          const b = start + 2 * (row - 1)
          index[k++] = b
          index[k++] = b + 1
          index[k++] = b + 2
          if (row < steps) {
            index[k++] = b + 1
            index[k++] = b + 3
            index[k++] = b + 2
          }
        }
      }
      count++
    }
  }
  const g = new T.BufferGeometry()
  for (const [key, array, size] of [
    ['position', pos, 3],
    ['normal', nor, 3],
    ['color', color, 3],
    ['uv', uv, 2],
  ])
    g.setAttribute(key, new T.BufferAttribute(array.slice(0, v * size), size))
  g.setIndex(new T.BufferAttribute(index.slice(0, k), 1))
  g.userData.blades = count
  g.computeBoundingSphere()
  g.boundingSphere.radius += p.height * 0.36
  return g
}

// Vertex-only breeze. The UV packs a shared tuft phase and the blade
// coordinate, keeping the entire root stationary. No per-frame vertex writes.
export function grassMaterial(p, field = false) {
  const material = new T.MeshStandardMaterial({
    name: 'Grass',
    vertexColors: true,
    roughness: 0.84,
    side: T.DoubleSide,
  })
  const time = { value: 0 },
    gust = { value: p.height * p.wind }
  const tramples = Array.from({ length: 8 }, () => new T.Vector4(0, 0, 0, 0))
  const trampleUniform = { value: tramples }
  const waveCenter = { value: new T.Vector4(0, 0, 0, 1) } // x, z, radius, width
  const waveStrength = { value: 0 }
  let waveStart = 0, waveBaseRadius = 0, waveBaseStrength = 0, waveSpeed = 0
  let lastSeconds = 0
  material.updateWind = (seconds, strength = p.wind) => {
    const s = Number.isFinite(seconds) ? seconds : lastSeconds
    lastSeconds = s
    time.value = s
    gust.value = p.height * strength
    if (waveSpeed > 0 && waveBaseStrength > 0) {
      const elapsed = Math.max(0, s - waveStart)
      waveCenter.value.z = waveBaseRadius + elapsed * waveSpeed
      const fade = Math.exp(-elapsed * 0.65)
      waveStrength.value = fade > 0.005 ? waveBaseStrength * fade : 0
      if (waveStrength.value === 0) { waveSpeed = 0; waveBaseStrength = 0 }
    }
  }
  material.trample = (slot, x, z, radius = 0.65, strength = 1) => {
    const idx = Math.max(0, Math.min(7, Math.floor(Number(slot) || 0)))
    tramples[idx].set(Number(x) || 0, Number(z) || 0, Math.max(0, Number(radius) || 0), Math.max(0, Math.min(2, Number(strength) || 0)))
  }
  material.clearTramples = () => {
    for (let i = 0; i < 8; i++) tramples[i].set(0, 0, 0, 0)
  }
  material.shockwave = (x, z, radius = 0, width = 1.6, strength = 1, speed = 6) => {
    const r0 = Math.max(0, Number.isFinite(Number(radius)) ? Number(radius) : 0)
    const w0 = Math.max(0.1, Number.isFinite(Number(width)) ? Number(width) : 1.6)
    const str = Math.max(0, Math.min(2, Number.isFinite(Number(strength)) ? Number(strength) : 1))
    const spd = Math.max(0, Number.isFinite(Number(speed)) ? Number(speed) : 0)
    waveCenter.value.set(Number(x) || 0, Number(z) || 0, r0, w0)
    waveStrength.value = str
    waveStart = lastSeconds
    waveBaseRadius = r0
    waveBaseStrength = str
    waveSpeed = spd
  }
  material.customProgramCacheKey = () => (field ? 'fieldGrass2' : 'tileGrass2')
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      grassTime: time,
      grassWind: gust,
      grassTrample: trampleUniform,
      grassWave: waveCenter,
      grassWaveStrength: waveStrength,
    })
    shader.vertexShader =
      'uniform float grassTime,grassWind,grassWaveStrength;\nuniform vec4 grassTrample[8];\nuniform vec4 grassWave;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      vec2 gRoot=position.xz;
      #ifdef USE_INSTANCING
        gRoot+=instanceMatrix[3].xz;
      #endif
      vec3 gWorldPos=(modelMatrix*vec4(position,1.)).xyz;
      #ifdef USE_INSTANCING
        gWorldPos=(modelMatrix*instanceMatrix*vec4(position,1.)).xyz;
      #endif
      float gPhase=dot(gRoot,vec2(1.5,.64));
      float gWave=sin(2.2*grassTime+gPhase)+.38*sin(4.1*grassTime+uv.x*6.28+2.3*gPhase);
      vec2 gFlow=vec2(.105*gWave+.052,.061*cos(gPhase+1.75*grassTime));
      #ifdef USE_INSTANCING
        gFlow=vec2(dot(gFlow,normalize(instanceMatrix[0].xz)),dot(gFlow,normalize(instanceMatrix[2].xz)));
      #endif
      float gFlex=uv.y*uv.y;
      transformed.xz+=grassWind*gFlow*gFlex;
      vec2 gPush=vec2(0.);
      float gSquash=0.;
      for(int ti=0;ti<8;ti++){
        vec4 tr=grassTrample[ti];
        if(tr.z>0.001&&tr.w>0.001){
          vec2 td=gWorldPos.xz-tr.xy;
          float tlen=length(td);
          if(tlen<tr.z){
            float fall=(1.-tlen/tr.z)*tr.w;
            vec2 tdir=tlen>1.e-4?td/tlen:vec2(1.,0.);
            gPush+=tdir*fall*0.24;
            gSquash=max(gSquash,fall*0.58);
          }
        }
      }
      if(grassWaveStrength>0.001){
        vec2 wd=gWorldPos.xz-grassWave.xy;
        float wlen=length(wd);
        float q=(wlen-grassWave.z)/max(grassWave.w,0.1);
        float band=exp(-q*q)*grassWaveStrength;
        vec2 wdir=wlen>1.e-4?wd/wlen:vec2(1.,0.);
        gPush+=wdir*band*0.26;
        gSquash=max(gSquash,band*0.35);
      }
      {
        vec2 gMx=modelMatrix[0].xz;
        vec2 gMz=modelMatrix[2].xz;
        float gLx=max(dot(gMx,gMx),1.e-6);
        float gLz=max(dot(gMz,gMz),1.e-6);
        gPush=vec2(dot(gPush,gMx)/gLx,dot(gPush,gMz)/gLz);
      }
      #ifdef USE_INSTANCING
        {
          vec2 gIx=instanceMatrix[0].xz;
          vec2 gIz=instanceMatrix[2].xz;
          float gILx=max(dot(gIx,gIx),1.e-6);
          float gILz=max(dot(gIz,gIz),1.e-6);
          gPush=vec2(dot(gPush,gIx)/gILx,dot(gPush,gIz)/gILz);
        }
      #endif
      transformed.xz+=gPush*gFlex;
      transformed.y*=1.-clamp(gSquash,0.,0.78)*gFlex;
      ${
        field
          ? `
        vec4 gWorld=modelMatrix*instanceMatrix*vec4(position,1.);
        float gFade=1.-smoothstep(10.,16.,distance(cameraPosition,gWorld.xyz));
        transformed.y*=gFade;
      `
          : ''
      }
    `,
      )
    // Shadowed thin-blade translucency (A-M17: never glows inside shadows, keeps lights_fragment_begin anchor intact).
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_fragment_end>',
      `#if NUM_DIR_LIGHTS > 0
        {
          float gSunVis = 1.0;
          #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
            DirectionalLightShadow gDirShadow = directionalLightShadows[ 0 ];
            gSunVis = receiveShadow ? getShadow( directionalShadowMap[ 0 ], gDirShadow.shadowMapSize, gDirShadow.shadowIntensity, gDirShadow.shadowBias, gDirShadow.shadowRadius, vDirectionalShadowCoord[ 0 ] ) : 1.0;
          #endif
          float gBack = max( 0.0, -dot( geometryNormal, directionalLights[ 0 ].direction ) );
          float gFwd = pow( max( 0.0, -dot( geometryViewDir, directionalLights[ 0 ].direction ) ), 3.0 );
          reflectedLight.directDiffuse += diffuseColor.rgb * directionalLights[ 0 ].color * gSunVis * ( 0.14 * ( 0.35 + 0.65 * gBack ) + 0.06 * gFwd );
        }
      #endif
      #include <lights_fragment_end>`,
    )
  }
  return material
}

export function groundMaterial(maps, vertexColors = false) {
  return new T.MeshStandardMaterial({
    name: 'Ground',
    map: maps.albedo,
    normalMap: maps.normal,
    roughnessMap: maps.orm,
    aoMap: maps.orm,
    vertexColors,
  })
}

export function createGrassTile(input = {}, resolution = 256) {
  const p = groundSettings(input)
  const maps = generateGroundMaps(p, resolution)
  const group = new T.Group()
  group.name = 'Grass tile'
  group.userData.treegenGround = p
  group.maps = maps
  const floor = new T.Mesh(
    new T.PlaneGeometry(p.size, p.size).rotateX(-Math.PI / 2),
    groundMaterial(maps),
  )
  floor.name = 'Soil'
  floor.receiveShadow = true
  group.add(floor)
  const g = grassGeometry(p)
  const blades = g.userData.blades
  if (blades) {
    const grass = new T.Mesh(g, grassMaterial(p))
    grass.name = 'Grass'
    grass.receiveShadow = true
    group.add(grass)
  } else g.dispose()
  group.stats = { blades, triangles: g.index.count / 3 + 2, drawCalls: group.children.length }
  group.updateWind = (seconds, strength) => group.children[1]?.material.updateWind(seconds, strength)
  group.trample = (slot, x, z, radius, strength) => group.children[1]?.material.trample(slot, x, z, radius, strength)
  group.clearTramples = () => group.children[1]?.material.clearTramples()
  group.shockwave = (x, z, radius, width, strength, speed) => group.children[1]?.material.shockwave(x, z, radius, width, strength, speed)
  group.dispose = () => {
    for (const child of group.children) {
      child.geometry.dispose()
      child.material.dispose()
    }
    for (const t of Object.values(maps)) t.dispose()
    group.clear()
  }
  return group
}
