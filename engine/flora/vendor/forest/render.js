import { isCard } from '../plants/catalog.js'
import * as T from 'three'
import { distanceBatch, distanceUpdates } from './distance.js'
import { bakeImpostor } from '../impostor.js'
import { planForest } from './plan.js'
import { createForestModel } from './model.js'

export const groundCoverOnly = (plan) => plan.models.every((m) => isCard(m.species))
function partition(plan, adaptive) {
  // Keep a bounded number of draws for small stands. A larger forest is
  // split into spatial cells so Three.js can cull distant groups together.
  const divisions = adaptive
    ? 1
    : Math.ceil(Math.sqrt(plan.instances.length / (groundCoverOnly(plan) ? 4096 : 160)))
  const cell = (value) =>
    Math.min(divisions - 1, Math.floor((value / plan.site.radius + 1) * 0.5 * divisions))
  const batches = new Map()
  for (const instance of plan.instances) {
    const key = adaptive
      ? instance.model
      : [instance.model, cell(instance.x), cell(instance.z)].join('/')
    if (!batches.has(key)) batches.set(key, [])
    batches.get(key).push(instance)
  }
  return batches.values()
}

function batchFor(tree, instances, atlas) {
  const matrices = new Float32Array(instances.length * 16)
  const colours = new Float32Array(instances.length * 4)
  const matrix = new T.Matrix4(),
    scale = new T.Vector3()
  for (const [i, item] of instances.entries()) {
    matrix
      .makeRotationY(item.yaw)
      .scale(scale.set(item.width, item.height, item.depth))
      .setPosition(item.x, item.y, item.z)
      .toArray(matrices, i * 16)
    colours.set(item.tint, 4 * i)
    colours[4 * i + 3] = 1
  }
  const data = { model: instances[0].model, matrices, colours }
  if (atlas) return { ...data, ...distanceBatch(tree, atlas, matrices, colours) }
  const draws = []
  for (const {
    geometry,
    material,
    name,
    customDepthMaterial,
    customDistanceMaterial,
  } of tree.children) {
    if (!geometry.index.count) continue
    const mesh = new T.InstancedMesh(geometry, material, instances.length)
    mesh.customDepthMaterial = customDepthMaterial
    mesh.customDistanceMaterial = customDistanceMaterial
    mesh.name = tree.name + ' ' + name
    mesh.castShadow = mesh.receiveShadow = true
    mesh.instanceMatrix.array = matrices
    if (name === 'leaf' || tree.recipe.asset === 'rock') {
      const tint = new T.Color()
      for (const [i, item] of instances.entries()) mesh.setColorAt(i, tint.fromArray(item.tint))
    }
    mesh.computeBoundingBox()
    draws.push(mesh)
  }
  return { ...data, draws }
}

// Assemble borrowed models, allowing an application to cache geometry across
// many different layouts. Only the per-cell instances belong to the group.
export function assembleForest(plan, models, atlases) {
  const forest = new T.Group()
  forest.name = 'Forest'
  forest.plan = plan
  forest.models = models
  forest.batches = []
  forest.bounds = new T.Box3()
  const stats = (forest.stats = {
    trees: plan.instances.length,
    triangles: 0,
    drawCalls: 0,
    meshlets: 0,
  })
  for (const instances of partition(plan, atlases)) {
    const tree = models[instances[0].model]
    const batch = batchFor(tree, instances, atlases?.[instances[0].model])
    if (atlases && !tree.recipe.planes && !batch.far) throw Error('Missing forest atlas')
    forest.batches.push(batch)
    for (const mesh of batch.draws) {
      forest.add(mesh)
      if (!mesh.visible) continue
      forest.bounds.union(mesh.boundingBox)
      stats.drawCalls++
      stats.triangles += (mesh.count * mesh.geometry.index.count) / 3
    }
    for (const part of tree.children)
      stats.meshlets += ((part.geometry.meshlets?.descriptors.length ?? 0) * instances.length) / 4
  }
  if (atlases) forest.updateLOD = distanceUpdates(forest)
  forest.updateWind = (time, strength, options) =>
    models.forEach((tree) => tree?.updateWind(time, strength, options))
  forest.dispose = () => {
    for (const mesh of forest.children) mesh.dispose()
    forest.clear()
  }
  return forest
}

export const forestAtlasOptions = Object.freeze({ system: 'depth', grid: 5, tile: 128, supersample: 1 })
export const forestMeshLimit = 240
export const needsForestAtlas = (plan) => plan.config.count > forestMeshLimit && !groundCoverOnly(plan)
export function createForest(query = {}, options = {}) {
  const plan = planForest(query, options)
  const models = []
  const atlases = options.renderer && needsForestAtlas(plan) ? [] : null
  const release = () => {
    atlases?.forEach((atlas) => atlas.dispose())
    models.forEach((tree) => tree.dispose())
  }
  try {
    for (const id of new Set(plan.instances.map((item) => item.model)))
      models[id] = createForestModel(plan.models[id], options)
    if (atlases)
      models.forEach((tree, id) => {
        if (!tree.recipe.planes) atlases[id] = bakeImpostor(options.renderer, tree, forestAtlasOptions)
      })
    const forest = assembleForest(plan, models, atlases)
    const disposeInstances = forest.dispose
    forest.dispose = () => {
      disposeInstances()
      release()
    }
    return forest
  } catch (error) {
    release()
    throw error
  }
}
