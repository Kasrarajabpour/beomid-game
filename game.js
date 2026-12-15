import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';

const $ = (id) => document.getElementById(id);

function setLoadingCopy(message) {
  const element = $('loading-copy');
  if (element) element.textContent = message;
}

function withTimeout(promise, milliseconds, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${milliseconds}ms`)), milliseconds);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function boot() {
  const provider = window.CITY_DRIVE_THREE_PROVIDER || 'CDN انتخاب‌شده';
  setLoadingCopy(`در حال راه‌اندازی موتور سه‌بعدی از ${provider}...`);
  const gltfLoader = new GLTFLoader();

  const canvas = /** @type {HTMLCanvasElement | null} */ ($('game-canvas'));
  if (!canvas) throw new Error('عنصر canvas بازی در index.html پیدا نشد.');
  const webgl2 = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
  if (!webgl2) {
    throw new Error('مرورگر یا کارت گرافیک شما از WebGL 2 پشتیبانی نمی‌کند. از Chrome یا Edge به‌روز استفاده کن و Hardware Acceleration را روشن کن.');
  }
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xb9c9d6);
  scene.fog = new THREE.FogExp2(0xc8d7e1, 0.00028);

  const isMobile = window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 760;
  const renderer = new THREE.WebGLRenderer({ canvas, context: webgl2, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.25 : 1.75));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.info.autoReset = true;
  let renderLoopStopped = false;
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    renderLoopStopped = true;
    window.CITY_DRIVE_SHOW_ERROR?.('اتصال گرافیکی WebGL از دست رفت. برای شروع دوباره، صفحه را تازه‌سازی کن.');
  });
  canvas.addEventListener('webglcontextrestored', () => {
    window.CITY_DRIVE_SHOW_ERROR?.('اتصال گرافیکی بازیابی شد. برای راه‌اندازی دوبارهٔ نسخهٔ سه‌بعدی، صفحه را تازه‌سازی کن.');
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.16;
  renderer.setClearColor(0xa6b6c5, 1);

  // Phase 3: load the supplied HDR environment for the visible sky and PBR reflections.
  let hdrSkyReady = false;
  let hdrTexture = null;
  try {
    setLoadingCopy('در حال بارگیری آسمان HDR...');
    hdrTexture = await withTimeout(new RGBELoader().loadAsync('./assets/sky/kloofendal_43d_clear_puresky_1k.hdr'), 12000, 'HDR sky');
    hdrTexture.mapping = THREE.EquirectangularReflectionMapping;
    scene.background = hdrTexture;
    const environmentGenerator = new THREE.PMREMGenerator(renderer);
    try {
      environmentGenerator.compileEquirectangularShader();
      scene.environment = environmentGenerator.fromEquirectangular(hdrTexture).texture;
      hdrSkyReady = true;
    } finally {
      environmentGenerator.dispose();
    }
  } catch (hdrError) {
    scene.background = new THREE.Color(0xb9c9d6);
    hdrTexture?.dispose?.();
    console.warn('HDR sky unavailable; using the procedural sky fallback.', hdrError);
  }

  const camera = new THREE.PerspectiveCamera(63, window.innerWidth / window.innerHeight, 0.1, 1800);
  camera.position.set(0, 7, 15);

  const hemi = new THREE.HemisphereLight(0xdce9f4, 0x35412f, 1.22);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffedcf, 3.0);
  sun.position.set(-230, 330, -170);
  sun.castShadow = true;
  sun.shadow.mapSize.set(isMobile ? 1024 : 2048, isMobile ? 1024 : 2048);
  // Tight shadow frustum: the previous 920m-wide camera made shadows almost invisible.
  // The light and target are re-centered around the player while driving.
  sun.shadow.camera.left = -112;
  sun.shadow.camera.right = 112;
  sun.shadow.camera.top = 112;
  sun.shadow.camera.bottom = -112;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 430;
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.00016;
  sun.shadow.normalBias = 0.018;
  sun.shadow.radius = isMobile ? 3 : 4;
  scene.add(sun);
  scene.add(sun.target);

  const fill = new THREE.DirectionalLight(0x9ab8d5, 0.38);
  fill.position.set(210, 100, 240);
  scene.add(fill);

  function makeRadialTexture(inner, outer, size = 256) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    const cx = size / 2, cy = size / 2;
    const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, size / 2);
    gradient.addColorStop(0, inner);
    gradient.addColorStop(0.45, inner);
    gradient.addColorStop(1, outer);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  const glowTexture = makeRadialTexture('rgba(255,244,215,.95)', 'rgba(255,244,215,0)', 256);
  const cloudTexture = makeRadialTexture('rgba(255,255,255,.95)', 'rgba(255,255,255,0)', 256);
  const dustTexture = makeRadialTexture('rgba(255,249,230,.9)', 'rgba(255,249,230,0)', 128);

  const mat = (color, roughness = 0.8, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  // Bevelled body panels catch light more naturally than sharp-edged boxes.
  function roundedBoxGeometry(width, height, depth, radius = 0.12, bevel = 0.035) {
    const shape = new THREE.Shape();
    const x = -width / 2, y = -height / 2;
    const r = Math.min(radius, width / 2 - 0.001, height / 2 - 0.001);
    shape.moveTo(x + r, y);
    shape.lineTo(x + width - r, y); shape.quadraticCurveTo(x + width, y, x + width, y + r);
    shape.lineTo(x + width, y + height - r); shape.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
    shape.lineTo(x + r, y + height); shape.quadraticCurveTo(x, y + height, x, y + height - r);
    shape.lineTo(x, y + r); shape.quadraticCurveTo(x, y, x + r, y);
    const geometry = new THREE.ExtrudeGeometry(shape, { depth, steps: 1, bevelEnabled: true, bevelSegments: 3, bevelSize: bevel, bevelThickness: bevel, curveSegments: 8 });
    geometry.translate(0, 0, -depth / 2);
    return geometry;
  }
  function roundedPanel(target, width, height, depth, radius, bevel, material, position) {
    const mesh = new THREE.Mesh(roundedBoxGeometry(width, height, depth, radius, bevel), material);
    mesh.position.set(...position); mesh.castShadow = true; mesh.receiveShadow = true; target.add(mesh);
    return mesh;
  }
  function makeGrainTexture(baseColor, speckColor, density, repeatX, repeatY) {
    const c = document.createElement('canvas'); c.width = c.height = 512;
    const ctx = c.getContext('2d'); ctx.fillStyle = baseColor; ctx.fillRect(0, 0, 512, 512);
    let state = 23891;
    const random = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 4294967296; };
    for (let i = 0; i < density; i++) {
      const a = 0.035 + random() * 0.18;
      ctx.globalAlpha = a; ctx.fillStyle = speckColor;
      const size = 0.5 + random() * 2.2;
      ctx.fillRect(random() * 512, random() * 512, size, size);
    }
    ctx.globalAlpha = 1;
    const texture = new THREE.CanvasTexture(c);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(repeatX, repeatY);
    texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    return texture;
  }
  const concreteTexture = makeGrainTexture('#777b78', '#d2d0c8', 3800, 8, 8);
  // Phase 1: use the supplied Grass001 PBR maps on the full terrain plane.
  let groundMat = new THREE.MeshStandardMaterial({ color: 0x777c70, roughness: 1, map: concreteTexture });
  try {
    setLoadingCopy('در حال بارگیری تکسچرهای چمن و زمین...');
    const textureLoader = new THREE.TextureLoader();
    const [grassColorMap, grassAoMap, grassRoughnessMap, grassNormalMap] = await withTimeout(Promise.all([
      textureLoader.loadAsync('./assets/terrain/Grass001_1K-JPG_Color.jpg'),
      textureLoader.loadAsync('./assets/terrain/Grass001_1K-JPG_AmbientOcclusion.jpg'),
      textureLoader.loadAsync('./assets/terrain/Grass001_1K-JPG_Roughness.jpg'),
      textureLoader.loadAsync('./assets/terrain/Grass001_1K-JPG_NormalGL.jpg')
    ]), 15000, 'Grass PBR textures');
    for (const texture of [grassColorMap, grassAoMap, grassRoughnessMap, grassNormalMap]) {
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.repeat.set(78, 78);
      texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    }
    grassColorMap.colorSpace = THREE.SRGBColorSpace;
    groundMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: grassColorMap,
      aoMap: grassAoMap,
      aoMapIntensity: 0.42,
      roughnessMap: grassRoughnessMap,
      normalMap: grassNormalMap,
      normalScale: new THREE.Vector2(0.58, 0.58),
      roughness: 1
    });
  } catch (grassError) {
    console.warn('Grass PBR maps unavailable; using the procedural ground fallback.', grassError);
  }
  // Polished metal used by the central plaza ring (was missing in Alpha 1.1).
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xb9c4cc,
    metalness: 0.88,
    roughness: 0.2,
    envMapIntensity: 1.15
  });

  // Procedural sky remains as a reliable fallback if the supplied HDR file cannot load.
  if (!hdrSkyReady) {
    const skyCanvas = document.createElement('canvas'); skyCanvas.width = 1024; skyCanvas.height = 512;
    const skyCtx = skyCanvas.getContext('2d');
    const skyGradient = skyCtx.createLinearGradient(0, 0, 0, 512);
    skyGradient.addColorStop(0, '#52718f'); skyGradient.addColorStop(.48, '#a8c0d0'); skyGradient.addColorStop(.78, '#e1c9a7'); skyGradient.addColorStop(1, '#e9d8bd');
    skyCtx.fillStyle = skyGradient; skyCtx.fillRect(0, 0, 1024, 512);
    const sunGlow = skyCtx.createRadialGradient(690, 250, 8, 690, 250, 190);
    sunGlow.addColorStop(0, 'rgba(255,238,202,.72)'); sunGlow.addColorStop(1, 'rgba(255,238,202,0)');
    skyCtx.fillStyle = sunGlow; skyCtx.fillRect(470, 40, 440, 420);
    const skyTexture = new THREE.CanvasTexture(skyCanvas); skyTexture.colorSpace = THREE.SRGBColorSpace;
    const skyGeo = new THREE.SphereGeometry(1800, 64, 32);
    const skyMat = new THREE.MeshBasicMaterial({ map: skyTexture, side: THREE.BackSide, fog: false });
    const sky = new THREE.Mesh(skyGeo, skyMat);
    sky.position.y = -60;
    scene.add(sky);
  }

  const sunHalo = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    opacity: 0.7,
    color: 0xffe6bf
  }));
  sunHalo.position.set(670, 230, -420);
  sunHalo.scale.set(300, 300, 1);
  scene.add(sunHalo);

  const cloudGroup = new THREE.Group();
  scene.add(cloudGroup);
  const cloudMaterials = [
    new THREE.SpriteMaterial({ map: cloudTexture, transparent: true, depthWrite: false, opacity: 0.26, color: 0xffffff }),
    new THREE.SpriteMaterial({ map: cloudTexture, transparent: true, depthWrite: false, opacity: 0.18, color: 0xf2f6ff })
  ];
  const cloudData = [];
  for (let i = 0; i < 18; i++) {
    const sprite = new THREE.Sprite(cloudMaterials[i % cloudMaterials.length]);
    const scale = 130 + Math.random() * 180;
    sprite.scale.set(scale * (1.55 + Math.random() * 0.5), scale * (0.65 + Math.random() * 0.2), 1);
    sprite.position.set(-720 + Math.random() * 1440, 170 + Math.random() * 150, -680 + Math.random() * 300);
    sprite.material.rotation = Math.random() * Math.PI;
    cloudGroup.add(sprite);
    cloudData.push({
      sprite,
      vx: 1.8 + Math.random() * 2.7,
      drift: (Math.random() - 0.5) * 0.45,
      baseY: sprite.position.y,
      phase: Math.random() * Math.PI * 2
    });
  }

  const dustGeo = new THREE.BufferGeometry();
  const dustCount = 250;
  const dustPositions = new Float32Array(dustCount * 3);
  const dustOffsets = [];
  for (let i = 0; i < dustCount; i++) {
    dustPositions[i * 3 + 0] = -620 + Math.random() * 1240;
    dustPositions[i * 3 + 1] = 2.0 + Math.random() * 10;
    dustPositions[i * 3 + 2] = -620 + Math.random() * 1240;
    dustOffsets.push({
      seed: Math.random() * Math.PI * 2,
      speed: 0.12 + Math.random() * 0.35,
      lift: 0.3 + Math.random() * 0.7
    });
  }
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
  const dustMat = new THREE.PointsMaterial({
    map: dustTexture,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    opacity: 0.18,
    color: 0xfdf6e3,
    size: 2.6,
    sizeAttenuation: true
  });
  const dustField = new THREE.Points(dustGeo, dustMat);
  scene.add(dustField);

  const groundGeometry = new THREE.PlaneGeometry(1700, 1700);
  groundGeometry.setAttribute('uv2', groundGeometry.attributes.uv);
  const ground = new THREE.Mesh(groundGeometry, groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.12;
  ground.receiveShadow = true;
  scene.add(ground);

  // Kenney City Kit Roads grid. The old hand-built asphalt slabs, curbs,
  // lane dashes and crosswalk boxes were removed; modular road GLBs are laid
  // out as a clean 48m tile network immediately after their templates load.
  const roadPositions = [-600, -360, -120, 120, 360, 600];
  const roadTileSize = 48;
  const roadTileCenters = [];
  for (let value = -648; value <= 648; value += roadTileSize) roadTileCenters.push(value);

  // Kenney GLB assets: shared instancing keeps the imported city light on draw calls.
  function addInstancedAsset(source, instances, castShadow = true, receiveShadow = castShadow) {
    if (!source || !instances.length) return;
    source.updateMatrixWorld(true);
    const inverseRoot = source.matrixWorld.clone().invert();
    const localMeshes = [];
    source.traverse((object) => {
      if (object.isMesh) {
        localMeshes.push({ geometry: object.geometry, material: object.material, localMatrix: inverseRoot.clone().multiply(object.matrixWorld) });
      }
    });
    const placement = new THREE.Object3D();
    for (const part of localMeshes) {
      const batch = new THREE.InstancedMesh(part.geometry, part.material, instances.length);
      batch.castShadow = castShadow;
      batch.receiveShadow = receiveShadow;
      batch.instanceMatrix.setUsage(THREE.StaticDrawUsage);
      instances.forEach((entry, index) => {
        placement.position.set(entry.x, entry.y ?? 0, entry.z);
        placement.rotation.set(0, entry.rotation || 0, 0);
        const uniformScale = entry.scale ?? 1;
        placement.scale.set(
          entry.scaleX ?? uniformScale,
          entry.scaleY ?? uniformScale,
          entry.scaleZ ?? uniformScale
        );
        placement.updateMatrix();
        batch.setMatrixAt(index, placement.matrix.clone().multiply(part.localMatrix));
      });
      batch.instanceMatrix.needsUpdate = true;
      batch.computeBoundingSphere();
      scene.add(batch);
    }
  }

  function makeNormalizedAssetTemplate(gltfScene, targetHeight) {
    const wrapper = new THREE.Group();
    const model = gltfScene;
    model.visible = true;
    model.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(model);
    const size = bounds.getSize(new THREE.Vector3());
    if (![size.x, size.y, size.z].every(Number.isFinite) || size.y < 0.001) {
      throw new Error('Kenney model has invalid or empty bounds.');
    }
    const center = bounds.getCenter(new THREE.Vector3());
    const scale = targetHeight / size.y;
    model.scale.multiplyScalar(scale);
    model.position.set(-center.x * scale, -bounds.min.y * scale, -center.z * scale);
    model.traverse((object) => {
      if (object.isMesh) { object.castShadow = true; object.receiveShadow = true; }
    });
    wrapper.add(model);
    wrapper.updateMatrixWorld(true);
    return { source: wrapper, width: size.x * scale, depth: size.z * scale, height: targetHeight };
  }

  async function loadKenneyTemplate(url, targetHeight, label) {
    try {
      const asset = await withTimeout(gltfLoader.loadAsync(url), 16000, label);
      return makeNormalizedAssetTemplate(asset.scene, targetHeight);
    } catch (assetError) {
      console.warn(`Kenney asset ${label} unavailable; skipping this model.`, assetError);
      return null;
    }
  }

  setLoadingCopy('در حال بارگیری ساختمان‌ها و وسایل خیابانی Kenney...');
  const cityModelManifest = {
    suburbanA: { url: './assets/kenney/suburban/building-type-a.glb', height: 27, kind: 'suburban' },
    suburbanD: { url: './assets/kenney/suburban/building-type-d.glb', height: 29, kind: 'suburban' },
    suburbanF: { url: './assets/kenney/suburban/building-type-f.glb', height: 30, kind: 'suburban' },
    suburbanH: { url: './assets/kenney/suburban/building-type-h.glb', height: 25, kind: 'suburban' },
    suburbanM: { url: './assets/kenney/suburban/building-type-m.glb', height: 28, kind: 'suburban' },
    suburbanN: { url: './assets/kenney/suburban/building-type-n.glb', height: 32, kind: 'suburban' },
    suburbanQ: { url: './assets/kenney/suburban/building-type-q.glb', height: 27, kind: 'suburban' },
    suburbanS: { url: './assets/kenney/suburban/building-type-s.glb', height: 30, kind: 'suburban' },
    suburbanT: { url: './assets/kenney/suburban/building-type-t.glb', height: 29, kind: 'suburban' },
    commercialA: { url: './assets/kenney/commercial/building-a.glb', height: 37, kind: 'commercial' },
    commercialC: { url: './assets/kenney/commercial/building-c.glb', height: 34, kind: 'commercial' },
    commercialE: { url: './assets/kenney/commercial/building-e.glb', height: 38, kind: 'commercial' },
    commercialG: { url: './assets/kenney/commercial/building-g.glb', height: 43, kind: 'commercial' },
    commercialI: { url: './assets/kenney/commercial/building-i.glb', height: 46, kind: 'commercial' },
    commercialK: { url: './assets/kenney/commercial/building-k.glb', height: 50, kind: 'commercial' },
    commercialM: { url: './assets/kenney/commercial/building-m.glb', height: 58, kind: 'commercial' },
    commercialN: { url: './assets/kenney/commercial/building-n.glb', height: 55, kind: 'commercial' },
    skyscraperA: { url: './assets/kenney/commercial/building-skyscraper-a.glb', height: 72, kind: 'skyscraper' },
    skyscraperB: { url: './assets/kenney/commercial/building-skyscraper-b.glb', height: 88, kind: 'skyscraper' },
    skyscraperD: { url: './assets/kenney/commercial/building-skyscraper-d.glb', height: 98, kind: 'skyscraper' }
  };
  const cityBuildingTemplates = {};
  await Promise.all(Object.entries(cityModelManifest).map(async ([key, spec]) => {
    const template = await loadKenneyTemplate(spec.url, spec.height, key);
    if (template) cityBuildingTemplates[key] = { ...template, kind: spec.kind };
  }));

  const roadModelManifest = {
    streetLamp: { file: 'light-curved.glb', height: 8.7 },
    squareLamp: { file: 'light-square.glb', height: 8.5 },
    powerPole: { file: 'electricity-pole.glb', height: 9.5 },
    trafficLight: { file: 'traffic-light.glb', height: 5.8 },
    stopSign: { file: 'road-sign-stop.glb', height: 4.8 },
    warningSign: { file: 'road-sign-warning.glb', height: 4.8 },
    streetSign: { file: 'road-sign-street.glb', height: 4.6 }
  };
  const roadPropTemplates = {};
  await Promise.all(Object.entries(roadModelManifest).map(async ([key, spec]) => {
    const template = await loadKenneyTemplate(`./assets/kenney/roads/${spec.file}`, spec.height, spec.file);
    if (template) roadPropTemplates[key] = template;
  }));

  // The actual Kenney City Kit Roads surfaces replace the previous primitive road boxes.
  const roadTileManifest = {
    straight: 'road-straight.glb',
    crossroad: 'road-crossroad.glb',
    crossing: 'road-crossing.glb',
    roundabout: 'road-roundabout.glb',
    bridge: 'road-bridge.glb'
  };
  const roadTileTemplates = {};
  await Promise.all(Object.entries(roadTileManifest).map(async ([key, file]) => {
    try {
      const asset = await withTimeout(gltfLoader.loadAsync(`./assets/kenney/roads/${file}`), 14000, file);
      asset.scene.traverse((object) => {
        if (object.isMesh) {
          object.castShadow = false;
          object.receiveShadow = true;
        }
      });
      roadTileTemplates[key] = asset.scene;
    } catch (roadError) {
      console.warn(`Kenney road tile ${file} could not be loaded.`, roadError);
    }
  }));

  const roadStraightX = [];
  const roadStraightZ = [];
  const roadCrossingX = [];
  const roadCrossingZ = [];
  const roadCrossroads = [];
  const roadBridges = [];
  const roundaboutCenter = { x: 120, z: 120 };
  const isRoundaboutFootprint = (x, z) =>
    Math.abs(x - roundaboutCenter.x) <= roadTileSize + 0.01 &&
    Math.abs(z - roundaboutCenter.z) <= roadTileSize + 0.01;

  // Horizontal avenues: one square tile per 48m, with a zebra crossing before each junction.
  for (const z of roadPositions) {
    for (const x of roadTileCenters) {
      if (roadPositions.includes(x) || isRoundaboutFootprint(x, z)) continue;
      const isCrossing = roadPositions.includes(x + roadTileSize);
      const entry = { x, y: 0.004, z, scaleX: roadTileSize, scaleY: 1, scaleZ: roadTileSize };
      (isCrossing ? roadCrossingX : roadStraightX).push(entry);
    }
  }

  // Vertical avenues use the same road tile rotated by 90 degrees.
  for (const x of roadPositions) {
    for (const z of roadTileCenters) {
      if (roadPositions.includes(z) || isRoundaboutFootprint(x, z)) continue;
      // A real Kenney bridge replaces the straight tile at the canal crossing.
      if (x === 120 && z === 0 && roadTileTemplates.bridge) {
        roadBridges.push({ x, y: 0.004, z, rotation: Math.PI / 2, scaleX: roadTileSize, scaleY: 1, scaleZ: roadTileSize });
        continue;
      }
      const isCrossing = roadPositions.includes(z + roadTileSize);
      const entry = { x, y: 0.004, z, rotation: Math.PI / 2, scaleX: roadTileSize, scaleY: 1, scaleZ: roadTileSize };
      (isCrossing ? roadCrossingZ : roadStraightZ).push(entry);
    }
  }

  // Four-way Kenney junctions at every crossing except the central roundabout.
  for (const x of roadPositions) {
    for (const z of roadPositions) {
      if (x === roundaboutCenter.x && z === roundaboutCenter.z) continue;
      roadCrossroads.push({ x, y: 0.004, z, scaleX: roadTileSize, scaleY: 1, scaleZ: roadTileSize });
    }
  }

  if (roadTileTemplates.straight) {
    addInstancedAsset(roadTileTemplates.straight, roadStraightX, false, true);
    addInstancedAsset(roadTileTemplates.straight, roadStraightZ, false, true);
  }
  if (roadTileTemplates.crossing) {
    addInstancedAsset(roadTileTemplates.crossing, roadCrossingX, false, true);
    addInstancedAsset(roadTileTemplates.crossing, roadCrossingZ, false, true);
  }
  if (roadTileTemplates.crossroad) addInstancedAsset(roadTileTemplates.crossroad, roadCrossroads, false, true);
  if (roadTileTemplates.bridge) addInstancedAsset(roadTileTemplates.bridge, roadBridges, false, true);
  if (roadTileTemplates.roundabout) {
    addInstancedAsset(roadTileTemplates.roundabout, [{
      x: roundaboutCenter.x, y: 0.004, z: roundaboutCenter.z,
      scaleX: roadTileSize, scaleY: 1, scaleZ: roadTileSize
    }], false, true);
  }

  // Alpha 1.2.2 street finish: continuous concrete footpaths sit just outside
  // Kenney's raised road edges. Instancing keeps the extra street dressing cheap.
  function addBoxInstanceBatch(geometry, material, placements, castShadow = false, receiveShadow = true) {
    if (!placements.length) return null;
    const mesh = new THREE.InstancedMesh(geometry, material, placements.length);
    const dummy = new THREE.Object3D();
    placements.forEach((entry, index) => {
      dummy.position.set(entry.x, entry.y ?? 0, entry.z);
      dummy.rotation.set(0, entry.rotation || 0, 0);
      const scale = entry.scale ?? 1;
      dummy.scale.set(entry.scaleX ?? scale, entry.scaleY ?? scale, entry.scaleZ ?? scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    mesh.computeBoundingSphere();
    scene.add(mesh);
    return mesh;
  }

  const sidewalkMaterial = new THREE.MeshStandardMaterial({ color: 0x92999b, roughness: 0.96, metalness: 0.015 });
  const sidewalkJointMaterial = new THREE.MeshBasicMaterial({ color: 0x727b7e, transparent: true, opacity: 0.48 });
  const sidewalkGeometry = new THREE.BoxGeometry(48, 0.13, 5.0);
  const sidewalkJointGeometry = new THREE.BoxGeometry(0.055, 0.014, 4.72);
  const sidewalkPlacements = [];
  const sidewalkJointPlacements = [];
  // Driveway cuts: remove the five-metre sidewalk slab and its joints exactly
  // where each of the eight freeway ramps crosses the outer city footpath.
  // The old uninterrupted slabs looked like a curb/wall across the ramp mouth.
  const freewayRampSidewalkCuts = [
    { x: -360, z: -627.1 }, { x: 360, z: -627.1 },
    { x: -360, z: 627.1 }, { x: 360, z: 627.1 },
    { x: -627.1, z: -360 }, { x: -627.1, z: 360 },
    { x: 627.1, z: -360 }, { x: 627.1, z: 360 }
  ];
  // Cut the existing raised footpath exactly where the three new shop aprons meet the avenues.
  const repairAccessSidewalkCuts = [
    { x: -216, z: -147.1 }, { x: -168, z: -147.1 }, // west-south shop driveway
    { x: 332.9, z: -72 }, { x: 332.9, z: -24 },    // east-center shop driveway
    { x: -147.1, z: 264 }, { x: -147.1, z: 312 }   // west-north shop driveway
  ];
  const isFreewayRampSidewalkCut = (x, z) => freewayRampSidewalkCuts.some((cut) =>
    Math.abs(cut.x - x) < 0.2 && Math.abs(cut.z - z) < 0.2
  );
  const isRepairAccessSidewalkCut = (x, z) => repairAccessSidewalkCuts.some((cut) =>
    Math.abs(cut.x - x) < 5.2 && Math.abs(cut.z - z) < 5.2
  );
  for (const z of roadPositions) {
    for (const x of roadTileCenters) {
      for (const side of [-1, 1]) {
        const sideZ = z + side * 27.1;
        if (isFreewayRampSidewalkCut(x, sideZ) || isRepairAccessSidewalkCut(x, sideZ)) continue;
        sidewalkPlacements.push({ x, y: 0.065, z: sideZ });
        for (const offset of [-16, -8, 0, 8, 16]) {
          sidewalkJointPlacements.push({ x: x + offset, y: 0.137, z: sideZ });
        }
      }
    }
  }
  for (const x of roadPositions) {
    for (const z of roadTileCenters) {
      for (const side of [-1, 1]) {
        const sideX = x + side * 27.1;
        if (isFreewayRampSidewalkCut(sideX, z) || isRepairAccessSidewalkCut(sideX, z)) continue;
        sidewalkPlacements.push({ x: sideX, y: 0.065, z, rotation: Math.PI / 2 });
        for (const offset of [-16, -8, 0, 8, 16]) {
          sidewalkJointPlacements.push({ x: sideX, y: 0.137, z: z + offset, rotation: Math.PI / 2 });
        }
      }
    }
  }
  addBoxInstanceBatch(sidewalkGeometry, sidewalkMaterial, sidewalkPlacements, false, true);
  addBoxInstanceBatch(sidewalkJointGeometry, sidewalkJointMaterial, sidewalkJointPlacements, false, false);

  // Subtle lane arrows before junctions make the broad avenues read as designed
  // multi-lane streets rather than featureless slabs. The GLB road tiles remain.
  const laneArrowShape = new THREE.Shape();
  laneArrowShape.moveTo(0, 2.0);
  laneArrowShape.lineTo(0.72, 0.55);
  laneArrowShape.lineTo(0.27, 0.55);
  laneArrowShape.lineTo(0.27, -1.45);
  laneArrowShape.lineTo(-0.27, -1.45);
  laneArrowShape.lineTo(-0.27, 0.55);
  laneArrowShape.lineTo(-0.72, 0.55);
  laneArrowShape.closePath();
  const laneArrowGeometry = new THREE.ShapeGeometry(laneArrowShape);
  laneArrowGeometry.rotateX(-Math.PI / 2); // local arrow points toward -Z
  const laneArrowMaterial = new THREE.MeshBasicMaterial({ color: 0xf2f1e9, transparent: true, opacity: 0.72, depthWrite: false, side: THREE.DoubleSide });
  const laneArrowPlacements = [];
  for (const roadZ of roadPositions) {
    for (const junctionX of roadPositions) {
      if (roadZ === roundaboutCenter.z && junctionX === roundaboutCenter.x) continue;
      laneArrowPlacements.push({ x: junctionX - 78, y: 0.073, z: roadZ - 5.8, rotation: -Math.PI / 2 }); // eastbound
      laneArrowPlacements.push({ x: junctionX + 78, y: 0.073, z: roadZ + 5.8, rotation: Math.PI / 2 });  // westbound
    }
  }
  for (const roadX of roadPositions) {
    for (const junctionZ of roadPositions) {
      if (roadX === roundaboutCenter.x && junctionZ === roundaboutCenter.z) continue;
      laneArrowPlacements.push({ x: roadX + 5.8, y: 0.073, z: junctionZ - 78, rotation: Math.PI }); // southbound in +Z coordinates
      laneArrowPlacements.push({ x: roadX - 5.8, y: 0.073, z: junctionZ + 78, rotation: 0 });     // northbound in -Z coordinates
    }
  }
  addBoxInstanceBatch(laneArrowGeometry, laneArrowMaterial, laneArrowPlacements, false, false);

  // Narrow canal and a Kenney road bridge: it replaces the old flat road tile at (120, 0).
  // The canal sits below the road plane; the bridge remains drivable at the normal vehicle height.
  const canalWater = new THREE.Mesh(
    new THREE.PlaneGeometry(160, 30),
    new THREE.MeshPhysicalMaterial({
      color: 0x397d89, roughness: 0.22, metalness: 0.12,
      clearcoat: 0.72, clearcoatRoughness: 0.18,
      transparent: true, opacity: 0.91, depthWrite: false
    })
  );
  canalWater.rotation.x = -Math.PI / 2;
  canalWater.position.set(120, -0.072, 0);
  canalWater.receiveShadow = true;
  scene.add(canalWater);
  const canalWallMat = mat(0x69716f, 0.94, 0.04);
  const canalWallGeo = new THREE.BoxGeometry(160, 0.72, 1.15);
  for (const bankZ of [-15.5, 15.5]) {
    const bank = new THREE.Mesh(canalWallGeo, canalWallMat);
    bank.position.set(120, 0.16, bankZ);
    bank.castShadow = true;
    bank.receiveShadow = true;
    scene.add(bank);
  }
  // Small stone abutments make the road bridge read clearly from the chase camera.
  const bridgeAbutmentGeo = new THREE.BoxGeometry(2.2, 0.72, 1.55);
  for (const z of [-17.2, 17.2]) {
    const abutment = new THREE.Mesh(bridgeAbutmentGeo, canalWallMat);
    abutment.position.set(120, 0.2, z);
    abutment.castShadow = true;
    abutment.receiveShadow = true;
    scene.add(abutment);
  }

  // Raw overhead-wire segment is intentionally stretched only along its span, not vertically.
  let electricityWireSource = null;
  try {
    const wireAsset = await withTimeout(gltfLoader.loadAsync('./assets/kenney/roads/electricity-wires.glb'), 12000, 'electricity-wires.glb');
    electricityWireSource = wireAsset.scene;
  } catch (wireError) {
    console.warn('Overhead electricity wires unavailable; poles will remain without cables.', wireError);
  }

  // Buildings and collision bounds. Use the real Kenney GLBs when available;
  // retain the original procedural district only as a loading-failure fallback.
  const buildingBounds = [];
  const buildingPalette = [0x555d66, 0x6a6b67, 0x77766f, 0x555c60, 0x857d70, 0x4d5863, 0x777c7d];
  const windowMat = new THREE.MeshStandardMaterial({ color: 0xc5c5b2, emissive: 0xe7bd78, emissiveIntensity: 0.22, roughness: 0.42, metalness: 0.12 });
  const windowGeo = new THREE.PlaneGeometry(3.35, 2.0);
  let windows = null;
  const facadeDummy = new THREE.Object3D();
  let windowIndex = 0;
  let seed = 90713;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

  function addBuilding(x, z, width, depth, height) {
    buildingBounds.push({ minX: x - width / 2 - 3.2, maxX: x + width / 2 + 3.2, minZ: z - depth / 2 - 3.2, maxZ: z + depth / 2 + 3.2 });
    const color = buildingPalette[Math.floor(rand() * buildingPalette.length)];
    const bodyMat = mat(color, 0.84, 0.08);
    const body = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), bodyMat);
    body.position.set(x, height / 2, z);
    body.castShadow = true; body.receiveShadow = true; scene.add(body);
    const podium = new THREE.Mesh(new THREE.BoxGeometry(width + 1.5, 1.3, depth + 1.5), mat(0x363d43, 0.9));
    podium.position.set(x, 0.65, z); podium.castShadow = true; scene.add(podium);
    const roofBox = new THREE.Mesh(new THREE.BoxGeometry(width * 0.36, 2.0, depth * 0.34), mat(0x454b50, 0.9));
    roofBox.position.set(x + width * 0.18, height + 1, z - depth * 0.12); roofBox.castShadow = true; scene.add(roofBox);

    if (!windows) return;
    const floors = Math.max(2, Math.floor((height - 5) / 4.3));
    const colsFront = Math.max(2, Math.floor(width / 7.5));
    const colsSide = Math.max(2, Math.floor(depth / 7.5));
    for (let f = 0; f < floors; f++) {
      const y = 4.1 + f * 4.25;
      if (y > height - 2) continue;
      for (let c = 0; c < colsFront; c++) {
        const px = x - width / 2 + (c + 0.5) * width / colsFront;
        for (const side of [-1, 1]) {
          facadeDummy.position.set(px, y, z + side * (depth / 2 + 0.025));
          facadeDummy.rotation.set(0, side === 1 ? 0 : Math.PI, 0);
          facadeDummy.scale.set(1, 1, 1); facadeDummy.updateMatrix();
          if (windowIndex < windows.count) windows.setMatrixAt(windowIndex++, facadeDummy.matrix);
        }
      }
      for (let c = 0; c < colsSide; c++) {
        const pz = z - depth / 2 + (c + 0.5) * depth / colsSide;
        for (const side of [-1, 1]) {
          facadeDummy.position.set(x + side * (width / 2 + 0.025), y, pz);
          facadeDummy.rotation.set(0, side === 1 ? Math.PI / 2 : -Math.PI / 2, 0);
          facadeDummy.scale.set(1, 1, 1); facadeDummy.updateMatrix();
          if (windowIndex < windows.count) windows.setMatrixAt(windowIndex++, facadeDummy.matrix);
        }
      }
    }
  }

  const blockCenters = [-480, -240, 0, 240, 480];
  const suburbanKeys = Object.keys(cityBuildingTemplates).filter((key) => cityBuildingTemplates[key].kind === 'suburban');
  const commercialKeys = Object.keys(cityBuildingTemplates).filter((key) => cityBuildingTemplates[key].kind === 'commercial');
  const skyscraperKeys = Object.keys(cityBuildingTemplates).filter((key) => cityBuildingTemplates[key].kind === 'skyscraper');
  const canUseKenneyCity = suburbanKeys.length + commercialKeys.length + skyscraperKeys.length >= 5;

  // The city kit has generic commercial/suburban buildings rather than named hospital assets.
  // Three existing commercial building slots are therefore repurposed as fully modelled repair shops.
  // All service locations share one three-use repair allowance for the current run.
  const repairStationSpecs = [
    { id: 'west-south', bx: -240, bz: -240, slotIndex: 3, x: -188, z: -190, rotation: Math.PI },
    { id: 'east-center', bx: 240, bz: 0, slotIndex: 1, x: 292, z: -50, rotation: -Math.PI / 2 },
    { id: 'west-north', bx: -240, bz: 240, slotIndex: 3, x: -188, z: 290, rotation: -Math.PI / 2 }
  ];
  const repairStationLookup = new Map(repairStationSpecs.map((spec) => [`${spec.bx}|${spec.bz}|${spec.slotIndex}`, spec]));
  const repairStations = [];
  const repairWallMat = new THREE.MeshStandardMaterial({ color: 0xcbd1d3, roughness: 0.88, metalness: 0.025 });
  const repairRoofMat = new THREE.MeshStandardMaterial({ color: 0x343e47, roughness: 0.72, metalness: 0.24 });
  const repairAccentMat = new THREE.MeshStandardMaterial({ color: 0xe36d3d, roughness: 0.52, metalness: 0.16 });
  const repairDoorMat = new THREE.MeshStandardMaterial({ color: 0x26343e, roughness: 0.76, metalness: 0.28 });
  const repairGlassMat = new THREE.MeshStandardMaterial({ color: 0x79a9b5, roughness: 0.23, metalness: 0.2, transparent: true, opacity: 0.88 });
  const repairApronMat = new THREE.MeshStandardMaterial({ color: 0x50585d, roughness: 0.98, metalness: 0.01 });
  const repairLineMat = new THREE.MeshBasicMaterial({ color: 0xf0c66b, toneMapped: false });
  const repairLampMat = new THREE.MeshStandardMaterial({ color: 0xffe6ad, emissive: 0xffd18a, emissiveIntensity: 1.2, roughness: 0.25 });
  const repairSignTexture = (() => {
    const canvas = document.createElement('canvas');
    canvas.width = 768; canvas.height = 144;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#18232c'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#e36d3d'; ctx.lineWidth = 9; ctx.strokeRect(5, 5, canvas.width - 10, canvas.height - 10);
    ctx.fillStyle = '#e36d3d'; ctx.fillRect(20, 20, 94, 104);
    ctx.fillStyle = '#fff4df'; ctx.font = 'bold 78px Arial, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('R', 67, 72);
    ctx.fillStyle = '#f6f7f4'; ctx.font = 'bold 66px Arial, sans-serif'; ctx.textAlign = 'left';
    ctx.fillText('AUTO REPAIR', 145, 71);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    return texture;
  })();
  const repairSignMat = new THREE.MeshBasicMaterial({ map: repairSignTexture, toneMapped: false, side: THREE.DoubleSide });

  function addRepairStation(spec, x, z) {
    const group = new THREE.Group();
    group.name = `repair-station-${spec.id}`;
    group.position.set(x, 0, z);
    group.rotation.y = spec.rotation;

    const addPart = (geometry, material, px, py, pz, castShadow = true, receiveShadow = true) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(px, py, pz);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      group.add(mesh);
      return mesh;
    };

    // Drive-through repair apron, aligned with the nearest avenue.
    addPart(new THREE.BoxGeometry(27, 0.16, 40), repairApronMat, 0, 0.02, -30, false, true);
    for (const side of [-1, 1]) {
      addPart(new THREE.BoxGeometry(0.16, 0.025, 36), repairLineMat, side * 10.8, 0.115, -30, false, false);
    }
    addPart(new THREE.BoxGeometry(9.2, 0.03, 0.22), repairLineMat, 0, 0.12, -16.4, false, false);

    // Compact two-bay workshop; its facade replaces an existing city building slot.
    addPart(new THREE.BoxGeometry(28, 9.5, 21), repairWallMat, 0, 4.75, 0);
    addPart(new THREE.BoxGeometry(29.2, 0.72, 22.2), repairRoofMat, 0, 9.84, 0);
    addPart(new THREE.BoxGeometry(28.2, 0.52, 0.55), repairAccentMat, 0, 8.15, -10.72);
    for (const bayX of [-6.6, 6.6]) {
      addPart(new THREE.BoxGeometry(7.7, 5.65, 0.25), repairDoorMat, bayX, 3.05, -10.62);
      // Horizontal roller-door ribs improve the workshop read at driving distance.
      for (let rib = 0; rib < 6; rib++) {
        addPart(new THREE.BoxGeometry(7.15, 0.055, 0.035), repairGlassMat, bayX, 0.8 + rib * 0.82, -10.79, false, false);
      }
      for (const edge of [-1, 1]) {
        addPart(new THREE.BoxGeometry(0.28, 6.1, 0.42), repairAccentMat, bayX + edge * 4.05, 3.05, -10.7);
      }
      addPart(new THREE.BoxGeometry(0.48, 0.18, 0.65), repairLampMat, bayX, 6.15, -10.72, false, false);
    }
    addPart(new THREE.BoxGeometry(27.5, 0.5, 5.2), repairRoofMat, 0, 7.95, -13.1);
    for (const columnX of [-12.7, 12.7]) {
      addPart(new THREE.BoxGeometry(0.58, 7.35, 0.62), repairAccentMat, columnX, 3.95, -14.7);
      addPart(new THREE.BoxGeometry(0.9, 0.35, 0.9), repairRoofMat, columnX, 7.7, -14.7);
    }

    // Street-facing illuminated sign, readable from the driveway approach.
    const sign = addPart(new THREE.PlaneGeometry(17.5, 3.28), repairSignMat, 0, 10.55, -11.12, false, false);
    sign.rotation.y = Math.PI;
    // Upper office glazing and side personnel door.
    addPart(new THREE.BoxGeometry(13.8, 1.45, 0.12), repairGlassMat, 0, 7.0, -10.68, false, true);
    addPart(new THREE.BoxGeometry(2.2, 4.4, 0.22), repairDoorMat, 11.6, 2.45, -10.68);
    addPart(new THREE.BoxGeometry(0.08, 0.08, 0.16), repairLineMat, 12.2, 2.4, -10.84, false, false);

    scene.add(group);
    const c = Math.abs(Math.cos(spec.rotation));
    const s = Math.abs(Math.sin(spec.rotation));
    const halfW = 14 * c + 10.5 * s + 2.0;
    const halfD = 14 * s + 10.5 * c + 2.0;
    buildingBounds.push({ minX: x - halfW, maxX: x + halfW, minZ: z - halfD, maxZ: z + halfD });

    const front = new THREE.Vector3(0, 0, -1).applyAxisAngle(new THREE.Vector3(0, 1, 0), spec.rotation);
    const approach = new THREE.Vector3(x, 0, z).addScaledVector(front, 31.5);
    repairStations.push({
      id: spec.id, label: 'تعمیرگاه خودرو', x, z,
      approachX: approach.x, approachZ: approach.z, radius: 13.5, group
    });
  }

  if (canUseKenneyCity) {
    const groupedBuildingInstances = Object.fromEntries(Object.keys(cityBuildingTemplates).map((key) => [key, []]));
    const pick = (keys) => keys.length ? keys[Math.floor(rand() * keys.length)] : null;
    const fourSlots = [[-52, -50], [52, -50], [-52, 50], [52, 50]];
    for (const bx of blockCenters) {
      for (const bz of blockCenters) {
        const centralDistrict = Math.abs(bx) <= 240 && Math.abs(bz) <= 240;
        const blockIndex = Math.round((bx + 480) / 240) + Math.round((bz + 480) / 240);
        // Keep houses on a deliberate street-facing grid instead of random rotations/slots.
        const slotIndices = centralDistrict
          ? (blockIndex % 2 ? [0, 1, 3] : [0, 2, 3])
          : (blockIndex % 2 ? [0, 3] : [1, 2]);
        for (let n = 0; n < slotIndices.length; n++) {
          const slotIndex = slotIndices[n];
          const x = bx + fourSlots[slotIndex][0];
          const z = bz + fourSlots[slotIndex][1];
          if (Math.abs(x - roundaboutCenter.x) < 80 && Math.abs(z - roundaboutCenter.z) < 80) continue;
          const repairSpec = repairStationLookup.get(`${bx}|${bz}|${slotIndex}`);
          if (repairSpec) {
            addRepairStation(repairSpec, x, z);
            continue;
          }
          let key;
          const downtownCore = bx === 0 && bz === 0 && n === 0;
          const nearCore = centralDistrict && (Math.abs(bx) + Math.abs(bz) <= 240);
          if (downtownCore && skyscraperKeys.length) key = pick(skyscraperKeys);
          else if (nearCore && commercialKeys.length) key = commercialKeys[(blockIndex + slotIndex) % commercialKeys.length];
          else key = (suburbanKeys.length ? suburbanKeys : commercialKeys)[(blockIndex + slotIndex) % (suburbanKeys.length ? suburbanKeys : commercialKeys).length];
          if (!key || !cityBuildingTemplates[key]) continue;
          const template = cityBuildingTemplates[key];
          const scale = 0.94 + ((blockIndex + slotIndex) % 3) * 0.035;
          const rotation = (slotIndex % 2) ? Math.PI / 2 : 0;
          groupedBuildingInstances[key].push({ x, z, scale, rotation });
          // Expand the collision AABB for rotated rectangular building footprints.
          const cos = Math.abs(Math.cos(rotation));
          const sin = Math.abs(Math.sin(rotation));
          const halfW = (template.width * cos + template.depth * sin) * scale * 0.5 + 3.8;
          const halfD = (template.width * sin + template.depth * cos) * scale * 0.5 + 3.8;
          buildingBounds.push({ minX: x - halfW, maxX: x + halfW, minZ: z - halfD, maxZ: z + halfD });
        }
      }
    }
    for (const [key, entries] of Object.entries(groupedBuildingInstances)) {
      if (entries.length) addInstancedAsset(cityBuildingTemplates[key].source, entries, true);
    }
  } else {
    windows = new THREE.InstancedMesh(windowGeo, windowMat, 50000);
    windows.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    for (const bx of blockCenters) {
      for (const bz of blockCenters) {
        const count = 2 + Math.floor(rand() * 3);
        for (let n = 0; n < count; n++) {
          const w = 34 + rand() * 35;
          const d = 35 + rand() * 33;
          const x = bx + (rand() - 0.5) * 112;
          const z = bz + (rand() - 0.5) * 112;
          if (repairStationSpecs.some((station) => Math.abs(x - station.x) < 44 && Math.abs(z - station.z) < 42)) continue;
          const h = 22 + Math.pow(rand(), 0.73) * 100;
          addBuilding(x, z, w, d, h);
        }
      }
    }
    windows.count = windowIndex;
    windows.instanceMatrix.needsUpdate = true;
    scene.add(windows);
  }
  // If the Kenney building templates fail, keep the same three service locations available.
  for (const spec of repairStationSpecs) {
    if (!repairStations.some((station) => station.id === spec.id)) addRepairStation(spec, spec.x, spec.z);
  }

  // Phase 2: replace primitive street trees with the supplied Kenney GLB nature kit.
  const natureSources = {};
  const natureFiles = {
    detailed: 'tree_detailed.glb', oak: 'tree_oak.glb', pine: 'tree_pineTallA.glb',
    grass: 'grass_large.glb', bush: 'plant_bushDetailed.glb',
    flowerRed: 'flower_redA.glb', flowerYellow: 'flower_yellowA.glb', flowerPurple: 'flower_purpleA.glb'
  };
  setLoadingCopy('در حال بارگیری درخت‌ها و پوشش گیاهی...');
  await Promise.all(Object.entries(natureFiles).map(async ([key, file]) => {
    try {
      const asset = await withTimeout(gltfLoader.loadAsync(`./assets/nature/${file}`), 15000, file);
      natureSources[key] = asset.scene;
      asset.scene.traverse((object) => {
        if (object.isMesh) {
          object.castShadow = true;
          object.receiveShadow = true;
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          materials.forEach((material) => { if (material && 'envMapIntensity' in material) material.envMapIntensity = 0.65; });
        }
      });
    } catch (natureError) {
      console.warn(`Nature model ${file} could not be loaded.`, natureError);
    }
  }));

  const treePlacements = [];
  const fallbackTreePlacements = [];
  const treeModels = ['detailed', 'oak', 'pine'];
  for (const bx of blockCenters) {
    for (const bz of blockCenters) {
      const centralDistrict = Math.abs(bx) <= 240 && Math.abs(bz) <= 240;
      const treeSlots = centralDistrict ? [[-82, -82], [82, 82]] : [[-82, 82], [82, -82]];
      for (let n = 0; n < treeSlots.length; n++) {
        const x = bx + treeSlots[n][0], z = bz + treeSlots[n][1];
        if (Math.abs(x - roundaboutCenter.x) < 84 && Math.abs(z - roundaboutCenter.z) < 84) continue;
        const variation = 0.92 + ((Math.round((bx + 480) / 240) + Math.round((bz + 480) / 240) + n) % 3) * 0.08;
        const modelKey = treeModels[(Math.round((bx + 480) / 240) + Math.round((bz + 480) / 240) + n) % treeModels.length];
        if (natureSources[modelKey]) treePlacements.push({ modelKey, x, z, scale: 5.6 * variation, rotation: n * Math.PI / 2 });
        else fallbackTreePlacements.push({ x, z, scale: variation });
      }
    }
  }
  for (const modelKey of treeModels) {
    addInstancedAsset(natureSources[modelKey], treePlacements.filter((entry) => entry.modelKey === modelKey));
  }
  for (const entry of [...treePlacements, ...fallbackTreePlacements]) {
    const radius = 1.9;
    buildingBounds.push({ minX: entry.x - radius, maxX: entry.x + radius, minZ: entry.z - radius, maxZ: entry.z + radius });
  }

  // Keep the original procedural tree as a graceful fallback if the model files are unavailable.
  if (fallbackTreePlacements.length) {
    const trunkMat = mat(0x51402f, 0.98);
    const leafMats = [mat(0x34483b, 0.96), mat(0x3c5140, 0.96), mat(0x4b5a43, 0.96)];
    const trunkGeo = new THREE.CylinderGeometry(0.42, 0.62, 5.2, 7);
    const crownGeo = new THREE.IcosahedronGeometry(3.1, 1);
    for (const entry of fallbackTreePlacements) {
      const tree = new THREE.Group();
      const trunk = new THREE.Mesh(trunkGeo, trunkMat);
      trunk.position.y = 2.6 * entry.scale;
      trunk.scale.setScalar(entry.scale);
      trunk.castShadow = true;
      tree.add(trunk);
      const leaf = new THREE.Mesh(crownGeo, leafMats[Math.floor(rand() * leafMats.length)]);
      leaf.position.y = 6.1 * entry.scale;
      leaf.scale.set(1.1 * entry.scale, 1.28 * entry.scale, 1.05 * entry.scale);
      leaf.castShadow = true;
      tree.add(leaf);
      tree.position.set(entry.x, 0, entry.z);
      scene.add(tree);
    }
  }

  // Low-poly grass, shrubs and small flowers add detail around the planted street trees.
  const grassPlacements = [];
  const bushPlacements = [];
  const flowerPlacements = { flowerRed: [], flowerYellow: [], flowerPurple: [] };
  for (const [treeIndex, tree] of [...treePlacements, ...fallbackTreePlacements].entries()) {
    const angle = (treeIndex % 4) * Math.PI / 2 + Math.PI / 4;
    grassPlacements.push({ x: tree.x + Math.cos(angle) * 5.2, z: tree.z + Math.sin(angle) * 5.2, scale: 2.5, rotation: angle });
    if (treeIndex % 2 === 0) {
      bushPlacements.push({ x: tree.x - Math.cos(angle) * 5.8, z: tree.z - Math.sin(angle) * 5.8, scale: 2.1, rotation: -angle });
    }
    if (treeIndex % 5 === 0) {
      const flowerKey = ['flowerRed', 'flowerYellow', 'flowerPurple'][treeIndex % 3];
      flowerPlacements[flowerKey].push({ x: tree.x + Math.cos(angle + 0.7) * 6.4, z: tree.z + Math.sin(angle + 0.7) * 6.4, scale: 1.45, rotation: angle });
    }
  }
  addInstancedAsset(natureSources.grass, grassPlacements, false);
  addInstancedAsset(natureSources.bush, bushPlacements, false);
  for (const [key, placements] of Object.entries(flowerPlacements)) addInstancedAsset(natureSources[key], placements, false);

  // Kenney road furniture: one InstancedMesh batch per model keeps this dense city efficient.
  const streetLampPlacements = [];
  const squareLampPlacements = [];
  const trafficLightPlacements = [];
  const stopSignPlacements = [];
  const warningSignPlacements = [];
  const streetSignPlacements = [];

  for (let roadIndex = 0; roadIndex < roadPositions.length; roadIndex++) {
    const p = roadPositions[roadIndex];
    let laneIndex = 0;
    for (let v = -480; v <= 480; v += 240) {
      // Mix two Kenney lamp silhouettes to avoid repetitive street dressing.
      const target = ((roadIndex + laneIndex++) % 3 === 0) ? squareLampPlacements : streetLampPlacements;
      target.push({ x: p + 21.8, z: v, rotation: Math.PI });
      target.push({ x: p - 21.8, z: v, rotation: 0 });
      target.push({ x: v, z: p + 21.8, rotation: Math.PI / 2 });
      target.push({ x: v, z: p - 21.8, rotation: -Math.PI / 2 });
    }
  }
  if (roadPropTemplates.streetLamp) addInstancedAsset(roadPropTemplates.streetLamp.source, streetLampPlacements, true);
  if (roadPropTemplates.squareLamp) addInstancedAsset(roadPropTemplates.squareLamp.source, squareLampPlacements, true);
  if (!roadPropTemplates.streetLamp && !roadPropTemplates.squareLamp) {
    // Compact procedural backup if the Kenney light model or its atlas fails to load.
    const poleMat = mat(0x333b43, 0.56, 0.55);
    const glowMat = new THREE.MeshStandardMaterial({ color: 0xffe6bc, emissive: 0xffc36d, emissiveIntensity: 1.7, roughness: 0.35 });
    const poleGeo = new THREE.CylinderGeometry(0.13, 0.18, 8.1, 8);
    const armGeo = new THREE.BoxGeometry(1.9, 0.14, 0.14);
    const headGeo = new THREE.BoxGeometry(0.95, 0.22, 0.48);
    for (const entry of streetLampPlacements) {
      const group = new THREE.Group();
      const pole = new THREE.Mesh(poleGeo, poleMat); pole.position.y = 4.05; pole.castShadow = true; group.add(pole);
      const arm = new THREE.Mesh(armGeo, poleMat); arm.position.set(0.7, 7.8, 0); group.add(arm);
      const head = new THREE.Mesh(headGeo, glowMat); head.position.set(1.45, 7.72, 0); group.add(head);
      group.position.set(entry.x, 0, entry.z); group.rotation.y = entry.rotation; scene.add(group);
    }
  }

  // One planned utility avenue: poles at regular 120m intervals with correctly scaled overhead cables.
  const powerPolePlacements = [];
  const wirePlacements = [];
  const utilityAvenueX = 360 + 33;
  const utilityPoleZ = [];
  for (let z = -600; z <= 600; z += 120) {
    utilityPoleZ.push(z);
    powerPolePlacements.push({ x: utilityAvenueX, y: 0, z, rotation: 0 });
  }
  if (roadPropTemplates.powerPole) addInstancedAsset(roadPropTemplates.powerPole.source, powerPolePlacements, true);
  if (electricityWireSource) {
    for (let i = 0; i < utilityPoleZ.length - 1; i++) {
      wirePlacements.push({
        x: utilityAvenueX,
        y: 7.15,
        z: (utilityPoleZ[i] + utilityPoleZ[i + 1]) / 2,
        rotation: Math.PI / 2,
        scaleX: 120 / 0.506,
        scaleY: 2.6,
        scaleZ: 1.15
      });
    }
    addInstancedAsset(electricityWireSource, wirePlacements, false, false);
  }

  // Traffic signals at the busier inner intersections, with signs on approach roads.
  for (const p of [-120, 120, 360]) {
    for (const q of [-120, 120, 360]) {
      trafficLightPlacements.push({ x: p + 22.5, z: q + 25.4, rotation: Math.PI });
      trafficLightPlacements.push({ x: p - 22.5, z: q - 25.4, rotation: 0 });
    }
  }
  if (roadPropTemplates.trafficLight) addInstancedAsset(roadPropTemplates.trafficLight.source, trafficLightPlacements, true);

  for (const p of [-600, -360, -120, 120, 360, 600]) {
    stopSignPlacements.push({ x: p + 22.5, z: -540, rotation: Math.PI / 2 });
    warningSignPlacements.push({ x: p - 22.5, z: 540, rotation: -Math.PI / 2 });
  }
  for (const p of [-360, 0, 360]) {
    for (const q of [-360, 0, 360]) streetSignPlacements.push({ x: p + 22.2, z: q + 30.2, rotation: Math.PI });
  }
  if (roadPropTemplates.stopSign) addInstancedAsset(roadPropTemplates.stopSign.source, stopSignPlacements, true);
  if (roadPropTemplates.warningSign) addInstancedAsset(roadPropTemplates.warningSign.source, warningSignPlacements, true);
  if (roadPropTemplates.streetSign) addInstancedAsset(roadPropTemplates.streetSign.source, streetSignPlacements, true);

  // Four-lane ring freeway: a continuous rounded loop, two carriageways, median,
  // shoulders, lane markings, guardrails and four slip-road links to the city grid.
  // Its geometry is generated once and shared; it does not change police or race logic.
  const highwayRoadMat = new THREE.MeshStandardMaterial({ color: 0x343b42, roughness: 0.97, metalness: 0.015, side: THREE.DoubleSide });
  const highwayShoulderMat = new THREE.MeshStandardMaterial({ color: 0x555d62, roughness: 0.98, side: THREE.DoubleSide });
  const highwayMedianMat = new THREE.MeshStandardMaterial({ color: 0x7d8587, roughness: 0.92, side: THREE.DoubleSide });
  const highwayLineMat = new THREE.MeshBasicMaterial({ color: 0xf0f0e9, toneMapped: false, side: THREE.DoubleSide });
  const highwayBarrierMat = new THREE.MeshStandardMaterial({ color: 0x879197, roughness: 0.72, metalness: 0.42 });
  const highwayConcreteMat = new THREE.MeshStandardMaterial({ color: 0x777e81, roughness: 0.91 });

  function makeRoundedLoopPath(halfX, halfZ, radius, arcSteps = 22, maxLineStep = 20) {
    const path = [];
    const corners = [
      { cx: halfX - radius, cz: -halfZ + radius, a0: -Math.PI / 2, a1: 0 },
      { cx: halfX - radius, cz: halfZ - radius, a0: 0, a1: Math.PI / 2 },
      { cx: -halfX + radius, cz: halfZ - radius, a0: Math.PI / 2, a1: Math.PI },
      { cx: -halfX + radius, cz: -halfZ + radius, a0: Math.PI, a1: Math.PI * 1.5 }
    ];
    const appendLine = (a, b, omitEnd = false) => {
      const dx = b.x - a.x, dz = b.z - a.z;
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / maxLineStep));
      for (let k = 1; k <= steps; k++) {
        if (omitEnd && k === steps) continue;
        const t = k / steps;
        path.push(new THREE.Vector3(a.x + dx * t, 0, a.z + dz * t));
      }
    };
    for (const corner of corners) {
      const points = [];
      for (let i = 0; i <= arcSteps; i++) {
        const angle = corner.a0 + (corner.a1 - corner.a0) * (i / arcSteps);
        points.push({ x: corner.cx + Math.cos(angle) * radius, z: corner.cz + Math.sin(angle) * radius });
      }
      if (!path.length) path.push(new THREE.Vector3(points[0].x, 0, points[0].z));
      else appendLine(path[path.length - 1], points[0]);
      for (let i = 1; i < points.length; i++) path.push(new THREE.Vector3(points[i].x, 0, points[i].z));
    }
    appendLine(path[path.length - 1], path[0], true);
    return path;
  }

  function pathFrame(points, index, closed = true) {
    const count = points.length;
    const previous = points[index === 0 ? (closed ? count - 1 : 0) : index - 1];
    const next = points[index === count - 1 ? (closed ? 0 : count - 1) : index + 1];
    const dx = next.x - previous.x, dz = next.z - previous.z;
    const length = Math.max(0.0001, Math.hypot(dx, dz));
    const tx = dx / length, tz = dz / length;
    return { tx, tz, nx: -tz, nz: tx };
  }

  function offsetLoopPath(points, offset) {
    return points.map((point, index) => {
      const frame = pathFrame(points, index, true);
      return new THREE.Vector3(point.x + frame.nx * offset, 0, point.z + frame.nz * offset);
    });
  }

  function measurePolyline(points, closed = true) {
    let total = 0;
    const count = closed ? points.length : points.length - 1;
    for (let i = 0; i < count; i++) {
      const next = points[(i + 1) % points.length];
      total += Math.hypot(next.x - points[i].x, next.z - points[i].z);
    }
    return total;
  }

  function samplePolyline(points, distance, closed = true) {
    const count = closed ? points.length : points.length - 1;
    const total = measurePolyline(points, closed);
    let remaining = closed ? ((distance % total) + total) % total : THREE.MathUtils.clamp(distance, 0, total);
    for (let i = 0; i < count; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      const dx = b.x - a.x, dz = b.z - a.z;
      const segmentLength = Math.hypot(dx, dz);
      if (remaining <= segmentLength || i === count - 1) {
        const t = segmentLength > 0.0001 ? THREE.MathUtils.clamp(remaining / segmentLength, 0, 1) : 0;
        const inv = 1 / Math.max(0.0001, segmentLength);
        return {
          x: a.x + dx * t,
          z: a.z + dz * t,
          tx: dx * inv,
          tz: dz * inv,
          nx: -dz * inv,
          nz: dx * inv,
          length: total
        };
      }
      remaining -= segmentLength;
    }
    return { x: points[0].x, z: points[0].z, tx: 1, tz: 0, nx: 0, nz: 1, length: total };
  }

  function buildRibbon(points, offsetA, offsetB, y, material, closed = true, castShadow = false) {
    if (!points || points.length < 2) return null;
    const positions = [];
    const uvs = [];
    const indices = [];
    for (let i = 0; i < points.length; i++) {
      const frame = pathFrame(points, i, closed);
      const point = points[i];
      const ax = point.x + frame.nx * offsetA, az = point.z + frame.nz * offsetA;
      const bx = point.x + frame.nx * offsetB, bz = point.z + frame.nz * offsetB;
      positions.push(ax, y, az, bx, y, bz);
      uvs.push((ax + 1200) / 22, (az + 1200) / 22, (bx + 1200) / 22, (bz + 1200) / 22);
    }
    const edgeCount = closed ? points.length : points.length - 1;
    for (let i = 0; i < edgeCount; i++) {
      const next = (i + 1) % points.length;
      const a = i * 2, b = a + 1, c = next * 2, d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    mesh.castShadow = castShadow;
    scene.add(mesh);
    return mesh;
  }

  function buildDashedLine(points, offset, width, dashLength, gapLength, y, material, closed = true) {
    const total = measurePolyline(points, closed);
    const positions = [];
    const indices = [];
    for (let distance = 0; distance < total; distance += dashLength + gapLength) {
      const start = samplePolyline(points, distance, closed);
      const end = samplePolyline(points, Math.min(distance + dashLength, total - 0.05), closed);
      const sx = start.x + start.nx * offset, sz = start.z + start.nz * offset;
      const ex = end.x + end.nx * offset, ez = end.z + end.nz * offset;
      const base = positions.length / 3;
      positions.push(
        sx - start.nx * width / 2, y, sz - start.nz * width / 2,
        sx + start.nx * width / 2, y, sz + start.nz * width / 2,
        ex - end.nx * width / 2, y, ez - end.nz * width / 2,
        ex + end.nx * width / 2, y, ez + end.nz * width / 2
      );
      indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    scene.add(mesh);
    return mesh;
  }

  // Physical collision segments mirror every visible freeway/ramp guardrail.
  const roadBarrierColliders = [];
  function addSegmentedRoadBarrier(points, offset, width, height, segmentLength, material, closed = true, openings = []) {
    const total = measurePolyline(points, closed);
    const count = Math.max(1, Math.floor(total / segmentLength));
    const mesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(width, height, segmentLength * 1.015), material, count
    );
    const dummy = new THREE.Object3D();
    let used = 0;
    for (let i = 0; i < count; i++) {
      const distance = (i + 0.5) * segmentLength;
      if (openings.some((opening) => Math.abs(distance - opening.distance) < opening.halfWidth)) continue;
      const sample = samplePolyline(points, distance, closed);
      dummy.position.set(sample.x + sample.nx * offset, height / 2 + 0.025, sample.z + sample.nz * offset);
      dummy.rotation.set(0, Math.atan2(sample.tx, sample.tz), 0);
      dummy.updateMatrix();
      mesh.setMatrixAt(used++, dummy.matrix);

      const a = samplePolyline(points, i * segmentLength, closed);
      const b = samplePolyline(points, Math.min((i + 1) * segmentLength, total), closed);
      const ax = a.x + a.nx * offset, az = a.z + a.nz * offset;
      const bx = b.x + b.nx * offset, bz = b.z + b.nz * offset;
      const radius = width * 0.5 + 1.2;
      roadBarrierColliders.push({
        ax, az, bx, bz, radius,
        minX: Math.min(ax, bx) - radius, maxX: Math.max(ax, bx) + radius,
        minZ: Math.min(az, bz) - radius, maxZ: Math.max(az, bz) + radius
      });
    }
    mesh.count = used;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
  }

  const freewayCenterline = makeRoundedLoopPath(720, 720, 112, 24, 18);
  const freewayLength = measurePolyline(freewayCenterline, true);
  // Four separate lanes follow two carriageways with a concrete median.
  const freewayLanePaths = [
    offsetLoopPath(freewayCenterline, -9.5),
    offsetLoopPath(freewayCenterline, -5.0),
    offsetLoopPath(freewayCenterline.slice().reverse(), -5.0),
    offsetLoopPath(freewayCenterline.slice().reverse(), -9.5)
  ];
  const freewayLaneLength = measurePolyline(freewayLanePaths[0], true);

  function nearestPolylineLocation(points, target, closed = true) {
    const segmentCount = closed ? points.length : points.length - 1;
    let best = null;
    let travelled = 0;
    for (let i = 0; i < segmentCount; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      const dx = b.x - a.x, dz = b.z - a.z;
      const lengthSq = dx * dx + dz * dz;
      const length = Math.sqrt(lengthSq);
      const t = lengthSq > 1e-8
        ? THREE.MathUtils.clamp(((target.x - a.x) * dx + (target.z - a.z) * dz) / lengthSq, 0, 1)
        : 0;
      const x = a.x + dx * t, z = a.z + dz * t;
      const distSq = (target.x - x) ** 2 + (target.z - z) ** 2;
      if (!best || distSq < best.distSq) {
        best = {
          point: new THREE.Vector3(x, 0.035, z),
          tangent: new THREE.Vector3(dx / Math.max(length, 1e-6), 0, dz / Math.max(length, 1e-6)),
          distance: travelled + t * length,
          distSq
        };
      }
      travelled += length;
    }
    return best;
  }

  function cubicRamp(start, end, outward, endTangent, steps = 40) {
    const p0 = start.clone();
    const p3 = end.clone();
    // Longer matched handles create a smooth, readable slip-road curve at both
    // ends instead of the tight hook that made the freeway mouth hard to enter.
    const controlLength = THREE.MathUtils.clamp(p0.distanceTo(p3) * 0.42, 44, 58);
    const p1 = start.clone().addScaledVector(outward, controlLength);
    const p2 = end.clone().addScaledVector(endTangent, -controlLength);
    const points = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps, u = 1 - t;
      const point = p0.clone().multiplyScalar(u*u*u)
        .addScaledVector(p1, 3*u*u*t)
        .addScaledVector(p2, 3*u*t*t)
        .addScaledVector(p3, t*t*t);
      point.y = 0.035;
      points.push(point);
    }
    return points;
  }

  // Eight ramps: two interchanges on each edge. Every ramp starts on an existing
  // 48m Kenney junction tile and lands on an actual outer motorway carriageway,
  // never on the central median. This fixes the former dead-end/median joins.
  const rampSpecs = [
    { city: [-360, -600], target: [-360, -720], outward: [0, -1], lane: 0 },
    { city: [360, -600], target: [360, -720], outward: [0, -1], lane: 3 },
    { city: [-360, 600], target: [-360, 720], outward: [0, 1], lane: 3 },
    { city: [360, 600], target: [360, 720], outward: [0, 1], lane: 0 },
    { city: [-600, -360], target: [-720, -360], outward: [-1, 0], lane: 0 },
    { city: [-600, 360], target: [-720, 360], outward: [-1, 0], lane: 3 },
    { city: [600, -360], target: [720, -360], outward: [1, 0], lane: 3 },
    { city: [600, 360], target: [720, 360], outward: [1, 0], lane: 0 }
  ];
  const freewayRampMeta = rampSpecs.map((spec) => {
    const lanePath = freewayLanePaths[spec.lane];
    const laneJoin = nearestPolylineLocation(lanePath, { x: spec.target[0], z: spec.target[1] }, true);
    const centerJoin = nearestPolylineLocation(freewayCenterline, laneJoin.point, true);
    const startPoint = new THREE.Vector3(spec.city[0], 0.035, spec.city[1]);
    const outward = new THREE.Vector3(spec.outward[0], 0, spec.outward[1]);
    return {
      points: cubicRamp(startPoint, laneJoin.point, outward, laneJoin.tangent),
      lane: spec.lane,
      city: spec.city,
      laneJoin,
      centerDistance: centerJoin.distance,
      outerBarrierOffset: (spec.lane === 0 || spec.lane === 1) ? -14.0 : 14.0
    };
  });
  const freewayRamps = freewayRampMeta.map((entry) => entry.points);
  const negativeRampGaps = freewayRampMeta
    .filter((entry) => entry.outerBarrierOffset < 0)
    .map((entry) => ({ distance: entry.centerDistance, halfWidth: 42 }));
  const positiveRampGaps = freewayRampMeta
    .filter((entry) => entry.outerBarrierOffset > 0)
    .map((entry) => ({ distance: entry.centerDistance, halfWidth: 42 }));

  // A subtle repeatable asphalt grain improves the ring road without adding
  // external files or significant GPU cost. UVs are world-aligned to avoid seams.
  function makeAsphaltTexture(size = 192) {
    const asphaltCanvas = document.createElement('canvas');
    asphaltCanvas.width = asphaltCanvas.height = size;
    const context = asphaltCanvas.getContext('2d');
    const image = context.createImageData(size, size);
    let state = 0x51f15e;
    const nextNoise = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 4294967296; };
    for (let i = 0; i < image.data.length; i += 4) {
      const shade = 49 + Math.floor(nextNoise() * 18);
      image.data[i] = shade;
      image.data[i + 1] = shade + 2;
      image.data[i + 2] = shade + 4;
      image.data[i + 3] = 255;
    }
    context.putImageData(image, 0, 0);
    for (let i = 0; i < 420; i++) {
      const alpha = 0.035 + nextNoise() * 0.09;
      const shade = nextNoise() > 0.5 ? 210 : 12;
      context.fillStyle = `rgba(${shade},${shade},${shade},${alpha})`;
      const x = nextNoise() * size, y = nextNoise() * size;
      const r = 0.35 + nextNoise() * 1.0;
      context.fillRect(x, y, r, r);
    }
    const texture = new THREE.CanvasTexture(asphaltCanvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    texture.needsUpdate = true;
    return texture;
  }
  const freewayAsphaltTexture = makeAsphaltTexture();
  highwayRoadMat.map = freewayAsphaltTexture;
  highwayRoadMat.color.set(0xffffff);
  highwayRoadMat.needsUpdate = true;

  // A 28m motorway: paired shoulders, lane markings, median, and guardrails.
  buildRibbon(freewayCenterline, -14.2, 14.2, 0.025, highwayRoadMat, true, false);
  buildRibbon(freewayCenterline, -14.0, -11.9, 0.033, highwayShoulderMat, true, false);
  buildRibbon(freewayCenterline, 11.9, 14.0, 0.033, highwayShoulderMat, true, false);
  buildRibbon(freewayCenterline, -1.65, 1.65, 0.052, highwayMedianMat, true, false);
  buildRibbon(freewayCenterline, -12.65, -12.48, 0.057, highwayLineMat, true, false);
  buildRibbon(freewayCenterline, 12.48, 12.65, 0.057, highwayLineMat, true, false);
  buildDashedLine(freewayCenterline, -7.2, 0.22, 7.5, 11.5, 0.061, highwayLineMat, true);
  buildDashedLine(freewayCenterline, 7.2, 0.22, 7.5, 11.5, 0.061, highwayLineMat, true);
  addSegmentedRoadBarrier(freewayCenterline, 0, 0.82, 0.88, 5.8, highwayConcreteMat, true);
  addSegmentedRoadBarrier(freewayCenterline, -14.0, 0.24, 0.72, 5.8, highwayBarrierMat, true, negativeRampGaps);
  addSegmentedRoadBarrier(freewayCenterline, 14.0, 0.24, 0.72, 5.8, highwayBarrierMat, true, positiveRampGaps);

  // Small retro-reflectors and shoulder rumble bars make the expressway read
  // clearly at speed, while remaining two batched meshes instead of many objects.
  const highwayReflectorMaterial = new THREE.MeshStandardMaterial({ color: 0xffc86e, emissive: 0x6f3b12, emissiveIntensity: 0.42, roughness: 0.34, metalness: 0.16 });
  const highwayRumbleMaterial = new THREE.MeshStandardMaterial({ color: 0xd2d3cd, roughness: 0.92 });
  const highwayReflectorPlacements = [];
  const highwayRumblePlacements = [];
  for (let distance = 10; distance < freewayLength; distance += 21) {
    const sample = samplePolyline(freewayCenterline, distance, true);
    const rotation = Math.atan2(sample.tx, sample.tz);
    for (const side of [-1, 1]) {
      highwayReflectorPlacements.push({ x: sample.x + sample.nx * side * 13.88, y: 0.56, z: sample.z + sample.nz * side * 13.88, rotation });
    }
  }
  for (let distance = 4; distance < freewayLength; distance += 8.5) {
    const sample = samplePolyline(freewayCenterline, distance, true);
    const rotation = Math.atan2(sample.tx, sample.tz);
    for (const side of [-1, 1]) {
      highwayRumblePlacements.push({ x: sample.x + sample.nx * side * 12.35, y: 0.075, z: sample.z + sample.nz * side * 12.35, rotation });
    }
  }
  addBoxInstanceBatch(new THREE.BoxGeometry(0.46, 0.20, 0.10), highwayReflectorMaterial, highwayReflectorPlacements, false, false);
  addBoxInstanceBatch(new THREE.BoxGeometry(1.35, 0.035, 0.22), highwayRumbleMaterial, highwayRumblePlacements, false, false);

  // High-mast street lamps along the perimeter freeway, spaced for a believable night route.
  if (roadPropTemplates.streetLamp) {
    const freewayLampPlacements = [];
    for (let distance = 75; distance < freewayLength; distance += 170) {
      const sample = samplePolyline(freewayCenterline, distance, true);
      const rotation = Math.atan2(-sample.tx, -sample.tz);
      for (const side of [-1, 1]) {
        freewayLampPlacements.push({
          x: sample.x + sample.nx * side * 20.2,
          y: 0,
          z: sample.z + sample.nz * side * 20.2,
          rotation
        });
      }
    }
    addInstancedAsset(roadPropTemplates.streetLamp.source, freewayLampPlacements, true, true);
  }

  for (const ramp of freewayRamps) {
    const rampLength = measurePolyline(ramp, false);
    // Single-lane access road with paved shoulders. Its mouth now opens fully
    // into the city avenue and into the motorway carriageway.
    buildRibbon(ramp, -4.25, 4.25, 0.034, highwayRoadMat, false, false);
    buildRibbon(ramp, -5.05, -4.25, 0.038, highwayShoulderMat, false, false);
    buildRibbon(ramp, 4.25, 5.05, 0.038, highwayShoulderMat, false, false);
    buildRibbon(ramp, -4.08, -3.92, 0.066, highwayLineMat, false, false);
    buildRibbon(ramp, 3.92, 4.08, 0.066, highwayLineMat, false, false);
    buildDashedLine(ramp, 0, 0.18, 7.0, 10.0, 0.068, highwayLineMat, false);
    // Guardrail terminals stop well before both junctions; they no longer
    // create a narrow gate across the city entrance or the freeway merge.
    const rampEndGaps = [
      { distance: 0, halfWidth: 27 },
      { distance: rampLength, halfWidth: 31 }
    ];
    addSegmentedRoadBarrier(ramp, -5.12, 0.24, 0.64, 5.8, highwayBarrierMat, false, rampEndGaps);
    addSegmentedRoadBarrier(ramp, 5.12, 0.24, 0.64, 5.8, highwayBarrierMat, false, rampEndGaps);
  }
  // The custom Bezier ramps already provide the full access connection. The
  // decorative Kenney side-entry/exit tiles are intentionally not overlaid on
  // the city road: their raised curb geometry duplicated the ramp and looked
  // like a barrier. Keep only the highway direction signs.
  const highwayStructureManifest = {
    highwaySign: 'sign-highway-wide.glb'
  };
  const highwayStructures = {};
  await Promise.all(Object.entries(highwayStructureManifest).map(async ([key, file]) => {
    try {
      const asset = await withTimeout(gltfLoader.loadAsync(`./assets/kenney/roads/${file}`), 12000, file);
      asset.scene.traverse((object) => { if (object.isMesh) { object.castShadow = true; object.receiveShadow = true; } });
      highwayStructures[key] = asset.scene;
    } catch (structureError) {
      console.warn(`Optional highway structure ${file} unavailable.`, structureError);
    }
  }));
  if (highwayStructures.highwaySign) {
    addInstancedAsset(highwayStructures.highwaySign, [
      { x: -360, y: 0, z: -662, rotation: 0, scale: 8.2 },
      { x: 360, y: 0, z: -662, rotation: 0, scale: 8.2 },
      { x: -360, y: 0, z: 662, rotation: Math.PI, scale: 8.2 },
      { x: 360, y: 0, z: 662, rotation: Math.PI, scale: 8.2 },
      { x: -662, y: 0, z: -360, rotation: -Math.PI / 2, scale: 8.2 },
      { x: -662, y: 0, z: 360, rotation: -Math.PI / 2, scale: 8.2 },
      { x: 662, y: 0, z: -360, rotation: Math.PI / 2, scale: 8.2 },
      { x: 662, y: 0, z: 360, rotation: Math.PI / 2, scale: 8.2 }
    ], true, true);
  }

  // Player vehicle: prefer the supplied GLB, but never block play if it is missing.
  // Alpha 1.2.2 visibility fix: the player root must belong to the scene.
  // Without this, garage buttons update but neither the showroom model nor the
  // selected vehicle is ever rendered by Three.js.
  const car = new THREE.Group();
  car.name = 'player-vehicle-root';
  car.visible = true;
  scene.add(car);
  function createFallbackVehicle() {
    const vehicle = new THREE.Group();
    const paint = mat(0x23648c, 0.34, 0.52);
    const glass = new THREE.MeshStandardMaterial({ color: 0x182b3a, metalness: 0.28, roughness: 0.22 });
    const rubber = mat(0x14191f, 0.96);
    const rim = mat(0x9caab5, 0.26, 0.88);
    const lamp = new THREE.MeshStandardMaterial({ color: 0xe7f0ff, emissive: 0x9fc8ff, emissiveIntensity: 1.1, roughness: 0.25 });
    const tailLamp = new THREE.MeshStandardMaterial({ color: 0xa92e29, emissive: 0xff241a, emissiveIntensity: 1.0, roughness: 0.3 });

    const body = new THREE.Mesh(roundedBoxGeometry(2.12, 0.66, 4.25, 0.22, 0.055), paint);
    body.position.y = 0.72; body.castShadow = true; body.receiveShadow = true; vehicle.add(body);
    const cabin = new THREE.Mesh(roundedBoxGeometry(1.62, 0.82, 1.98, 0.2, 0.045), glass);
    cabin.position.set(0, 1.38, 0.12); cabin.castShadow = true; vehicle.add(cabin);
    const hood = new THREE.Mesh(roundedBoxGeometry(1.92, 0.12, 1.08, 0.12, 0.025), paint);
    hood.position.set(0, 1.08, -1.32); vehicle.add(hood);
    const rearDeck = new THREE.Mesh(roundedBoxGeometry(1.9, 0.12, 0.72, 0.1, 0.02), paint);
    rearDeck.position.set(0, 1.08, 1.55); vehicle.add(rearDeck);

    const tyreGeometry = new THREE.CylinderGeometry(0.42, 0.42, 0.34, 24);
    const rimGeometry = new THREE.CylinderGeometry(0.245, 0.245, 0.36, 20);
    for (const side of [-1, 1]) {
      for (const z of [-1.34, 1.34]) {
        const wheel = new THREE.Group();
        wheel.position.set(side * 1.04, 0.43, z);
        wheel.rotation.z = Math.PI / 2;
        const tyre = new THREE.Mesh(tyreGeometry, rubber); tyre.castShadow = true; wheel.add(tyre);
        const wheelRim = new THREE.Mesh(rimGeometry, rim); wheelRim.castShadow = true; wheel.add(wheelRim);
        vehicle.add(wheel);
      }
    }
    for (const side of [-1, 1]) {
      const front = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, 0.06), lamp);
      front.position.set(side * 0.66, 0.82, -2.13); vehicle.add(front);
      const rear = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.15, 0.06), tailLamp);
      rear.position.set(side * 0.67, 0.82, 2.13); vehicle.add(rear);
    }
    return vehicle;
  }

  let vehicleModel = null;
  let vehicleFallbackUsed = false;
  let selectedVehicleKey = 'compact';
  let playerWheelData = [];
  let playerWheelTravel = 0;
  let steeringAngle = 0;
  const vehicleWheelSpinAxis = new THREE.Vector3(1, 0, 0);
  const vehicleWheelSteerAxis = new THREE.Vector3(0, 1, 0);
  const playerWheelSteerQuaternion = new THREE.Quaternion();
  const playerWheelSpinQuaternion = new THREE.Quaternion();
  const npcWheelSpinQuaternion = new THREE.Quaternion();
  const playerVehicleTemplates = new Map();
  const playerVehicleSpecs = {
    compact: { url: './assets/2000s-sport-compact-car.glb', label: 'کوپه ۲۰۰۰', short: '2000s SPORT COMPACT', icon: '00' },
    sedan: { url: './assets/player-cars/sedan-01.glb', label: 'سدان اسپرت', short: 'SPORT SEDAN', icon: 'SD' },
    sports: { url: './assets/player-cars/sports-car-01.glb', label: 'کوپه اسپرت', short: 'SPORTS COUPE', icon: 'GT' },
    race: { url: './assets/player-cars/race-car-01.glb', label: 'ماشین مسابقه‌ای', short: 'RACE CAR', icon: 'RC' },
    rally: { url: './assets/player-cars/rally-car-01.glb', label: 'رالی اسپرت', short: 'RALLY CAR', icon: 'RX' },
    hatchback: { url: './assets/player-cars/1990s-compact-hatchback.glb', label: 'هاچ‌بک کلاسیک', short: '1990s COMPACT HATCHBACK', icon: '90' }
  };

  // Vehicle-only rendering pass: richer clearcoat, glass and metal response,
  // plus sharper filtering for the cars' existing texture maps. This deliberately
  // leaves the world renderer, camera, controls and vehicle physics untouched.
  const vehicleMaterialCache = new WeakMap();
  const vehicleTextureAnisotropy = Math.min(12, renderer.capabilities.getMaxAnisotropy());
  const vehicleTextureSlots = [
    'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap',
    'alphaMap', 'bumpMap', 'clearcoatMap', 'clearcoatRoughnessMap'
  ];

  function enhanceVehicleMaterial(sourceMaterial) {
    if (!sourceMaterial || !sourceMaterial.isMaterial) return sourceMaterial;
    const cached = vehicleMaterialCache.get(sourceMaterial);
    if (cached) return cached;

    const material = sourceMaterial.isMeshPhysicalMaterial
      ? sourceMaterial.clone()
      : new THREE.MeshPhysicalMaterial().copy(sourceMaterial);
    const name = String(sourceMaterial.name || '').toLowerCase();
    const hasTextureAtlas = Boolean(sourceMaterial.map || sourceMaterial.normalMap)
      && !/paint|body|stripe|glass|window|windscreen|windshield|chrome|rim|metal|tyre|tire|rubber|headlight|head.?lamp|front.?light|taillight|tail.?lamp|brake.?light|indicator|signal/.test(name);

    if (/paint|body|stripe/.test(name)) {
      material.metalness = Math.max(0.28, Math.min(0.52, sourceMaterial.metalness ?? 0.35));
      material.roughness = 0.29;
      material.clearcoat = 0.9;
      material.clearcoatRoughness = 0.16;
      material.envMapIntensity = 1.45;
    } else if (/glass|window|windscreen|windshield/.test(name)) {
      material.metalness = 0.06;
      material.roughness = 0.13;
      material.clearcoat = 0.82;
      material.clearcoatRoughness = 0.08;
      material.ior = 1.48;
      material.envMapIntensity = 1.55;
    } else if (/chrome|rim|metal/.test(name)) {
      material.metalness = 0.92;
      material.roughness = 0.17;
      material.clearcoat = 0.28;
      material.clearcoatRoughness = 0.12;
      material.envMapIntensity = 1.65;
    } else if (/tyre|tire|rubber/.test(name)) {
      material.metalness = 0.015;
      material.roughness = 0.9;
      material.clearcoat = 0.04;
      material.clearcoatRoughness = 0.65;
      material.envMapIntensity = 0.55;
    } else if (/headlight|head.?lamp|front.?light/.test(name)) {
      material.metalness = 0.02;
      material.roughness = 0.16;
      material.clearcoat = 0.62;
      material.clearcoatRoughness = 0.1;
      material.emissiveIntensity = Math.max(material.emissiveIntensity || 1, 1.25);
      material.envMapIntensity = 1.35;
    } else if (/taillight|tail.?lamp|brake.?light/.test(name)) {
      material.roughness = 0.2;
      material.clearcoat = 0.72;
      material.clearcoatRoughness = 0.12;
      material.emissiveIntensity = Math.max(material.emissiveIntensity || 1, 1.35);
    } else if (/indicator|signal/.test(name)) {
      material.roughness = 0.2;
      material.clearcoat = 0.65;
      material.clearcoatRoughness = 0.12;
      material.emissiveIntensity = Math.max(material.emissiveIntensity || 1, 0.8);
    } else if (hasTextureAtlas) {
      // The supplied compact and classic hatchback use 2K diffuse/ORM/normal atlases.
      // Lower only the material roughness multiplier and add a restrained clearcoat;
      // the ORM map still keeps rubber and other rough parts visibly less glossy.
      material.roughness = Math.min(sourceMaterial.roughness ?? 1, 0.84);
      material.clearcoat = 0.58;
      material.clearcoatRoughness = 0.23;
      material.envMapIntensity = 1.4;
      if (material.normalScale) material.normalScale.set(1.16, 1.16);
    } else {
      material.envMapIntensity = Math.max(material.envMapIntensity || 1, 1.12);
    }

    for (const slot of vehicleTextureSlots) {
      const texture = material[slot];
      if (texture?.isTexture) {
        texture.anisotropy = vehicleTextureAnisotropy;
      }
    }
    material.needsUpdate = true;
    vehicleMaterialCache.set(sourceMaterial, material);
    return material;
  }

  function preparePlayerVehicle(gltfScene, key, facesPositiveZ = true) {
    const model = gltfScene;
    model.updateMatrixWorld(true);
    const initialBounds = new THREE.Box3().setFromObject(model);
    const initialSize = initialBounds.getSize(new THREE.Vector3());
    if (![initialSize.x, initialSize.y, initialSize.z].every(Number.isFinite) || initialSize.z < 0.2) {
      throw new Error(`${key} has invalid vehicle bounds`);
    }
    // Normalize all playable cars to one comparable length, retaining the supplied wheel pivots.
    const scale = 4.65 / initialSize.z;
    model.scale.setScalar(scale);
    model.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(model);
    const center = bounds.getCenter(new THREE.Vector3());
    model.position.x -= center.x;
    model.position.y -= bounds.min.y;
    model.position.z -= center.z;
    if (facesPositiveZ) model.rotation.y = Math.PI;

    const wheels = [];
    model.traverse((object) => {
      if (object.isMesh) {
        object.castShadow = true;
        object.receiveShadow = true;
        object.material = Array.isArray(object.material)
          ? object.material.map(enhanceVehicleMaterial)
          : enhanceVehicleMaterial(object.material);
      }
      if (/^wheel_(fl|fr|rl|rr)$/i.test(object.name || '')) {
        const wheelBounds = new THREE.Box3().setFromObject(object);
        const wheelSize = wheelBounds.getSize(new THREE.Vector3());
        const wheelRadius = Math.max(wheelSize.y, wheelSize.z) * 0.5;
        wheels.push({
          object,
          baseQuaternion: object.quaternion.clone(),
          radius: THREE.MathUtils.clamp(wheelRadius || 0.34, 0.2, 0.7),
          front: /^wheel_f/i.test(object.name || '')
        });
      }
    });
    model.updateMatrixWorld(true);
    return { model, wheels, key };
  }

  setLoadingCopy('در حال بارگیری خودروهای قابل انتخاب...');
  await Promise.all(Object.entries(playerVehicleSpecs).map(async ([key, spec]) => {
    try {
      const asset = await withTimeout(gltfLoader.loadAsync(spec.url), 16000, `Player vehicle ${key}`);
      playerVehicleTemplates.set(key, preparePlayerVehicle(asset.scene, key, true));
    } catch (vehicleLoadError) {
      console.warn(`Player vehicle ${key} unavailable.`, vehicleLoadError);
      if (key === 'compact') {
        const fallback = createFallbackVehicle();
        playerVehicleTemplates.set(key, preparePlayerVehicle(fallback, key, false));
      }
    }
  }));
  if (!playerVehicleTemplates.has('compact')) {
    playerVehicleTemplates.set('compact', preparePlayerVehicle(createFallbackVehicle(), 'compact', false));
    vehicleFallbackUsed = true;
  }

  // Reflect successful model loading in the selector instead of allowing an
  // unavailable option to silently select nothing.
  document.querySelectorAll('[data-vehicle]').forEach((button) => {
    const available = playerVehicleTemplates.has(button.dataset.vehicle);
    button.disabled = !available;
    button.classList.toggle('vehicle-unavailable', !available);
    button.setAttribute('aria-disabled', String(!available));
    const title = button.querySelector('small');
    if (title && !available) title.textContent = 'MODEL UNAVAILABLE';
  });

  function attachPlayerVehicle(key, showToast = false) {
    const template = playerVehicleTemplates.get(key);
    const spec = playerVehicleSpecs[key];
    if (!template || !spec) return false;
    if (vehicleModel?.parent === car) car.remove(vehicleModel);
    vehicleModel = template.model;
    vehicleModel.visible = true;
    playerWheelData = template.wheels;
    car.visible = true;
    car.add(vehicleModel);
    vehicleModel.updateMatrixWorld(true);
    selectedVehicleKey = key;
    vehicleFallbackUsed = key === 'compact' && playerWheelData.length === 0;
    $('vehicle-name').textContent = spec.short;
    const selectedName = $('selected-vehicle-name');
    if (selectedName) selectedName.textContent = spec.label;
    document.querySelectorAll('[data-vehicle]').forEach((button) => {
      const active = button.dataset.vehicle === key;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
      button.setAttribute('aria-current', active ? 'true' : 'false');
    });
    if (showToast) toast(`${spec.label} انتخاب شد`);
    return true;
  }

  // Build a restrained 3D showroom turntable under the current player car.
  car.position.set(-114, 0, 15);
  car.rotation.set(0, 0, 0);
  const showroomStage = new THREE.Group();
  showroomStage.position.copy(car.position);
  const stageBaseMat = new THREE.MeshStandardMaterial({ color: 0x18212a, roughness: 0.42, metalness: 0.66 });
  const stageTopMat = new THREE.MeshStandardMaterial({ color: 0x303b45, roughness: 0.32, metalness: 0.5 });
  const stageAccentMat = new THREE.MeshBasicMaterial({ color: 0xd4a76a, toneMapped: false });
  const stageBase = new THREE.Mesh(new THREE.CylinderGeometry(7.9, 8.25, 0.46, 64), stageBaseMat);
  stageBase.position.y = -0.27;
  stageBase.receiveShadow = true;
  showroomStage.add(stageBase);
  const stageTop = new THREE.Mesh(new THREE.CylinderGeometry(7.68, 7.82, 0.08, 64), stageTopMat);
  stageTop.position.y = -0.03;
  stageTop.receiveShadow = true;
  showroomStage.add(stageTop);
  for (const radius of [6.9, 7.55]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, radius === 6.9 ? 0.035 : 0.055, 8, 96), stageAccentMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.02;
    showroomStage.add(ring);
  }
  const stageHub = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.035, 24), stageAccentMat);
  stageHub.position.y = 0.03;
  showroomStage.add(stageHub);
  scene.add(showroomStage);
  const showroomLightA = new THREE.PointLight(0xffdfb3, 42, 28, 2);
  showroomLightA.position.set(-123, 8.5, 22);
  scene.add(showroomLightA);
  const showroomLightB = new THREE.PointLight(0x9ec9ff, 30, 25, 2);
  showroomLightB.position.set(-104, 7.0, 8);
  scene.add(showroomLightB);

  attachPlayerVehicle('compact');

  // Kenney Car Kit NPC fleet. These GLBs share a compact texture atlas and are
  // cloned from one loaded template per vehicle type to keep draw calls/memory modest.
  setLoadingCopy('در حال بارگیری ناوگان خودروهای شهر...');
  const npcModelManifest = {
    sedan: { file: 'sedan.glb' },
    sport: { file: 'sedan-sports.glb' },
    hatch: { file: 'hatchback-sports.glb' },
    suv: { file: 'suv.glb' },
    taxi: { file: 'taxi.glb' },
    van: { file: 'van.glb' },
    police: { file: 'police.glb' },
    racer: { file: 'race.glb' },
    ambulance: { file: 'ambulance.glb' },
    bus: { file: 'city-bus-01.glb', url: './assets/player-cars/city-bus-01.glb', scale: 0.82 }
  };
  const npcModelTemplates = {};
  await Promise.all(Object.entries(npcModelManifest).map(async ([key, spec]) => {
    try {
      const file = spec.file;
      const url = spec.url || `./assets/kenney/cars/Models/GLB%20format/${file}`;
      const asset = await withTimeout(gltfLoader.loadAsync(url), 15000, `NPC ${file}`);
      const model = asset.scene;
      model.scale.setScalar(spec.scale || 1.56);
      model.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(model);
      const center = bounds.getCenter(new THREE.Vector3());
      model.position.x -= center.x;
      model.position.y -= bounds.min.y;
      model.position.z -= center.z;
      // Car Kit vehicles face local +Z, while CITY DRIVE forward is local -Z.
      model.rotation.y = Math.PI;
      model.traverse((object) => {
        if (!object.isMesh) return;
        object.castShadow = false;
        object.receiveShadow = true;
        object.material = Array.isArray(object.material)
          ? object.material.map(enhanceVehicleMaterial)
          : enhanceVehicleMaterial(object.material);
      });
      npcModelTemplates[key] = model;
    } catch (npcAssetError) {
      console.warn(`NPC vehicle ${file} unavailable; this vehicle type will be skipped.`, npcAssetError);
    }
  }));

  const trafficNpcs = [];
  const policeUnits = [];
  let raceRival = null;
  let chaseActive = false;
  let wantedStars = 0;
  let highSpeedTimer = 0;
  let wantedEscalationTimer = 0;
  let policeLostSightTimer = 0;
  let policeSearchTimer = 0;
  let wantedDecayTimer = 0;
  let lastPoliceToast = 0;
  const policeLastKnownPosition = new THREE.Vector3();
  let policeLastKnownYaw = 0;

  function makeNpcVehicle(modelKey, route = {}) {
    const template = npcModelTemplates[modelKey];
    if (!template) return null;
    const group = new THREE.Group();
    const model = template.clone(true);
    group.add(model);
    group.position.set(route.x ?? 0, 0.025, route.z ?? 0);
    group.rotation.y = route.yaw ?? 0;

    const wheels = [];
    model.updateMatrixWorld(true);
    model.traverse((object) => {
      if (!object.isMesh || !/wheel/i.test(object.name || '')) return;
      // Kenney SUV's node named `wheel-back` is the tailgate-mounted spare tire,
      // not a rolling axle wheel. Keep it fixed while the four road wheels rotate.
      if (modelKey === 'suv' && /^wheel-back$/i.test(object.name || '')) return;
      const wheelBounds = new THREE.Box3().setFromObject(object);
      const wheelSize = wheelBounds.getSize(new THREE.Vector3());
      const wheelRadius = Math.max(wheelSize.y, wheelSize.z) * 0.5;
      wheels.push({
        object,
        baseQuaternion: object.quaternion.clone(),
        radius: THREE.MathUtils.clamp(wheelRadius || 0.48, 0.2, 0.9)
      });
    });

    let beaconRed = null, beaconBlue = null;
    if (modelKey === 'police') {
      const beaconGeometry = new THREE.BoxGeometry(0.22, 0.075, 0.16);
      beaconRed = new THREE.Mesh(beaconGeometry, new THREE.MeshBasicMaterial({ color: 0xff293a, toneMapped: false }));
      beaconBlue = new THREE.Mesh(beaconGeometry, new THREE.MeshBasicMaterial({ color: 0x287dff, toneMapped: false }));
      beaconRed.position.set(-0.2, 1.62, 0);
      beaconBlue.position.set(0.2, 1.62, 0);
      beaconRed.visible = false;
      beaconBlue.visible = false;
      group.add(beaconRed, beaconBlue);
    }
    scene.add(group);
    return {
      modelKey, group, wheels, wheelTravel: 0, beaconRed, beaconBlue,
      axis: route.axis || 'x',
      road: route.road ?? 0,
      direction: route.direction ?? 1,
      progress: route.progress ?? 0,
      speed: route.speed ?? 11,
      baseLane: route.lane ?? 0,
      lane: route.lane ?? 0,
      targetLane: route.lane ?? 0,
      laneChangeTimer: 4 + Math.random() * 5,
      impactCooldown: 0,
      role: route.role || 'traffic',
      waypointIndex: 1,
      inPursuit: false,
      chaseSpeed: 0,
      searchAngle: Math.random() * Math.PI * 2
    };
  }

  const trafficSpecs = [
    ['sedan', 'x', -600,  1, -455, -5.8, 12.5],
    ['hatch', 'x', -360, -1,  310,  5.8, 13.5],
    ['suv', 'x', -120,  1, -220, -5.8, 10.5],
    ['taxi', 'x',  120, -1,  465,  5.8, 12.0],
    ['van', 'x',  360,  1,  -80, -5.8,  9.5],
    ['sport', 'x', 600, -1, -145,  5.8, 15.0],
    ['sedan', 'z', -360,  1,  235,  5.8, 11.5],
    ['suv', 'z', -120, -1, 80, 5.8, 10.5],
    ['taxi', 'z',  120,  1, -160,  5.8, 12.5],
    ['hatch', 'z', 360, -1,  405, -5.8, 13.0],
    ['ambulance', 'z', 600, 1, -505, 5.8, 10.0],
    ['van', 'z', -600, -1, 90, -5.8, 9.8],
    ['bus', 'x', -360, 1, -520, -5.8, 7.8],
    ['bus', 'z', 120, -1, 520, 5.8, 8.1],
    // Second wave: one more vehicle per avenue keeps the large district from feeling empty.
    ['sport', 'x', -600, -1,  -80,  5.8, 14.5],
    ['taxi', 'x', -360,  1, -100, -5.8, 11.8],
    ['hatch', 'x', -120, -1,  220,  5.8, 12.2],
    ['suv', 'x',  120,  1,  120, -5.8, 10.8],
    ['sedan', 'x',  360, -1,  340,  5.8, 12.8],
    ['van', 'x',  600,  1,  280, -5.8, 10.6],
    ['sport', 'z', -360, -1, -190, -5.8, 14.0],
    ['van', 'z', -120,  1, -350, -5.8,  9.6],
    ['hatch', 'z',  120, -1,  270, -5.8, 12.8],
    ['sport', 'z',  360,  1,   10,  5.8, 15.2],
    ['suv', 'z',  600, -1,  -70, -5.8, 11.2],
    ['taxi', 'z', -600,  1, -335,  5.8, 12.0]
  ];
  for (const [model, axis, road, direction, progress, lane, cruiseSpeed] of trafficSpecs) {
    const npc = makeNpcVehicle(model, {
      axis, road, direction, progress, lane, speed: cruiseSpeed, role: 'traffic',
      yaw: axis === 'x' ? (direction > 0 ? -Math.PI / 2 : Math.PI / 2) : (direction > 0 ? Math.PI : 0)
    });
    if (npc) trafficNpcs.push(npc);
  }

  function updateFreewayNpc(npc, dt) {
    if (!npc?.freewayPath || !Number.isFinite(npc.freewayDistance)) return;
    npc.freewayDistance = (npc.freewayDistance + npc.speed * dt) % npc.freewayPathLength;
    const sample = samplePolyline(npc.freewayPath, npc.freewayDistance, true);
    npc.group.position.set(sample.x, 0.025, sample.z);
    npc.group.rotation.y = Math.atan2(-sample.tx, -sample.tz);
    rotateNpcWheels(npc, dt, npc.speed);
  }

  // Twelve additional traffic vehicles (eight on mobile) keep the perimeter expressway alive.
  const freewayNpcCount = isMobile ? 8 : 12;
  const freewayModels = ['sedan', 'sport', 'hatch', 'suv', 'taxi', 'van', 'ambulance', 'suv', 'sedan-sports', 'sport', 'hatch', 'taxi'];
  const resolvedFreewayModels = freewayModels.map((key) => key === 'sedan-sports' ? 'sport' : key);
  const freewayPerLane = Math.ceil(freewayNpcCount / freewayLanePaths.length);
  for (let i = 0; i < freewayNpcCount; i++) {
    const laneIndex = i % freewayLanePaths.length;
    const laneSlot = Math.floor(i / freewayLanePaths.length);
    const lanePath = freewayLanePaths[laneIndex];
    const spacing = freewayLaneLength / freewayPerLane;
    const distance = (laneSlot + 0.22 + laneIndex * 0.075) * spacing;
    const spawn = samplePolyline(lanePath, distance, true);
    const modelKey = resolvedFreewayModels[i % resolvedFreewayModels.length];
    const npc = makeNpcVehicle(modelKey, {
      x: spawn.x, z: spawn.z, yaw: Math.atan2(-spawn.tx, -spawn.tz),
      speed: 25.5 + (i % 5) * 1.55, role: 'highway'
    });
    if (!npc) continue;
    npc.freewayPath = lanePath;
    npc.freewayPathLength = freewayLaneLength;
    npc.freewayDistance = distance;
    trafficNpcs.push(npc);
  }

  // A rival racer continuously laps the central four-avenue circuit.
  const rivalRoute = [
    new THREE.Vector3(-348, 0, -366),
    new THREE.Vector3(348, 0, -366),
    new THREE.Vector3(366, 0, -348),
    new THREE.Vector3(366, 0, 348),
    new THREE.Vector3(348, 0, 366),
    new THREE.Vector3(-348, 0, 366),
    new THREE.Vector3(-366, 0, 348),
    new THREE.Vector3(-366, 0, -348)
  ];
  raceRival = makeNpcVehicle('racer', { x: rivalRoute[0].x, z: rivalRoute[0].z, yaw: -Math.PI / 2, role: 'rival', speed: 20.5 });
  if (raceRival) raceRival.waypointIndex = 1;

  // Five patrol units are available for the five wanted levels. They remain
  // normal traffic until deployed; each additional star activates one more unit.
  const policeSpecs = [
    { axis: 'x', road: -360, direction: 1, progress: -500, lane: -5.8, speed: 12, yaw: -Math.PI / 2 },
    { axis: 'z', road: 360, direction: -1, progress: 500, lane: -5.8, speed: 12, yaw: 0 },
    { axis: 'x', road: 360, direction: -1, progress: 430, lane: 5.8, speed: 13, yaw: Math.PI / 2 },
    { axis: 'z', road: -360, direction: 1, progress: -430, lane: 5.8, speed: 13, yaw: Math.PI },
    { axis: 'x', road: 120, direction: 1, progress: -180, lane: -5.8, speed: 11.5, yaw: -Math.PI / 2 }
  ];
  for (const spec of policeSpecs) {
    const police = makeNpcVehicle('police', { ...spec, role: 'police' });
    if (police) policeUnits.push(police);
  }
  const playerCollisionTargets = trafficNpcs.concat(policeUnits);
  if (raceRival) playerCollisionTargets.push(raceRival);

  const shadowLightOffset = new THREE.Vector3(-128, 205, -142);
  function updatePlayerShadowFocus() {
    sun.position.copy(car.position).add(shadowLightOffset);
    sun.target.position.set(car.position.x, 0, car.position.z);
    sun.target.updateMatrixWorld();
  }
  updatePlayerShadowFocus();

  // Soft contact shadow under the car complements the real directional-light shadow.
  // A radial alpha texture avoids the hard black disk and oversized blue neon glow.
  const carShadowTexture = makeRadialTexture('rgba(5,8,12,.52)', 'rgba(5,8,12,0)', 256);
  const shadowPlane = new THREE.Mesh(
    new THREE.CircleGeometry(1, 48),
    new THREE.MeshBasicMaterial({
      map: carShadowTexture,
      color: 0x18202a,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      toneMapped: false
    })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.028;
  shadowPlane.scale.set(1.24, 2.35, 1);
  car.add(shadowPlane);

  // Subtle lane-side markings and a central roundabout landmark.
  const plaza = new THREE.Mesh(new THREE.CylinderGeometry(11.6, 11.6, 0.18, 48), mat(0x425448, 0.96));
  plaza.position.set(120, 0.10, 120); plaza.receiveShadow = true; scene.add(plaza);
  const plazaRing = new THREE.Mesh(new THREE.TorusGeometry(12.1, 0.18, 8, 64), chromeMat);
  plazaRing.rotation.x = Math.PI / 2; plazaRing.position.set(120, 0.22, 120); scene.add(plazaRing);
  const centerPlanter = new THREE.Mesh(new THREE.CylinderGeometry(5.1, 5.6, 1.25, 24), mat(0x303b36, 0.95));
  centerPlanter.position.set(120, 0.78, 120); scene.add(centerPlanter);
  // Plant the landmark tree with the same Kenney GLB models used around the city.
  // The old addTree() call referenced a helper that no longer exists in Alpha 1.1.
  const plazaTreeSource = natureSources.detailed || natureSources.oak || natureSources.pine;
  if (plazaTreeSource) {
    addInstancedAsset(plazaTreeSource, [{ x: 120, y: 1.28, z: 120, scale: 5.9, rotation: 0 }]);
  } else {
    // Graceful procedural fallback if none of the tree GLBs can be loaded.
    const plazaTree = new THREE.Group();
    const plazaTrunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.62, 5.2, 7),
      mat(0x51402f, 0.98)
    );
    plazaTrunk.position.y = 2.6;
    plazaTrunk.castShadow = true;
    plazaTree.add(plazaTrunk);
    const plazaCanopy = new THREE.Mesh(
      new THREE.IcosahedronGeometry(3.1, 1),
      mat(0x3c5140, 0.96)
    );
    plazaCanopy.position.y = 6.1;
    plazaCanopy.scale.set(1.1, 1.28, 1.05);
    plazaCanopy.castShadow = true;
    plazaTree.add(plazaCanopy);
    plazaTree.position.set(120, 1.28, 120);
    scene.add(plazaTree);
  }

  // Driving simulation.
  const keys = Object.create(null);
  const touchInput = { left: false, right: false, forward: false, brake: false, handbrake: false };
  const input = { steer: 0, throttle: 0, brake: false, handbrake: false };
  let speed = 0;
  const PLAYER_MAX_HEALTH = 100;
  let playerHealth = PLAYER_MAX_HEALTH;
  const PLAYER_REPAIR_USES_MAX = 3;
  let repairUsesRemaining = PLAYER_REPAIR_USES_MAX;
  let nearbyRepairStation = null;
  let playerDamageCooldown = 0;
  let playerDisabled = false;
  let playerDefeatKind = null;
  let playerDefeatSource = '';
  let playerLateralVelocity = 0;
  let playerHandlingDisruption = 0;
  let lastDamageNotice = 0;
  let paused = true;
  const gameAudio = window.CITY_DRIVE_AUDIO || null;
  let cameraMode = 1; // 0: hood view, 1: chase (default), 2: cinematic
  let lastToast = 0;
  let lastMapPaint = 0;
  let visualExposure = renderer.toneMappingExposure;
  const clock = new THREE.Clock();
  const mapCanvas = /** @type {HTMLCanvasElement | null} */ ($('minimap'));
  const mapCtx = mapCanvas?.getContext('2d') || null;

  const modeStatus = $('mode-status');
  const modeStatusLabel = $('mode-status-label');
  const chaseButton = $('chase-button');
  const wantedPanel = $('wanted-panel');
  const wantedStarsEl = $('wanted-stars');
  const wantedLevelEl = $('wanted-level');

  function updateWantedHud() {
    if (wantedStarsEl) {
      wantedStarsEl.textContent = '★'.repeat(wantedStars) + '☆'.repeat(5 - wantedStars);
      wantedStarsEl.setAttribute('aria-label', `${wantedStars} از ۵ ستاره تعقیب`);
    }
    if (wantedLevelEl) {
      wantedLevelEl.textContent = wantedStars === 0 ? 'CLEAN' : chaseActive ? `PURSUIT ${wantedStars}/5` : policeSearchTimer > 0 ? `SEARCH ${wantedStars}/5` : `WANTED ${wantedStars}/5`;
    }
    if (wantedPanel) {
      wantedPanel.dataset.wanted = String(wantedStars);
      wantedPanel.classList.toggle('wanted-active', wantedStars > 0);
      wantedPanel.classList.toggle('wanted-max', wantedStars >= 5);
    }
  }

  function updateChaseHud() {
    if (modeStatus) {
      if (modeStatusLabel) modeStatusLabel.textContent = chaseActive ? 'POLICE PURSUIT' : wantedStars > 0 ? (policeSearchTimer > 0 ? 'POLICE SEARCH' : 'WANTED') : 'CITY TRAFFIC';
      modeStatus.classList.toggle('pursuit-active', chaseActive);
      modeStatus.classList.toggle('wanted-search', !chaseActive && wantedStars > 0);
    }
    if (chaseButton) {
      chaseButton.textContent = chaseActive ? 'تعقیب فعال' : wantedStars > 0 ? 'جلب توجه مجدد · F' : 'جلب توجه پلیس · F';
      chaseButton.classList.toggle('active', chaseActive);
      chaseButton.setAttribute('aria-pressed', String(chaseActive));
    }
    updateWantedHud();
  }

  function toast(message) {
    const el = $('toast');
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(lastToast);
    lastToast = setTimeout(() => el.classList.remove('show'), 2200);
  }

  function updatePlayerHealthHud() {
    const panel = $('health-panel');
    const value = $('health-value');
    const fill = $('health-fill');
    const progress = $('health-progress');
    const status = $('health-status');
    const points = $('health-points');
    const percent = Math.round(THREE.MathUtils.clamp(playerHealth / PLAYER_MAX_HEALTH, 0, 1) * 100);
    if (value) value.textContent = `${percent}%`;
    if (fill) fill.style.width = `${percent}%`;
    if (progress) progress.setAttribute('aria-valuenow', String(percent));
    if (points) points.textContent = `${playerHealth} / ${PLAYER_MAX_HEALTH} HP`;
    if (panel) {
      const state = playerDisabled ? 'disabled' : percent <= 25 ? 'critical' : percent <= 60 ? 'warning' : 'healthy';
      panel.dataset.healthState = state;
    }
    if (status) {
      status.textContent = playerDisabled ? 'خودرو از کار افتاده' : percent <= 25 ? 'وضعیت بحرانی' : percent <= 60 ? 'آسیب‌دیده' : percent < 100 ? 'آسیب جزئی' : 'بدنه سالم';
    }
  }

  function findNearbyRepairStation() {
    let nearest = null;
    let nearestDistance = Infinity;
    for (const station of repairStations) {
      const distance = Math.hypot(car.position.x - station.approachX, car.position.z - station.approachZ);
      if (distance <= station.radius && distance < nearestDistance) {
        nearest = station;
        nearestDistance = distance;
      }
    }
    return nearest;
  }

  function updateRepairStationPrompt() {
    const prompt = $('repair-prompt');
    if (!prompt) return;
    const isGameplayVisible = !$('start-screen').classList.contains('visible') && !paused && !playerDisabled;
    nearbyRepairStation = isGameplayVisible ? findNearbyRepairStation() : null;
    prompt.classList.toggle('is-visible', Boolean(nearbyRepairStation));
    if (!nearbyRepairStation) return;
    const count = $('repair-uses-remaining');
    const action = $('repair-use-button');
    const hint = $('repair-prompt-hint');
    if (count) count.textContent = `تعمیر رایگان باقی‌مانده: ${repairUsesRemaining} از ${PLAYER_REPAIR_USES_MAX}`;
    if (action) action.disabled = repairUsesRemaining <= 0 || Math.abs(speed) > 2.2 || playerHealth >= PLAYER_MAX_HEALTH;
    if (hint) {
      hint.textContent = repairUsesRemaining <= 0
        ? 'سهمیهٔ تعمیر این نوبت تمام شده است.'
        : Math.abs(speed) > 2.2
          ? 'برای تعمیر، خودرو را کامل متوقف کن.'
          : playerHealth >= PLAYER_MAX_HEALTH
            ? 'خودرو سالم است؛ فعلاً نیازی به تعمیر نیست.'
            : 'در محدودهٔ تعمیرگاه توقف کن و E را بزن.';
    }
  }

  function repairPlayerAtStation() {
    if (paused || playerDisabled || $('start-screen').classList.contains('visible')) return;
    const station = findNearbyRepairStation();
    if (!station) {
      toast('برای تعمیر به یکی از تعمیرگاه‌های علامت‌گذاری‌شده روی نقشه نزدیک شو.');
      return;
    }
    nearbyRepairStation = station;
    if (Math.abs(speed) > 2.2) {
      toast('برای تعمیر کامل توقف کن.');
      updateRepairStationPrompt();
      return;
    }
    if (repairUsesRemaining <= 0) {
      toast('سهمیهٔ سه‌بارهٔ تعمیر تمام شده است.');
      updateRepairStationPrompt();
      return;
    }
    if (playerHealth >= PLAYER_MAX_HEALTH) {
      toast('خودرو سالم است و نیازی به تعمیر ندارد.');
      updateRepairStationPrompt();
      return;
    }
    speed = 0;
    steeringAngle = 0;
    playerLateralVelocity = 0;
    playerHandlingDisruption = 0;
    playerDamageCooldown = 0;
    playerHealth = PLAYER_MAX_HEALTH;
    repairUsesRemaining -= 1;
    gameAudio?.repair();
    updatePlayerHealthHud();
    updateRepairStationPrompt();
    toast(`خودرو در ${station.label} کاملاً تعمیر شد · ${repairUsesRemaining} نوبت باقی‌مانده`);
  }

  function classifyPlayerDefeat(source) {
    return String(source || '').includes('پلیس') ? 'arrested' : 'crash';
  }

  function showPlayerDefeat(kind, source) {
    playerDefeatKind = kind;
    playerDefeatSource = String(source || 'برخورد شدید');
    paused = true;
    gameAudio?.pauseGame();
    speed = 0;
    playerLateralVelocity = 0;
    clearInputs();

    const screen = $('game-over-screen');
    const card = screen?.querySelector('.game-over-card');
    const kicker = $('game-over-kicker');
    const title = $('game-over-title');
    const description = $('game-over-description');
    const emblem = $('game-over-emblem');
    if (card) card.dataset.outcome = kind;
    if (kind === 'arrested') {
      if (kicker) kicker.textContent = 'POLICE ARREST';
      if (title) title.textContent = 'دستگیر شدید!';
      if (description) description.textContent = 'پلیس پس از تعقیب به خودروی شما ضربه زد و ماشین از کار افتاد. برای تلاش دوباره شروع مجدد را بزن.';
      if (emblem) emblem.textContent = '★';
    } else {
      if (kicker) kicker.textContent = 'VEHICLE CRASH';
      if (title) title.textContent = 'تصادف کردید!';
      if (description) description.textContent = 'برخورد شدید با مانع یا خودروی دیگر باعث از کار افتادن ماشین شد. برای تلاش دوباره شروع مجدد را بزن.';
      if (emblem) emblem.textContent = '!';
    }

    $('pause-screen')?.classList.remove('visible');
    $('hud')?.classList.add('hidden');
    $('touch-controls')?.classList.add('hidden');
    screen?.classList.add('visible');
    $('game-over-restart')?.focus?.();
  }

  function applyPlayerDamage(rawDamage, source) {
    if (playerDisabled || playerDamageCooldown > 0 || !Number.isFinite(rawDamage) || rawDamage <= 0) return 0;
    const damage = Math.min(playerHealth, Math.max(1, Math.round(rawDamage)));
    if (damage <= 0) return 0;
    gameAudio?.crash();
    playerHealth = Math.max(0, playerHealth - damage);
    playerDamageCooldown = 0.48;
    if (playerHealth <= 0) {
      playerDisabled = true;
      speed = 0;
      clearInputs();
      showPlayerDefeat(classifyPlayerDefeat(source), source);
    }
    updatePlayerHealthHud();
    const panel = $('health-panel');
    if (panel) {
      panel.classList.remove('hit');
      void panel.offsetWidth;
      panel.classList.add('hit');
    }
    const now = performance.now();
    if (playerHealth <= 0) {
      toast(playerDefeatKind === 'arrested' ? 'پلیس شما را دستگیر کرد.' : 'خودروی شما تصادف کرد.');
    } else if (now - lastDamageNotice > 850) {
      toast(`${source}: ${damage} HP آسیب دیدی`);
      lastDamageNotice = now;
    }
    return damage;
  }

  updatePlayerHealthHud();
  updateRepairStationPrompt();
  $('repair-use-button')?.addEventListener('click', repairPlayerAtStation);

  $('vehicle-name').textContent = playerVehicleSpecs[selectedVehicleKey]?.short || '2000s SPORT COMPACT';

  document.querySelectorAll('[data-vehicle]').forEach((button) => {
    button.addEventListener('click', () => {
      const key = button.dataset.vehicle;
      if (attachPlayerVehicle(key, true)) {
        playerWheelTravel = 0;
      }
    });
  });

  function updateShowroomCamera(dt = 0.04) {
    // Desktop: shift the look target slightly toward the selector panel so the
    // rotating vehicle sits clearly in the open preview area to its left.
    // Mobile: aim lower and widen the view so the car stays above the bottom UI.
    const target = car.position.clone().add(new THREE.Vector3(
      isMobile ? 0 : 4.4,
      isMobile ? -0.85 : 0.88,
      0
    ));
    const desired = car.position.clone().add(new THREE.Vector3(
      isMobile ? 8.6 : 9.2,
      isMobile ? 7.0 : 5.3,
      isMobile ? 15.0 : 11.8
    ));
    camera.position.lerp(desired, 1 - Math.exp(-4.2 * dt));
    camera.lookAt(target);
  }

  function setPaused(value) {
    paused = value;
    $('pause-screen').classList.toggle('visible', value && !$('start-screen').classList.contains('visible'));
    $('hud').classList.toggle('hidden', value || $('start-screen').classList.contains('visible'));
    $('touch-controls').classList.toggle('hidden', value || $('start-screen').classList.contains('visible'));
    if (value) gameAudio?.pauseGame();
    else {
      clock.getDelta();
      gameAudio?.resumeGame(chaseActive);
    }
  }

  function resetCar(restoreHealth = true) {
    car.position.set(-114, 0, 15);
    car.rotation.set(0, 0, 0);
    speed = 0;
    steeringAngle = 0;
    playerWheelTravel = 0;
    if (restoreHealth) playerHealth = PLAYER_MAX_HEALTH;
    playerDamageCooldown = 0;
    playerDisabled = false;
    playerDefeatKind = null;
    playerDefeatSource = '';
    playerLateralVelocity = 0;
    playerHandlingDisruption = 0;
    updatePlayerHealthHud();
    updateRepairStationPrompt();
    toast(restoreHealth ? 'خودرو با سلامت کامل به نقطه شروع برگشت.' : 'به نقطه شروع برگشتی؛ برای تعمیر به تعمیرگاه برو.');
  }

  function restartAfterDefeat() {
    $('game-over-screen')?.classList.remove('visible');
    if (chaseActive) endPoliceChase('reset');
    else {
      wantedStars = 0;
      policeSearchTimer = 0;
      wantedDecayTimer = 0;
      updateChaseHud();
    }
    clearInputs();
    resetCar();
    repairUsesRemaining = PLAYER_REPAIR_USES_MAX;
    updateRepairStationPrompt();
    $('pause-screen')?.classList.remove('visible');
    $('hud')?.classList.remove('hidden');
    if (window.matchMedia('(pointer: coarse)').matches) $('touch-controls')?.classList.remove('hidden');
    paused = false;
    clock.getDelta();
    gameAudio?.resumeGame(chaseActive);
    toast('شروع مجدد؛ خودرو با سلامت کامل آماده است.');
  }

  function setCameraMode() {
    cameraMode = (cameraMode + 1) % 3;
    const labels = ['نمای کاپوت', 'نمای تعقیبی', 'نمای سینمایی'];
    toast(labels[cameraMode]);
  }

  window.addEventListener('keydown', (event) => {
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.code)) event.preventDefault();
    if (playerDisabled) {
      if (!event.repeat && event.code === 'KeyR') restartAfterDefeat();
      return;
    }
    keys[event.code] = true;
    if (!event.repeat && event.code === 'Escape') {
      if ($('start-screen').classList.contains('visible')) return;
      setPaused(!paused);
    }
    if (!event.repeat && event.code === 'KeyR') { resetCar(false); return; }
    if (!event.repeat && event.code === 'KeyE') { repairPlayerAtStation(); return; }
    if (!event.repeat && event.code === 'KeyC') setCameraMode();
    if (!event.repeat && event.code === 'KeyH') gameAudio?.horn();
    if (!event.repeat && event.code === 'KeyF') {
      if (chaseActive) toast('برای فرار، فاصله بگیر و از محدوده دید پلیس خارج شو.');
      else beginPoliceChase(wantedStars > 0 ? 'redetected' : 'manual');
    }
  });
  window.addEventListener('keyup', (event) => { keys[event.code] = false; });
  function clearInputs() {
    for (const key of Object.keys(keys)) keys[key] = false;
    for (const control of Object.keys(touchInput)) touchInput[control] = false;
    input.steer = 0; input.throttle = 0; input.brake = false; input.handbrake = false;
  }
  window.addEventListener('blur', clearInputs);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearInputs();
      if (!paused && !$('start-screen').classList.contains('visible')) setPaused(true);
    }
  });

  $('start-button').addEventListener('click', () => {
    $('start-screen').classList.remove('visible');
    showroomStage.visible = false;
    car.rotation.set(0, 0, 0);
    car.position.set(-114, 0, 15);
    steeringAngle = 0;
    playerWheelTravel = 0;
    camera.fov = 63;
    camera.updateProjectionMatrix();
    $('hud').classList.remove('hidden');
    if (window.matchMedia('(pointer: coarse)').matches) $('touch-controls').classList.remove('hidden');
    paused = false;
    clock.getDelta();
    gameAudio?.startGame();
    toast('ترافیک و رقیب فعال‌اند؛ F برای شروع تعقیب پلیس · H برای بوق');
  });
  $('pause-button').addEventListener('click', () => setPaused(true));
  $('resume-button').addEventListener('click', () => setPaused(false));
  $('restart-button').addEventListener('click', () => { resetCar(false); setPaused(false); });
  $('game-over-restart')?.addEventListener('click', restartAfterDefeat);
  $('camera-button').addEventListener('click', setCameraMode);
  $('touch-horn')?.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    gameAudio?.horn();
  });
  chaseButton?.addEventListener('click', () => {
    if (chaseActive) toast('تعقیب را با رانندگی سریع و خارج‌شدن از دید پلیس تمام کن.');
    else beginPoliceChase(wantedStars > 0 ? 'redetected' : 'manual');
  });

  // Touch input, also works with a mouse on desktop.
  const touchButtons = /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('[data-control]'));
  const touchMap = { left: 'left', right: 'right', forward: 'forward', brake: 'brake', handbrake: 'handbrake' };
  touchButtons.forEach(button => {
    const control = touchMap[button.dataset.control];
    if (!control) return;
    const down = (e) => { e.preventDefault(); button.setPointerCapture?.(e.pointerId); touchInput[control] = true; };
    const up = (e) => { e.preventDefault(); touchInput[control] = false; };
    button.addEventListener('pointerdown', down);
    button.addEventListener('pointerup', up);
    button.addEventListener('pointercancel', up);
    button.addEventListener('lostpointercapture', up);
  });

  function readControls() {
    const left = keys.KeyA || keys.ArrowLeft || touchInput.left;
    const right = keys.KeyD || keys.ArrowRight || touchInput.right;
    const forward = keys.KeyW || keys.ArrowUp || touchInput.forward;
    const reverse = keys.KeyS || keys.ArrowDown;
    const brake = touchInput.brake;
    input.steer = (left ? -1 : 0) + (right ? 1 : 0);
    input.throttle = forward ? 1 : reverse ? -0.62 : 0;
    input.brake = Boolean(brake);
    input.handbrake = Boolean(keys.Space || touchInput.handbrake);
  }

  function moveToward(value, target, maxDelta) {
    if (value < target) return Math.min(value + maxDelta, target);
    return Math.max(value - maxDelta, target);
  }

  function updateCar(dt) {
    readControls();
    playerDamageCooldown = Math.max(0, playerDamageCooldown - dt);
    if (playerDisabled) {
      speed = 0;
      $('speed-value').textContent = '000';
      return;
    }
    const maxForward = 68; // 245 km/h; long straights now give the player a real escape window.
    const maxReverse = 12;
    playerHandlingDisruption = Math.max(0, playerHandlingDisruption - dt);
    const impactRatio = THREE.MathUtils.clamp(playerHandlingDisruption / 1.65, 0, 1);
    const throttleRecovery = 1 - impactRatio * 0.38;
    if (input.brake) {
      // The service brake is intentionally separate from the handbrake.
      speed = moveToward(speed, 0, 22 * dt);
    } else if (input.handbrake) {
      // Locking the rear axle scrubs speed without instantly stopping the car.
      // Keeping some throttle while pulling the handbrake makes a controllable drift possible.
      speed = moveToward(speed, 0, (input.throttle > 0 ? 7.4 : 9.0) * dt);
      if (input.throttle > 0) speed += 7.4 * throttleRecovery * dt;
      else if (input.throttle < 0 && speed <= 0) speed -= 5.5 * dt;
    } else if (input.throttle > 0) {
      speed += (speed < 0 ? 23 : 16.2 * throttleRecovery) * dt;
    } else if (input.throttle < 0) {
      speed -= (speed > 0 ? 23 : 7.5) * dt;
    } else {
      speed = moveToward(speed, 0, 0.92 * dt);
    }
    speed = THREE.MathUtils.clamp(speed, -maxReverse, maxForward);
    if (Math.abs(speed) < 0.035 && input.throttle === 0) speed = 0;

    const speedRatio = THREE.MathUtils.clamp(Math.abs(speed) / maxForward, 0, 1);
    const driftActive = input.handbrake && Math.abs(speed) > 8 && Math.abs(input.steer) > 0.05;
    // Large steering angle at parking/city speeds, progressively smaller at
    // motorway speed. During a handbrake turn the rear steps out more readily.
    const maxSteerAngle = THREE.MathUtils.lerp(0.46, 0.12, speedRatio);
    const steeringAuthority = 1 - impactRatio * 0.48;
    const steeringResponse = THREE.MathUtils.lerp(9.5, 3.8, impactRatio);
    steeringAngle = THREE.MathUtils.damp(steeringAngle, -input.steer * maxSteerAngle * steeringAuthority, steeringResponse, dt);
    const wheelbase = 2.9;
    const yawRate = (speed / wheelbase) * Math.tan(steeringAngle) * (driftActive ? 0.34 : 0.25);
    car.rotation.y += yawRate * dt;

    // Rear grip drops while the handbrake is held. The lateral velocity is
    // built smoothly from steering and speed, then settles when the handbrake
    // is released so the car can transition back to normal grip.
    if (driftActive) {
      const slipAmount = Math.min(8.5, Math.abs(speed) * 0.34) * Math.min(1, Math.abs(input.steer) * 1.15);
      const slipTarget = Math.sign(steeringAngle || -input.steer) * slipAmount;
      playerLateralVelocity = THREE.MathUtils.damp(playerLateralVelocity, slipTarget, 2.25, dt);
    } else {
      playerLateralVelocity = THREE.MathUtils.damp(playerLateralVelocity, 0, input.handbrake ? 1.55 : 2.0, dt);
    }

    // Accumulate metres travelled, then derive each tyre's angular rotation
    // from its own measured radius. This prevents the sideways-skating look.
    playerWheelTravel += speed * dt;
    playerWheelSteerQuaternion.setFromAxisAngle(vehicleWheelSteerAxis, steeringAngle);
    for (const wheel of playerWheelData) {
      playerWheelSpinQuaternion.setFromAxisAngle(vehicleWheelSpinAxis, -playerWheelTravel / wheel.radius);
      // Apply tyre spin and front steering in the vehicle parent's frame
      // BEFORE the authored wheel pivot. Some GLBs rotate right-side pivots
      // 180 degrees around Y to face the rim outward; post-multiplying an
      // X-axis spin would reverse the right wheels' rolling direction.
      wheel.object.quaternion.copy(playerWheelSpinQuaternion).multiply(wheel.baseQuaternion);
      if (wheel.front) wheel.object.quaternion.premultiply(playerWheelSteerQuaternion);
    }

    const previousPosition = car.position.clone();
    const forwardDir = new THREE.Vector3(0, 0, -1).applyQuaternion(car.quaternion);
    car.position.addScaledVector(forwardDir, speed * dt);
    const lateralDir = new THREE.Vector3(1, 0, 0).applyQuaternion(car.quaternion);
    car.position.addScaledVector(lateralDir, playerLateralVelocity * dt);
    // Basic solid-building collision so the vehicle cannot drive through city blocks.
    let hitBuilding = false;
    for (const b of buildingBounds) {
      const collisionMargin = 1.35;
      if (car.position.x > b.minX - collisionMargin && car.position.x < b.maxX + collisionMargin &&
          car.position.z > b.minZ - collisionMargin && car.position.z < b.maxZ + collisionMargin) {
        hitBuilding = true;
        break;
      }
    }
    let hitBarrier = false;
    if (!hitBuilding) {
      for (const barrier of roadBarrierColliders) {
        if (car.position.x < barrier.minX || car.position.x > barrier.maxX ||
            car.position.z < barrier.minZ || car.position.z > barrier.maxZ) continue;
        const vx = barrier.bx - barrier.ax, vz = barrier.bz - barrier.az;
        const lengthSq = vx * vx + vz * vz;
        const t = lengthSq > 1e-8
          ? THREE.MathUtils.clamp(((car.position.x - barrier.ax) * vx + (car.position.z - barrier.az) * vz) / lengthSq, 0, 1)
          : 0;
        const dx = car.position.x - (barrier.ax + vx * t);
        const dz = car.position.z - (barrier.az + vz * t);
        if (dx * dx + dz * dz < barrier.radius * barrier.radius) { hitBarrier = true; break; }
      }
    }
    if (hitBuilding || hitBarrier) {
      const impactSpeed = Math.abs(speed);
      if (impactSpeed > 2.8) {
        const impactScale = hitBuilding ? 1.12 : 0.94;
        const damage = THREE.MathUtils.clamp(2.5 + (impactSpeed - 2.8) * 0.62 * impactScale, 2, 28);
        applyPlayerDamage(damage, hitBuilding ? 'برخورد با ساختمان' : 'برخورد با گاردریل');
      }
      car.position.copy(previousPosition);
      speed *= hitBarrier ? -0.12 : -0.16;
    }
    // Keep the playable district bounded without a hard world edge in view.
    car.position.x = THREE.MathUtils.clamp(car.position.x, -790, 790);
    car.position.z = THREE.MathUtils.clamp(car.position.z, -790, 790);

    const bodyRoll = -steeringAngle * Math.min(Math.abs(speed) / 42, 1) * 0.10
      + THREE.MathUtils.clamp(playerLateralVelocity * 0.018, -0.13, 0.13)
      + (driftActive ? Math.sign(playerLateralVelocity) * 0.025 : 0);
    car.rotation.z = THREE.MathUtils.damp(car.rotation.z, bodyRoll, playerHandlingDisruption > 0 ? 2.8 : 5, dt);
    car.position.y = Math.sin(performance.now() * 0.004) * Math.min(Math.abs(speed) / 42, 1) * 0.014;
    gameAudio?.updateDriving(Math.abs(speed) / maxForward, input.throttle, driftActive, Math.abs(speed) * 3.6);
    $('speed-value').textContent = String(Math.round(Math.abs(speed) * 3.6)).padStart(3, '0');
  }

  function headingForAxis(axis, direction) {
    if (axis === 'x') return direction > 0 ? -Math.PI / 2 : Math.PI / 2;
    return direction > 0 ? Math.PI : 0;
  }

  function rotateNpcWheels(npc, dt, signedSpeed) {
    if (!npc?.wheels?.length) return;
    npc.wheelTravel = (npc.wheelTravel || 0) + signedSpeed * dt;
    for (const wheel of npc.wheels) {
      npcWheelSpinQuaternion.setFromAxisAngle(vehicleWheelSpinAxis, -npc.wheelTravel / wheel.radius);
      // Spin in the vehicle's parent frame so mirrored right-side pivots do
      // not roll in the opposite direction to the left-side wheels.
      wheel.object.quaternion.copy(npcWheelSpinQuaternion).multiply(wheel.baseQuaternion);
    }
  }

  function updateLaneTraffic(npc, dt) {
    npc.progress += npc.direction * npc.speed * dt;
    if (npc.progress > 658) npc.progress = -658;
    if (npc.progress < -658) npc.progress = 658;

    npc.laneChangeTimer -= dt;
    if (npc.laneChangeTimer <= 0) {
      const sign = Math.sign(npc.baseLane || 1);
      const targetIsInnerLane = Math.abs(npc.targetLane) < 7;
      npc.targetLane = sign * (targetIsInnerLane ? 9.8 : 5.8);
      npc.laneChangeTimer = 6 + Math.random() * 7;
    }
    npc.lane = THREE.MathUtils.damp(npc.lane, npc.targetLane, 0.7, dt);

    if (npc.axis === 'x') npc.group.position.set(npc.progress, 0.025, npc.road + npc.lane);
    else npc.group.position.set(npc.road + npc.lane, 0.025, npc.progress);

    npc.group.rotation.y = headingForAxis(npc.axis, npc.direction);
    rotateNpcWheels(npc, dt, npc.direction * npc.speed);
  }

  function deployPoliceUnitsForWantedLevel() {
    const activeCount = Math.min(policeUnits.length, Math.max(1, wantedStars));
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(car.quaternion);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(car.quaternion);
    policeUnits.forEach((unit, index) => {
      const shouldPursue = chaseActive && wantedStars > 0 && index < activeCount;
      if (shouldPursue && !unit.inPursuit) {
        const row = Math.floor(index / 2);
        const side = index % 2 === 0 ? -1 : 1;
        unit.group.position.copy(car.position)
          .addScaledVector(forward, -(82 + row * 34))
          .addScaledVector(right, side * (7 + row * 2.5));
        unit.group.position.y = 0.025;
        unit.group.rotation.y = car.rotation.y;
        unit.searchAngle = Math.random() * Math.PI * 2;
      }
      unit.inPursuit = shouldPursue;
      if (unit.beaconRed) unit.beaconRed.visible = shouldPursue;
      if (unit.beaconBlue) unit.beaconBlue.visible = shouldPursue;
    });
  }

  function beginPoliceChase(source = 'manual') {
    if (!policeUnits.length) {
      toast('خودروهای پلیس بارگذاری نشدند؛ مدل پلیس را بررسی کن.');
      return;
    }
    if (chaseActive) return;
    gameAudio?.setPoliceActive(true);
    if (wantedStars === 0) wantedStars = 1;
    else if (source === 'redetected') wantedStars = Math.min(5, wantedStars + 1);
    chaseActive = true;
    wantedEscalationTimer = 0;
    policeLostSightTimer = 0;
    policeSearchTimer = 0;
    wantedDecayTimer = 0;
    policeLastKnownPosition.copy(car.position);
    policeLastKnownYaw = car.rotation.y;
    deployPoliceUnitsForWantedLevel();
    updateChaseHud();
    const message = source === 'speed'
      ? `سرعت غیرمجاز! سطح تعقیب ${wantedStars} از ۵ شد.`
      : source === 'redetected'
        ? `پلیس دوباره پیدایت کرد! ${wantedStars} ستاره تحت تعقیب.`
        : 'پلیس تو را دیده است؛ از دیدش خارج شو تا بتوانی فرار کنی.';
    toast(message);
  }

  function endPoliceChase(reason = 'escaped') {
    if (!chaseActive) return;
    chaseActive = false;
    gameAudio?.setPoliceActive(false);
    wantedEscalationTimer = 0;
    policeLostSightTimer = 0;
    policeUnits.forEach((unit) => {
      unit.inPursuit = false;
      if (unit.beaconRed) unit.beaconRed.visible = false;
      if (unit.beaconBlue) unit.beaconBlue.visible = false;
    });
    if (reason === 'reset') {
      wantedStars = 0;
      policeSearchTimer = 0;
      wantedDecayTimer = 0;
      highSpeedTimer = 0;
    } else {
      // Escaping ends active pursuit, not the wanted level. Police keep searching
      // and the stars cool down gradually only after the search window expires.
      policeSearchTimer = 22 + wantedStars * 2.5;
      wantedDecayTimer = 0;
    }
    updateChaseHud();
    toast(reason === 'reset'
      ? 'تعقیب و وضعیت تحت تعقیب پاک شد.'
      : `از تعقیب فرار کردی؛ ${wantedStars} ستاره هنوز فعال است. مراقب باش دوباره پیدایت نکنند.`);
  }

  function getNearestPoliceDistance() {
    let nearest = Infinity;
    for (const unit of policeUnits) {
      if (!unit?.group?.visible) continue;
      nearest = Math.min(nearest, unit.group.position.distanceTo(car.position));
    }
    return nearest;
  }

  function updatePolicePursuit(unit, index, dt, now) {
    if (!unit.inPursuit) return;
    const playerForward = new THREE.Vector3(0, 0, -1).applyQuaternion(car.quaternion);
    const playerRight = new THREE.Vector3(1, 0, 0).applyQuaternion(car.quaternion);
    const distanceToPlayer = unit.group.position.distanceTo(car.position);
    const hasVisual = distanceToPlayer <= 112 + wantedStars * 5;

    if (hasVisual) {
      policeLastKnownPosition.copy(car.position);
      policeLastKnownYaw = car.rotation.y;
    }

    let target;
    if (hasVisual) {
      target = car.position.clone()
        .addScaledVector(playerForward, -4.7 - (index % 2) * 0.65)
        .addScaledVector(playerRight, index % 2 === 0 ? -0.78 : 0.78);
    } else {
      // Search the last known location instead of teleporting behind the player.
      const lastForward = new THREE.Vector3(0, 0, -1).applyAxisAngle(new THREE.Vector3(0, 1, 0), policeLastKnownYaw);
      unit.searchAngle += dt * (0.32 + wantedStars * 0.055);
      const searchRadius = 5.5 + (index % 3) * 2.1;
      target = policeLastKnownPosition.clone()
        .addScaledVector(lastForward, -Math.cos(unit.searchAngle) * searchRadius)
        .addScaledVector(new THREE.Vector3(1, 0, 0), Math.sin(unit.searchAngle) * searchRadius);
    }

    const delta = target.clone().sub(unit.group.position);
    delta.y = 0;
    const distance = delta.length();
    if (distance > 0.4) {
      delta.normalize();
      const desiredYaw = Math.atan2(-delta.x, -delta.z);
      let angle = desiredYaw - unit.group.rotation.y;
      angle = Math.atan2(Math.sin(angle), Math.cos(angle));
      const steeringAggression = 2.45 + wantedStars * 0.24;
      unit.group.rotation.y += angle * Math.min(1, dt * steeringAggression);
    }

    // Police get faster and more decisive at each star, but even five stars
    // remain escapable on a clean straight with the player's higher top speed.
    const baseByStar = [0, 30, 33, 37, 41, 45];
    const baseSpeed = baseByStar[wantedStars] || 30;
    const chaseSpeed = THREE.MathUtils.clamp(
      baseSpeed + Math.abs(speed) * 0.105 + Math.min(distanceToPlayer, 180) * 0.025,
      baseSpeed,
      baseSpeed + 12
    );
    unit.chaseSpeed = chaseSpeed;
    const direction = new THREE.Vector3(0, 0, -1).applyAxisAngle(new THREE.Vector3(0, 1, 0), unit.group.rotation.y);
    unit.group.position.addScaledVector(direction, chaseSpeed * dt);
    unit.group.position.y = 0.025;
    rotateNpcWheels(unit, dt, chaseSpeed);

    const flashRate = Math.max(115, 205 - wantedStars * 15);
    const flash = Math.floor(now / flashRate) % 2 === 0;
    if (unit.beaconRed) unit.beaconRed.material.color.setHex(flash ? 0xff2436 : 0x5b111a);
    if (unit.beaconBlue) unit.beaconBlue.material.color.setHex(flash ? 0x1d4c9d : 0x247cff);
    if (distanceToPlayer < 18 && now - lastPoliceToast > 6000) {
      toast(wantedStars >= 4 ? 'چند واحد پلیس نزدیک شده‌اند؛ مسیرت را عوض کن!' : 'پلیس نزدیک است؛ با سرعت و پیچیدن از دیدش خارج شو.');
      lastPoliceToast = now;
    }
  }

  function applyPoliceRamResponse(relativeSpeed, dx, dz, index = 0) {
    const playerRight = new THREE.Vector3(1, 0, 0).applyQuaternion(car.quaternion);
    const contactNormal = new THREE.Vector3(dx, 0, dz).normalize();
    const lateralContact = contactNormal.dot(playerRight);
    const ramSide = Math.abs(lateralContact) > 0.16 ? Math.sign(lateralContact) : (index % 2 === 0 ? 1 : -1);
    const heatRatio = THREE.MathUtils.clamp((wantedStars - 1) / 4, 0, 1);
    const ramScale = 1 + heatRatio * 0.42;
    playerLateralVelocity = THREE.MathUtils.clamp(
      playerLateralVelocity + ramSide * THREE.MathUtils.clamp(relativeSpeed * 0.13 * ramScale, 2.4, 7.6), -9.0, 9.0
    );
    playerHandlingDisruption = Math.max(playerHandlingDisruption, 1.65 + heatRatio * 0.55);
    steeringAngle += ramSide * (0.12 + heatRatio * 0.035);
    car.rotation.y += ramSide * THREE.MathUtils.clamp(relativeSpeed * (0.0018 + heatRatio * 0.00055), 0.025, 0.09);
    const retainedSpeed = THREE.MathUtils.lerp(0.62, 0.46, heatRatio);
    speed = Math.sign(speed || 1) * Math.max(3.2, Math.abs(speed) * retainedSpeed);
    car.position.addScaledVector(contactNormal, 0.38);
  }

  function updateNpcTraffic(dt, now) {
    for (const npc of trafficNpcs) {
      if (npc.freewayPath) updateFreewayNpc(npc, dt);
      else updateLaneTraffic(npc, dt);
    }

    if (raceRival) {
      const target = rivalRoute[raceRival.waypointIndex];
      const delta = target.clone().sub(raceRival.group.position);
      delta.y = 0;
      if (delta.length() < 15) {
        raceRival.waypointIndex = (raceRival.waypointIndex + 1) % rivalRoute.length;
      } else {
        delta.normalize();
        const desiredYaw = Math.atan2(-delta.x, -delta.z);
        let angle = desiredYaw - raceRival.group.rotation.y;
        angle = Math.atan2(Math.sin(angle), Math.cos(angle));
        raceRival.group.rotation.y += angle * Math.min(1, dt * 2.5);
        const direction = new THREE.Vector3(0, 0, -1).applyAxisAngle(new THREE.Vector3(0, 1, 0), raceRival.group.rotation.y);
        raceRival.group.position.addScaledVector(direction, raceRival.speed * dt);
        raceRival.group.position.y = 0.025;
        rotateNpcWheels(raceRival, dt, raceRival.speed);
      }
    }

    if (chaseActive) {
      policeUnits.forEach((unit, index) => {
        if (unit.inPursuit) updatePolicePursuit(unit, index, dt, now);
        else updateLaneTraffic(unit, dt);
      });

      const nearestPursuer = policeUnits
        .filter((unit) => unit.inPursuit)
        .reduce((nearest, unit) => Math.min(nearest, unit.group.position.distanceTo(car.position)), Infinity);
      if (nearestPursuer <= 112 + wantedStars * 5) {
        policeLostSightTimer = 0;
        policeLastKnownPosition.copy(car.position);
        policeLastKnownYaw = car.rotation.y;
      } else {
        policeLostSightTimer += dt;
      }

      wantedEscalationTimer += dt;
      if (wantedEscalationTimer >= 18 && wantedStars < 5) {
        wantedEscalationTimer = 0;
        wantedStars = Math.min(5, wantedStars + 1);
        deployPoliceUnitsForWantedLevel();
        updateChaseHud();
        toast(`سطح تعقیب افزایش یافت: ${wantedStars} از ۵ ستاره؛ واحدهای بیشتری وارد شدند.`);
      }

      // Escape is based on creating and keeping distance. Stars are retained
      // during the search phase instead of disappearing with the active chase.
      if (policeLostSightTimer > 8.0) endPoliceChase('escaped');
    } else {
      policeUnits.forEach((unit) => updateLaneTraffic(unit, dt));
      const nearestPolice = getNearestPoliceDistance();

      if (wantedStars > 0) {
        if (policeSearchTimer > 0) {
          policeSearchTimer = Math.max(0, policeSearchTimer - dt);
          const playerIsNoticeable = Math.abs(speed) > 20 || nearestPolice < 76;
          if (nearestPolice < 105 && playerIsNoticeable) {
            highSpeedTimer = 0;
            beginPoliceChase('redetected');
          }
        } else {
          wantedDecayTimer += dt;
          if (wantedDecayTimer >= 18) {
            wantedDecayTimer = 0;
            wantedStars = Math.max(0, wantedStars - 1);
            updateChaseHud();
            toast(wantedStars > 0 ? `فشار پلیس کمتر شد؛ ${wantedStars} ستاره باقی مانده.` : 'تعقیب کاملاً تمام شد؛ دیگر تحت تعقیب نیستی.');
          }
        }
      }

      // Speeding only draws police after sustained high speed. At an existing
      // wanted level, getting spotted again raises the stars rather than erasing them.
      if (Math.abs(speed) > 34) highSpeedTimer += dt;
      else highSpeedTimer = Math.max(0, highSpeedTimer - dt * 1.8);
      if (highSpeedTimer > 3.2) {
        highSpeedTimer = 0;
        if (wantedStars === 0) beginPoliceChase('speed');
        else if (nearestPolice < 190) beginPoliceChase('redetected');
      }
    }

    // Player damage on real vehicle contact. A short per-NPC cooldown prevents
    // sustained overlap from draining the HP bar every frame.
    const playerForward = new THREE.Vector3(0, 0, -1).applyQuaternion(car.quaternion);
    const playerVelocity = playerForward.multiplyScalar(speed);
    for (const npc of playerCollisionTargets) {
      npc.impactCooldown = Math.max(0, npc.impactCooldown - dt);
      const dx = car.position.x - npc.group.position.x;
      const dz = car.position.z - npc.group.position.z;
      if (dx * dx + dz * dz >= 12.5 || npc.impactCooldown > 0 || playerDisabled) continue;
      const npcForward = new THREE.Vector3(0, 0, -1).applyQuaternion(npc.group.quaternion);
      const npcSpeed = npc.modelKey === 'police' && chaseActive && npc.inPursuit
        ? (npc.chaseSpeed || THREE.MathUtils.clamp(28 + wantedStars * 4, 32, 54))
        : Math.max(0, npc.speed || 0);
      const relativeSpeed = playerVelocity.distanceTo(npcForward.multiplyScalar(npcSpeed));
      if (relativeSpeed <= 4) continue;
      const heatDamageBonus = npc.modelKey === 'police' && chaseActive && npc.inPursuit ? Math.max(0, wantedStars - 1) * 1.35 : 0;
      const damage = THREE.MathUtils.clamp(2.5 + (relativeSpeed - 4) * 0.58 + heatDamageBonus, 3, 32);
      const isPoliceContact = npc.modelKey === 'police';
      const dealt = applyPlayerDamage(damage, isPoliceContact ? 'برخورد با پلیس' : npc.role === 'rival' ? 'برخورد با خودروی رقیب' : 'برخورد با ترافیک');
      if (isPoliceContact && chaseActive && dealt > 0 && !playerDisabled) {
        applyPoliceRamResponse(relativeSpeed, dx, dz, Math.max(0, policeUnits.indexOf(npc)));
      } else if (Math.abs(speed) > 0.1 && dealt > 0) {
        speed *= 0.82;
      }
      npc.impactCooldown = 1.15;
    }
  }

  // Police bumper impacts are deliberately handled separately from normal
  // NPC movement. Traffic collision rules from the 1.2.2 base stay intact.
  function updatePoliceRamContacts(dt) {
    if (!chaseActive || playerDisabled || !policeUnits.length) return;
    const playerForward = new THREE.Vector3(0, 0, -1).applyQuaternion(car.quaternion);
    const playerRight = new THREE.Vector3(1, 0, 0).applyQuaternion(car.quaternion);
    const playerVelocity = playerForward.clone().multiplyScalar(speed);

    policeUnits.forEach((unit, index) => {
      if (!unit?.group || !unit.inPursuit || unit.impactCooldown > 0) return;
      const dx = car.position.x - unit.group.position.x;
      const dz = car.position.z - unit.group.position.z;
      if (dx * dx + dz * dz >= 26.01) return;

      const policeForward = new THREE.Vector3(0, 0, -1).applyQuaternion(unit.group.quaternion);
      const policeSpeed = unit.chaseSpeed || THREE.MathUtils.clamp(30 + wantedStars * 3.2 + Math.abs(speed) * 0.18, 34, 58);
      const relativeSpeed = playerVelocity.distanceTo(policeForward.multiplyScalar(policeSpeed));
      if (relativeSpeed <= 2.5) return;

      const damage = THREE.MathUtils.clamp(9 + (relativeSpeed - 2.5) * 0.52 + Math.max(0, wantedStars - 1) * 1.8, 10, 38);
      const dealt = applyPlayerDamage(damage, 'برخورد با پلیس');
      if (dealt > 0 && !playerDisabled) applyPoliceRamResponse(relativeSpeed, dx, dz, index);
      unit.impactCooldown = 0.92;
    });
  }

  function updateCamera(dt) {
    const yaw = car.rotation.y;
    let localCamera;
    let localLook;
    if (cameraMode === 0) {
      // First-person driver view, positioned behind the windshield.
      // Hood view: outside the body so it never starts inside the opaque GLB mesh.
      localCamera = new THREE.Vector3(0, 2.05, -1.72);
      localLook = new THREE.Vector3(0, 1.55, -25);
    } else if (cameraMode === 1) {
      localCamera = new THREE.Vector3(0, 5.1, 12.2);
      localLook = new THREE.Vector3(0, 1.05, -1.9);
    } else {
      localCamera = new THREE.Vector3(0, 11.2, 23.2);
      localLook = new THREE.Vector3(0, 1.2, -2.0);
    }
    localCamera.applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    localLook.applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const targetPos = car.position.clone().add(localCamera);
    const look = car.position.clone().add(localLook);

    const motion = THREE.MathUtils.clamp(Math.abs(speed) / 42, 0, 1);
    const shake = motion * (cameraMode === 0 ? 0.025 : 0.018);
    targetPos.x += Math.sin(performance.now() * 0.01) * shake;
    targetPos.y += Math.cos(performance.now() * 0.013) * shake * 0.55;
    look.x += Math.sin(performance.now() * 0.009) * shake * 0.38;
    look.y += Math.cos(performance.now() * 0.011) * shake * 0.18;

    camera.position.lerp(targetPos, 1 - Math.exp(-7.5 * dt));
    camera.lookAt(look);
  }

    function drawMinimap() {
    const ctx = mapCtx;
    if (!ctx || !mapCanvas) return;
    const w = mapCanvas.width, h = mapCanvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#101a25'; ctx.fillRect(0, 0, w, h);
    const range = 850;
    const px = (x) => w / 2 + x / range * w;
    const py = (z) => h / 2 + z / range * h;
    ctx.strokeStyle = '#505b63'; ctx.lineWidth = 5;
    for (const p of roadPositions) {
      ctx.beginPath(); ctx.moveTo(px(p), 0); ctx.lineTo(px(p), h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, py(p)); ctx.lineTo(w, py(p)); ctx.stroke();
    }
    // Perimeter expressway loop and access ramps on the minimap.
    ctx.strokeStyle = '#d1a85d'; ctx.lineWidth = 3.5; ctx.beginPath();
    freewayCenterline.forEach((point, index) => {
      const x = px(point.x), y = py(point.z);
      if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.closePath(); ctx.stroke();
    ctx.strokeStyle = 'rgba(209,168,93,.7)'; ctx.lineWidth = 1.8;
    for (const ramp of freewayRamps) {
      ctx.beginPath(); ramp.forEach((point, index) => {
        const x = px(point.x), y = py(point.z);
        if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(221,231,236,.18)'; ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(222,207,166,.72)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(px(120), py(120), 72 / range * w, 0, Math.PI * 2); ctx.stroke();
    for (const p of roadPositions) {
      ctx.beginPath(); ctx.moveTo(px(p), 0); ctx.lineTo(px(p), h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, py(p)); ctx.lineTo(w, py(p)); ctx.stroke();
    }
    ctx.save();
    ctx.translate(px(car.position.x), py(car.position.z));
    ctx.rotate(-car.rotation.y);
    ctx.fillStyle = '#f0d19b';
    ctx.shadowColor = '#f0d19b'; ctx.shadowBlur = 10;
    ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(6, 7); ctx.lineTo(0, 4); ctx.lineTo(-6, 7); ctx.closePath(); ctx.fill();
    ctx.restore();
    const drawNpcDot = (npc, color, radius = 2.7) => {
      if (!npc?.group) return;
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(px(npc.group.position.x), py(npc.group.position.z), radius, 0, Math.PI * 2); ctx.fill();
    };
    trafficNpcs.forEach((npc) => drawNpcDot(npc, '#b8c5d2', 2.2));
    repairStations.forEach((station) => {
      const sx = px(station.x), sy = py(station.z);
      ctx.fillStyle = '#55d6a0'; ctx.strokeStyle = '#0c392e'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(sx, sy, 5.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#08231c'; ctx.font = 'bold 8px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('R', sx, sy + 0.3);
    });
    policeUnits.forEach((npc) => drawNpcDot(npc, chaseActive ? '#ff4b57' : '#6da4d8', 3.1));
    if (raceRival) drawNpcDot(raceRival, '#f4b65d', 3.4);
    ctx.strokeStyle = 'rgba(255,255,255,.25)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(w/2,h/2,w/2-2,0,Math.PI*2); ctx.stroke();
  }

  function resize() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, width < 800 ? 1.25 : 1.75));
    renderer.setSize(width, height);
  }
  window.addEventListener('resize', resize);

  // First render and loading screen handoff.
  setLoadingCopy('در حال آماده‌سازی شهر و کنترل‌ها...');
  updatePlayerShadowFocus();
  updateShowroomCamera(1);
  renderer.render(scene, camera);
  $('loading').classList.add('done');

  function animate() {
    if (renderLoopStopped) return;
    requestAnimationFrame(animate);
    try {
    const dt = Math.min(clock.getDelta(), 0.04);
    const now = performance.now();
    const motion = THREE.MathUtils.clamp(Math.abs(speed) / 42, 0, 1);

    // Low-cost atmosphere animation for the visible upgrade phases.
    cloudGroup.children.forEach((sprite, index) => {
      const data = cloudData[index];
      sprite.position.x += data.vx * dt * 2.2;
      if (sprite.position.x > 860) sprite.position.x = -860;
      sprite.position.y = data.baseY + Math.sin(now * 0.0003 + data.phase) * 10 + data.drift * Math.sin(now * 0.0005 + index);
      sprite.material.opacity = 0.14 + 0.16 * (0.5 + 0.5 * Math.sin(now * 0.00025 + data.phase));
    });
    dustOffsets.forEach((d, i) => {
      const ix = i * 3;
      dustPositions[ix] += Math.sin(now * 0.0002 + d.seed) * d.speed * dt * 4;
      dustPositions[ix + 1] += Math.cos(now * 0.00031 + d.seed) * d.lift * dt * 0.8;
      dustPositions[ix + 2] += Math.cos(now * 0.00019 + d.seed) * d.speed * dt * 3;
      if (dustPositions[ix] > 660) dustPositions[ix] = -660;
      if (dustPositions[ix] < -660) dustPositions[ix] = 660;
      if (dustPositions[ix + 2] > 660) dustPositions[ix + 2] = -660;
      if (dustPositions[ix + 2] < -660) dustPositions[ix + 2] = 660;
      if (dustPositions[ix + 1] > 14) dustPositions[ix + 1] = 2.2;
      if (dustPositions[ix + 1] < 2) dustPositions[ix + 1] = 13;
    });
    dustGeo.attributes.position.needsUpdate = true;

    visualExposure = THREE.MathUtils.damp(visualExposure, 1.08 + motion * 0.08, 2.0, dt);
    renderer.toneMappingExposure = visualExposure;

    if ($('start-screen').classList.contains('visible')) {
      car.rotation.y += dt * 0.24;
      updateShowroomCamera(dt);
    } else if (!paused) {
      updateCar(dt);
      updateRepairStationPrompt();
      if (!paused && !playerDisabled) {
        updateNpcTraffic(dt, now);
        updatePoliceRamContacts(dt);
        updateCamera(dt);
        updatePlayerShadowFocus();
      }
      if (now - lastMapPaint > 140 && !playerDisabled) {
        drawMinimap();
        lastMapPaint = now;
      }
    }
    sunHalo.material.opacity = 0.52 + motion * 0.08;
    renderer.render(scene, camera);
    } catch (runtimeError) {
      renderLoopStopped = true;
      console.error('CITY DRIVE render loop failed:', runtimeError);
      window.CITY_DRIVE_SHOW_ERROR?.(`خطای زمان اجرای بازی سه‌بعدی: ${runtimeError?.message || runtimeError}`);
    }
  }
  animate();
}

boot().catch((error) => {
  console.error('CITY DRIVE 3D boot failed:', error);
  window.CITY_DRIVE_SHOW_ERROR?.(error?.message || String(error));
});
