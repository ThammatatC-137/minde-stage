import * as THREE from 'three';

// Optional image loader: tries each extension in order, resolves null if none exist.
// Results are cached for the lifetime of the page (textures are shared between looks).
const cache = new Map();
const loader = new THREE.TextureLoader();

function tryLoad(url) {
  return new Promise((resolve) => {
    loader.load(
      url,
      (tex) => resolve(tex),
      undefined,
      () => resolve(null),
    );
  });
}

export function loadOptionalTexture(basePath, exts) {
  const key = basePath + '|' + exts.join(',');
  if (cache.has(key)) return cache.get(key);
  const p = (async () => {
    for (const ext of exts) {
      const tex = await tryLoad(`${basePath}.${ext}`);
      if (tex) {
        tex.colorSpace = THREE.NoColorSpace; // display-space pipeline
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = false;
        tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.userData.url = `${basePath}.${ext}`;
        return tex;
      }
    }
    return null;
  })();
  cache.set(key, p);
  return p;
}

/** uv scale for "cover" fitting an image of aspect `ta` on a surface of aspect `pa`. */
export function coverScale(ta, pa) {
  return pa > ta ? new THREE.Vector2(1, ta / pa) : new THREE.Vector2(pa / ta, 1);
}
