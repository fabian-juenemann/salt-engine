import * as T from 'three'
import { createImpostor } from '../impostor.js'

// Only the near draws change with the camera. All original transforms stay
// available to meshlet consumers and the shadow pass uses the full stand.
const nearBudget = 80

export function distanceBatch(tree, atlas, matrices, colours) {
  const far = createImpostor(atlas, { matrices, castShadow: true, adaptive: true })
  const tint = new T.Color()
  for (let i = 0; i < far.count; i++) far.setColorAt(i, tint.fromArray(colours, 4 * i))
  far.instanceColor.setUsage(T.DynamicDrawUsage)
  // The display quad is centred on the model's bounding sphere, not its origin.
  // Cache the transformed centre and radius for camera and frustum tests.
  const spheres = new Float32Array(far.count * 4)
  const matrix = new T.Matrix4(),
    sphere = new T.Sphere()
  far.boundingBox = new T.Box3()
  let maxRadius = 0
  for (let id = 0; id < far.count; id++) {
    far.getMatrixAt(id, matrix)
    sphere.copy(far.geometry.boundingSphere).applyMatrix4(matrix)
    sphere.center.toArray(spheres, 4 * id)
    spheres[4 * id + 3] = sphere.radius
    maxRadius = Math.max(maxRadius, sphere.radius)
    far.boundingBox.expandByPoint(sphere.center)
  }
  far.boundingBox.expandByScalar(maxRadius)
  far.boundingSphere = far.boundingBox.getBoundingSphere(new T.Sphere())
  const near = []
  for (const {
    geometry,
    material,
    name,
    customDepthMaterial,
    customDistanceMaterial,
  } of tree.children) {
    if (!geometry.index.count) continue
    const mesh = new T.InstancedMesh(geometry, material, Math.min(far.count, nearBudget))
    mesh.customDepthMaterial = customDepthMaterial
    mesh.customDistanceMaterial = customDistanceMaterial
    mesh.receiveShadow = true
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    if (name === 'leaf' || tree.recipe.asset === 'rock') mesh.setColorAt(0, tint)
    mesh.count = 0
    mesh.visible = false
    mesh.frustumCulled = false
    near.push(mesh)
  }
  return { far, near, spheres, maxRadius, active: [], draws: [far, ...near] }
}

function setNear(batch, indices) {
  const { near, far, matrices, colours, active } = batch
  if (indices.length === active.length && indices.every((v, i) => v === active[i])) return false
  const colour = far.instanceColor
  for (const id of active) {
    colour.setXYZ(id, colours[id * 4], colours[id * 4 + 1], colours[id * 4 + 2])
    colour.addUpdateRange(id * 3, 3)
  }
  for (const [i, id] of indices.entries()) {
    colour.setXYZ(id, 0, 0, 0)
    colour.addUpdateRange(id * 3, 3)
    for (const mesh of near) {
      mesh.instanceMatrix.array.set(matrices.subarray(16 * id, 16 * id + 16), 16 * i)
      mesh.instanceColor?.setXYZ(i, colours[id * 4], colours[id * 4 + 1], colours[id * 4 + 2])
    }
  }
  colour.needsUpdate = true
  for (const mesh of near) {
    mesh.visible = indices.length > 0
    mesh.count = indices.length
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  }
  batch.active = indices
  return true
}

export function distanceUpdates(forest) {
  // Crossed ground cards already have their final geometry. Only woody
  // models participate in the depth atlas switch and near-mesh budget.
  const adaptive = forest.batches.filter((batch) => batch.far)
  const baseTriangles = forest.stats.triangles
  const baseDraws = forest.stats.drawCalls
  const eye = new T.Vector3(),
    sphere = new T.Sphere()
  const clip = new T.Matrix4(),
    previous = new T.Matrix4(),
    frustum = new T.Frustum()
  return (camera) => {
    forest.worldToLocal(camera.getWorldPosition(eye))
    clip
      .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      .multiply(forest.matrixWorld)
    if (clip.equals(previous)) return false
    previous.copy(clip)
    frustum.setFromProjectionMatrix(clip, camera.coordinateSystem, camera.reversedDepth)
    // Prefer large visible crowns. The wider exit band keeps meshes stable
    // at the threshold and when the camera pans across a dense grove.
    const ortho = camera.isOrthographicCamera
    const projection = camera.projectionMatrix.elements[5]
    const range = Math.max(3, projection / 0.38)
    const orthoScale = ortho ? forest.matrixWorld.getMaxScaleOnAxis() * projection : 0
    const candidates = []
    const chosen = adaptive.map(() => [])
    for (const [batchIndex, batch] of adaptive.entries()) {
      const { spheres, maxRadius, far } = batch
      if (!frustum.intersectsBox(far.boundingBox)) continue
      if (!ortho && far.boundingBox.distanceToPoint(eye) > range * maxRadius * 1.15) continue
      for (let i = 0; i < spheres.length; i += 4) {
        sphere.center.fromArray(spheres, i)
        const r = (sphere.radius = spheres[i + 3])
        const d2 = sphere.center.distanceToSquared(eye)
        const id = i / 4
        const keep = far.instanceColor.getY(id) === 0 ? 1.15 : 1
        if (ortho ? r * orthoScale * keep < 0.38 : d2 > (r * range * keep) ** 2) continue
        if (!frustum.intersectsSphere(sphere)) continue
        candidates.push({ batchIndex, id, distance: d2 / (r * keep) ** 2 })
      }
    }
    candidates.sort((a, b) => a.distance - b.distance)
    for (const { batchIndex, id } of candidates.slice(0, nearBudget)) chosen[batchIndex].push(id)
    let changed = forest.stats.nearTrees === undefined
    let triangles = baseTriangles,
      drawCalls = baseDraws
    for (const [i, batch] of adaptive.entries()) {
      if (
        setNear(
          batch,
          chosen[i].sort((a, b) => a - b),
        )
      )
        changed = true
      for (const mesh of batch.near)
        if (mesh.visible) {
          triangles += (mesh.count * mesh.geometry.index.count) / 3
          drawCalls++
        }
    }
    Object.assign(forest.stats, {
      triangles,
      drawCalls,
      nearTrees: Math.min(candidates.length, nearBudget),
    })
    return changed
  }
}
