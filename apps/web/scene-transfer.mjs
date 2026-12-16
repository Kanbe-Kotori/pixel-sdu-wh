// Subdivided slopes repeat across neighbouring rows. Store the change in
// horizontal slope relative to the row above, in integer centimetres.
export function packTerrain(scene) {
  const heights = scene.terrain?.heights;
  if (!Array.isArray(heights) || !heights.every(h => Math.round(h * 100) / 100 === h)) return scene;
  const width = scene.terrain.size[0];
  const cm = heights.map(h => Math.round(h * 100));
  const slopeDeltasCm = cm.map((h,i) => h - (i % width ? cm[i-1] : 0)
    - (i >= width ? cm[i-width] : 0) + (i >= width && i % width ? cm[i-width-1] : 0));
  const {heights: original, ...terrain} = scene.terrain;
  // Most differences fit in a single letter. Delimit larger signed values
  // separately so steep banks and the first column retain centimetre precision.
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  const slopeCodes = slopeDeltasCm.map(delta => letters[delta+26] ?? delta+',').join('');
  return {...scene, terrain: {...terrain, slopeCodes}};
}

export function unpackTerrain(scene) {
  if (scene.terrain?.slopeCodes !== undefined || scene.terrain?.slopeDeltasCm) {
    const {slopeDeltasCm, slopeCodes, ...terrain} = scene.terrain;
    const width = terrain.size[0];
    const cm = [];
    const append = delta => {
      const i = cm.length;
      cm.push(delta + (i % width ? cm[i-1] : 0)
        + (i >= width ? cm[i-width] : 0) - (i >= width && i % width ? cm[i-width-1] : 0));
    };
    if (slopeDeltasCm) slopeDeltasCm.forEach(append);
    else {
      const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
      for (let i=0;i<slopeCodes.length;i++) {
        const index = letters.indexOf(slopeCodes[i]);
        if (index >= 0) append(index-26);
        else {
          const end = slopeCodes.indexOf(',',i);
          const value = Number(slopeCodes.slice(i,end));
          if (end<=i || !Number.isInteger(value)) throw new Error('Invalid terrain delta');
          append(value);
          i=end;
        }
      }
      if (cm.length !== width*terrain.size[1]) throw new Error('Invalid terrain grid size');
    }
    return {...scene, terrain: {...terrain, heights:cm.map(h=>h/100)}};
  }
  if (!scene.terrain?.heightDeltasCm) return scene;
  const {heightDeltasCm, ...terrain} = scene.terrain;
  let cm = 0;
  const heights = heightDeltasCm.map(delta => {
    cm += delta;
    return cm / 100;
  });
  return {...scene, terrain: {...terrain, heights}};
}
