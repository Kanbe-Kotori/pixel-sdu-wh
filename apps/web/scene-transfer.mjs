// Neighbouring DEM samples usually differ by only a few decimetres. Keep the
// public scene in metres and encode these differences only for the web transfer.
export function packTerrain(scene) {
  const heights = scene.terrain?.heights;
  if (!Array.isArray(heights) || !heights.every(h => Math.round(h * 100) / 100 === h)) return scene;
  let previous = 0;
  const heightDeltasCm = heights.map(height => {
    const cm = Math.round(height * 100);
    const delta = cm - previous;
    previous = cm;
    return delta;
  });
  const {heights: original, ...terrain} = scene.terrain;
  return {...scene, terrain: {...terrain, heightDeltasCm}};
}

export function unpackTerrain(scene) {
  if (!scene.terrain?.heightDeltasCm) return scene;
  const {heightDeltasCm, ...terrain} = scene.terrain;
  let cm = 0;
  const heights = heightDeltasCm.map(delta => {
    cm += delta;
    return cm / 100;
  });
  return {...scene, terrain: {...terrain, heights}};
}
