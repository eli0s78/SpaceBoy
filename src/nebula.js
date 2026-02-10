import * as THREE from 'three';

const rand = (a, b) => Math.random() * (b - a) + a;
const pick = (a) => a[Math.floor(Math.random() * a.length)];

// Color palettes inspired by real nebulae (Hubble imagery)
const PALETTES = [
  [[0.6, 0.1, 0.35], [0.2, 0.05, 0.7],  [0.95, 0.3, 0.6]],   // Orion: pink/purple/magenta
  [[0.05, 0.35, 0.55],[0.0, 0.6, 0.45],  [0.85, 0.7, 0.2]],   // Crab: teal/green/gold
  [[0.7, 0.15, 0.05], [0.95, 0.45, 0.05],[1.0, 0.85, 0.3]],   // Emission: red/orange/gold
  [[0.1, 0.15, 0.65], [0.45, 0.15, 0.75],[0.85, 0.35, 0.65]], // Reflection: blue/purple/pink
  [[0.0, 0.25, 0.35], [0.05, 0.5, 0.6],  [0.4, 0.75, 0.85]],  // Pillars: deep teal/cyan
  [[0.5, 0.0, 0.5],   [0.15, 0.0, 0.35], [0.8, 0.2, 0.8]],    // Butterfly: purple/violet
  [[0.15, 0.35, 0.08],[0.08, 0.55, 0.25],[0.45, 0.85, 0.35]], // Witch Head: green/emerald
  [[0.8, 0.15, 0.15], [0.35, 0.05, 0.12],[1.0, 0.5, 0.2]],    // Rosette: crimson/dark red
];

// Vertex shader — pass UV + world position for lighting
const nebulaVert = `
varying vec2 vUv;
varying vec3 vWorldPos;
void main() {
  vUv = uv;
  vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

// Fragment shader — 6-octave fBm with domain warping + fine detail + glow
const nebulaFrag = `
precision highp float;
uniform float uTime;
uniform vec3 uColor1;
uniform vec3 uColor2;
uniform vec3 uColor3;
uniform float uSeed;
uniform float uOpacity;
uniform float uFade;
uniform vec3 uSunPos;
uniform vec3 uSunColor;
varying vec2 vUv;
varying vec3 vWorldPos;

// --- Ashima Arts 3D Simplex Noise ---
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

// 6-octave fBm
float fbm(vec3 p){
  float v=0.0, a=0.5;
  for(int i=0;i<6;i++){
    v+=a*snoise(p);
    p*=2.0;
    a*=0.5;
  }
  return v;
}

void main(){
  // Early discard for invisible nebulae
  if (uFade < 0.01) { gl_FragColor = vec4(0.0); return; }

  vec2 uv = vUv - 0.5;

  // Early discard for pixels outside circular falloff
  float dist = length(uv) * 2.0;
  if (dist > 1.0) { gl_FragColor = vec4(0.0); return; }

  float t = uTime * 0.02;
  vec3 sp = vec3(uv * 3.0, uSeed + t * 0.1);

  // Domain warping — noise distorts the input to more noise
  float n1 = fbm(sp + vec3(t * 0.3, t * 0.2, 0.0));
  float n2 = fbm(sp + vec3(n1 * 1.5, n1 * 0.8, t * 0.05));

  // Fine detail layer for wispy filaments
  float detail = fbm(sp * 4.0 + vec3(n2));
  float density = smoothstep(-0.1, 0.6, n2) + detail * 0.15;

  // Smooth circular falloff for soft edges
  float falloff = smoothstep(1.0, 0.3, dist);
  density *= falloff;

  // Color from noise variation
  vec3 color = mix(uColor1, uColor2, smoothstep(-0.3, 0.6, n1));
  color = mix(color, uColor3, smoothstep(0.0, 0.8, density));

  // Dense regions glow — boost brightness so bloom picks it up
  float glow = smoothstep(0.3, 0.8, density);
  color *= 1.0 + glow * 2.5;

  // Sun illumination — flat normal, simple distance-based
  vec3 toSun = uSunPos - vWorldPos;
  float sunDist = length(toSun);
  vec3 sunDir = toSun / max(sunDist, 1.0);
  vec3 surfNormal = normalize(vec3(uv, 0.5));
  float nDotL = max(dot(surfNormal, sunDir), 0.0);
  float attenuation = 1.0 / (1.0 + sunDist * sunDist * 0.000004);
  color += uSunColor * nDotL * attenuation * density * 3.0;

  gl_FragColor = vec4(color, density * uOpacity * uFade);
}
`;

const sharedGeo = new THREE.PlaneGeometry(1, 1);

export function createNebulaMesh() {
  const pal = pick(PALETTES);
  const mat = new THREE.ShaderMaterial({
    vertexShader: nebulaVert,
    fragmentShader: nebulaFrag,
    uniforms: {
      uTime: { value: 0 },
      uColor1: { value: new THREE.Color(pal[0][0], pal[0][1], pal[0][2]) },
      uColor2: { value: new THREE.Color(pal[1][0], pal[1][1], pal[1][2]) },
      uColor3: { value: new THREE.Color(pal[2][0], pal[2][1], pal[2][2]) },
      uSeed: { value: rand(0, 100) },
      uOpacity: { value: rand(0.01, 0.05) },
      uFade: { value: 0 },
      uSunPos: { value: new THREE.Vector3(0, 0, 0) },
      uSunColor: { value: new THREE.Color(1.0, 0.87, 0.27) },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(sharedGeo, mat);
  mesh.frustumCulled = false;
  return mesh;
}

export function updateNebula(mesh, elapsed, cameraZ, sunWorldPos, sunColor) {
  mesh.material.uniforms.uTime.value = elapsed;

  // Distance-based fade: invisible when far ahead, fully visible when closer
  const distAhead = cameraZ - mesh.position.z; // positive = nebula ahead of camera
  // Fade in between 1200→600 units ahead, stays visible once passed
  const fade = 1 - Math.max(0, Math.min(1, (distAhead - 600) / 600));
  mesh.material.uniforms.uFade.value = fade;

  // Pass nearest sun position and color for illumination
  if (sunWorldPos) mesh.material.uniforms.uSunPos.value.copy(sunWorldPos);
  if (sunColor) mesh.material.uniforms.uSunColor.value.copy(sunColor);
}

export function randomizeNebula(mesh, cameraZ) {
  const pal = pick(PALETTES);
  const u = mesh.material.uniforms;
  u.uColor1.value.setRGB(pal[0][0], pal[0][1], pal[0][2]);
  u.uColor2.value.setRGB(pal[1][0], pal[1][1], pal[1][2]);
  u.uColor3.value.setRGB(pal[2][0], pal[2][1], pal[2][2]);
  u.uSeed.value = rand(0, 100);
  u.uOpacity.value = rand(0.01, 0.05);
  u.uFade.value = 0;

  const sx = rand(80, 600);
  const sy = rand(60, 600);
  mesh.scale.set(sx, sy, 1);
  // Offset X/Y — wide spread so nebulae fill the periphery
  const ox = (Math.random() < 0.5 ? 1 : -1) * rand(50, 800);
  const oy = (Math.random() < 0.5 ? 1 : -1) * rand(40, 600);
  mesh.position.set(ox, oy, cameraZ - 1200);
  mesh.rotation.set(rand(-0.3, 0.3), rand(-0.3, 0.3), rand(-Math.PI, Math.PI));
}
