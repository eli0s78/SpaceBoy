import * as THREE from 'three';
import { EffectComposer, RenderPass, EffectPass, BloomEffect, VignetteEffect, ChromaticAberrationEffect } from 'postprocessing';
import { createAudio } from './audio.js';
import { WORDS, PREFIXES } from './words.js';
import { createNebulaMesh, randomizeNebula, updateNebula } from './nebula.js';
import { createMusic } from './music.js';

const TAU = Math.PI * 2;
const rand = (a, b) => Math.random() * (b - a) + a;
const pick = (a) => a[Math.floor(Math.random() * a.length)];

const FONT = "'Bubblegum Sans', 'Comic Sans MS', cursive";
function getFont(text) {
  // Use Comic Sans explicitly for Greek characters as requested
  if (/[α-ωΑ-Ω]/.test(text)) return "'Comic Sans MS', cursive";
  return FONT;
}

let scene, camera, renderer, clock, audio, music, starPoints, debugEl;
let composer, bloomEffect, chromaticEffect, equationParticles = [];
let fpsFrames = 0, fpsTime = 0, fpsValue = 0, perfSampleCount = 0;
const TIER_NAMES = ['LOW', 'MED', 'HIGH'];
const TIER_NEBULAE = [15, 30, 60];
const TIER_FW_PRIMARY = [10, 20, 40];
const TIER_FW_SECONDARY = [5, 10, 20];
const TIER_PLANET_RANGE = [[1, 3], [2, 5], [3, 7]];
const TIER_BLOOM = [0, 0.8, 1.2];
const TIER_PIXEL_RATIO = [1, 1.5, 2];
const perfState = { tier: 2, history: [], stableSince: 0, cooldown: 0 };
const flyingLetters = [], fireworkParticles = [], wordCelebs = [], nebulae = [], nebulaStarClouds = [], skyboxes = [];
const exitKeys = new Set();
const SKY_LEVELS = [
  { texture: '/textures/8k_stars_milky_way.jpg', rotX: -0.0480, rotY: 1.6260, rotZ: 0 },
  { texture: '/textures/silver_and_gold_nebulae_3.jpg', rotX: 0, rotY: 0, rotZ: 0 },
  { texture: '/textures/silver_and_gold_nebulae_1.jpg', rotX: 0.0930, rotY: -2.3850, rotZ: -3.2190 },
  { texture: '/textures/starmap_random_2020_8k.jpg', rotX: 0.3300, rotY: -0.5130, rotZ: -0.8340 },
  { texture: '/textures/hdri-black-holes-panoramas.jpg' },  // 4+ → random rot & hue
];
const SKY_TINTS = [
  [1.0, 1.0, 1.0],      // natural
  [0.6, 0.7, 1.0],      // cool blue
  [1.0, 0.8, 0.6],      // warm golden
  [0.6, 1.0, 0.7],      // green aurora
  [0.85, 0.6, 1.0],     // purple
  [0.5, 0.9, 1.0],      // teal
  [1.0, 0.6, 0.5],      // warm red
  [0.9, 1.0, 0.6],      // lime
];
let skyTextures = [], skyLevelIdx = 0;
const MIN_ROT = Math.PI / 3; // 60 degrees minimum for random levels
function skyLevelConfig(idx) {
  if (idx < SKY_LEVELS.length - 1) {
    const lv = SKY_LEVELS[idx];
    return { texIdx: idx, rotX: lv.rotX, rotY: lv.rotY, rotZ: lv.rotZ || 0, tint: pick(SKY_TINTS) };
  }
  // Level 4+ → black holes texture, random rotation (≥60° each axis), random hue
  const sign = () => Math.random() < 0.5 ? 1 : -1;
  const hue = Math.random();
  const c = new THREE.Color().setHSL(hue, rand(0.3, 0.7), rand(0.4, 0.7));
  return {
    texIdx: SKY_LEVELS.length - 1,
    rotX: sign() * rand(MIN_ROT, Math.PI),
    rotY: sign() * rand(MIN_ROT, Math.PI),
    rotZ: sign() * rand(MIN_ROT, Math.PI),
    tint: [c.r, c.g, c.b],
  };
}
const EQUATIONS = [
  'E=mc²', 'a²+b²=c²', 'F=ma', 'πr²', 'sin²θ+cos²θ=1',
  'V=IR', 'PV=nRT', 'x=(-b±√(b²-4ac))/2a', 'eiπ+1=0',
  'f(x)=x²', '∫x dx', 'lim x→0', 'log(x)', '√x', '∞'
];

// Global variables
let keyBuf = "", pendingWord = null, shakeDecay = 0, letterSeq = 0;
const BASE_SPEED = 15, MAX_SPEED = 100;
let speedBonus = 0, targetBonus = 0, lastKeyTime = 0;
let devMode = false, devSpeed = BASE_SPEED, devRotX = -0.0480, devRotY = 1.6260, devRotZ = 0, devLMB = false, devLastSky = null;
let numberSeqCount = 0; // Track consecutive numbers

// Shared shaders (used by firework particles)
const starVert = `
  attribute float size; attribute vec3 customColor; varying vec3 vColor;
  void main() { vColor = customColor; vec4 mv = modelViewMatrix * vec4(position,1.0);
    gl_PointSize = size * (300.0 / -mv.z); gl_Position = projectionMatrix * mv; }
`;
const starFrag = `
  uniform float uFade;
  varying vec3 vColor;
  void main() { float d = length(gl_PointCoord - vec2(0.5));
    if (d > 0.5) discard; float a = (1.0 - smoothstep(0.0, 0.5, d)) * uFade;
    gl_FragColor = vec4(vColor, a); }
`;

// Star streak shaders — instanced quads with perspective-correct width
const starStreakVert = `
  attribute vec3 aPos;
  attribute vec3 aColor;
  uniform float uStreakLen;
  uniform vec2 uResolution;
  varying vec3 vColor;
  varying float vT;
  varying float vAcross;
  varying float vDistFade;
  void main() {
    vec3 front = aPos;
    vec3 trail = aPos + vec3(0.0, 0.0, -uStreakLen);
    vec4 frontView = modelViewMatrix * vec4(front, 1.0);
    float viewDist = -frontView.z;
    vDistFade = smoothstep(800.0, 200.0, viewDist);
    vec4 frontClip = projectionMatrix * frontView;
    vec4 trailClip = projectionMatrix * modelViewMatrix * vec4(trail, 1.0);
    vec2 frontPx = frontClip.xy / frontClip.w * uResolution * 0.5;
    vec2 trailPx = trailClip.xy / trailClip.w * uResolution * 0.5;
    vec2 delta = trailPx - frontPx;
    float screenLen = length(delta);
    float minLen = 2.0;
    vec2 dir = screenLen > 0.001 ? delta / screenLen : vec2(0.0, 1.0);
    vec2 perp = vec2(-dir.y, dir.x);
    float t = position.y;
    vec4 center = mix(frontClip, trailClip, t);
    if (screenLen < minLen) {
      float pad = (minLen - screenLen) * 0.5;
      float push = t < 0.5 ? -1.0 : 1.0;
      center.xy += dir * push * pad * 2.0 * center.w / uResolution;
    }
    float taper = mix(1.0, 0.15, t);
    float pixelWidth = 2.0;
    vec2 offset = perp * position.x * pixelWidth * taper;
    center.xy += offset * 2.0 * center.w / uResolution;
    gl_Position = center;
    vColor = aColor;
    vT = t;
    vAcross = position.x;
  }
`;
const starStreakFrag = `
  varying vec3 vColor;
  varying float vT;
  varying float vAcross;
  varying float vDistFade;
  void main() {
    float brightness = 1.0 - vT * 0.95;
    float edgeFade = 1.0 - smoothstep(0.3, 0.5, abs(vAcross));
    gl_FragColor = vec4(vColor * brightness * vDistFade, brightness * edgeFade * vDistFade);
  }
`;

// Preload renderer + textures while start screen is showing
renderer = new THREE.WebGLRenderer({ canvas: document.getElementById('game-canvas'), antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
{
  const loader = new THREE.TextureLoader();
  const texPromises = SKY_LEVELS.map(lv =>
    new Promise(resolve => loader.load(lv.texture, resolve)));
  Promise.all(texPromises).then(textures => {
    textures.forEach(t => { t.colorSpace = THREE.SRGBColorSpace; renderer.initTexture(t); });
    skyTextures = textures;
  });
}

function init() {
  clock = new THREE.Clock();
  scene = new THREE.Scene(); scene.background = new THREE.Color(0x020208);

  // Lighting: Global lights removed in favor of local Star lights

  camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 50000);
  camera.position.z = 793; // Start 793 units behind first skybox center (max safe distance for 75° FOV)

  // Create skybox spheres from preloaded textures (or wait if still loading)
  const buildSkyboxes = () => {
    const skyGeo = new THREE.SphereGeometry(1000, 48, 24);
    const sunGeo = new THREE.SphereGeometry(1, 32, 32); // Unit sphere, scaled to 20-30 in randomizeSolarSystem
    for (let i = 0; i < 3; i++) {
      const cfg = skyLevelConfig(i);
      const mat = new THREE.MeshBasicMaterial({
        map: skyTextures[cfg.texIdx], side: THREE.BackSide,
        depthWrite: false, depthTest: true, transparent: true,
        color: new THREE.Color(cfg.tint[0], cfg.tint[1], cfg.tint[2]),
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(skyGeo, mat);
      // Level 0 at Z=0, subsequent levels at -1600, -3200, etc.
      mesh.position.z = -i * 1600;
      mesh.rotation.set(cfg.rotX, cfg.rotY, cfg.rotZ);
      mesh.renderOrder = -2000;
      mesh.frustumCulled = false;
      mesh.userData.levelIdx = i;

      // Create solar system container (not rotated, positioned at skybox center)
      const solarSystem = new THREE.Group();
      solarSystem.position.z = mesh.position.z;
      scene.add(solarSystem);
      mesh.userData.solarSystem = solarSystem;

      // Create sun as CHILD of solar system container
      const sunMat = new THREE.MeshBasicMaterial({ color: 0xffdd44 });
      const sun = new THREE.Mesh(sunGeo, sunMat);
      sun.position.set(0, 0, 0); // At container center
      sun.frustumCulled = false;
      sun.castShadow = false;
      sun.receiveShadow = false;
      solarSystem.add(sun);
      mesh.userData.sun = sun;

      // Create PointLight inside sun (intensity 10000, no distance limit)
      const sunLight = new THREE.PointLight(0xffdd44, 10000, 0, 2.0);
      sunLight.position.set(0, 0, 0);
      sun.add(sunLight);
      mesh.userData.sunLight = sunLight;

      // Planets and other celestial bodies are generated by randomizeSolarSystem


      // Initialize solar system
      randomizeSolarSystem(mesh);

      scene.add(mesh); skyboxes.push(mesh);
    }
    skyLevelIdx = 3;
  };
  if (skyTextures.length) buildSkyboxes();
  else { const wait = setInterval(() => { if (skyTextures.length) { clearInterval(wait); buildSkyboxes(); } }, 50); }
  // Postprocessing pipeline
  composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  bloomEffect = new BloomEffect({
    mipmapBlur: true,
    luminanceThreshold: 0.15,
    luminanceSmoothing: 0.4,
    intensity: 1.2,
  });
  const vignetteEffect = new VignetteEffect({ darkness: 0.4 });
  chromaticEffect = new ChromaticAberrationEffect();
  composer.addPass(new EffectPass(camera, bloomEffect, vignetteEffect, chromaticEffect));
  createStars();
  // Spawn nebulae with companion star clusters, staggered across the visible range
  for (let i = 0; i < 60; i++) {
    const neb = createNebulaMesh();
    randomizeNebula(neb, camera.position.z);
    neb.position.z = camera.position.z - i * 20;
    scene.add(neb); nebulae.push(neb);
    const cloud = createNebulaStarCloud();
    scatterNebulaStars(cloud, neb);
    scene.add(cloud); nebulaStarClouds.push(cloud);
  }

  debugEl = document.createElement('div');
  debugEl.style.cssText = 'position:fixed;top:8px;left:8px;color:#0f0;font:13px monospace;z-index:999;pointer-events:none;text-shadow:0 0 4px #000';
  document.body.appendChild(debugEl);
  window.addEventListener('resize', onResize);
  document.getElementById('game-canvas').style.display = 'block';
}

const STAR_COLS = [new THREE.Color('#ffffff'), new THREE.Color('#88aaff'), new THREE.Color('#ffbb77'), new THREE.Color('#aaccff')];
function createStars() {
  const n = 1200;
  const geo = new THREE.InstancedBufferGeometry();
  // Base quad: position.y=0 is bright front tip, position.y=1 is dim trail
  const verts = new Float32Array([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0]);
  geo.setIndex([0, 2, 1, 1, 2, 3]);
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  // Per-instance attributes
  const positions = new Float32Array(n * 3), colors = new Float32Array(n * 3);
  const camZ = camera.position.z; // Use camera starting position
  for (let i = 0; i < n; i++) {
    positions[i * 3] = rand(-200, 200); positions[i * 3 + 1] = rand(-80, 80);
    positions[i * 3 + 2] = camZ - rand(5, 800); // Spread evenly from camera to 800 units ahead
    const cl = pick(STAR_COLS);
    colors[i * 3] = cl.r; colors[i * 3 + 1] = cl.g; colors[i * 3 + 2] = cl.b;
  }
  geo.setAttribute('aPos', new THREE.InstancedBufferAttribute(positions, 3));
  geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(colors, 3));
  const pr = Math.min(window.devicePixelRatio, 2);
  const mat = new THREE.ShaderMaterial({
    vertexShader: starStreakVert, fragmentShader: starStreakFrag,
    uniforms: {
      uStreakLen: { value: 0.5 },
      uResolution: { value: new THREE.Vector2(window.innerWidth * pr, window.innerHeight * pr) },
    },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  starPoints = new THREE.Mesh(geo, mat);
  starPoints.frustumCulled = false;
  scene.add(starPoints);
}

function createNebulaStarCloud() {
  const n = 40;
  const g = new THREE.BufferGeometry();
  const positions = new Float32Array(n * 3);
  const colors = new Float32Array(n * 3);
  const sizes = new Float32Array(n);
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setAttribute('customColor', new THREE.BufferAttribute(colors, 3));
  g.setAttribute('size', new THREE.BufferAttribute(sizes, 1));
  const pts = new THREE.Points(g, new THREE.ShaderMaterial({
    vertexShader: starVert, fragmentShader: starFrag,
    uniforms: { uFade: { value: 0 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  pts.frustumCulled = false;
  return pts;
}

function scatterNebulaStars(cloud, neb) {
  const pos = cloud.geometry.attributes.position.array;
  const cols = cloud.geometry.attributes.customColor.array;
  const szs = cloud.geometry.attributes.size.array;
  const n = pos.length / 3;
  const sx = neb.scale.x, sy = neb.scale.y;
  // Nebula palette colors for tinting some stars
  const nebCols = [
    neb.material.uniforms.uColor1.value,
    neb.material.uniforms.uColor2.value,
    neb.material.uniforms.uColor3.value,
  ];
  cloud.position.copy(neb.position);
  for (let i = 0; i < n; i++) {
    pos[i * 3] = rand(-sx * 0.5, sx * 0.5);
    pos[i * 3 + 1] = rand(-sy * 0.5, sy * 0.5);
    pos[i * 3 + 2] = rand(-30, 30);
    // 40% nebula-tinted, 60% standard star color
    const c = Math.random() < 0.4 ? pick(nebCols) : pick(STAR_COLS);
    const bright = Math.random() < 0.3 ? rand(1.3, 2.0) : 1.0;
    cols[i * 3] = Math.min(1, c.r * bright);
    cols[i * 3 + 1] = Math.min(1, c.g * bright);
    cols[i * 3 + 2] = Math.min(1, c.b * bright);
    szs[i] = rand(0.6, 2.5);
  }
  cloud.geometry.attributes.position.needsUpdate = true;
  cloud.geometry.attributes.customColor.needsUpdate = true;
  cloud.geometry.attributes.size.needsUpdate = true;
  cloud.geometry.attributes.size.needsUpdate = true;
  cloud.material.uniforms.uFade.value = 0;
}
// Helper to create procedural planet textures
function createPlanetTexture(type, colorBase) {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;

  // Fill base color
  ctx.fillStyle = '#' + colorBase.getHexString();
  ctx.fillRect(0, 0, w, h);

  if (type === 'gas') {
    // Gas Giant: Horizontal bands
    // Blur slightly for soft look
    ctx.filter = 'blur(4px)';
    const bands = Math.floor(rand(5, 15));
    for (let i = 0; i < bands; i++) {
      const y = rand(0, h);
      const th = rand(10, 50);
      // Vary color brightness/hue slightly
      const col = colorBase.clone().offsetHSL(rand(-0.05, 0.05), rand(-0.2, 0.2), rand(-0.1, 0.1));
      ctx.fillStyle = '#' + col.getHexString();
      ctx.fillRect(0, y, w, th);
    }
    // Add some turbulent noise overlay? Keep it simple for now.
  } else {
    // Rocky: Craters / Noise
    // Simple craters: darker circles
    const craters = Math.floor(rand(10, 30));
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    for (let i = 0; i < craters; i++) {
      const x = rand(0, w), y = rand(0, h), r = rand(5, 20);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.fill();
    }
    // Add noise grain
    const imgData = ctx.getImageData(0, 0, w, h);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (Math.random() - 0.5) * 20;
      d[i] = clamp(d[i] + n, 0, 255);
      d[i + 1] = clamp(d[i + 1] + n, 0, 255);
      d[i + 2] = clamp(d[i + 2] + n, 0, 255);
    }
    ctx.putImageData(imgData, 0, 0);
  }

  const tex = new THREE.CanvasTexture(canvas);
  return tex;
}

// Helper for procedural ring texture (concentric gradient strips)
function createRingTexture(colorBase) {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 512;
  const ctx = canvas.getContext('2d');
  const cx = 256, cy = 256;
  ctx.clearRect(0, 0, 512, 512);

  const innerR = 80;
  const outerR = 250;

  // Build radial gradient with distinct band-strip structure
  const gradient = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR);
  const numStops = Math.floor(rand(16, 30));
  for (let i = 0; i <= numStops; i++) {
    const t = i / numStops;
    const col = colorBase.clone().offsetHSL(rand(-0.04, 0.04), rand(-0.12, 0.12), rand(-0.12, 0.12));
    // Alternate opaque bands and transparent gaps for strip effect
    const isGap = Math.random() < 0.25;
    const alpha = isGap ? rand(0.0, 0.08) : rand(0.35, 0.9);
    gradient.addColorStop(t, `rgba(${Math.floor(col.r * 255)},${Math.floor(col.g * 255)},${Math.floor(col.b * 255)},${alpha})`);
  }

  // Fill annular region with gradient bands
  ctx.beginPath();
  ctx.arc(cx, cy, outerR, 0, TAU);
  ctx.arc(cx, cy, innerR, 0, TAU, true);
  ctx.fillStyle = gradient;
  ctx.fill();

  // Overlay fine bright/dark detail lines for strip texture
  for (let i = 0; i < 25; i++) {
    const r = rand(innerR + 2, outerR - 2);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.lineWidth = rand(0.5, 2.5);
    const bright = Math.random() < 0.5;
    ctx.strokeStyle = bright
      ? `rgba(255,255,255,${rand(0.06, 0.2)})`
      : `rgba(0,0,0,${rand(0.06, 0.15)})`;
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.center.set(0.5, 0.5);
  tex.rotation = 0;
  return tex;
}

// Soft radial glow texture for sun halo
function createGlowTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.15, 'rgba(255,240,200,0.6)');
  g.addColorStop(0.4, 'rgba(255,200,100,0.2)');
  g.addColorStop(0.7, 'rgba(255,150,50,0.05)');
  g.addColorStop(1, 'rgba(255,100,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  return tex;
}

// Starburst ray texture for sun light streaks
function createRayTexture() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 512;
  const ctx = c.getContext('2d');
  const cx = 256, cy = 256;
  ctx.clearRect(0, 0, 512, 512);
  const numRays = 8;
  for (let i = 0; i < numRays; i++) {
    const a = (i / numRays) * TAU;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(a);
    const g = ctx.createLinearGradient(0, 0, 256, 0);
    g.addColorStop(0, 'rgba(255,255,255,0.9)');
    g.addColorStop(0.2, 'rgba(255,230,180,0.4)');
    g.addColorStop(0.5, 'rgba(255,200,120,0.1)');
    g.addColorStop(1, 'rgba(255,150,50,0)');
    ctx.fillStyle = g;
    // Thin tapered ray
    ctx.beginPath();
    ctx.moveTo(0, -3);
    ctx.lineTo(256, -0.5);
    ctx.lineTo(256, 0.5);
    ctx.lineTo(0, 3);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(c);
  return tex;
}

const glowTex = createGlowTexture();
const rayTex = createRayTexture();

function createRing(innerRadius, outerRadius, color) {
  const geo = new THREE.RingGeometry(innerRadius, outerRadius, 64);
  const tex = createRingTexture(color);

  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.15,
    depthWrite: false
  });
  const mesh = new THREE.Mesh(geo, mat);
  return mesh;
}

function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }

const planetGeo = new THREE.SphereGeometry(1, 32, 32);
const coronaGeo = new THREE.SphereGeometry(1, 48, 48);

// --- Sun Corona Shaders ---
const coronaVert = `
uniform float uTime;
uniform float uSeed;
varying float vDisp;
varying float vFresnel;

// Compact 3-octave simplex noise
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}

float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0);
  const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy));
  vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz);
  vec3 l=1.0-g;
  vec3 i1=min(g.xyz,l.zxy);
  vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx;
  vec3 x2=x0-i2+C.yyy;
  vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(
    i.z+vec4(0.0,i1.z,i2.z,1.0))
    +i.y+vec4(0.0,i1.y,i2.y,1.0))
    +i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857;
  vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.0*floor(p*ns.z*ns.z);
  vec4 x_=floor(j*ns.z);
  vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy;
  vec4 y=y_*ns.x+ns.yyyy;
  vec4 h=1.0-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy);
  vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0;
  vec4 s1=floor(b1)*2.0+1.0;
  vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;
  vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x);
  vec3 p1=vec3(a0.zw,h.y);
  vec3 p2=vec3(a1.xy,h.z);
  vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x; p1*=norm.y; p2*=norm.z; p3*=norm.w;
  vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0);
  m=m*m;
  return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}

float fbm3(vec3 p){
  float v=0.0, a=0.5;
  for(int i=0;i<3;i++){ v+=a*snoise(p); p*=2.0; a*=0.5; }
  return v;
}

void main(){
  vec3 pos = position;
  vec3 n = normalize(normal);
  float t = uTime * 0.4;

  // Domain-warped noise for organic tendril shapes
  vec3 sp = pos * 2.0 + uSeed;
  float warp = fbm3(sp + vec3(t * 0.3, t * 0.2, t * 0.1));
  float disp = fbm3(sp + vec3(warp * 1.5, t * 0.15, warp));

  // Stronger displacement at equator-like regions for tendril variation
  float mask = 0.5 + 0.5 * abs(n.y);
  disp = max(0.0, disp) * 0.35 * mask;

  vDisp = disp;

  // Fresnel: how edge-on is this vertex?
  vec3 viewDir = normalize(cameraPosition - (modelMatrix * vec4(pos, 1.0)).xyz);
  vec3 worldNormal = normalize((modelMatrix * vec4(n, 0.0)).xyz);
  vFresnel = 1.0 - abs(dot(viewDir, worldNormal));

  // Base offset so corona sits just outside sun surface + tendrils on top
  pos += n * (disp + 0.03);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
`;

const coronaFrag = `
precision highp float;
uniform vec3 uColor;
varying float vDisp;
varying float vFresnel;

void main(){
  // Edge glow via Fresnel
  float edge = pow(vFresnel, 2.0);

  // Displacement-based brightness: more displaced = hotter
  float heat = smoothstep(0.0, 0.25, vDisp);

  // Combine: visible at edges and where tendrils extend
  float alpha = edge * 0.7 + heat * 0.5;
  alpha *= smoothstep(0.0, 0.05, vDisp + vFresnel * 0.3);

  // Color: base star color boosted, whiter at hot spots
  vec3 col = uColor * (1.0 + heat * 2.0);
  col = mix(col, vec3(1.0), heat * 0.3);

  gl_FragColor = vec4(col, alpha);
}
`;

// Randomize solar system children (creates planets/moons/rings)
function randomizeSolarSystem(skybox) {
  const sun = skybox.userData.sun;
  const solarSystem = skybox.userData.solarSystem;
  if (!sun || !solarSystem) return;

  // 1a. Cleanup sun's visual children (glow, corona) — keep PointLight
  for (let i = sun.children.length - 1; i >= 0; i--) {
    const child = sun.children[i];
    if (child.isPointLight) continue;
    sun.remove(child);
    if (child.geometry && child.geometry !== coronaGeo) child.geometry.dispose();
    if (child.material) {
      if (child.material.map && child.material.map !== glowTex && child.material.map !== rayTex)
        child.material.map.dispose();
      child.material.dispose();
    }
  }

  // 1b. Cleanup existing planets from solarSystem group (skip sun)
  for (let i = solarSystem.children.length - 1; i >= 0; i--) {
    const child = solarSystem.children[i];
    if (child === sun) continue; // Keep the sun

    solarSystem.remove(child);

    // Dispose geometry (only if not shared)
    if (child.geometry && child.geometry !== planetGeo) child.geometry.dispose();

    // Dispose material and textures
    if (child.material) {
      if (child.material.map) child.material.map.dispose();
      child.material.dispose();
    }

    // Dispose children (rings)
    if (child.children) {
      child.children.forEach(gc => {
        if (gc.geometry && gc.geometry !== planetGeo) gc.geometry.dispose();
        if (gc.material) {
          if (gc.material.map) gc.material.map.dispose();
          gc.material.dispose();
        }
      });
    }
  }

  // 2. Offset solar system from center (2/6 to 4/6 of skybox radius, never on camera path)
  const offsetDist = rand(1000 * 2 / 6, 1000 * 4 / 6); // 333-667 units
  const offsetAngle = rand(0, TAU);
  solarSystem.position.x = Math.cos(offsetAngle) * offsetDist;
  solarSystem.position.y = Math.sin(offsetAngle) * offsetDist;

  // 3. Scale entire solar system 3x
  solarSystem.scale.setScalar(3);

  // 4. Tilt orbital plane: 20-70° viewing angle (random per system)
  const tiltDeg = rand(20, 70);
  const tiltRad = tiltDeg * Math.PI / 180;
  solarSystem.rotation.x = tiltRad * (Math.random() < 0.5 ? 1 : -1);

  // 3. Randomize Sun Visuals
  // Sun is unit sphere scaled to 8-14 units
  const scale = rand(8, 14);
  sun.scale.setScalar(scale);

  const STAR_COLORS = [
    new THREE.Color(0xff4400), new THREE.Color(0xff6600), new THREE.Color(0xffaa00),
    new THREE.Color(0xffdd44), new THREE.Color(0xffffee), new THREE.Color(0xaaccff),
    new THREE.Color(0x6699ff)
  ];
  const starColor = pick(STAR_COLORS);
  // Boost sun color above 1.0 so bloom makes it glow visually
  sun.material.color.copy(starColor).multiplyScalar(3.0);

  // Lighting tuned for orbital distances 60-250 units
  const sl = skybox.userData.sunLight;
  if (sl) {
    sl.color.copy(starColor);
    sl.intensity = 90000; // 10000 * 9 to compensate for 3x group scale (inverse square law)
    sl.distance = 0;
    sl.decay = 2.0;
  }
  sun.position.set(0, 0, 0);

  // Sun glow halo (large soft sprite, additive blending)
  const glowMat = new THREE.SpriteMaterial({
    map: glowTex,
    color: starColor.clone().multiplyScalar(2.0),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const glow = new THREE.Sprite(glowMat);
  glow.scale.setScalar(5); // 5x sun radius in sun-local space
  sun.add(glow);

  // Sun corona — turbulent vertex displacement for plasma tendrils
  const coronaMat = new THREE.ShaderMaterial({
    vertexShader: coronaVert,
    fragmentShader: coronaFrag,
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: rand(0, 100) },
      uColor: { value: starColor.clone().multiplyScalar(2.0) },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const corona = new THREE.Mesh(coronaGeo, coronaMat);
  corona.scale.setScalar(1.0);
  sun.add(corona);
  skybox.userData.corona = corona;

  // 3. Generate New Planets
  const pr = TIER_PLANET_RANGE[perfState.tier];
  const count = Math.floor(rand(pr[0], pr[1] + 1));

  // Generate planet sizes first for collision-free spacing (1-8 units)
  const sizes = [];
  for (let i = 0; i < count; i++) sizes.push(rand(0.3, 3));

  // Effective radii: include ring extent for gas giants (size > 2)
  const effectiveRadii = sizes.map(s => (s > 2) ? s * 2.0 : s);

  // Calculate collision-free orbital distances (min 35, max 120)
  const MIN_ORBIT = 35;
  const MAX_ORBIT = 120;
  const dists = [MIN_ORBIT];
  if (count > 1) {
    const minGaps = [];
    for (let i = 0; i < count - 1; i++) {
      minGaps.push(effectiveRadii[i] + effectiveRadii[i + 1] + 5);
    }
    const totalMinGap = minGaps.reduce((a, b) => a + b, 0);
    const availableSpan = MAX_ORBIT - MIN_ORBIT;
    if (totalMinGap <= availableSpan) {
      const extra = (availableSpan - totalMinGap) / (count - 1);
      for (let i = 0; i < count - 1; i++) {
        dists.push(dists[i] + minGaps[i] + extra);
      }
    } else {
      // Scale gaps proportionally to fit
      const scaleFactor = availableSpan / totalMinGap;
      for (let i = 0; i < count - 1; i++) {
        dists.push(dists[i] + minGaps[i] * scaleFactor);
      }
    }
  }

  // Shared orbital plane tilt - Flat (XZ)
  const planeTiltX = 0;
  const planeTiltZ = 0;
  skybox.userData.planeTilt = { x: 0, z: 0 };

  const planets = [];

  dists.forEach((dist, idx) => {
    const size = sizes[idx];

    // Type: > 2 is Gas Giant
    const isGas = size > 2;
    const type = isGas ? 'gas' : 'rocky';

    // Planet Texturing
    const baseColor = new THREE.Color().setHSL(Math.random(), rand(0.3, 0.7), rand(0.3, 0.7));
    const tex = createPlanetTexture(type, baseColor);
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 });

    const planet = new THREE.Mesh(planetGeo, mat);
    planet.scale.setScalar(size);

    // Orbital Position (Flat XY plane - faces camera along Z)
    const angle = rand(0, TAU);
    const pos = new THREE.Vector3(dist, 0, 0);
    pos.applyAxisAngle(new THREE.Vector3(0, 0, 1), angle);
    planet.position.copy(pos);

    // Animation Data
    planet.userData.orbit = {
      dist, angle, tiltX: planeTiltX, tiltZ: planeTiltZ
    };

    // Rings for ~33% of gas giants (size > 2)
    if (size > 2 && Math.random() < 0.33) {
      const innerR = size * 1.2;
      const outerR = size * rand(1.5, 2.0);
      const ringTilt = rand(0.26, 0.52) * (Math.random() < 0.5 ? 1 : -1);

      // Visible ring
      const ring = createRing(innerR, outerR, baseColor.clone().multiplyScalar(0.8));
      ring.rotation.x = ringTilt;
      planet.add(ring);

      // Shadow segment: dark arc on ring where planet blocks sunlight
      const shadowArc = 0.5; // ~30° half-width
      const shadowGeo = new THREE.RingGeometry(innerR, outerR, 16, 1, -shadowArc, shadowArc * 2);
      const shadowMat = new THREE.MeshBasicMaterial({
        color: 0x000000,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.3,
        depthWrite: false
      });
      const shadow = new THREE.Mesh(shadowGeo, shadowMat);
      shadow.rotation.x = ringTilt;
      shadow.renderOrder = 1;
      planet.add(shadow);
      planet.userData.ringShadow = shadow;
    }

    solarSystem.add(planet);
    planets.push(planet);
  });

  skybox.userData.planets = planets;
}

function updateLevels(dt) {
  // 1. Recycle Skyboxes
  // Skyboxes are spaced by 1600, radius 1000 each.

  // Find current min Z (furthest forward)
  let minZ = 0;
  for (const sb of skyboxes) minZ = Math.min(minZ, sb.position.z);

  for (const sb of skyboxes) {
    // Recycle when skybox is 1200 units behind camera (> radius 1000, so camera has exited)
    if (sb.position.z > camera.position.z + 1200) {
      // Recycle!
      sb.position.z = minZ - 1600;
      minZ = sb.position.z;

      // Move solar system container to new skybox position
      if (sb.userData.solarSystem) {
        sb.userData.solarSystem.position.z = sb.position.z;
      }

      // Randomize skybox appearance
      const cfg = skyLevelConfig(skyLevelIdx);
      sb.userData.levelIdx = skyLevelIdx;
      skyLevelIdx++;
      if (skyTextures[cfg.texIdx]) sb.material.map = skyTextures[cfg.texIdx];
      sb.material.color.setRGB(cfg.tint[0], cfg.tint[1], cfg.tint[2]);
      sb.rotation.set(cfg.rotX, cfg.rotY, cfg.rotZ);

      // Randomize solar system
      randomizeSolarSystem(sb);
    }
  }
}


function spawnLetter(ch, isAlpha) {
  const cv = document.createElement('canvas'); cv.width = 128; cv.height = 128;
  const ctx = cv.getContext('2d'), hue = rand(0, 360);
  ctx.fillStyle = 'hsl(' + hue + ',100%,85%)'; ctx.shadowColor = 'hsl(' + hue + ',100%,60%)'; ctx.shadowBlur = 20;
  ctx.font = 'bold 90px ' + getFont(ch); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(ch, 64, 64); ctx.fillText(ch, 64, 64);
  const tex = new THREE.CanvasTexture(cv);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  const depth = rand(20, 50);
  // Spawn in periphery — avoid center, fill screen edges (resolution-aware)
  const halfH = Math.tan(camera.fov * Math.PI / 360) * depth;
  const halfW = halfH * camera.aspect;
  const angle = rand(0, TAU);
  const r = rand(0.35, 0.85);
  const x = Math.cos(angle) * r * halfW;
  const y = Math.sin(angle) * r * halfH;
  sp.position.set(x, y, camera.position.z - depth);
  sp.scale.set(3, 3, 3);
  sp.userData = {
    hue,
    baseX: x,
    baseY: y,
    depth,
    born: clock.elapsedTime,
    lifetime: rand(3, 5),
    isAlpha: !!isAlpha,
    seq: isAlpha ? letterSeq++ : -1,
    // Jellyfish wiggle: two layered sine waves per axis
    freqX1: rand(0.4, 0.8), ampX1: rand(1.5, 4), phaseX1: rand(0, TAU),
    freqX2: rand(1.2, 2.0), ampX2: rand(0.3, 0.8), phaseX2: rand(0, TAU),
    freqY1: rand(0.3, 0.6), ampY1: rand(1.0, 3), phaseY1: rand(0, TAU),
    freqY2: rand(0.9, 1.5), ampY2: rand(0.2, 0.6), phaseY2: rand(0, TAU),
    // Gentle scale pulse
    freqS: rand(0.5, 1.0), phaseS: rand(0, TAU),
  };
  scene.add(sp); flyingLetters.push(sp);
}

function spawnFirework(pos, hue, isSecondary, sound) {
  const n = isSecondary ? TIER_FW_SECONDARY[perfState.tier] : TIER_FW_PRIMARY[perfState.tier];
  const g = new THREE.BufferGeometry(), p = new Float32Array(n * 3), c = new Float32Array(n * 3), s = new Float32Array(n), vels = [];
  const spd = isSecondary ? rand(8, 25) : rand(15, 45);
  // Store positions relative to camera so camera movement doesn't affect them
  const camZ = camera.position.z;
  const relX = pos.x, relY = pos.y, relZ = pos.z - camZ;
  for (let i = 0; i < n; i++) {
    p[i * 3] = relX; p[i * 3 + 1] = relY; p[i * 3 + 2] = relZ;
    const cl = new THREE.Color().setHSL((hue + rand(-30, 30)) / 360, 1, 0.7);
    c[i * 3] = cl.r; c[i * 3 + 1] = cl.g; c[i * 3 + 2] = cl.b;
    s[i] = isSecondary ? rand(0.3, 0.8) : rand(0.5, 1.5);
    const a = rand(0, TAU), b = rand(0, Math.PI), v = rand(spd * 0.4, spd);
    vels.push(new THREE.Vector3(Math.sin(b) * Math.cos(a) * v, Math.sin(b) * Math.sin(a) * v, Math.cos(b) * v));
  }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setAttribute('customColor', new THREE.BufferAttribute(c, 3));
  g.setAttribute('size', new THREE.BufferAttribute(s, 1));
  const pts = new THREE.Points(g, new THREE.ShaderMaterial({
    vertexShader: starVert, fragmentShader: starFrag,
    uniforms: { uFade: { value: 1.0 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
  }));
  // 30-50% of primary particles will spawn secondary explosions
  const secondaryIndices = [];
  if (!isSecondary) {
    for (let i = 0; i < n; i++) if (Math.random() < rand(0.3, 0.5)) secondaryIndices.push(i);
  }
  const lifetime = rand(1, 3);
  pts.userData = {
    velocities: vels, life: 1, lifetime, age: 0,
    hue, secondary: secondaryIndices, secondaryFired: false
  };
  scene.add(pts); fireworkParticles.push(pts);
  if (sound === 'hat') audio.hat(); else if (isSecondary) audio.pop(); else audio.boom();
}

function celebrateWord(word, matchedSeqs) {
  // Explode any existing word celebrations
  for (const wc of wordCelebs) {
    for (const sp of wc.letters) {
      if (!sp.userData.exploded) {
        spawnFirework(sp.position, sp.userData.hue, false, 'hat');
        scene.remove(sp); sp.material.map.dispose(); sp.material.dispose();
        sp.userData.exploded = true;
      }
    }
  }
  wordCelebs.length = 0;
  // Explode the specific peripheral letters that formed this word
  if (matchedSeqs) {
    const seqSet = new Set(matchedSeqs);
    for (let i = flyingLetters.length - 1; i >= 0; i--) {
      const sp = flyingLetters[i];
      if (seqSet.has(sp.userData.seq)) {
        spawnFirework(sp.position, sp.userData.hue);
        scene.remove(sp); sp.material.map.dispose(); sp.material.dispose();
        flyingLetters.splice(i, 1);
      }
    }
  }
  const letters = word.toUpperCase().split('');
  const hue = rand(0, 360);
  // Spawn relative to camera to ensure centering even if camera slightly drifted
  const groupX = camera.position.x, groupY = camera.position.y;
  const spacing = 3.5;
  const offsetX = -(letters.length - 1) * spacing * 0.5;
  const born = clock.elapsedTime;
  const group = [];
  for (let i = 0; i < letters.length; i++) {
    const cv = document.createElement('canvas'); cv.width = 128; cv.height = 128;
    const ctx = cv.getContext('2d'), h = (hue + i * 30) % 360;
    ctx.fillStyle = 'hsl(' + h + ',100%,85%)'; ctx.shadowColor = 'hsl(' + h + ',100%,60%)'; ctx.shadowBlur = 25;
    ctx.font = 'bold 90px ' + getFont(letters[i]); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(letters[i], 64, 64); ctx.fillText(letters[i], 64, 64);
    const tex = new THREE.CanvasTexture(cv);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    sp.position.set(groupX + offsetX + i * spacing, groupY, camera.position.z - 20);
    sp.scale.set(4, 4, 4);
    const antDur = rand(0.5, 1.0);
    sp.userData = {
      born, hue: h,
      baseOffsetX: offsetX + i * spacing,
      // Staggered explosion: each letter detonates after the previous
      explodeAt: 3 + i * rand(0.15, 0.25),
      antDur,
      exploded: false,
      // Each letter gets its own wiggle
      freqX: rand(1.5, 3.0), ampX: rand(0.3, 0.8), phaseX: rand(0, TAU),
      freqY: rand(1.0, 2.5), ampY: rand(0.4, 1.0), phaseY: rand(0, TAU),
      freqR: rand(0.8, 2.0), ampR: rand(0.1, 0.25), phaseR: rand(0, TAU),
      freqS: rand(1.5, 3.0), phaseS: rand(0, TAU),
    };
    scene.add(sp); group.push(sp);
  }
  wordCelebs.push({ born, hue, groupX, groupY, vx: 0, vy: 0, letters: group });
  shakeDecay = 1; audio.celeb();
  if (music) music.onCeleb();
}

function spawnEquationBurst() {
  const count = rand(5, 10);
  for (let i = 0; i < count; i++) {
    const eq = EQUATIONS[Math.floor(rand(0, EQUATIONS.length))];
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.shadowColor = 'rgba(255, 255, 255, 0.5)'; ctx.shadowBlur = 10;
    // Equations may contain Greek letters (pi, theta..), fallback as well
    ctx.font = 'bold 40px ' + getFont(eq); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(eq, 128, 64);
    const tex = new THREE.CanvasTexture(cv);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));

    // Spawn ahead of camera
    const spreadXY = 60;
    sp.position.set(
      camera.position.x + rand(-spreadXY, spreadXY),
      camera.position.y + rand(-spreadXY, spreadXY),
      camera.position.z - rand(100, 300)
    );
    sp.scale.set(10, 5, 1); // Adjust scale as needed
    scene.add(sp);
    equationParticles.push(sp);
  }
}

function checkWords() {
  const buf = keyBuf; let found = null;
  // Check for words down to length 2 (supporting 2-letter words now)
  for (let l = Math.min(buf.length, 10); l >= 2; l--) { const sub = buf.slice(-l); if (WORDS.has(sub)) { found = sub; break; } }
  if (!found) return; if (pendingWord && found.length <= pendingWord.word.length) return;
  if (pendingWord) { clearTimeout(pendingWord.tid); pendingWord = null; }

  // Check if buffer contains a prefix for a *longer* word
  let isPrefix = false;
  // 1. Is the found word itself a prefix (e.g. "star" -> "start")?
  if (PREFIXES.has(found)) isPrefix = true;
  // 2. Is there a longer suffix in the buffer that is a valid prefix (e.g. "hone" for "honey" when "one" is found)?
  // Check up to length 15 (arbitrary limit for long words)
  const maxCheck = Math.min(buf.length, 15);
  for (let l = found.length + 1; l <= maxCheck; l++) {
    if (PREFIXES.has(buf.slice(-l))) { isPrefix = true; break; }
  }

  // Capture seq values of the alphabetic letters forming this word
  const alphaLetters = flyingLetters.filter(sp => sp.userData.isAlpha).sort((a, b) => a.userData.seq - b.userData.seq);
  const matchedSeqs = alphaLetters.slice(-found.length).map(sp => sp.userData.seq);

  const go = () => { celebrateWord(found, matchedSeqs); keyBuf = ""; pendingWord = null; };

  // Use a generous delay if it looks like a prefix, or even just to be safe?
  // User asked for increased time window. Let's use 1000ms if isPrefix is detected.
  // Ideally we should always wait a little bit (e.g. 200ms) to allow "s" to be typed for plural?
  // But if it's a known prefix, wait much longer.
  // Current issue: "one" vs "honey". "hone" is prefix.

  const delay = 1000;
  if (isPrefix) { const tid = setTimeout(go, delay); pendingWord = { word: found, tid }; }
  else {
    // Even if not a prefix, maybe wait a tiny bit to avoid accidental triggers?
    // But immediate feedback is good for non-extendable words.
    // "honey" -> "honeycomb"? If "honey" is word, check if "honey" is prefix.
    // If "honey" is NOT in PREFIXES (which it isn't unless "honey..." exists), go immediately.
    go();
  }
}

function onKey(e) {
  e.preventDefault(); e.stopPropagation();
  // Block system keys that would exit fullscreen
  if (e.key === 'F11' || e.key === 'Meta' || e.key === 'Escape') return;
  if (e.type === 'keyup') { exitKeys.delete(e.key); return; } if (e.type !== 'keydown') return;
  exitKeys.add(e.key);
  if (exitKeys.has('Control') && exitKeys.has('Shift') && exitKeys.has('Backspace')) {
    if (document.fullscreenElement) {
      if (navigator.keyboard && navigator.keyboard.unlock) navigator.keyboard.unlock();
      document.exitFullscreen().catch(() => { });
    } else {
      document.documentElement.requestFullscreen().then(() => {
        if (navigator.keyboard && navigator.keyboard.lock) navigator.keyboard.lock(['Escape', 'F11', 'MetaLeft', 'MetaRight']);
      }).catch(() => { });
    }
    return;
  }
  const k = e.key; let ch = '', isA = false;
  // Normalize: Uppercase and remove accents
  if (k.length === 1) {
    // Check if it's a letter (including Greek) or number
    // We allow a broader range to capture accented chars before normalization
    // Basic Latin, Greek, Numbers
    if (/[a-zA-Z0-9\u00C0-\u024F\u0370-\u03FF\u1F00-\u1FFF]/.test(k)) {
      // Normalize: decomposition, remove combining diacritics, uppercase
      ch = k.normalize('NFD').replace(/[\u0300-\u036f]/g, "").toUpperCase();

      // After normalization, is it a valid game character? (A-Z, 0-9, or Greek A-Omega)
      if (/[A-Z0-9Α-Ω]/.test(ch)) {
        isA = /[A-ZΑ-Ω]/.test(ch); // Alpha if letter
      } else {
        ch = ''; // invalid char after norm
      }
    }
  }

  if (!ch) {
    const mp = {
      ' ': '★', Enter: '♥', Backspace: '◄', Tab: '➜', ArrowUp: '↑', ArrowDown: '↓',
      ArrowLeft: '←', ArrowRight: '→', Shift: '⇧', Escape: '✦', Control: '⌃', Alt: '⌥'
    }; ch = mp[k] || '◆';

  }
  if (ch) {
    spawnLetter(ch, isA);

    // Number sequence tracking: Use new audio if number
    if (/[0-9]/.test(k)) {
      const val = parseInt(k, 10);
      const isNumpad = e.code.startsWith('Numpad');
      audio.number(val, isNumpad);
      numberSeqCount++;
      if (numberSeqCount > 4) {
        spawnEquationBurst();
        // Keep triggering on subsequent numbers
      }
    } else {
      audio.key();
      numberSeqCount = 0;
    }

    // Common game logic (speed, idle check, word check)
    targetBonus = Math.min(MAX_SPEED - BASE_SPEED, targetBonus + 1); lastKeyTime = clock.elapsedTime;
    if (isA) { keyBuf += ch; if (keyBuf.length > 20) keyBuf = keyBuf.slice(-20); checkWords(); }
  }
}

function onResize() {
  camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
  if (starPoints) { const pr = renderer.getPixelRatio(); starPoints.material.uniforms.uResolution.value.set(window.innerWidth * pr, window.innerHeight * pr); }
}

function applyPerfTier() {
  const t = perfState.tier;
  // Bloom
  bloomEffect.intensity = TIER_BLOOM[t];
  // Nebula visibility
  const activeNeb = TIER_NEBULAE[t];
  for (let i = 0; i < nebulae.length; i++) {
    const vis = i < activeNeb;
    nebulae[i].visible = vis;
    if (nebulaStarClouds[i]) nebulaStarClouds[i].visible = t > 0 && vis;
  }
  // Pixel ratio
  const cap = TIER_PIXEL_RATIO[t];
  const pr = Math.min(window.devicePixelRatio, cap);
  renderer.setPixelRatio(pr);
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
  if (starPoints) starPoints.material.uniforms.uResolution.value.set(window.innerWidth * pr, window.innerHeight * pr);
}

function updatePerfTier(elapsed, dt) {
  perfState.cooldown = Math.max(0, perfState.cooldown - dt);
  // Sample every 4th FPS measurement (every ~2 seconds since FPS measures every 0.5s)
  // This is called from the FPS counter block, so only runs every 0.5s
  perfSampleCount++;
  if (perfSampleCount < 4) return;
  perfSampleCount = 0;
  perfState.history.push(fpsValue);
  if (perfState.history.length > 5) perfState.history.shift();
  if (perfState.history.length < 2 || perfState.cooldown > 0) return;
  const avg = perfState.history.reduce((a, b) => a + b, 0) / perfState.history.length;
  if (avg < 50 && perfState.tier > 0) {
    perfState.tier--;
    perfState.history.length = 0;
    perfState.cooldown = 3;
    perfState.stableSince = elapsed;
    applyPerfTier();
  } else if (avg >= 58 && perfState.tier < 2 && elapsed - perfState.stableSince > 15) {
    perfState.tier++;
    perfState.history.length = 0;
    perfState.cooldown = 3;
    perfState.stableSince = elapsed;
    applyPerfTier();
  }
}

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05), elapsed = clock.elapsedTime;
  let currentSpeed;
  if (devMode) {
    currentSpeed = devSpeed;
  } else {
    if (elapsed - lastKeyTime > 3) targetBonus = Math.max(0, targetBonus - 2 * dt);
    speedBonus += (targetBonus - speedBonus) * Math.min(1, dt * 3);
    currentSpeed = BASE_SPEED + speedBonus;
  }
  const gameBPM = 60 + Math.round(currentSpeed);
  audio.setBPM(gameBPM); audio.tick(devMode);
  if (music) music.tick(currentSpeed, gameBPM);
  camera.position.z -= currentSpeed * dt;
  if (Math.random() < 0.01) console.log(`CamZ: ${camera.position.z.toFixed(0)}, SceneChildren: ${scene.children.length}`);
  updateLevels(dt);

  // Update planetary orbits + corona animation
  const rotAxis = new THREE.Vector3(0, 0, 1);
  skyboxes.forEach(sb => {
    // Animate corona
    if (sb.userData.corona) sb.userData.corona.material.uniforms.uTime.value = elapsed;

    const planets = sb.userData.planets;
    if (planets) {
      planets.forEach(planet => {
        const orbit = planet.userData.orbit;
        if (orbit) {
          const speed = 100.0 / Math.pow(orbit.dist, 1.5);
          orbit.angle += speed * dt;

          const pos = new THREE.Vector3(orbit.dist, 0, 0);
          pos.applyAxisAngle(rotAxis, orbit.angle);
          pos.applyEuler(new THREE.Euler(orbit.tiltX, 0, orbit.tiltZ));

          planet.position.copy(pos);

          if (planet.userData.ringShadow) {
            planet.userData.ringShadow.rotation.z = Math.atan2(pos.y, pos.x);
          }
        }
      });
    }
  });

  camera.rotation.z = 0; // Ensure no residual rotation

  if (shakeDecay > 0) {
    camera.position.x += rand(-0.5, 0.5) * shakeDecay; camera.position.y += rand(-0.5, 0.5) * shakeDecay;
    shakeDecay *= 0.95; if (shakeDecay < 0.01) shakeDecay = 0;
  }
  // Dampen camera drift to return to center
  camera.position.x *= 0.92;
  camera.position.y *= 0.92;

  // Animate equations
  for (let i = equationParticles.length - 1; i >= 0; i--) {
    const sp = equationParticles[i];
    // If passed camera (camera moves -Z, so if sprite Z > camera Z + buffer)
    if (sp.position.z > camera.position.z + 10) {
      scene.remove(sp); sp.material.map.dispose(); sp.material.dispose();
      equationParticles.splice(i, 1);
    }
  }
  // Star streaks: length scales from tiny dot to full scene depth at max speed
  // Capped at speed 50 per user request
  const effectiveStreakSpeed = Math.min(50, currentSpeed);
  const streakFactor = Math.max(0, (effectiveStreakSpeed - BASE_SPEED) / (MAX_SPEED - BASE_SPEED));
  const streakLen = 0.5 + Math.pow(streakFactor, 3) * 299.5;
  const starPos = starPoints.geometry.attributes.aPos.array;
  const starCol = starPoints.geometry.attributes.aColor.array;
  for (let i = 0; i < 1200; i++) {
    const ii = i * 3;
    if (starPos[ii + 2] > camera.position.z + 5) {
      starPos[ii] = rand(-200, 200); starPos[ii + 1] = rand(-80, 80); starPos[ii + 2] = camera.position.z - rand(750, 800);
      const cl = pick(STAR_COLS);
      starCol[ii] = cl.r; starCol[ii + 1] = cl.g; starCol[ii + 2] = cl.b;
    }
  }
  starPoints.geometry.attributes.aPos.needsUpdate = true;
  starPoints.geometry.attributes.aColor.needsUpdate = true;
  starPoints.material.uniforms.uStreakLen.value = streakLen;
  // Flying letters — jellyfish wiggle
  for (let i = flyingLetters.length - 1; i >= 0; i--) {
    const sp = flyingLetters[i], ud = sp.userData;
    const age = elapsed - ud.born;
    if (age >= ud.lifetime) {
      spawnFirework(sp.position, ud.hue); scene.remove(sp);
      sp.material.map.dispose(); sp.material.dispose(); flyingLetters.splice(i, 1); continue;
    }
    // Layered sine waves for organic drift
    sp.position.x = ud.baseX + Math.sin(elapsed * ud.freqX1 + ud.phaseX1) * ud.ampX1
      + Math.sin(elapsed * ud.freqX2 + ud.phaseX2) * ud.ampX2;
    sp.position.y = ud.baseY + Math.sin(elapsed * ud.freqY1 + ud.phaseY1) * ud.ampY1
      + Math.sin(elapsed * ud.freqY2 + ud.phaseY2) * ud.ampY2;
    sp.position.z = camera.position.z - ud.depth;
    // Gentle scale pulse
    const pulse = 1 + Math.sin(elapsed * ud.freqS + ud.phaseS) * 0.08;
    sp.scale.set(3 * pulse, 3 * pulse, 3 * pulse);
  }
  // Firework particles — camera-relative, fade over lifetime
  for (let i = fireworkParticles.length - 1; i >= 0; i--) {
    const pts = fireworkParticles[i], ud = pts.userData;
    ud.age += dt;
    if (ud.age >= ud.lifetime) {
      scene.remove(pts); pts.geometry.dispose(); pts.material.dispose();
      fireworkParticles.splice(i, 1); continue;
    }
    // Fade: particles with secondaries stay bright until after they fire, then fade
    const t = ud.age / ud.lifetime;
    if (ud.secondary.length > 0 && !ud.secondaryFired) {
      pts.material.uniforms.uFade.value = 1.0;
    } else {
      const fadeStart = ud.secondaryFired ? ud.age - ud.lifetime * 0.5 : ud.age;
      const fadeLen = ud.secondaryFired ? ud.lifetime * 0.5 : ud.lifetime;
      pts.material.uniforms.uFade.value = Math.pow(1 - Math.min(1, fadeStart / fadeLen), 3);
    }
    // Keep particles relative to camera
    pts.position.z = camera.position.z;
    const pa = pts.geometry.attributes.position.array;
    for (let j = 0; j < ud.velocities.length; j++) {
      const v = ud.velocities[j]; v.y -= 9.8 * dt * 0.3; v.multiplyScalar(0.97);
      pa[j * 3] += v.x * dt; pa[j * 3 + 1] += v.y * dt; pa[j * 3 + 2] += v.z * dt;
    }
    pts.geometry.attributes.position.needsUpdate = true;
    // Spawn secondary explosions at ~50% age
    if (!ud.secondaryFired && ud.secondary.length > 0 && ud.age > ud.lifetime * 0.5) {
      ud.secondaryFired = true;
      for (const idx of ud.secondary) {
        const sx = pa[idx * 3], sy = pa[idx * 3 + 1], sz = pa[idx * 3 + 2];
        spawnFirework(new THREE.Vector3(sx + camera.position.x, sy, sz + camera.position.z), ud.hue, true);
      }
    }
  }
  // Word celebrations — per-letter wiggle with staggered anticipation + explosion
  for (let i = wordCelebs.length - 1; i >= 0; i--) {
    const wc = wordCelebs[i], el = elapsed - wc.born;
    wc.groupX += wc.vx * dt; wc.groupY += wc.vy * dt;
    // Remove group once all letters have exploded
    let allDone = true;
    for (const sp of wc.letters) if (!sp.userData.exploded) { allDone = false; break; }
    if (allDone) { wordCelebs.splice(i, 1); continue; }
    for (const sp of wc.letters) {
      const ud = sp.userData;
      if (ud.exploded) continue;
      // Check if it's time to explode
      if (el >= ud.explodeAt) {
        spawnFirework(sp.position, ud.hue, false, 'hat');
        scene.remove(sp); sp.material.map.dispose(); sp.material.dispose();
        ud.exploded = true; continue;
      }
      const timeToExplode = ud.explodeAt - el;
      const inAnticipation = timeToExplode < ud.antDur;
      // Normal wiggle position
      // Shake effect (world space)
      const t = elapsed; // Use elapsed for wiggle phase
      const shakeX = Math.sin(t * ud.freqX + ud.phaseX) * ud.ampX;
      const shakeY = Math.sin(t * ud.freqY + ud.phaseY) * ud.ampY;
      const shakeR = Math.sin(t * ud.freqR + ud.phaseR) * ud.ampR;

      let px = wc.groupX + ud.baseOffsetX + shakeX;
      let py = wc.groupY + shakeY;
      let rot = shakeR;
      let sc = 4 * (1 + Math.sin(elapsed * ud.freqS + ud.phaseS) * 0.1);

      if (inAnticipation) {
        // t goes 0→1 as we approach explosion, eased with power curve
        const antT = 1 - timeToExplode / ud.antDur;
        const ease = antT * antT * antT;
        // Accelerating shake
        const shakeAmp = ease * 1.5;
        px += Math.sin(elapsed * 40) * shakeAmp;
        py += Math.sin(elapsed * 47) * shakeAmp;
        // Accelerating spin
        rot += elapsed * ease * 25;
        // Scale pumps up slightly before pop
        sc *= 1 + ease * 0.4;
      }
      sp.position.x = px; sp.position.y = py;
      sp.position.z = camera.position.z - 20;
      sp.material.rotation = rot;
      sp.scale.set(sc, sc, sc);
    }
  }
  // Find nearest sun for nebula illumination (use solar system Z as proxy — avoids getWorldPosition per frame)
  let nearestSunPos = null, nearestSunColor = null, nearestSunDist = Infinity;
  for (const sky of skyboxes) {
    if (!sky.userData.sun) continue;
    const sz = sky.userData.solarSystem ? sky.userData.solarSystem.position.z : sky.position.z;
    const d = Math.abs(sz - camera.position.z);
    if (d < nearestSunDist) {
      nearestSunDist = d;
      if (!nearestSunPos) nearestSunPos = new THREE.Vector3();
      nearestSunPos.set(0, 0, sz);
      nearestSunColor = sky.userData.sun.material.color;
    }
  }
  // Nebulae + companion stars — animate with distance fade, recycle when behind camera
  for (let ni = 0; ni < nebulae.length; ni++) {
    const neb = nebulae[ni], cloud = nebulaStarClouds[ni];
    if (!neb.visible) continue;
    updateNebula(neb, elapsed, camera.position.z, nearestSunPos, nearestSunColor);
    if (neb.position.z > camera.position.z + 150) {
      randomizeNebula(neb, camera.position.z);
      scatterNebulaStars(cloud, neb);
    }
    if (cloud.visible) cloud.material.uniforms.uFade.value = neb.material.uniforms.uFade.value;
  }
  // Find closest skybox sphere (the one the camera is inside)
  let closestSky = null, closestSkyDist = Infinity;
  for (const sky of skyboxes) { const d = Math.abs(sky.position.z - camera.position.z); if (d < closestSkyDist) { closestSkyDist = d; closestSky = sky; } }

  // Skybox level spheres — recycling handled by updateLevels()
  for (const sky of skyboxes) {
    // DevMode mouse rotation only for the closest sphere (the one you're viewing)
    if (devMode && sky === closestSky) {
      // When entering a new sphere, reset dev rotation to that level's configured values
      if (devLastSky !== closestSky) {
        devLastSky = closestSky;
        const lvIdx = sky.userData.levelIdx;
        if (lvIdx < SKY_LEVELS.length - 1) {
          const lv = SKY_LEVELS[lvIdx];
          devRotX = lv.rotX; devRotY = lv.rotY; devRotZ = lv.rotZ || 0;
        } else {
          devRotX = sky.rotation.x; devRotY = sky.rotation.y; devRotZ = sky.rotation.z;
        }
      }
      sky.rotation.set(devRotX, devRotY, devRotZ);
    }
    // Fade: next sphere fades in only once it covers the full viewport (camera inside it)
    const dist = Math.abs(sky.position.z - camera.position.z);
    if (sky === closestSky) {
      sky.material.opacity = 1;
    } else if (dist < 1000) {
      // Camera just entered this sphere (dist 1000→900 = opacity 0→1)
      sky.material.opacity = Math.min(1, (1000 - dist) / 100);
    } else {
      sky.material.opacity = 0;
    }
    sky.renderOrder = -2000 - Math.round(dist);
  }
  // Speed-dependent chromatic aberration
  // Chromatic Aberration - DISABLED
  // const chromaStr = Math.min(0.005, currentSpeed * 0.00005);
  chromaticEffect.offset.set(0, 0);
  // Debug HUD
  fpsFrames++; fpsTime += dt;
  if (fpsTime >= 0.5) { fpsValue = Math.round(fpsFrames / fpsTime); fpsFrames = 0; fpsTime = 0; updatePerfTier(elapsed, fpsTime || 0.5); }
  let totalParticles = 1200; // stars
  for (const pts of fireworkParticles) totalParticles += pts.geometry.attributes.position.count;
  // Find closest skybox sphere to show its level in HUD
  let closestLvIdx = 0;
  if (skyboxes.length) {
    let minDist = Infinity;
    for (const sky of skyboxes) { const d = Math.abs(sky.position.z - camera.position.z); if (d < minDist) { minDist = d; closestLvIdx = sky.userData.levelIdx ?? 0; } }
  }
  debugEl.textContent = devMode
    ? `DEV | FPS: ${fpsValue} | Speed: ${currentSpeed.toFixed(1)} u/s | BPM: ${gameBPM} | Stars: ${starPoints.visible ? 'ON' : 'OFF'}\nRotX: ${devRotX.toFixed(4)} RotY: ${devRotY.toFixed(4)} RotZ: ${devRotZ.toFixed(4)} | Level: ${closestLvIdx}`
    : `FPS: ${fpsValue} [${TIER_NAMES[perfState.tier]}]\nParticles: ${totalParticles}\nSpeed: ${currentSpeed.toFixed(1)} u/s`;
  composer.render(dt);
}

document.getElementById('launch-btn').addEventListener('click', async () => {
  audio = createAudio(); audio.resume(); document.getElementById('start-screen').style.display = 'none';
  music = createMusic({ ac: audio.ac, dry: audio.dry, cv: audio.cv, delayInput: audio.delayInput });
  music.start();
  init(); window.addEventListener('keydown', onKey, true); window.addEventListener('keyup', onKey, true);
  window.addEventListener('keypress', e => { e.preventDefault(); e.stopPropagation(); }, true);
  window.addEventListener('contextmenu', e => { e.preventDefault(); if (devMode) { starPoints.visible = !starPoints.visible; } }, true);
  window.addEventListener('wheel', e => { if (devMode) { e.preventDefault(); devSpeed = Math.max(0, Math.min(100, devSpeed - e.deltaY * 0.05)); } }, { passive: false });
  window.addEventListener('mousedown', e => { if (e.button === 0) devLMB = true; });
  window.addEventListener('mouseup', e => { if (e.button === 0) devLMB = false; });
  window.addEventListener('mousemove', e => { if (devMode) { if (devLMB) { devRotZ += e.movementX * 0.003; } else { devRotX += e.movementY * 0.003; devRotY += e.movementX * 0.003; } } });
  animate();
  try {
    await document.documentElement.requestFullscreen();
    if (navigator.keyboard && navigator.keyboard.lock) {
      await navigator.keyboard.lock(['Escape', 'F11', 'MetaLeft', 'MetaRight']);
    }
  } catch (e) { }
});
