const $ = (id) => document.getElementById(id);

async function boot() {
  let THREE;
  try {
    THREE = await import('https://cdn.jsdelivr.net/npm/three@0.169.0/build/three.module.js');
  } catch (primaryError) {
    console.warn('jsDelivr failed; trying unpkg', primaryError);
    THREE = await import('https://unpkg.com/three@0.169.0/build/three.module.js');
  }
  const canvas = $('game-canvas');
  const webgl2 = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
  if (!webgl2) {
    throw new Error('مرورگر یا کارت گرافیک شما از WebGL 2 پشتیبانی نمی‌کند. از Chrome یا Edge به‌روز استفاده کن و Hardware Acceleration را روشن کن.');
  }
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xa6b6c5);
  scene.fog = new THREE.FogExp2(0xa6b6c5, 0.00058);

  const isMobile = window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 760;
  const renderer = new THREE.WebGLRenderer({ canvas, context: webgl2, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.35 : 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.info.autoReset = true;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;
  renderer.setClearColor(0xa6b6c5, 1);

  const camera = new THREE.PerspectiveCamera(61, window.innerWidth / window.innerHeight, 0.1, 2200);
  camera.position.set(0, 7, 15);

  const hemi = new THREE.HemisphereLight(0xc8d7e7, 0x37402f, 1.8);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffe2bf, 3.15);
  sun.position.set(-230, 330, -170);
  sun.castShadow = true;
  sun.shadow.mapSize.set(isMobile ? 1536 : 3072, isMobile ? 1536 : 3072);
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

  // Player vehicle.
  const car = new THREE.Group();
  const sportsBody = new THREE.Group();
  const prideBody = new THREE.Group();
  prideBody.visible = false;
  const carPaint = new THREE.MeshPhysicalMaterial({ color: 0x173b58, metalness: 0.72, roughness: 0.24, clearcoat: 0.9, clearcoatRoughness: 0.18 });
  const darkPaint = new THREE.MeshStandardMaterial({ color: 0x10171e, metalness: 0.52, roughness: 0.38 });
  const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x172b3b, metalness: 0.25, roughness: 0.1, transparent: true, opacity: 0.82, clearcoat: 1 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0x9ba8af, metalness: 0.88, roughness: 0.22 });
  const headlightMat = new THREE.MeshStandardMaterial({ color: 0xfff0cc, emissive: 0xffdf9c, emissiveIntensity: 2.5 });
  const tailMat = new THREE.MeshStandardMaterial({ color: 0x6c1012, emissive: 0xff1a12, emissiveIntensity: 1.3 });

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.62, 4.75), carPaint);
  chassis.position.y = 0.82; chassis.castShadow = true; chassis.receiveShadow = true; sportsBody.add(chassis);
  const hood = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.22, 1.18), carPaint);
  hood.position.set(0, 1.13, -1.55); hood.castShadow = true; sportsBody.add(hood);
  const rearDeck = new THREE.Mesh(new THREE.BoxGeometry(2.03, 0.2, 0.78), carPaint);
  rearDeck.position.set(0, 1.16, 1.85); sportsBody.add(rearDeck);
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.84, 2.22), carPaint);
  cabin.position.set(0, 1.55, 0.12); cabin.castShadow = true; sportsBody.add(cabin);
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.61, 0.66, 0.055), glassMat);
  windshield.position.set(0, 1.58, -1.005); windshield.rotation.x = -0.2; sportsBody.add(windshield);
  const rearGlass = new THREE.Mesh(new THREE.BoxGeometry(1.59, 0.59, 0.055), glassMat);
  rearGlass.position.set(0, 1.58, 1.23); rearGlass.rotation.x = 0.2; sportsBody.add(rearGlass);
  for (const side of [-1, 1]) {
    const sideWindow = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.59, 1.65), glassMat);
    sideWindow.position.set(side * 0.867, 1.57, 0.11); sportsBody.add(sideWindow);
    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.16, 0.3), darkPaint);
    mirror.position.set(side * 1.08, 1.46, -0.62); sportsBody.add(mirror);
  }
  const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.22, 0.25), darkPaint); frontBumper.position.set(0, 0.55, -2.37); sportsBody.add(frontBumper);
  const rearBumper = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.22, 0.25), darkPaint); rearBumper.position.set(0, 0.55, 2.37); sportsBody.add(rearBumper);
  const grill = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.25, 0.06), darkPaint); grill.position.set(0, 0.82, -2.405); sportsBody.add(grill);
  for (const side of [-1, 1]) {
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.2, 0.09), headlightMat); head.position.set(side * 0.72, 1.02, -2.4); sportsBody.add(head);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.18, 0.08), tailMat); tail.position.set(side * 0.72, 1.03, 2.4); sportsBody.add(tail);
  }

  car.add(sportsBody);

  // Procedural Saipa Pride 131 body: compact four-door sedan silhouette and recognizable front/rear details.
  const pridePaint = new THREE.MeshPhysicalMaterial({ color: 0xd9dfe0, metalness: 0.58, roughness: 0.3, clearcoat: 0.82, clearcoatRoughness: 0.2 });
  const prideTrim = new THREE.MeshStandardMaterial({ color: 0x171d22, metalness: 0.35, roughness: 0.48 });
  const prideGlass = new THREE.MeshPhysicalMaterial({ color: 0x152637, metalness: 0.22, roughness: 0.11, transparent: true, opacity: 0.84, clearcoat: 1 });
  const prideChrome = new THREE.MeshStandardMaterial({ color: 0xc3cbd0, metalness: 0.92, roughness: 0.19 });
  const prideHead = new THREE.MeshStandardMaterial({ color: 0xfff1cf, emissive: 0xffdfa0, emissiveIntensity: 2.2, roughness: 0.22 });
  const prideTail = new THREE.MeshStandardMaterial({ color: 0x7d1116, emissive: 0xf21e23, emissiveIntensity: 1.45, roughness: 0.3 });
  function prideBox(geometry, material, position, target = prideBody) { const m = new THREE.Mesh(geometry, material); m.position.set(...position); m.castShadow = true; m.receiveShadow = true; target.add(m); return m; }
  prideBox(new THREE.BoxGeometry(1.92, .54, 4.15), pridePaint, [0, .78, 0]); // main shell
  prideBox(new THREE.BoxGeometry(1.84, .2, 1.08), pridePaint, [0, 1.12, -1.48]); // hood
  prideBox(new THREE.BoxGeometry(1.82, .22, .78), pridePaint, [0, 1.13, 1.63]); // trunk
  prideBox(new THREE.BoxGeometry(1.68, .78, 2.2), pridePaint, [0, 1.42, .04]); // cabin
  prideBox(new THREE.BoxGeometry(1.48, .16, 1.52), pridePaint, [0, 1.88, .05]); // roof
  // Sloped front/rear glass and four side windows.
  const pWind = prideBox(new THREE.BoxGeometry(1.53, .59, .055), prideGlass, [0, 1.55, -.99]); pWind.rotation.x = -.3;
  const pRearGlass = prideBox(new THREE.BoxGeometry(1.51, .53, .055), prideGlass, [0, 1.55, 1.13]); pRearGlass.rotation.x = .27;
  for (const side of [-1, 1]) {
    prideBox(new THREE.BoxGeometry(.045, .48, .72), prideGlass, [side * .846, 1.58, -.48]);
    prideBox(new THREE.BoxGeometry(.045, .48, .76), prideGlass, [side * .846, 1.58, .38]);
    prideBox(new THREE.BoxGeometry(.055, .62, .075), prideTrim, [side * .852, 1.56, -.03]);
    prideBox(new THREE.BoxGeometry(.06, .48, .075), prideTrim, [side * .852, 1.56, -.9]);
    prideBox(new THREE.BoxGeometry(.06, .48, .075), prideTrim, [side * .852, 1.56, .9]);
    prideBox(new THREE.BoxGeometry(.21, .14, .26), prideTrim, [side * .99, 1.43, -.83]); // mirrors
    prideBox(new THREE.BoxGeometry(.025, .48, 1.12), prideChrome, [side * .966, .98, .04]); // door strip
  }
  prideBox(new THREE.BoxGeometry(1.98, .2, .22), prideTrim, [0, .55, -2.12]);
  prideBox(new THREE.BoxGeometry(1.98, .2, .22), prideTrim, [0, .55, 2.12]);
  prideBox(new THREE.BoxGeometry(.78, .22, .055), prideTrim, [0, .84, -2.09]); // grille
  prideBox(new THREE.BoxGeometry(.15, .12, .035), prideChrome, [0, .86, -2.13]); // badge
  for (const side of [-1, 1]) {
    prideBox(new THREE.BoxGeometry(.46, .22, .065), prideHead, [side * .69, 1.02, -2.105]);
    prideBox(new THREE.BoxGeometry(.34, .2, .07), prideTail, [side * .71, 1.0, 2.105]);
    prideBox(new THREE.BoxGeometry(.12, .12, .08), prideChrome, [side * .71, .72, -2.13]);
  }
  // Subtle door handles, seams and rear plate.
  for (const side of [-1, 1]) {
    for (const z of [-.56, .57]) prideBox(new THREE.BoxGeometry(.12, .035, .055), prideChrome, [side * .976, 1.31, z]);
  }
  prideBox(new THREE.BoxGeometry(.48, .12, .035), prideChrome, [0, .86, 2.11]);
  car.add(prideBody);
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x101215, roughness: 0.82 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xa2abb0, metalness: 0.88, roughness: 0.26 });
  const wheels = [];
  for (const x of [-1.02, 1.02]) {
    for (const z of [-1.42, 1.42]) {
      const wheelGroup = new THREE.Group();
      wheelGroup.position.set(x, 0.48, z);
      const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.34, 24), wheelMat);
      tire.rotation.z = Math.PI / 2; tire.castShadow = true; wheelGroup.add(tire);
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, 0.355, 16), rimMat);
      rim.rotation.z = Math.PI / 2; wheelGroup.add(rim);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.37, 12), darkPaint);
      hub.rotation.z = Math.PI / 2; wheelGroup.add(hub);
      car.add(wheelGroup);
      wheels.push({ group: wheelGroup, tire, front: z < 0 });
    }
  }
  car.position.set(-114, 0, 15);
  car.rotation.y = 0;
  car.traverse(o => { if (o.isMesh) { o.castShadow = true; } });
  scene.add(car);

  const shadowPlane = new THREE.Mesh(new THREE.CircleGeometry(2.1, 24), new THREE.MeshBasicMaterial({ color: 0x080c11, transparent: true, opacity: 0.22, depthWrite: false }));
  shadowPlane.rotation.x = -Math.PI / 2; shadowPlane.position.y = 0.04; shadowPlane.scale.set(1.15, 1.9, 1); car.add(shadowPlane);

  // Subtle lane-side markings and a central roundabout landmark.
  const plaza = new THREE.Mesh(new THREE.CylinderGeometry(10.5, 10.5, 0.16, 48), mat(0x4c555b, 0.8, 0.15));
  plaza.position.set(120, 0.16, 120); plaza.receiveShadow = true; scene.add(plaza);
  const plazaRing = new THREE.Mesh(new THREE.TorusGeometry(8.2, 0.14, 8, 64), chromeMat);
  plazaRing.rotation.x = Math.PI / 2; plazaRing.position.set(120, 0.28, 120); scene.add(plazaRing);
  const centerPlanter = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.8, 1.1, 24), mat(0x303b36, 0.95));
  centerPlanter.position.set(120, 0.72, 120); scene.add(centerPlanter);
  addTree(120, 120, 0.72);

  // Driving simulation.
  const keys = Object.create(null);
  const input = { steer: 0, throttle: 0, brake: 0, handbrake: false };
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
    selectedVehicle = type === 'pride' ? 'pride' : 'sport';
    sportsBody.visible = selectedVehicle === 'sport';
    prideBody.visible = selectedVehicle === 'pride';
    document.querySelectorAll('[data-vehicle]').forEach(button => button.classList.toggle('active', button.dataset.vehicle === selectedVehicle));
    $('vehicle-name').textContent = selectedVehicle === 'pride' ? 'SAIPA PRIDE 131' : 'SPORT COUPE';
    if (notify) toast(selectedVehicle === 'pride' ? 'پراید ۱۳۱ انتخاب شد' : 'کوپه اسپرت انتخاب شد');
  }
  function toggleVehicle() { selectVehicle(selectedVehicle === 'sport' ? 'pride' : 'sport'); }

  function setPaused(value) {
    paused = value;
    $('pause-screen').classList.toggle('visible', value && !$('start-screen').classList.contains('visible'));
    $('hud').classList.toggle('hidden', value || $('start-screen').classList.contains('visible'));
    $('touch-controls').classList.toggle('hidden', value || $('start-screen').classList.contains('visible'));
    if (!value) clock.getDelta();
  }

  function resetCar() {
    car.position.set(-114, 0, 15);
    car.rotation.set(0, 0, 0);
    speed = 0;
    toast('به نقطه شروع برگشتی');
  }

  function setCameraMode() {
    cameraMode = (cameraMode + 1) % 3;
    const labels = ['نمای تعقیبی', 'نمای نزدیک', 'نمای سینمایی'];
    toast(labels[cameraMode]);
  }

  window.addEventListener('keydown', (event) => {
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.code)) event.preventDefault();
    keys[event.code] = true;
    if (event.code === 'Escape') {
      if ($('start-screen').classList.contains('visible')) return;
      setPaused(!paused);
    }
    if (!event.repeat && event.code === 'KeyC') setCameraMode();
    if (!event.repeat && event.code === 'KeyV') toggleVehicle();
    if (!event.repeat && event.code === 'KeyR') resetCar();
  });
  window.addEventListener('keyup', (event) => { keys[event.code] = false; });
  window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; });

  $('start-button').addEventListener('click', () => {
    $('start-screen').classList.remove('visible');
    $('hud').classList.remove('hidden');
    if (window.matchMedia('(pointer: coarse)').matches) $('touch-controls').classList.remove('hidden');
    paused = false;
    clock.getDelta();
    toast('با W A S D رانندگی کن');
  });
  $('pause-button').addEventListener('click', () => setPaused(true));
  $('resume-button').addEventListener('click', () => setPaused(false));
  $('restart-button').addEventListener('click', () => { resetCar(); setPaused(false); });
  $('camera-button').addEventListener('click', setCameraMode);
  $('vehicle-button').addEventListener('click', toggleVehicle);
  document.querySelectorAll('[data-vehicle]').forEach(button => button.addEventListener('click', () => selectVehicle(button.dataset.vehicle)));
  selectVehicle('sport', false);

  // Touch input, also works with a mouse on desktop.
  const touchButtons = document.querySelectorAll('[data-control]');
  const touchMap = { left: 'left', right: 'right', forward: 'forward', brake: 'brake' };
  touchButtons.forEach(button => {
    const control = touchMap[button.dataset.control];
    const down = (e) => { e.preventDefault(); button.setPointerCapture?.(e.pointerId); input[control] = true; };
    const up = (e) => { e.preventDefault(); input[control] = false; };
    button.addEventListener('pointerdown', down);
    button.addEventListener('pointerup', up);
    button.addEventListener('pointercancel', up);
    button.addEventListener('lostpointercapture', up);
  });

  function readControls() {
    const left = keys.KeyA || keys.ArrowLeft || input.left;
    const right = keys.KeyD || keys.ArrowRight || input.right;
    const forward = keys.KeyW || keys.ArrowUp || input.forward;
    const reverse = keys.KeyS || keys.ArrowDown;
    const brake = keys.Space || input.brake;
    input.steer = (left ? -1 : 0) + (right ? 1 : 0);
    input.throttle = forward ? 1 : reverse ? -0.62 : 0;
    input.brake = brake ? 1 : 0;
    input.handbrake = Boolean(brake);
  }

  function updateCar(dt) {
    readControls();
    const maxForward = selectedVehicle === 'pride' ? 43 : 62;
    const maxReverse = selectedVehicle === 'pride' ? 13 : 18;
    const acceleration = selectedVehicle === 'pride' ? 17.5 : 27;
    if (input.throttle > 0) speed += acceleration * dt;
    else if (input.throttle < 0) speed -= (selectedVehicle === 'pride' ? 12 : 18) * dt;
    else speed *= Math.pow(input.handbrake ? 0.91 : 0.982, dt * 60);
    if (input.handbrake) speed *= Math.pow(0.88, dt * 60);
    speed = THREE.MathUtils.clamp(speed, -maxReverse, maxForward);
    if (Math.abs(speed) < 0.05 && input.throttle === 0) speed = 0;

    const speedFactor = THREE.MathUtils.clamp(Math.abs(speed) / 16, 0.18, 1.2);
    const steeringResponse = input.steer * 1.42 * speedFactor * dt * (speed >= 0 ? 1 : -1);
    car.rotation.y += steeringResponse;

    const previousPosition = car.position.clone();
    const forwardDir = new THREE.Vector3(0, 0, -1).applyQuaternion(car.quaternion);
    car.position.addScaledVector(forwardDir, speed * dt);
    // Basic solid-building collision so the vehicle cannot drive through city blocks.
    let hitBuilding = false;
    for (const b of buildingBounds) {
      if (car.position.x > b.minX && car.position.x < b.maxX && car.position.z > b.minZ && car.position.z < b.maxZ) {
        hitBuilding = true;
        break;
      }
    }
    if (hitBuilding) {
      car.position.copy(previousPosition);
      speed *= -0.16;
    }
    // Keep the playable district bounded without a hard world edge in view.
    car.position.x = THREE.MathUtils.clamp(car.position.x, -680, 680);
    car.position.z = THREE.MathUtils.clamp(car.position.z, -680, 680);

    const bodyRoll = -input.steer * Math.min(Math.abs(speed) / 58, 1) * 0.035;
    car.rotation.z = THREE.MathUtils.damp(car.rotation.z, bodyRoll, 5, dt);
    car.position.y = Math.sin(performance.now() * 0.004) * Math.min(Math.abs(speed) / 58, 1) * 0.018;
    wheels.forEach(w => {
      if (w.front) w.group.rotation.y = THREE.MathUtils.damp(w.group.rotation.y, input.steer * 0.34, 8, dt);
      w.tire.rotation.x -= speed * dt / 0.48;
    });
    $('speed-value').textContent = String(Math.round(Math.abs(speed) * 3.6)).padStart(3, '0');
  }

  function updateCamera(dt) {
    const offsets = [new THREE.Vector3(0, 6.3, 13.5), new THREE.Vector3(0, 3.8, 8.3), new THREE.Vector3(0, 11.5, 21)];
    const offset = offsets[cameraMode].clone();
    offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), car.rotation.y + cameraYaw);
    const targetPos = car.position.clone().add(offset);
    camera.position.lerp(targetPos, 1 - Math.exp(-4.6 * dt));
    const look = car.position.clone().add(new THREE.Vector3(0, cameraMode === 1 ? 1.35 : 1.05, 0));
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
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, width < 800 ? 1.35 : 1.7));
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
    const isNetwork = /fetch|network|import|load|failed|resolve/i.test(message);
    details.textContent = message + (isNetwork ? ' — اینترنت را بررسی کن؛ دسترسی به jsDelivr یا unpkg برای دریافت Three.js لازم است.' : ' اگر خطا ادامه داشت، مرورگر را به‌روز کن و Hardware Acceleration را فعال کن.');
  }
});
