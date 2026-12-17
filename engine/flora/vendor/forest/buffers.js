// A borrowed, zero-copy view. No scene graph objects, textures or materials
// cross this boundary. Meshlet offsets are local to their part.
export function getForestBuffers(forest) {
  const models = forest.models.map((tree) => ({
    recipe: { ...tree.recipe },
    meshes: tree.children
      .filter((m) => m.geometry.index.count)
      .map(({ name, geometry, material }) => ({
        name: tree.recipe.asset === 'rock' ? 'stone' : name,
        alphaTest: material.alphaTest,
        opacity: material.opacity,
        attributes: Object.fromEntries(
          Object.entries(geometry.attributes).map(([key, a]) => [
            key,
            { data: a.array, itemSize: a.itemSize, normalized: a.normalized },
          ]),
        ),
        index: geometry.index.array,
        meshlets: geometry.meshlets,
        textures: Object.fromEntries(
          Object.entries(tree.maps[name]).map(([key, { image }]) => [
            key,
            { data: image.data, width: image.width, height: image.height },
          ]),
        ),
      })),
  }))
  const batches = forest.batches.map(({ model, matrices, colours }) => ({ model, matrices, colours }))
  return { models, batches }
}
