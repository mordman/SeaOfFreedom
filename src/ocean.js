// src/ocean.js
// Шейдерный океан на волнах Герстнера. ЕДИНЫЙ набор волн используется и в GLSL, и в JS:
// getWaveHeight(x, z, t) / getWaveNormal(x, z, t) дают ту же поверхность, что видит камера
// (JS считает вертикальную составляющую без горизонтального смещения Герстнера — погрешность
// порядка Q*A*cos, допустимая для гидростатики; для визуальных эффектов < 20 см).
import * as THREE from 'three';

// Базовые компоненты волнового спектра: направление (до поворота на ветер), длина волны, крутизна.
const BASE_WAVES = [
  { dir: [1.0, 0.25], wavelength: 62.0, steepness: 0.16 },
  { dir: [0.82, -0.57], wavelength: 34.0, steepness: 0.15 },
  { dir: [-0.36, 0.93], wavelength: 19.0, steepness: 0.13 },
  { dir: [0.64, 0.77], wavelength: 10.5, steepness: 0.10 }
];
const G = 9.81;
const NUM_WAVES = BASE_WAVES.length;

const VERT = /* glsl */`
uniform float uTime;
uniform vec4 uWaves[${NUM_WAVES}];   // xy: направление, z: амплитуда, w: длина волны
uniform float uSteep[${NUM_WAVES}];
varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vCrest;

vec3 gerstner(vec2 p, out vec3 tangent, out vec3 binormal, out float crest) {
  vec3 disp = vec3(p.x, 0.0, p.y);
  tangent = vec3(1.0, 0.0, 0.0);
  binormal = vec3(0.0, 0.0, 1.0);
  crest = 0.0;
  for (int i = 0; i < ${NUM_WAVES}; i++) {
    vec2 d = normalize(uWaves[i].xy);
    float A = uWaves[i].z;
    float L = uWaves[i].w;
    float k = 6.28318530718 / L;
    float c = sqrt(${G.toFixed(2)} / k);
    float Q = uSteep[i] / (k * A * ${NUM_WAVES}.0 + 0.0001);
    Q = min(Q, 1.0);
    float f = k * (dot(d, p) - c * uTime);
    float sf = sin(f), cf = cos(f);
    disp.x += Q * A * d.x * cf;
    disp.z += Q * A * d.y * cf;
    disp.y += A * sf;
    float wa = k * A;
    tangent += vec3(-Q * d.x * d.x * wa * sf, d.x * wa * cf, -Q * d.x * d.y * wa * sf);
    binormal += vec3(-Q * d.x * d.y * wa * sf, d.y * wa * cf, -Q * d.y * d.y * wa * sf);
    crest += sf * uSteep[i];
  }
  return disp;
}

void main() {
  vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;
  vec3 tangent, binormal;
  float crest;
  vec3 displaced = gerstner(wp.xz, tangent, binormal, crest);
  vNormal = normalize(cross(binormal, tangent));
  vWorldPos = displaced;
  vCrest = crest;
  gl_Position = projectionMatrix * viewMatrix * vec4(displaced, 1.0);
}
`;

const FRAG = /* glsl */`
precision highp float;
uniform vec3 uSunDir;
uniform vec3 uDeepColor;
uniform vec3 uShallowColor;
uniform vec3 uSkyColor;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
uniform float uTime;
uniform vec3 uCameraPos;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vCrest;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x),
             mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}

void main() {
  vec3 V = normalize(uCameraPos - vWorldPos);
  // мелкая рябь поверх герстнеровских нормалей
  float e = 0.35;
  vec2 p = vWorldPos.xz * 0.55 + vec2(uTime * 0.55, uTime * 0.32);
  float n0 = vnoise(p);
  float nx = vnoise(p + vec2(e, 0.0));
  float nz = vnoise(p + vec2(0.0, e));
  vec3 N = normalize(vNormal + vec3((n0 - nx) * 0.55, 0.0, (n0 - nz) * 0.55));

  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  fresnel = mix(0.04, 1.0, fresnel);

  // цвет толщи воды: подсветка гребней
  float heightTint = clamp(vWorldPos.y * 0.22 + 0.45, 0.0, 1.0);
  vec3 waterCol = mix(uDeepColor, uShallowColor, heightTint * 0.65);
  // подповерхностное рассеяние на гребнях против солнца
  float sss = pow(max(dot(V, -uSunDir), 0.0), 3.0) * clamp(vCrest * 0.8 + 0.3, 0.0, 1.0);
  waterCol += uShallowColor * sss * 0.45;

  vec3 col = mix(waterCol, uSkyColor, fresnel * 0.8);

  // солнечные блики (Blinn-Phong, узкий + широкий лепесток)
  vec3 H = normalize(V + uSunDir);
  float spec = pow(max(dot(N, H), 0.0), 340.0) * 2.6 + pow(max(dot(N, H), 0.0), 48.0) * 0.22;
  col += vec3(1.0, 0.93, 0.78) * spec;

  // пена на гребнях + шумовые разводы
  float foamNoise = vnoise(vWorldPos.xz * 1.4 + uTime * 0.7);
  float foam = smoothstep(0.42, 0.72, vCrest + foamNoise * 0.18);
  col = mix(col, vec3(0.92, 0.96, 0.97), foam * 0.75);

  // дистанционный туман
  float dist = length(uCameraPos - vWorldPos);
  float fogF = smoothstep(uFogNear, uFogFar, dist);
  col = mix(col, uFogColor, fogF);

  gl_FragColor = vec4(col, 1.0);
}
`;

export class Ocean {
  constructor(scene, { size = 2400, segments = 256 } = {}) {
    this.scene = scene;
    this.time = 0;
    this.windSpeed = 8;
    this.windDirDeg = 45;
    this.waveHeightScale = 1.0;
    // Актуальный спектр (после поворота на ветер и масштабирования) — общий для GLSL и JS.
    this.waves = BASE_WAVES.map(() => ({ dx: 1, dz: 0, amp: 0.3, wavelength: 30, steep: 0.1 }));
    this._recalcWaves();

    this.uniforms = {
      uTime: { value: 0 },
      uWaves: { value: this.waves.map((w) => new THREE.Vector4(w.dx, w.dz, w.amp, w.wavelength)) },
      uSteep: { value: this.waves.map((w) => w.steep) },
      uSunDir: { value: new THREE.Vector3(0.55, 0.62, 0.35).normalize() },
      uDeepColor: { value: new THREE.Color(0x0a2e42) },
      uShallowColor: { value: new THREE.Color(0x2e7d8c) },
      uSkyColor: { value: new THREE.Color(0x9fc4d8) },
      uFogColor: { value: new THREE.Color(0xa8c4d4) },
      uFogNear: { value: 300 },
      uFogFar: { value: 1900 },
      uCameraPos: { value: new THREE.Vector3() }
    };

    const geo = new THREE.PlaneGeometry(size, size, segments, segments);
    geo.rotateX(-Math.PI / 2);
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: THREE.FrontSide
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = false;
    scene.add(this.mesh);
    this.size = size;
  }

  _recalcWaves() {
    const a = (this.windDirDeg * Math.PI) / 180;
    const ca = Math.cos(a), sa = Math.sin(a);
    // амплитуда растет с ветром и общим масштабом высоты волн
    const windFactor = 0.35 + this.windSpeed / 14;
    const ampScale = this.waveHeightScale * windFactor;
    for (let i = 0; i < NUM_WAVES; i++) {
      const b = BASE_WAVES[i];
      const len = Math.hypot(b.dir[0], b.dir[1]);
      const bx = b.dir[0] / len, bz = b.dir[1] / len;
      const w = this.waves[i];
      w.dx = bx * ca - bz * sa;
      w.dz = bx * sa + bz * ca;
      // A = steepness * L / (2π) — классическая связь, затем общий масштаб
      w.amp = (b.steepness * b.wavelength / (Math.PI * 2)) * ampScale * 0.55;
      w.wavelength = b.wavelength;
      w.steep = b.steepness * Math.min(1.6, 0.6 + this.waveHeightScale * 0.55);
    }
    if (this.uniforms) {
      for (let i = 0; i < NUM_WAVES; i++) {
        this.uniforms.uWaves.value[i].set(this.waves[i].dx, this.waves[i].dz, this.waves[i].amp, this.waves[i].wavelength);
        this.uniforms.uSteep.value[i] = this.waves[i].steep;
      }
    }
  }

  setWind(speed, dirDeg) { this.windSpeed = speed; this.windDirDeg = dirDeg; this._recalcWaves(); }
  setWaveHeight(scale) { this.waveHeightScale = scale; this._recalcWaves(); }
  setSunDir(v) { this.uniforms.uSunDir.value.copy(v).normalize(); }

  // Вектор ветра (куда дует), горизонтальный.
  getWindVector(out = new THREE.Vector3()) {
    const a = (this.windDirDeg * Math.PI) / 180;
    return out.set(Math.cos(a), 0, Math.sin(a)).multiplyScalar(this.windSpeed);
  }

  // Точная JS-высота поверхности (вертикальная компонента Герстнера), синхронизирована с шейдером.
  getWaveHeight(x, z, t = this.time) {
    let h = 0;
    for (let i = 0; i < NUM_WAVES; i++) {
      const w = this.waves[i];
      const k = (Math.PI * 2) / w.wavelength;
      const c = Math.sqrt(G / k);
      h += w.amp * Math.sin(k * (w.dx * x + w.dz * z - c * t));
    }
    return h;
  }

  // Нормаль через центральные разности той же функции heights.
  getWaveNormal(x, z, t = this.time, out = new THREE.Vector3()) {
    const e = 0.6;
    const hL = this.getWaveHeight(x - e, z, t);
    const hR = this.getWaveHeight(x + e, z, t);
    const hD = this.getWaveHeight(x, z - e, t);
    const hU = this.getWaveHeight(x, z + e, t);
    return out.set(hL - hR, 2 * e, hD - hU).normalize();
  }

  update(dt, camera) {
    this.time += dt;
    this.uniforms.uTime.value = this.time;
    this.uniforms.uCameraPos.value.copy(camera.position);
    // океан "бесконечен": сетка следует за камерой, волны заданы в мировых координатах
    const snap = 24;
    this.mesh.position.x = Math.round(camera.position.x / snap) * snap;
    this.mesh.position.z = Math.round(camera.position.z / snap) * snap;
  }
}
