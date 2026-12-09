const $ = (id) => document.getElementById(id);

const THREE_CDNS = [
  'https://cdn.jsdelivr.net/npm/three@0.152.2/build/three.module.js',
  'https://unpkg.com/three@0.152.2/build/three.module.js',
  'https://esm.sh/three@0.152.2'
];

async function loadEmbeddedGLB(THREE, url) {
  // First try the official Three.js GLTFLoader, which preserves the complete
  // glTF scene/material pipeline. If that optional module cannot be fetched,
  // fall back to the local embedded-GLB reader below.
  try {
    const { GLTFLoader } = await import('https://cdn.jsdelivr.net/npm/three@0.152.2/examples/jsm/loaders/GLTFLoader.js');
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(url);
    if (gltf?.scene) {
      console.info('CITY DRIVE: GT loaded with official Three.js GLTFLoader.');
      return gltf;
    }
  } catch (loaderError) {
    console.warn('Official GLTFLoader unavailable; using local GLB reader:', loaderError);
  }

  // Robust GLB 2.0 fallback for the uploaded GT vehicle. Geometry is mandatory;
  // embedded maps are optional so a failed texture decode never locks the car.
  const candidateUrls = [url];
  try {
    const base = new URL(url, document.baseURI);
    candidateUrls.push(new URL('./gt-race-car.glb', base).href);
    candidateUrls.push(new URL('./assets/gt-race-car.glb', document.baseURI).href);
  } catch (_) {}
  const uniqueUrls = [...new Set(candidateUrls)];
  let response = null;
  let fetchError = null;
  let loadedUrl = url;
  for (const candidate of uniqueUrls) {
    try {
      const attempt = await fetch(candidate, { cache: 'no-store' });
      if (!attempt.ok) throw new Error(`HTTP ${attempt.status} برای ${candidate}`);
      response = attempt;
      loadedUrl = candidate;
      break;
    } catch (error) {
      fetchError = error;
      console.warn('GT model path unavailable:', candidate, error);
    }
  }
  if (!response) throw new Error(`فایل مدل GT پیدا نشد. مسیر مورد انتظار assets/gt-race-car.glb است. ${fetchError?.message || ''}`);

  const buffer = await response.arrayBuffer();
  const view = new DataView(buffer);
  if (buffer.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) throw new Error('فایل GT ساختار GLB معتبر ندارد.');
  if (view.getUint32(4, true) !== 2) throw new Error('فقط GLB نسخه 2 پشتیبانی می‌شود.');
  const declaredLength = view.getUint32(8, true);
  if (declaredLength > buffer.byteLength) throw new Error('فایل GLB ناقص دانلود شده است.');

  let offset = 12;
  let documentData = null;
  let binaryChunk = null;
  while (offset + 8 <= buffer.byteLength) {
    const chunkLength = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    offset += 8;
    if (offset + chunkLength > buffer.byteLength) throw new Error('یکی از بخش‌های GLB ناقص است.');
    const chunk = buffer.slice(offset, offset + chunkLength);
    if (chunkType === 0x4e4f534a) {
      documentData = JSON.parse(new TextDecoder().decode(chunk).replace(/\u0000+\s*$/g, '').trim());
    } else if (chunkType === 0x004e4942) {
      binaryChunk = chunk;
    }
    offset += chunkLength;
  }
  if (!documentData || !binaryChunk) throw new Error('هندسه‌ی اصلی داخل فایل GLB پیدا نشد.');
  if (!Array.isArray(documentData.meshes) || !documentData.meshes.length) throw new Error('فایل GLB هیچ Mesh قابل نمایشی ندارد.');

  const componentTypes = {
    5120: Int8Array, 5121: Uint8Array, 5122: Int16Array,
    5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array
  };
  const typeSizes = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
  function readAccessor(index) {
    const accessor = documentData.accessors?.[index];
    if (!accessor || accessor.bufferView === undefined) throw new Error(`Accessor شماره ${index} معتبر نیست.`);
    const bufferViewDef = documentData.bufferViews?.[accessor.bufferView];
    const TypedArray = componentTypes[accessor.componentType];
    const itemSize = typeSizes[accessor.type];
    if (!bufferViewDef || !TypedArray || !itemSize) throw new Error(`ساختار داده‌ی مدل برای accessor ${index} پشتیبانی نمی‌شود.`);
    const baseOffset = (bufferViewDef.byteOffset || 0) + (accessor.byteOffset || 0);
    const stride = bufferViewDef.byteStride || TypedArray.BYTES_PER_ELEMENT * itemSize;
    const lastByte = baseOffset + Math.max(0, accessor.count - 1) * stride + TypedArray.BYTES_PER_ELEMENT * itemSize;
    if (baseOffset < 0 || lastByte > binaryChunk.byteLength) throw new Error(`داده‌ی هندسی accessor ${index} بیرون از محدوده‌ی فایل است.`);
    let result;
    if (stride === TypedArray.BYTES_PER_ELEMENT * itemSize) {
      result = new TypedArray(binaryChunk, baseOffset, accessor.count * itemSize).slice();
    } else {
      result = new TypedArray(accessor.count * itemSize);
      const source = new DataView(binaryChunk);
      const readMethod = {
        5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16',
        5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32'
      }[accessor.componentType];
      for (let i = 0; i < accessor.count; i++) {
        for (let c = 0; c < itemSize; c++) {
          result[i * itemSize + c] = source[readMethod](baseOffset + i * stride + c * TypedArray.BYTES_PER_ELEMENT, true);
        }
      }
    }
    return result;
  }

  // Cache embedded texture promises. A texture decode error is non-fatal.
  const texturePromises = new Map();
  async function loadEmbeddedTexture(imageIndex, colorSpace) {
    if (imageIndex === undefined || imageIndex === null) return null;
    const imageDef = documentData.images?.[imageIndex];
    if (!imageDef?.bufferView) return null;
    const key = `${imageIndex}:${colorSpace || 'linear'}`;
    if (texturePromises.has(key)) return texturePromises.get(key);
    const promise = (async () => {
      let objectUrl = null;
      try {
        const imageView = documentData.bufferViews?.[imageDef.bufferView];
        if (!imageView) throw new Error(`بافت ${imageIndex} داده ندارد.`);
        const start = imageView.byteOffset || 0;
        const end = start + imageView.byteLength;
        if (start < 0 || end > binaryChunk.byteLength) throw new Error(`بافت ${imageIndex} ناقص است.`);
        const imageBytes = binaryChunk.slice(start, end);
        const imageBlob = new Blob([imageBytes], { type: imageDef.mimeType || 'image/jpeg' });
        objectUrl = URL.createObjectURL(imageBlob);
        const texture = await new Promise((resolve, reject) => {
          const loader = new THREE.TextureLoader();
          loader.load(objectUrl, resolve, undefined, reject);
        });
        texture.flipY = false;
        texture.colorSpace = colorSpace || THREE.NoColorSpace;
        texture.anisotropy = 8;
        texture.needsUpdate = true;
        return texture;
      } catch (error) {
        console.warn(`GT texture ${imageIndex} could not be decoded; original geometry will still be used.`, error);
        return null;
      } finally {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      }
    })();
    texturePromises.set(key, promise);
    return promise;
  }

  const root = new THREE.Group();
  root.name = 'Uploaded GT Race Car';
  let primitiveCount = 0;
  for (const meshDef of documentData.meshes) {
    for (const primitive of (meshDef.primitives || [])) {
      if (primitive.mode !== undefined && primitive.mode !== 4) {
        console.warn('GT primitive is not TRIANGLES and was skipped:', primitive.mode);
        continue;
      }
      if (primitive.attributes?.POSITION === undefined) continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(readAccessor(primitive.attributes.POSITION), 3));
      if (primitive.attributes.NORMAL !== undefined) geometry.setAttribute('normal', new THREE.BufferAttribute(readAccessor(primitive.attributes.NORMAL), 3));
      if (primitive.attributes.TEXCOORD_0 !== undefined) geometry.setAttribute('uv', new THREE.BufferAttribute(readAccessor(primitive.attributes.TEXCOORD_0), 2));
      if (primitive.indices !== undefined) geometry.setIndex(new THREE.BufferAttribute(readAccessor(primitive.indices), 1));
      if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
      geometry.computeBoundingSphere();

      const materialDef = documentData.materials?.[primitive.material ?? 0] || {};
      const pbr = materialDef.pbrMetallicRoughness || {};
      const textureDefs = documentData.textures || [];
      const baseIndex = pbr.baseColorTexture?.index;
      const mrIndex = pbr.metallicRoughnessTexture?.index;
      const normalIndex = materialDef.normalTexture?.index;
      const baseMap = await loadEmbeddedTexture(textureDefs[baseIndex]?.source, THREE.SRGBColorSpace);
      const mrMap = await loadEmbeddedTexture(textureDefs[mrIndex]?.source, THREE.NoColorSpace);
      const normalMap = await loadEmbeddedTexture(textureDefs[normalIndex]?.source, THREE.NoColorSpace);
      const factor = pbr.baseColorFactor || [1, 1, 1, 1];
      const emissive = materialDef.emissiveFactor || [0, 0, 0];
      const normalScale = materialDef.normalTexture?.scale ?? 1;
      const alphaMode = materialDef.alphaMode || 'OPAQUE';
      const material = new THREE.MeshStandardMaterial({
        color: new THREE.Color(factor[0], factor[1], factor[2]),
        map: baseMap || null,
        normalMap: normalMap || null,
        normalScale: new THREE.Vector2(normalScale, normalScale),
        metalnessMap: mrMap || null,
        roughnessMap: mrMap || null,
        metalness: Math.max(0, Math.min(1, pbr.metallicFactor ?? 1)),
        roughness: Math.max(0.04, Math.min(1, pbr.roughnessFactor ?? 1)),
        emissive: new THREE.Color(emissive[0], emissive[1], emissive[2]),
        transparent: alphaMode === 'BLEND',
        alphaTest: alphaMode === 'MASK' ? (materialDef.alphaCutoff ?? 0.5) : 0,
        side: materialDef.doubleSided ? THREE.DoubleSide : THREE.FrontSide
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = meshDef.name || `GT Vehicle Mesh ${primitiveCount + 1}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      root.add(mesh);
      primitiveCount++;
    }
  }
  if (!primitiveCount) throw new Error('هیچ سطح مثلثی قابل استفاده‌ای از فایل GT خوانده نشد.');

  // This uploaded GLB has one identity node. If the file is replaced later with
  // additional nodes, the geometry remains visible in this flat assembly as well.
  root.userData.sourceUrl = loadedUrl;
  root.userData.texturesLoaded = [...texturePromises.values()].length;
  return { scene: root, sourceUrl: loadedUrl };
}
async function loadThree() {
  const failures = [];
  for (const url of THREE_CDNS) {
    try {
      const module = await Promise.race([
        import(url),
        new Promise((_, reject) => setTimeout(() => reject(new Error('مهلت بارگذاری تمام شد')), 12000))
      ]);
      return module;
    } catch (error) {
      console.warn('Three.js source unavailable:', url, error);
      failures.push(`${new URL(url).host}: ${error?.message || error}`);
    }
  }
  throw new Error(`موتور سه‌بعدی از هیچ‌یک از سه منبع بارگیری نشد. اتصال اینترنت، فیلترشکن یا دسترسی به CDN را بررسی کن. جزئیات: ${failures.join(' | ')}`);
}

async function boot() {
  const THREE = await loadThree();
  const canvas = $('game-canvas');
  const contextAttributes = {
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
    failIfMajorPerformanceCaveat: false,
    depth: true,
    stencil: false,
    preserveDrawingBuffer: false
  };
  // Prefer WebGL 2, but retain compatibility with browsers exposing only WebGL 1.
  const gl = canvas.getContext('webgl2', contextAttributes)
    || canvas.getContext('webgl', contextAttributes)
    || canvas.getContext('experimental-webgl', contextAttributes);
  if (!gl) {
    const hasWebGLApi = typeof WebGLRenderingContext !== 'undefined' || typeof WebGL2RenderingContext !== 'undefined';
    throw new Error(hasWebGLApi
      ? 'مرورگر API گرافیکی دارد اما ساخت WebGL context ناموفق بود. Hardware Acceleration را روشن کن، افزونه‌های مسدودکننده را موقتاً خاموش کن و صفحه را دوباره باز کن.'
      : 'این مرورگر WebGL را در دسترس قرار نمی‌دهد. با Chrome یا Edge به‌روز امتحان کن و Hardware Acceleration را روشن کن.');
  }
  const webglVersion = (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) ? 'WebGL 2' : 'WebGL 1';
  console.info(`CITY DRIVE graphics backend: ${webglVersion}`);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xa6b6c5);
  scene.fog = new THREE.FogExp2(0xa6b6c5, 0.00058);

  const isMobile = window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 760;
  const renderer = new THREE.WebGLRenderer({ canvas, context: gl, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.info.autoReset = true;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.28;
  renderer.physicallyCorrectLights = true;
  renderer.setClearColor(0xa6b6c5, 1);

  const camera = new THREE.PerspectiveCamera(61, window.innerWidth / window.innerHeight, 0.1, 2200);
  camera.position.set(0, 7, 15);

  const hemi = new THREE.HemisphereLight(0xc8d7e7, 0x37402f, 1.8);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffe2bf, 3.15);
  sun.position.set(-230, 330, -170);
  sun.castShadow = true;
  sun.shadow.mapSize.set(isMobile ? 1536 : 4096, isMobile ? 1536 : 4096);
  sun.shadow.camera.left = -460;
  sun.shadow.camera.right = 460;
  sun.shadow.camera.top = 460;
  sun.shadow.camera.bottom = -460;
  sun.shadow.camera.near = 10;
  sun.shadow.camera.far = 950;
  sun.shadow.bias = -0.00022;
  sun.shadow.normalBias = 0.025;
  scene.add(sun);

  const fill = new THREE.DirectionalLight(0x8eaece, 0.72);
  fill.position.set(210, 100, 240);
  scene.add(fill);

  const mat = (color, roughness = 0.8, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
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
  const asphaltTexture = makeGrainTexture('#343a40', '#a8afb4', 9800, 8, 56);
  const concreteTexture = makeGrainTexture('#777b78', '#d2d0c8', 3800, 8, 8);
  const groundMat = new THREE.MeshStandardMaterial({ color: 0x777c70, roughness: 1, map: concreteTexture });
  const asphaltMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, map: asphaltTexture });
  const sidewalkMat = new THREE.MeshStandardMaterial({ color: 0xc3c0b7, roughness: 0.96, map: concreteTexture });
  const lineMat = new THREE.MeshStandardMaterial({ color: 0xd9d3bb, roughness: 0.85 });
  const curbMat = mat(0xaaa79c, 0.88);

  // Distant sky dome, ground and city grid.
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
  // Procedural equirectangular studio/sky environment gives clearcoat paint real reflection cues.
  const envCanvas=document.createElement('canvas'); envCanvas.width=1024; envCanvas.height=512;
  const envCtx=envCanvas.getContext('2d');
  const envGrad=envCtx.createLinearGradient(0,0,0,512);
  envGrad.addColorStop(0,'#52677c'); envGrad.addColorStop(.38,'#a9b5b9'); envGrad.addColorStop(.58,'#d7c8ac'); envGrad.addColorStop(1,'#343c43');
  envCtx.fillStyle=envGrad; envCtx.fillRect(0,0,1024,512);
  envCtx.fillStyle='rgba(255,230,190,.9)'; envCtx.fillRect(700,150,110,5);
  for(let i=0;i<18;i++){const x=i*61; const h=35+(i*37)%95; envCtx.fillStyle='rgba(38,49,58,.35)'; envCtx.fillRect(x,330-h,34,h);}
  const environmentTexture=new THREE.CanvasTexture(envCanvas);
  environmentTexture.mapping=THREE.EquirectangularReflectionMapping;
  environmentTexture.colorSpace=THREE.SRGBColorSpace;
  scene.environment=environmentTexture;

  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.position.y = -60;
  scene.add(sky);

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1700, 1700), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.12;
  ground.receiveShadow = true;
  scene.add(ground);

  const roadLines = [];
  const roadPositions = [-600, -360, -120, 120, 360, 600];
  const roadLength = 1320;
  for (const p of roadPositions) {
    const verticalRoad = new THREE.Mesh(new THREE.BoxGeometry(44, 0.12, roadLength), asphaltMat);
    verticalRoad.position.set(p, 0.01, 0);
    verticalRoad.receiveShadow = true;
    scene.add(verticalRoad);
    const horizontalRoad = new THREE.Mesh(new THREE.BoxGeometry(roadLength, 0.12, 44), asphaltMat);
    horizontalRoad.position.set(0, 0.012, p);
    horizontalRoad.receiveShadow = true;
    scene.add(horizontalRoad);

    // Raised sidewalk edges.
    for (const sign of [-1, 1]) {
      const curbV = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.22, roadLength), curbMat);
      curbV.position.set(p + sign * 22.8, 0.12, 0);
      scene.add(curbV);
      const curbH = new THREE.Mesh(new THREE.BoxGeometry(roadLength, 0.22, 1.0), curbMat);
      curbH.position.set(0, 0.12, p + sign * 22.8);
      scene.add(curbH);
    }
  }

  // Instanced dashed lane markings keep the large road network inexpensive.
  const dashGeo = new THREE.BoxGeometry(8.5, 0.035, 0.22);
  const dashInst = new THREE.InstancedMesh(dashGeo, lineMat, roadPositions.length * 2 * 54);
  const dummy = new THREE.Object3D();
  let dashIndex = 0;
  for (const p of roadPositions) {
    for (let i = 0; i < 54; i++) {
      const v = -650 + i * 24;
      dummy.position.set(p, 0.095, v);
      dummy.rotation.set(0, Math.PI / 2, 0);
      dummy.updateMatrix();
      dashInst.setMatrixAt(dashIndex++, dummy.matrix);
      dummy.position.set(v, 0.095, p);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      dashInst.setMatrixAt(dashIndex++, dummy.matrix);
    }
  }
  dashInst.count = dashIndex;
  dashInst.instanceMatrix.needsUpdate = true;
  scene.add(dashInst);

  const edgeGeo = new THREE.BoxGeometry(roadLength, 0.035, 0.16);
  for (const p of roadPositions) {
    for (const s of [-1, 1]) {
      const vLine = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.035, roadLength), lineMat);
      vLine.position.set(p + s * 17.8, 0.09, 0);
      scene.add(vLine);
      const hLine = new THREE.Mesh(edgeGeo, lineMat);
      hLine.position.set(0, 0.09, p + s * 17.8);
      scene.add(hLine);
    }
  }

  // Detailed pedestrian crossings at the major intersections.
  const crosswalkMat = new THREE.MeshStandardMaterial({ color: 0xd9d8ce, roughness: .88 });
  for (const p of roadPositions) {
    for (const axis of ['x', 'z']) {
      for (let i = 0; i < 8; i++) {
        const offset = -13 + i * 3.7;
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(axis === 'x' ? 2.15 : .72, .025, axis === 'x' ? .72 : 2.15), crosswalkMat);
        stripe.position.set(axis === 'x' ? p + offset : p + 26.5, .095, axis === 'x' ? p + 26.5 : p + offset);
        scene.add(stripe);
      }
    }
  }

  // Buildings and their lit window facades.
  const buildingPalette = [0x555d66, 0x6a6b67, 0x77766f, 0x555c60, 0x857d70, 0x4d5863, 0x777c7d];
  const windowMat = new THREE.MeshStandardMaterial({ color: 0xc5c5b2, emissive: 0xe7bd78, emissiveIntensity: 0.22, roughness: 0.42, metalness: 0.12 });
  const windowGeo = new THREE.PlaneGeometry(3.35, 2.0);
  const windows = new THREE.InstancedMesh(windowGeo, windowMat, 50000);
  windows.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  const facadeDummy = new THREE.Object3D();
  let windowIndex = 0;
  let seed = 90713;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

  const buildingBounds = []; // Used by collision checks; must exist before city generation.
  function addBuilding(x, z, width, depth, height) {
    buildingBounds.push({ minX: x - width / 2 - 3.2, maxX: x + width / 2 + 3.2, minZ: z - depth / 2 - 3.2, maxZ: z + depth / 2 + 3.2 });
    const color = buildingPalette[Math.floor(rand() * buildingPalette.length)];
    const bodyMat = mat(color, 0.84, 0.08);
    const body = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), bodyMat);
    body.position.set(x, height / 2, z);
    body.castShadow = true;
    body.receiveShadow = true;
    scene.add(body);

    // A darker podium and a clean rooftop silhouette.
    const podium = new THREE.Mesh(new THREE.BoxGeometry(width + 1.5, 1.3, depth + 1.5), mat(0x363d43, 0.9));
    podium.position.set(x, 0.65, z);
    podium.castShadow = true;
    scene.add(podium);
    const roofBox = new THREE.Mesh(new THREE.BoxGeometry(width * 0.36, 2.0, depth * 0.34), mat(0x454b50, 0.9));
    roofBox.position.set(x + width * 0.18, height + 1, z - depth * 0.12);
    roofBox.castShadow = true;
    scene.add(roofBox);

    const floors = Math.max(2, Math.floor((height - 5) / 4.3));
    const colsFront = Math.max(2, Math.floor(width / 7.5));
    const colsSide = Math.max(2, Math.floor(depth / 7.5));
    for (let f = 0; f < floors; f++) {
      const y = 4.1 + f * 4.25;
      if (y > height - 2) continue;
      for (let c = 0; c < colsFront; c++) {
        const px = x - width / 2 + (c + 0.5) * width / colsFront;
        // Front and rear faces.
        for (const side of [-1, 1]) {
          facadeDummy.position.set(px, y, z + side * (depth / 2 + 0.025));
          facadeDummy.rotation.set(0, side === 1 ? 0 : Math.PI, 0);
          facadeDummy.scale.set(1, 1, 1);
          facadeDummy.updateMatrix();
          if (windowIndex < windows.count) windows.setMatrixAt(windowIndex++, facadeDummy.matrix);
        }
      }
      for (let c = 0; c < colsSide; c++) {
        const pz = z - depth / 2 + (c + 0.5) * depth / colsSide;
        for (const side of [-1, 1]) {
          facadeDummy.position.set(x + side * (width / 2 + 0.025), y, pz);
          facadeDummy.rotation.set(0, side === 1 ? Math.PI / 2 : -Math.PI / 2, 0);
          facadeDummy.scale.set(1, 1, 1);
          facadeDummy.updateMatrix();
          if (windowIndex < windows.count) windows.setMatrixAt(windowIndex++, facadeDummy.matrix);
        }
      }
    }
  }

  const blockCenters = [-480, -240, 0, 240, 480];
  for (const bx of blockCenters) {
    for (const bz of blockCenters) {
      const count = 2 + Math.floor(rand() * 3);
      for (let n = 0; n < count; n++) {
        const w = 34 + rand() * 35;
        const d = 35 + rand() * 33;
        const x = bx + (rand() - 0.5) * 112;
        const z = bz + (rand() - 0.5) * 112;
        const h = 22 + Math.pow(rand(), 0.73) * 100;
        addBuilding(x, z, w, d, h);
      }
    }
  }
  windows.count = windowIndex;
  windows.instanceMatrix.needsUpdate = true;
  scene.add(windows);

  // Street trees: trunks and clustered crowns.
  const trunkMat = mat(0x51402f, 0.98);
  const leafMats = [mat(0x34483b, 0.96), mat(0x3c5140, 0.96), mat(0x4b5a43, 0.96)];
  const trunkGeo = new THREE.CylinderGeometry(0.42, 0.62, 5.2, 7);
  const crownGeo = new THREE.IcosahedronGeometry(3.1, 1);
  function addTree(x, z, scale = 1) {
    const tree = new THREE.Group();
    const trunk = new THREE.Mesh(trunkGeo, trunkMat);
    trunk.position.y = 2.6 * scale;
    trunk.scale.setScalar(scale);
    trunk.castShadow = true;
    tree.add(trunk);
    const leaf = new THREE.Mesh(crownGeo, leafMats[Math.floor(rand() * leafMats.length)]);
    leaf.position.y = 6.1 * scale;
    leaf.scale.set(1.1 * scale, 1.28 * scale, 1.05 * scale);
    leaf.castShadow = true;
    tree.add(leaf);
    tree.position.set(x, 0, z);
    scene.add(tree);
  }
  for (const bx of blockCenters) {
    for (const bz of blockCenters) {
      for (let n = 0; n < 3; n++) {
        const sx = n === 0 ? -82 : n === 1 ? 82 : (rand() - .5) * 130;
        const sz = n === 2 ? 80 : (rand() - .5) * 125;
        addTree(bx + sx, bz + sz, 0.8 + rand() * 0.42);
      }
    }
  }

  // Street lamps with warm emissive heads.
  const lampPoleMat = mat(0x333b43, 0.52, 0.62);
  const lampGlowMat = new THREE.MeshStandardMaterial({ color: 0xffe6bc, emissive: 0xffc36d, emissiveIntensity: 2.1, roughness: 0.35 });
  const poleGeo = new THREE.CylinderGeometry(0.14, 0.19, 8.5, 8);
  const armGeo = new THREE.BoxGeometry(2.1, 0.16, 0.16);
  const lampGeo = new THREE.BoxGeometry(1.25, 0.28, 0.68);
  function addLamp(x, z, angle) {
    const g = new THREE.Group();
    const pole = new THREE.Mesh(poleGeo, lampPoleMat); pole.position.y = 4.25; pole.castShadow = true; g.add(pole);
    const arm = new THREE.Mesh(armGeo, lampPoleMat); arm.position.set(0.82, 8.25, 0); g.add(arm);
    const head = new THREE.Mesh(lampGeo, lampGlowMat); head.position.set(1.75, 8.12, 0); g.add(head);
    g.position.set(x, 0, z); g.rotation.y = angle; scene.add(g);
  }
  for (const p of roadPositions) {
    for (let v = -540; v <= 540; v += 120) {
      if (Math.abs(v - p) < 33) continue;
      addLamp(p + 25.8, v, 0);
      addLamp(p - 25.8, v, Math.PI);
      addLamp(v, p + 25.8, Math.PI / 2);
      addLamp(v, p - 25.8, -Math.PI / 2);
    }
  }

  // A few low-rise roadside details add scale to the streets.
  const bollardMat = mat(0x4d5960, 0.7, 0.25);
  const bollardGeo = new THREE.CylinderGeometry(0.22, 0.28, 1.1, 8);
  for (let i = 0; i < 42; i++) {
    const x = -590 + i * 28;
    const bollard = new THREE.Mesh(bollardGeo, bollardMat);
    bollard.position.set(x, 0.62, 28.5);
    bollard.castShadow = true;
    scene.add(bollard);
  }

  // Player vehicles — detailed procedural models with distinct silhouettes.
  const car = new THREE.Group();
  const sportsBody = new THREE.Group();
  const prideBody = new THREE.Group();
  const gtBody = new THREE.Group();
  gtBody.name = 'Uploaded GT race car model';
  prideBody.visible = false;
  gtBody.visible = false;
  let gtModelLoaded = false;

  const sportPaint = new THREE.MeshPhysicalMaterial({ color: 0x123d5c, metalness: 0.56, roughness: 0.19, clearcoat: 1, clearcoatRoughness: 0.09, envMapIntensity: 1.45, side: THREE.DoubleSide });
  const pridePaint = new THREE.MeshPhysicalMaterial({ color: 0xd9dfe0, metalness: 0.42, roughness: 0.23, clearcoat: 1, clearcoatRoughness: 0.1, envMapIntensity: 1.35, side: THREE.DoubleSide });
  const darkPaint = new THREE.MeshStandardMaterial({ color: 0x111820, metalness: 0.52, roughness: 0.34 });
  const blackTrim = new THREE.MeshStandardMaterial({ color: 0x080c10, metalness: 0.18, roughness: 0.62 });
  const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x15293a, metalness: 0.08, roughness: 0.055, transparent: true, opacity: 0.28, clearcoat: 1, side: THREE.DoubleSide, depthWrite: false });
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0xbfc8ce, metalness: 0.94, roughness: 0.16, envMapIntensity: 1.8 });
  const headlightMat = new THREE.MeshPhysicalMaterial({ color: 0xfff1d2, emissive: 0xffdfaa, emissiveIntensity: 2.6, roughness: 0.16, clearcoat: 1 });
  const tailMat = new THREE.MeshStandardMaterial({ color: 0x7d1116, emissive: 0xff1018, emissiveIntensity: 1.8, roughness: 0.25 });
  const interiorMat = new THREE.MeshStandardMaterial({ color: 0x151b20, roughness: 0.88 });
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x20272d, roughness: 0.94 });
  const rubberMat = new THREE.MeshStandardMaterial({ color: 0x090b0d, roughness: 0.96 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xaeb8bf, metalness: 0.9, roughness: 0.2 });
  const brakeDiscMat = new THREE.MeshStandardMaterial({ color: 0x5c6469, metalness: 0.82, roughness: 0.36 });

  function box(parent, size, position, material, options = {}) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
    mesh.position.set(...position);
    if (options.rotation) mesh.rotation.set(...options.rotation);
    if (options.cast !== false) mesh.castShadow = true;
    if (options.receive !== false) mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }
  function quad(parent, points, material) {
    const geometry = new THREE.BufferGeometry();
    const vertices = new Float32Array(points.flat());
    geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }
  function loftBody(parent, stations, material) {
    // Smooth longitudinal body shell. Each station is [z, halfWidth, lowerY, roofY].
    const ringCount = 11;
    const positions = [];
    const indices = [];
    for (const [z, width, low, top] of stations) {
      const ring = [
        [-width * .80, low], [-width, low + .15], [-width * .985, top - .28],
        [-width * .82, top - .075], [-width * .48, top], [0, top + .018],
        [width * .48, top], [width * .82, top - .075], [width * .985, top - .28],
        [width, low + .15], [width * .80, low]
      ];
      for (const [x, y] of ring) positions.push(x, y, z);
    }
    for (let row = 0; row < stations.length - 1; row++) {
      for (let col = 0; col < ringCount - 1; col++) {
        const a = row * ringCount + col;
        const b = a + ringCount;
        indices.push(a, a + 1, b, a + 1, b + 1, b);
      }
      const a = row * ringCount + ringCount - 1;
      const b = a + ringCount;
      indices.push(a, row * ringCount, b, row * ringCount, b - ringCount + 1, b);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const shell = new THREE.Mesh(geometry, material);
    shell.castShadow = true;
    shell.receiveShadow = true;
    parent.add(shell);
    return shell;
  }
  function addCabin(parent, style) {
    const isPride = style === 'pride';
    const roofMat = isPride ? pridePaint : sportPaint;
    const zFront = isPride ? -1.15 : -1.26;
    const zRear = isPride ? 1.25 : 1.38;
    const roofWidth = isPride ? .70 : .72;
    const roofY = isPride ? 1.88 : 1.92;
    const roofLength = isPride ? 1.58 : 1.62;
    // Roof panel and gently sloped window surrounds.
    box(parent, [roofWidth * 2, .12, roofLength], [0, roofY, (zFront + zRear) / 2], roofMat);
    const frontTopZ = zFront + .36;
    const rearTopZ = zRear - .38;
    // Front and rear windscreens are separate translucent panes, not opaque body blocks.
    quad(parent, [[-roofWidth*.96, roofY-.035, frontTopZ], [roofWidth*.96, roofY-.035, frontTopZ], [.87, 1.15, zFront], [-.87, 1.15, zFront]], glassMat);
    quad(parent, [[-roofWidth*.96, roofY-.035, rearTopZ], [roofWidth*.96, roofY-.035, rearTopZ], [.86, 1.18, zRear], [-.86, 1.18, zRear]], glassMat);
    for (const side of [-1, 1]) {
      const x = side * (isPride ? .835 : .86);
      // A-pillar, B-pillar and C-pillar create the recognizable sedan/coupe profile.
      const pillarMaterial = isPride ? pridePaint : sportPaint;
      const pillar = (z1, y1, z2, y2, thickness = .075) => {
        const length = Math.hypot(z2-z1, y2-y1);
        const m = box(parent, [thickness, length, .085], [x, (y1+y2)/2, (z1+z2)/2], pillarMaterial);
        m.rotation.x = Math.atan2(z2-z1, y2-y1);
        return m;
      };
      pillar(zFront, 1.14, frontTopZ, roofY-.03, .075);
      pillar(isPride ? -.08 : -.03, 1.2, isPride ? -.02 : -.03, roofY-.02, .09);
      pillar(zRear, 1.17, rearTopZ, roofY-.03, .075);
      if (isPride) {
        // Four-door window layout.
        quad(parent, [[side*.846,1.24,-.98],[side*.846,1.24,-.12],[side*.705,roofY-.09,-.18],[side*.705,roofY-.09,-.78]], glassMat);
        quad(parent, [[side*.846,1.24,.02],[side*.846,1.24,1.02],[side*.705,roofY-.09,.92],[side*.705,roofY-.09,.08]], glassMat);
      } else {
        quad(parent, [[side*.862,1.22,-1.0],[side*.862,1.22,1.0],[side*.72,roofY-.09,.86],[side*.72,roofY-.09,-.77]], glassMat);
      }
      // Door mirror, handle and side moulding.
      const mirror = box(parent, [.20,.15,.25], [side*.99,1.43,-.78], blackTrim);
      mirror.rotation.z = side * -.08;
      box(parent, [.035,.035,.16], [side*.965,1.23,.24], chromeMat);
      if (isPride) {
        for (const z of [-.55,.53]) box(parent, [.035,.022,.13], [side*.972,1.28,z], chromeMat);
      }
    }
    // Wipers, dashboard edge and rear-view mirror.
    for (const side of [-1,1]) {
      const wiper = box(parent, [.035,.025,.56], [side*.37,1.105,zFront+.12], blackTrim);
      wiper.rotation.y = side*.12;
    }
    box(parent, [.16,.11,.08], [0,1.72,-.78], darkPaint);
  }
  function addCarDetails(parent, kind) {
    const pride = kind === 'pride';
    const width = pride ? 1.92 : 2.02;
    const frontZ = pride ? -2.06 : -2.18;
    const rearZ = pride ? 2.08 : 2.18;
    const bumper = pride ? pridePaint : sportPaint;
    // Integrated front/rear bumpers and lower air openings.
    box(parent, [width+.08,.23,.22], [0,.57,frontZ], darkPaint);
    box(parent, [width+.08,.23,.22], [0,.57,rearZ], darkPaint);
    box(parent, [width-.16,.16,.12], [0,.48,frontZ-.08], bumper);
    box(parent, [width-.16,.16,.12], [0,.48,rearZ+.08], bumper);
    box(parent, [pride?.72:.98,.23,.045], [0,.84,frontZ-.045], blackTrim);
    for (let i=0;i<5;i++) box(parent,[.035,.13,.025],[((i-2)*.13),.84,frontZ-.072],chromeMat,{cast:false});
    for (const side of [-1,1]) {
      const lamp = box(parent, pride?[.39,.22,.11]:[.48,.20,.10], [side*(pride?.68:.72),1.0,frontZ-.045], headlightMat);
      lamp.rotation.y = side*.06;
      box(parent, [.32,.08,.07], [side*.73,.76,frontZ-.06], chromeMat);
      box(parent, pride?[.32,.24,.10]:[.42,.19,.09], [side*(pride?.70:.72),.98,rearZ+.05], tailMat);
      box(parent, [.22,.06,.10], [side*.72,.70,rearZ+.07], chromeMat);
      // Wheel arch mouldings on both sides.
      for (const z of [-1.34,1.34]) {
        const arch = new THREE.Mesh(new THREE.TorusGeometry(.405,.045,8,36,Math.PI), blackTrim);
        arch.rotation.set(0,Math.PI/2,0);
        arch.position.set(side*(pride?.87:.91),.43,z);
        arch.castShadow = true;
        parent.add(arch);
      }
      // Subtle door gaps and handles.
      for (const z of (pride ? [-.52,.55] : [-.48,.62])) {
        box(parent,[.018,.42,.012],[side*(pride?.966:1.005),.92,z],darkPaint,{cast:false});
        box(parent,[.06,.025,.12],[side*(pride?.979:1.014),1.27,z-.14],chromeMat,{cast:false});
      }
      // Side indicators.
      box(parent,[.035,.08,.16],[side*(pride?.974:1.01),.98,-1.02],headlightMat,{cast:false});
    }
    // Front/rear number plates and badges.
    box(parent,[.49,.12,.025],[0,.79,frontZ-.075],chromeMat,{cast:false});
    box(parent,[.48,.11,.025],[0,.82,rearZ+.075],chromeMat,{cast:false});
    if (pride) {
      // The Pride 131 gets the compact three-box grille/headlamp layout and simple trunk badging.
      box(parent,[.23,.08,.04],[0,.86,frontZ-.09],chromeMat,{cast:false});
      box(parent,[.33,.06,.025],[0,1.15,rearZ+.055],chromeMat,{cast:false});
    } else {
      box(parent,[.42,.045,.045],[0,.76,frontZ-.09],chromeMat,{cast:false});
      box(parent,[1.15,.06,.035],[0,.72,rearZ+.07],darkPaint,{cast:false});
    }
  }

  // Sport coupe: lower roofline, long hood, short rear deck.
  loftBody(sportsBody, [
    [-2.22,.91,.52,1.02],[-2.03,1.00,.49,1.09],[-1.55,1.035,.48,1.13],[-.85,1.04,.47,1.14],
    [.86,1.04,.48,1.13],[1.62,1.005,.49,1.10],[2.16,.93,.52,1.02]
  ], sportPaint);
  addCabin(sportsBody, 'sport');
  addCarDetails(sportsBody, 'sport');

  // Saipa Pride 131: compact, upright four-door sedan proportions and recognizable rear/trunk.
  loftBody(prideBody, [
    [-2.03,.82,.52,1.00],[-1.86,.91,.49,1.06],[-1.34,.96,.48,1.10],[-.68,.97,.47,1.12],
    [.80,.97,.48,1.12],[1.55,.94,.49,1.08],[2.02,.85,.52,1.02]
  ], pridePaint);
  addCabin(prideBody, 'pride');
  addCarDetails(prideBody, 'pride');
  car.add(sportsBody, prideBody, gtBody);

  // Shared cockpit: visible from the first-person camera and through the glass.
  const cockpit = new THREE.Group();
  box(cockpit,[1.68,.22,.58],[0,1.02,-.88],interiorMat);
  box(cockpit,[1.54,.18,.30],[0,1.15,-.83],darkPaint);
  // Instrument binnacle and illuminated gauges.
  box(cockpit,[.76,.28,.13],[-.40,1.26,-.77],blackTrim);
  const gaugeMat = new THREE.MeshStandardMaterial({color:0x101a20,emissive:0x16394a,emissiveIntensity:.75,roughness:.5});
  for (const x of [-.60,-.34]) {
    const gauge = new THREE.Mesh(new THREE.CylinderGeometry(.105,.105,.018,24),gaugeMat);
    gauge.rotation.x=Math.PI/2; gauge.position.set(x,1.29,-.69); cockpit.add(gauge);
    const needle = box(cockpit,[.012,.12,.012],[x,1.30,-.675],new THREE.MeshBasicMaterial({color:0xe9d39b}),{cast:false});
    needle.rotation.z=.38;
  }
  // Center stack, vents and infotainment screen.
  box(cockpit,[.42,.43,.12],[.36,1.18,-.82],interiorMat);
  box(cockpit,[.29,.17,.025],[.36,1.29,-.744],new THREE.MeshStandardMaterial({color:0x172b34,emissive:0x183f50,emissiveIntensity:.8}));
  for (let i=0;i<3;i++) box(cockpit,[.085,.025,.025],[.22+i*.14,1.08,-.74],chromeMat,{cast:false});
  // Front seats with backrests and headrests.
  for (const x of [-.43,.43]) {
    box(cockpit,[.48,.18,.58],[x,.53,.45],seatMat);
    const back=box(cockpit,[.48,.78,.20],[x,.92,.72],seatMat); back.rotation.x=-.08;
    box(cockpit,[.34,.23,.18],[x,1.39,.80],seatMat);
    box(cockpit,[.055,.66,.46],[x+(x<0?-.24:.24),.83,.47],interiorMat);
  }
  // Steering column and wheel on the left-hand-drive side.
  const steeringColumn = new THREE.Mesh(new THREE.CylinderGeometry(.045,.06,.43,12),darkPaint);
  steeringColumn.position.set(-.43,1.10,-.62); steeringColumn.rotation.x=Math.PI/2; cockpit.add(steeringColumn);
  const steeringWheel = new THREE.Group();
  steeringWheel.position.set(-.43,1.31,-.50);
  const steeringRing = new THREE.Mesh(new THREE.TorusGeometry(.245,.035,10,36),darkPaint);
  steeringWheel.add(steeringRing);
  box(steeringWheel,[.055,.39,.045],[0,0,0],chromeMat,{cast:false});
  box(steeringWheel,[.34,.045,.045],[0,0,0],chromeMat,{cast:false});
  const wheelHub = new THREE.Mesh(new THREE.CylinderGeometry(.07,.07,.07,16),darkPaint);
  wheelHub.rotation.x=Math.PI/2; steeringWheel.add(wheelHub);
  cockpit.add(steeringWheel);
  car.add(cockpit);

  // Detailed wheels: rubber sidewalls, tread shoulders, alloy face, spokes, brake discs and calipers.
  const wheels = [];
  const spokeMat = new THREE.MeshStandardMaterial({color:0xc2cbd0,metalness:.93,roughness:.19});
  const caliperMat = new THREE.MeshStandardMaterial({color:0x8e3025,metalness:.48,roughness:.4});
  for (const x of [-.86,.86]) {
    for (const z of [-1.36,1.36]) {
      const mount = new THREE.Group();
      mount.position.set(x,.43,z);
      const visual = new THREE.Group();
      visual.rotation.z=Math.PI/2;
      const tire = new THREE.Mesh(new THREE.CylinderGeometry(.385,.385,.25,40,1,false),rubberMat);
      tire.castShadow=true; tire.receiveShadow=true; visual.add(tire);
      const sidewall = new THREE.Mesh(new THREE.TorusGeometry(.335,.027,8,36),new THREE.MeshStandardMaterial({color:0x15191c,roughness:.9}));
      visual.add(sidewall);
      const rimFace = new THREE.Mesh(new THREE.CylinderGeometry(.255,.255,.258,32),rimMat);
      rimFace.castShadow=true; visual.add(rimFace);
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(.205,.205,.264,32),brakeDiscMat);
      visual.add(disc);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(.075,.075,.28,20),chromeMat);
      visual.add(hub);
      for (let i=0;i<10;i++) {
        const a=i*Math.PI/5;
        const spoke=box(visual,[.055,.235,.055],[Math.cos(a)*.12,Math.sin(a)*.12,0],spokeMat,{cast:false});
        spoke.rotation.z=a+Math.PI/2;
      }
      for(let i=0;i<5;i++) {
        const a=i*Math.PI*2/5;
        const lug=new THREE.Mesh(new THREE.CylinderGeometry(.018,.018,.29,8),darkPaint);
        lug.position.set(Math.cos(a)*.105,Math.sin(a)*.105,0); visual.add(lug);
      }
      box(visual,[.09,.22,.07],[.15,0,.03],caliperMat,{cast:false});
      // Tread grooves around the tire circumference.
      const treadMat = new THREE.MeshStandardMaterial({color:0x262b2f,roughness:1});
      for(let i=0;i<24;i++) {
        const a=i*Math.PI*2/24;
        const tread=box(visual,[.27,.018,.012],[Math.cos(a)*.385,0,Math.sin(a)*.385],treadMat,{cast:false});
        tread.rotation.y=-a;
      }
      mount.add(visual); car.add(mount);
      wheels.push({group:mount, visual, tire, front:z<0});
    }
  }

  // Glass, door mirrors and bodywork cast proper shadows under the ultra preset.
  car.position.set(-114,0,15);
  car.rotation.y=0;
  car.traverse(o=>{if(o.isMesh){o.castShadow=true; if(o.material && o.material.receiveShadow!==undefined)o.receiveShadow=true;}});
  scene.add(car);

  // Load the uploaded GLB as a third selectable vehicle. The source file remains
  // the single source of truth; no procedural substitute is shown as the GT.
  let gtLoadPromise = null;
  let gtLoadError = null;
  async function loadGTModel() {
    if (gtModelLoaded) return true;
    if (gtLoadPromise) return gtLoadPromise;
    gtLoadPromise = (async () => {
      const modelUrl = new URL('./assets/gt-race-car.glb', import.meta.url).href;
      const gltf = await loadEmbeddedGLB(THREE, modelUrl);
      const gtModel = gltf.scene;
      if (!gtModel) throw new Error('فایل GT صحنه‌ی قابل نمایش ندارد.');
      gtModel.name = 'GT Race Car';
      const originalBounds = new THREE.Box3().setFromObject(gtModel);
      const originalSize = originalBounds.getSize(new THREE.Vector3());
      const originalCenter = originalBounds.getCenter(new THREE.Vector3());
      const longestAxis = Math.max(originalSize.x, originalSize.z);
      if (!Number.isFinite(longestAxis) || longestAxis < 0.001) throw new Error('ابعاد مدل GT معتبر نیست.');
      // Preserve source proportions; only normalize scale, center and heading.
      const fitScale = 4.5 / longestAxis;
      gtModel.scale.setScalar(fitScale);
      // Source model nose is +Z; game-forward is -Z.
      gtModel.rotation.y = Math.PI;
      gtModel.position.x = -originalCenter.x * fitScale;
      gtModel.position.z = -originalCenter.z * fitScale;
      gtModel.updateMatrixWorld(true);
      const fittedBounds = new THREE.Box3().setFromObject(gtModel);
      gtModel.position.y -= fittedBounds.min.y;
      gtModel.traverse((object) => {
        if (!object.isMesh) return;
        object.castShadow = true;
        object.receiveShadow = true;
        object.frustumCulled = true;
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) {
          if (!material) continue;
          if ('envMapIntensity' in material) material.envMapIntensity = 1.25;
          material.needsUpdate = true;
        }
      });
      gtBody.clear();
      gtBody.add(gtModel);
      gtModelLoaded = true;
      gtLoadError = null;
      const gtButton = document.querySelector('[data-vehicle="gt"]');
      if (gtButton) {
        gtButton.disabled = false;
        gtButton.classList.remove('vehicle-unavailable', 'vehicle-fallback');
        gtButton.title = 'مدل اصلی GLB آماده است؛ برای رانندگی انتخابش کن.';
        const subtitle = gtButton.querySelector('small');
        if (subtitle) subtitle.textContent = 'ORIGINAL GLB · READY';
      }
      console.info('CITY DRIVE: uploaded GT model is ready.', { size: originalSize, fitScale, source: gltf.sourceUrl || modelUrl });
      return true;
    })();
    try {
      return await gtLoadPromise;
    } catch (error) {
      gtLoadError = error;
      console.error('CITY DRIVE: uploaded GT model failed to load:', error);
      const gtButton = document.querySelector('[data-vehicle="gt"]');
      if (gtButton) {
        gtButton.disabled = false;
        gtButton.classList.remove('vehicle-unavailable');
        gtButton.classList.add('vehicle-fallback');
        gtButton.title = `بارگذاری دوباره مدل GT؛ خطای قبلی: ${error?.message || error}`;
        const subtitle = gtButton.querySelector('small');
        if (subtitle) subtitle.textContent = 'CLICK TO RETRY MODEL';
      }
      throw error;
    } finally {
      gtLoadPromise = null;
    }
  }
  try {
    await loadGTModel();
  } catch (error) {
    const gtStatus = $('toast');
    if (gtStatus) {
      gtStatus.textContent = `مدل GT بارگذاری نشد؛ روی گزینه GT کلیک کن تا دوباره تلاش شود. ${error?.message || ''}`;
      gtStatus.classList.add('show');
    }
  }

  const shadowPlane = new THREE.Mesh(new THREE.CircleGeometry(2.15,40),new THREE.MeshBasicMaterial({color:0x05080c,transparent:true,opacity:.25,depthWrite:false}));
  shadowPlane.rotation.x=-Math.PI/2; shadowPlane.position.y=.045; shadowPlane.scale.set(1.05,1.82,1); car.add(shadowPlane);

  // Subtle headlight pools and brake-light glow are attached to the active body.
  const headlamps=[];
  for (const side of [-1,1]) {
    const beam=new THREE.SpotLight(0xffe6c6,1.65,52,Math.PI/7,.48,1.35);
    beam.position.set(side*.68,.94,-1.9);
    const target=new THREE.Object3D(); target.position.set(side*.68,.15,-24); car.add(target); beam.target=target;
    car.add(beam); headlamps.push(beam);
  }

  // Subtle lane-side markings and a central roundabout landmark.
  const plaza = new THREE.Mesh(new THREE.CylinderGeometry(10.5, 10.5, 0.16, 48), mat(0x4c555b, 0.8, 0.15));
  plaza.position.set(120, 0.16, 120); plaza.receiveShadow = true; scene.add(plaza);
  const plazaRing = new THREE.Mesh(new THREE.TorusGeometry(8.2, 0.14, 8, 64), chromeMat);
  plazaRing.rotation.x = Math.PI / 2; plazaRing.position.set(120, 0.28, 120); scene.add(plazaRing);
  const centerPlanter = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.8, 1.1, 24), mat(0x303b36, 0.95));
  centerPlanter.position.set(120, 0.72, 120); scene.add(centerPlanter);
  addTree(120, 120, 0.72);

  // Driving simulation, first-person camera and synthesized engine/road audio.
  const keys = Object.create(null);
  const input = { steer: 0, throttle: 0, brake: 0, handbrake: false, left:false, right:false, forward:false, reverse:false };
  let speed = 0;
  let paused = true;
  let cameraMode = 0;
  let cameraYaw = 0;
  let lastToast = 0;
  let lastMapPaint = 0;
  const clock = new THREE.Clock();
  const mapCanvas = $('minimap');
  const mapCtx = mapCanvas.getContext('2d');

  function toast(message) {
    const el = $('toast');
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(lastToast);
    lastToast = setTimeout(() => el.classList.remove('show'), 2200);
  }

  let selectedVehicle = 'sport';
  function selectVehicle(type, notify = true) {
    if (type === 'gt' && !gtModelLoaded) {
      if (notify) toast('مدل GT هنوز آماده نشده؛ فایل assets/gt-race-car.glb و خطای کنسول را بررسی کن');
      return;
    }
    selectedVehicle = ['pride', 'gt'].includes(type) ? type : 'sport';
    sportsBody.visible = selectedVehicle === 'sport';
    prideBody.visible = selectedVehicle === 'pride';
    gtBody.visible = selectedVehicle === 'gt';
    cockpit.visible = selectedVehicle !== 'gt';
    wheels.forEach(wheel => { wheel.group.visible = selectedVehicle !== 'gt'; });
    document.querySelectorAll('[data-vehicle]').forEach(button => button.classList.toggle('active', button.dataset.vehicle === selectedVehicle));
    const vehicleLabels = { sport: 'SPORT COUPE', pride: 'SAIPA PRIDE 131', gt: 'GT RACE CAR' };
    const toastLabels = { sport: 'کوپه اسپرت انتخاب شد', pride: 'پراید ۱۳۱ انتخاب شد', gt: 'مدل سه‌بعدی GT انتخاب شد' };
    $('vehicle-name').textContent = vehicleLabels[selectedVehicle];
    if (notify) toast(toastLabels[selectedVehicle]);
  }
  function toggleVehicle() {
    const availableVehicles = gtModelLoaded ? ['sport', 'pride', 'gt'] : ['sport', 'pride'];
    const currentIndex = availableVehicles.indexOf(selectedVehicle);
    selectVehicle(availableVehicles[(currentIndex + 1) % availableVehicles.length]);
  }

  function setPaused(value) {
    paused = value;
    $('pause-screen').classList.toggle('visible', value && !$('start-screen').classList.contains('visible'));
    $('hud').classList.toggle('hidden', value || $('start-screen').classList.contains('visible'));
    $('touch-controls').classList.toggle('hidden', value || $('start-screen').classList.contains('visible'));
    if (!value) clock.getDelta();
    if (audioContext && audioContext.state === 'running') {
      if (value) audioMaster.gain.setTargetAtTime(.0,audioContext.currentTime,.08);
      else audioMaster.gain.setTargetAtTime(.85,audioContext.currentTime,.12);
    }
  }

  function resetCar() {
    car.position.set(-114,0,15);
    car.rotation.set(0,0,0);
    speed=0;
    toast('به نقطه شروع برگشتی');
  }

  function setCameraMode() {
    cameraMode=(cameraMode+1)%4;
    const labels=['نمای تعقیبی','نمای نزدیک','نمای سینمایی','نمای داخل کابین'];
    toast(labels[cameraMode]);
  }

  // WebAudio synthesizer: layered ignition/engine harmonics, road noise, tire scrub and brake squeal.
  // Sound starts only after the user's Start click to respect browser autoplay policies.
  let audioContext=null, audioMaster=null, engineGain=null, engineFilter=null, engineOsc1=null, engineOsc2=null;
  let roadGain=null, roadFilter=null, tireGain=null, brakeGain=null;
  function initAudio() {
    if (audioContext) { audioContext.resume?.(); return; }
    const AudioCtx=window.AudioContext||window.webkitAudioContext;
    if(!AudioCtx) return;
    try {
      audioContext=new AudioCtx();
      audioMaster=audioContext.createGain(); audioMaster.gain.value=.85; audioMaster.connect(audioContext.destination);
      engineOsc1=audioContext.createOscillator(); engineOsc1.type='sawtooth';
      engineOsc2=audioContext.createOscillator(); engineOsc2.type='triangle';
      engineFilter=audioContext.createBiquadFilter(); engineFilter.type='lowpass'; engineFilter.frequency.value=420; engineFilter.Q.value=.8;
      engineGain=audioContext.createGain(); engineGain.gain.value=.0001;
      const engineHarm=audioContext.createGain(); engineHarm.gain.value=.27;
      engineOsc1.connect(engineFilter); engineOsc2.connect(engineHarm); engineHarm.connect(engineFilter); engineFilter.connect(engineGain); engineGain.connect(audioMaster);
      engineOsc1.start(); engineOsc2.start();
      const buffer=audioContext.createBuffer(1,audioContext.sampleRate*2,audioContext.sampleRate);
      const data=buffer.getChannelData(0); for(let i=0;i<data.length;i++) data[i]=(Math.random()*2-1)*.7;
      const noise=audioContext.createBufferSource(); noise.buffer=buffer; noise.loop=true;
      roadFilter=audioContext.createBiquadFilter(); roadFilter.type='lowpass'; roadFilter.frequency.value=180;
      roadGain=audioContext.createGain(); roadGain.gain.value=.0001;
      noise.connect(roadFilter); roadFilter.connect(roadGain); roadGain.connect(audioMaster); noise.start();
      const tireOsc=audioContext.createOscillator(); tireOsc.type='sawtooth'; tireOsc.frequency.value=980;
      const tireFilter=audioContext.createBiquadFilter(); tireFilter.type='bandpass'; tireFilter.frequency.value=1250; tireFilter.Q.value=2.2;
      tireGain=audioContext.createGain(); tireGain.gain.value=.0001;
      tireOsc.connect(tireFilter); tireFilter.connect(tireGain); tireGain.connect(audioMaster); tireOsc.start();
      const brakeOsc=audioContext.createOscillator(); brakeOsc.type='sine'; brakeOsc.frequency.value=1450;
      const brakeFilter=audioContext.createBiquadFilter(); brakeFilter.type='bandpass'; brakeFilter.frequency.value=1500; brakeFilter.Q.value=5;
      brakeGain=audioContext.createGain(); brakeGain.gain.value=.0001;
      brakeOsc.connect(brakeFilter); brakeFilter.connect(brakeGain); brakeGain.connect(audioMaster); brakeOsc.start();
      audioContext.resume();
    } catch(err) { console.warn('Audio engine could not start:',err); }
  }
  function updateAudio() {
    if(!audioContext || !engineGain) return;
    const t=audioContext.currentTime;
    const speedAbs=Math.abs(speed);
    const throttle=Math.max(0,input.throttle);
    const rpm=780 + speedAbs*(selectedVehicle==='pride'?78:105) + throttle*(selectedVehicle==='pride'?950:1450);
    const base=27 + rpm/60*1.15;
    engineOsc1.frequency.setTargetAtTime(base,t,.045);
    engineOsc2.frequency.setTargetAtTime(base*2.01,t,.055);
    engineFilter.frequency.setTargetAtTime(310+rpm*.34,t,.08);
    engineGain.gain.setTargetAtTime(.065+throttle*.045+Math.min(speedAbs/70,.08),t,.08);
    roadFilter.frequency.setTargetAtTime(130+speedAbs*19,t,.12);
    roadGain.gain.setTargetAtTime(.002+Math.min(speedAbs/70,.12)*.075,t,.18);
    const scrub=Math.abs(input.steer)>.2 && speedAbs>8 ? Math.min((Math.abs(input.steer)-.15)*speedAbs/38,.075) : .0001;
    tireGain.gain.setTargetAtTime(scrub,t,.09);
    brakeGain.gain.setTargetAtTime(input.handbrake && speedAbs>4 ? Math.min(speedAbs/130,.035) : .0001,t,.04);
  }

  window.addEventListener('keydown',(event)=>{
    if(['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.code)) event.preventDefault();
    keys[event.code]=true;
    if(event.code==='Escape') {
      if($('start-screen').classList.contains('visible')) return;
      setPaused(!paused);
    }
    if(!event.repeat && event.code==='KeyC') setCameraMode();
    if(!event.repeat && event.code==='KeyV') toggleVehicle();
    if(!event.repeat && event.code==='KeyR') resetCar();
  });
  window.addEventListener('keyup',(event)=>{keys[event.code]=false;});
  window.addEventListener('blur',()=>{for(const k in keys)keys[k]=false;});

  $('start-button').addEventListener('click',()=>{
    initAudio();
    $('start-screen').classList.remove('visible');
    $('hud').classList.remove('hidden');
    if(window.matchMedia('(pointer: coarse)').matches) $('touch-controls').classList.remove('hidden');
    paused=false; clock.getDelta();
    toast('W جلو · S عقب · A چپ · D راست · C دوربین داخل');
  });
  $('pause-button').addEventListener('click',()=>setPaused(true));
  $('resume-button').addEventListener('click',()=>setPaused(false));
  $('restart-button').addEventListener('click',()=>{resetCar();setPaused(false);});
  $('camera-button').addEventListener('click',setCameraMode);
  $('vehicle-button').addEventListener('click',toggleVehicle);
  document.querySelectorAll('[data-vehicle]').forEach(button=>button.addEventListener('click',async()=>{
    const type = button.dataset.vehicle;
    if (type === 'gt' && !gtModelLoaded) {
      button.classList.add('vehicle-fallback');
      const subtitle = button.querySelector('small');
      if (subtitle) subtitle.textContent = 'LOADING ORIGINAL MODEL…';
      toast('در حال بارگذاری دوباره مدل اصلی GT…');
      try {
        await loadGTModel();
        selectVehicle('gt');
      } catch (error) {
        const detail = error?.message || gtLoadError?.message || 'خطای نامشخص';
        toast(`مدل GT هنوز لود نشد: ${detail}`);
      }
      return;
    }
    selectVehicle(type);
  }));
  selectVehicle('sport',false);

  // Touch input for phones/tablets.
  const touchButtons=document.querySelectorAll('[data-control]');
  const touchMap={left:'left',right:'right',forward:'forward',reverse:'reverse',brake:'brake'};
  touchButtons.forEach(button=>{
    const control=touchMap[button.dataset.control];
    const down=(e)=>{e.preventDefault();button.setPointerCapture?.(e.pointerId);input[control]=true;};
    const up=(e)=>{e.preventDefault();input[control]=false;};
    button.addEventListener('pointerdown',down); button.addEventListener('pointerup',up);
    button.addEventListener('pointercancel',up); button.addEventListener('lostpointercapture',up);
  });

  function readControls() {
    const left=Boolean(keys.KeyA||keys.ArrowLeft||input.left);
    const right=Boolean(keys.KeyD||keys.ArrowRight||input.right);
    const forward=Boolean(keys.KeyW||keys.ArrowUp||input.forward);
    const reverse=Boolean(keys.KeyS||keys.ArrowDown||input.reverse);
    const handbrake=Boolean(keys.Space||input.brake);
    // Positive yaw points the nose toward -X (left from the driver's view).
    input.steer=(left?1:0)-(right?1:0);
    input.throttle=forward?1:reverse?-1:0;
    input.handbrake=handbrake;
  }

  function updateCar(dt) {
    readControls();
    const pride=selectedVehicle==='pride';
    const gt=selectedVehicle==='gt';
    const maxForward=pride?42:gt?86:74;       // m/s; speedometer converts to km/h.
    const maxReverse=pride?7.2:gt?12:10.5;
    const accel=pride?2.45:gt?6.4:5.2;
    const braking=pride?8.2:gt?12.2:10.5;
    if(input.throttle>0) {
      if(speed<0) speed=Math.min(0,speed+braking*dt);
      else speed+=accel*(1-Math.pow(Math.min(speed/maxForward,1),1.45)*.72)*dt;
    } else if(input.throttle<0) {
      if(speed>0) speed=Math.max(0,speed-braking*dt);
      else speed-= (pride?2.0:3.0)*dt;
    } else {
      speed*=Math.pow(.992,dt*60);
    }
    if(input.handbrake) speed*=Math.pow(.86,dt*60);
    speed=THREE.MathUtils.clamp(speed,-maxReverse,maxForward);
    if(Math.abs(speed)<.04 && input.throttle===0) speed=0;

    const direction=speed<-.15?-1:1;
    const speedFactor=THREE.MathUtils.clamp(Math.abs(speed)/7,0,1);
    const maxYaw=pride?.76:gt?.82:.94;
    car.rotation.y += input.steer*maxYaw*(.12+speedFactor*.88)*direction*dt;
    const previousPosition=car.position.clone();
    const forwardDir=new THREE.Vector3(0,0,-1).applyQuaternion(car.quaternion);
    car.position.addScaledVector(forwardDir,speed*dt);
    let hitBuilding=false;
    for(const b of buildingBounds) {
      if(car.position.x>b.minX-1.0 && car.position.x<b.maxX+1.0 && car.position.z>b.minZ-1.8 && car.position.z<b.maxZ+1.8){hitBuilding=true;break;}
    }
    if(hitBuilding){car.position.copy(previousPosition);speed*=-.12;}
    car.position.x=THREE.MathUtils.clamp(car.position.x,-680,680);
    car.position.z=THREE.MathUtils.clamp(car.position.z,-680,680);

    const bodyRoll=-input.steer*Math.min(Math.abs(speed)/44,1)*.055;
    car.rotation.z=THREE.MathUtils.damp(car.rotation.z,bodyRoll,4.6,dt);
    car.position.y=THREE.MathUtils.damp(car.position.y,Math.abs(speed)>2?Math.sin(performance.now()*.003)*Math.min(Math.abs(speed)/65,1)*.009:0,5,dt);
    wheels.forEach(w=>{
      if(w.front) w.group.rotation.y=THREE.MathUtils.damp(w.group.rotation.y,-input.steer*.34,9,dt);
      w.tire.rotation.x-=speed*dt/.385;
    });
    steeringWheel.rotation.z=THREE.MathUtils.damp(steeringWheel.rotation.z,-input.steer*.28,8,dt);
    $('speed-value').textContent=String(Math.round(Math.abs(speed)*3.6)).padStart(3,'0');
    updateAudio();
  }

  function updateCamera(dt) {
    if(cameraMode===3) {
      const eye = selectedVehicle === 'gt' ? new THREE.Vector3(-.34,.91,-.10) : new THREE.Vector3(-.43,1.48,-.25);
      const target = selectedVehicle === 'gt' ? new THREE.Vector3(-.34,.90,-18) : new THREE.Vector3(-.43,1.47,-18);
      const driverEye=car.localToWorld(eye);
      const lookTarget=car.localToWorld(target);
      camera.position.copy(driverEye);
      camera.lookAt(lookTarget);
      camera.fov=76;
      camera.updateProjectionMatrix();
      return;
    }
    camera.fov= cameraMode===1 ? 66 : 61;
    camera.updateProjectionMatrix();
    const offsets=[new THREE.Vector3(0,6.3,13.5),new THREE.Vector3(0,3.8,8.3),new THREE.Vector3(0,11.5,21)];
    const offset=offsets[cameraMode].clone();
    offset.applyAxisAngle(new THREE.Vector3(0,1,0),car.rotation.y+cameraYaw);
    const targetPos=car.position.clone().add(offset);
    camera.position.lerp(targetPos,1-Math.exp(-4.6*dt));
    const look=car.position.clone().add(new THREE.Vector3(0,cameraMode===1?1.25:1.05,0));
    camera.lookAt(look);
  }

  function drawMinimap() {
    const ctx = mapCtx;
    const w = mapCanvas.width, h = mapCanvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#101a25'; ctx.fillRect(0, 0, w, h);
    const range = 760;
    const px = (x) => w / 2 + x / range * w;
    const py = (z) => h / 2 + z / range * h;
    ctx.strokeStyle = '#505b63'; ctx.lineWidth = 5;
    for (const p of roadPositions) {
      ctx.beginPath(); ctx.moveTo(px(p), 0); ctx.lineTo(px(p), h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, py(p)); ctx.lineTo(w, py(p)); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(221,231,236,.18)'; ctx.lineWidth = 1;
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
    ctx.strokeStyle = 'rgba(255,255,255,.25)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(w/2,h/2,w/2-2,0,Math.PI*2); ctx.stroke();
  }

  function resize() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, width < 800 ? 1.5 : 2));
    renderer.setSize(width, height);
  }
  window.addEventListener('resize', resize);

  // First render and loading screen handoff.
  updateCamera(1 / 60);
  renderer.render(scene, camera);
  $('loading').classList.add('done');

  function animate() {
    requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.04);
    if (!paused) {
      updateCar(dt);
      updateCamera(dt);
      if (performance.now() - lastMapPaint > 140) {
        drawMinimap();
        lastMapPaint = performance.now();
      }
    }
    renderer.render(scene, camera);
  }
  animate();
}

boot().catch((error) => {
  console.error('CITY DRIVE boot failed:', error);
  $('loading')?.classList.add('done');
  $('error-message')?.classList.remove('hidden');
  const details = $('error-details');
  if (details) {
    const message = error?.message || String(error);
    details.textContent = message;
  }
});
