/**
 * Particles: rain streaks + snow (GPU-animated, zero per-frame CPU), tire smoke puffs,
 * sparks, and skid marks (ring-buffered instanced quads on the road).
 *
 *   const fx = createParticles(scene, camera, textures);
 *   fx.setWeather({ rain: 0..2, snow: 0..1, wind: -1..1 })
 *   fx.setBudget(profile)          // tier counts
 *   fx.update(dt, { speed, focus })
 *   fx.puff(x, y, z, {size, life, color, vx, vz})  // tire smoke / dust
 *   fx.sparks(x, y, z, n)
 *   fx.skid(x, z, yaw)             // drop one skid stamp under a wheel
 */
import * as THREE from "three";

const RAIN_VERT = /* glsl */ `
  attribute vec4 aSeed; // x,z offsets 0..1, phase, length jitter
  uniform float uTime, uBox, uHeight, uSpeed, uFall, uWind;
  uniform vec3 uCenter;
  varying float vAlpha;
  void main() {
    // Wrap each drop inside a box that rides with the camera
    float fall = uFall * (0.85 + aSeed.w * 0.3);
    float y = mod(aSeed.z * uHeight - uTime * fall, uHeight);
    vec3 p = vec3(
      (aSeed.x - 0.5) * uBox + uCenter.x,
      y + uCenter.y - uHeight * 0.35,
      mod(aSeed.y * uBox - uCenter.z - uTime * uSpeed * 0.0, uBox) - uBox * 0.5 + uCenter.z
    );
    p.x += uWind * (uHeight - y) * 0.15;
    // Streak: stretch along velocity (down + backward relative to forward motion)
    float len = 0.9 + aSeed.w * 0.7;
    vec3 vel = normalize(vec3(uWind * 0.3, -fall, -uSpeed * 0.45));
    vec3 pos = p + vel * position.y * len;
    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    // Billboard thickness in view space
    mv.x += position.x * 0.016 * (1.0 + aSeed.w);
    gl_Position = projectionMatrix * mv;
    vAlpha = 0.12 + 0.26 * aSeed.w;
  }
`;
const RAIN_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vAlpha;
  void main() { gl_FragColor = vec4(uColor, vAlpha * uOpacity); }
`;

const SNOW_VERT = /* glsl */ `
  attribute vec4 aSeed;
  uniform float uTime, uBox, uHeight, uSpeed, uFall, uWind, uSize;
  uniform vec3 uCenter;
  varying float vAlpha;
  void main() {
    float y = mod(aSeed.z * uHeight - uTime * uFall * (0.6 + aSeed.w * 0.8), uHeight);
    float sway = sin(uTime * (0.8 + aSeed.w) + aSeed.x * 20.0) * 0.6;
    vec3 p = vec3(
      (aSeed.x - 0.5) * uBox + uCenter.x + sway + uWind * (uHeight - y) * 0.4,
      y + uCenter.y - uHeight * 0.35,
      mod(aSeed.y * uBox - uCenter.z, uBox) - uBox * 0.5 + uCenter.z
    );
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = clamp(uSize * (0.6 + aSeed.w) * (60.0 / -mv.z), 1.0, 14.0);
    vAlpha = 0.55 + 0.45 * aSeed.w;
  }
`;
const SNOW_FRAG = /* glsl */ `
  uniform float uOpacity;
  varying float vAlpha;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float a = smoothstep(0.5, 0.1, length(c));
    gl_FragColor = vec4(vec3(0.95, 0.97, 1.0), a * vAlpha * uOpacity);
  }
`;

function seeds(n) {
  const a = new Float32Array(n * 4);
  for (let i = 0; i < a.length; i++) a[i] = Math.random();
  return a;
}

export function createParticles(scene, camera, textures) {
  const shared = {
    uTime: { value: 0 },
    uBox: { value: 34 },
    uHeight: { value: 18 },
    uSpeed: { value: 0 },
    uWind: { value: 0 },
    uCenter: { value: new THREE.Vector3() },
  };

  // ---- Rain: instanced 2-tri streaks
  const MAX_RAIN = 4000;
  const rainGeo = new THREE.InstancedBufferGeometry();
  rainGeo.setAttribute("position", new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
  rainGeo.setIndex([0, 1, 2, 0, 2, 3]);
  rainGeo.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seeds(MAX_RAIN), 4));
  rainGeo.instanceCount = 0;
  const rainMat = new THREE.ShaderMaterial({
    uniforms: { ...shared, uFall: { value: 22 }, uColor: { value: new THREE.Color(0xaec4dc) }, uOpacity: { value: 1 } },
    vertexShader: RAIN_VERT,
    fragmentShader: RAIN_FRAG,
    side: THREE.DoubleSide, // streaks stretch downward on screen → winding flips
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const rain = new THREE.Mesh(rainGeo, rainMat);
  rain.frustumCulled = false;
  rain.renderOrder = 5;
  rain.visible = false;
  scene.add(rain);

  // ---- Snow: points
  const MAX_SNOW = 2400;
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(MAX_SNOW * 3), 3));
  snowGeo.setAttribute("aSeed", new THREE.Float32BufferAttribute(seeds(MAX_SNOW), 4));
  snowGeo.setDrawRange(0, 0);
  const snowMat = new THREE.ShaderMaterial({
    uniforms: { ...shared, uFall: { value: 2.2 }, uSize: { value: 1.1 }, uOpacity: { value: 1 } },
    vertexShader: SNOW_VERT,
    fragmentShader: SNOW_FRAG,
    transparent: true,
    depthWrite: false,
  });
  const snow = new THREE.Points(snowGeo, snowMat);
  snow.frustumCulled = false;
  snow.renderOrder = 5;
  snow.visible = false;
  scene.add(snow);

  // ---- Smoke puffs (CPU pool of sprites; small counts)
  const smokeMat = new THREE.SpriteMaterial({
    map: textures.smoke, color: 0xd8d8dc, transparent: true, depthWrite: false, opacity: 0.5, fog: true,
  });
  const puffs = [];
  const smokeGroup = new THREE.Group();
  scene.add(smokeGroup);
  let smokeBudget = 32;

  // ---- Sparks
  const sparkMat = new THREE.SpriteMaterial({
    map: textures.glow, color: new THREE.Color(0xffb050).multiplyScalar(3), transparent: true,
    depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const sparks = [];

  // ---- Skid marks: instanced quads, ring buffer
  const MAX_SKID = 320;
  const skidGeo = new THREE.PlaneGeometry(0.28, 0.9);
  skidGeo.rotateX(-Math.PI / 2);
  const skidMat = new THREE.MeshStandardMaterial({
    map: textures.skid, transparent: true, depthWrite: false, roughness: 0.9, color: 0x111111,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const skidMesh = new THREE.InstancedMesh(skidGeo, skidMat, MAX_SKID);
  skidMesh.count = 0;
  skidMesh.frustumCulled = false;
  skidMesh.renderOrder = 1;
  scene.add(skidMesh);
  let skidHead = 0;
  let skidBudget = 220;
  const skidZ = new Float32Array(MAX_SKID).fill(-1e9);
  const _m = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _p = new THREE.Vector3();
  const _s = new THREE.Vector3(1, 1, 1);
  const _up = new THREE.Vector3(0, 1, 0);

  // ---- Debris chunks
  const chunks = [];
  const chunkGeo = new THREE.BoxGeometry(0.16, 0.05, 0.12);
  const glassGeo = new THREE.TetrahedronGeometry(0.07);
  const chunkMat = new THREE.MeshStandardMaterial({ color: 0x2a2c30, roughness: 0.5, metalness: 0.6 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0xbfe0ff, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.75 });

  const budget = { rain: 2400, snow: 1500 };
  const wx = { rain: 0, snow: 0, wind: 0 };

  function applyCounts() {
    rainGeo.instanceCount = Math.round(Math.min(MAX_RAIN, budget.rain * Math.min(1.6, wx.rain) / 1.0));
    rain.visible = rainGeo.instanceCount > 0;
    snowGeo.setDrawRange(0, Math.round(Math.min(MAX_SNOW, budget.snow * wx.snow)));
    snow.visible = wx.snow > 0.01;
  }

  return {
    setWeather({ rain: r = 0, snow: s = 0, wind = 0 } = {}) {
      wx.rain = r; wx.snow = s; wx.wind = wind;
      shared.uWind.value = wind;
      rainMat.uniforms.uFall.value = 22 + r * 6;
      applyCounts();
    },
    setBudget(profile) {
      budget.rain = profile.rainCount;
      budget.snow = profile.snowCount;
      smokeBudget = profile.smoke;
      skidBudget = Math.min(MAX_SKID, profile.skidMarks);
      applyCounts();
    },
    setRainColor(hex, opacity = 1) {
      rainMat.uniforms.uColor.value.setHex(hex);
      rainMat.uniforms.uOpacity.value = opacity;
    },
    update(dt, { speed = 0, focus } = {}) {
      shared.uTime.value += dt;
      shared.uSpeed.value = speed;
      if (focus) shared.uCenter.value.set(focus.x, 0, focus.z + 10);
      // Rain box rides the camera; drop z-scroll is handled by moving the centre each frame
      for (let i = puffs.length - 1; i >= 0; i--) {
        const p = puffs[i];
        p.life -= dt;
        if (p.life <= 0) {
          smokeGroup.remove(p.sprite);
          puffs.splice(i, 1);
          continue;
        }
        const k = 1 - p.life / p.max;
        p.sprite.position.x += p.vx * dt;
        p.sprite.position.y += p.vy * dt;
        p.sprite.position.z += p.vz * dt;
        p.vx *= 0.96; p.vz *= 0.96;
        const sz = p.size * (0.6 + k * 1.8);
        p.sprite.scale.set(sz, sz, 1);
        p.sprite.material.opacity = p.alpha * (1 - k) * Math.min(1, k * 6);
      }
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.life -= dt;
        if (s.life <= 0) {
          scene.remove(s.sprite);
          sparks.splice(i, 1);
          continue;
        }
        s.vy -= 18 * dt;
        s.sprite.position.x += s.vx * dt;
        s.sprite.position.y = Math.max(0.02, s.sprite.position.y + s.vy * dt);
        s.sprite.position.z += s.vz * dt;
        const sz = 0.18 * (s.life / s.max);
        s.sprite.scale.set(sz, sz, 1);
      }
      for (let i = chunks.length - 1; i >= 0; i--) {
        const c = chunks[i];
        c.life -= dt;
        if (c.life <= 0) { scene.remove(c.mesh); chunks.splice(i, 1); continue; }
        c.v.y -= 22 * dt;
        c.mesh.position.addScaledVector(c.v, dt);
        if (c.mesh.position.y < 0.03) {
          c.mesh.position.y = 0.03;
          c.v.y = -c.v.y * 0.35;
          c.v.x *= 0.6; c.v.z *= 0.6;
          c.w.multiplyScalar(0.5);
        }
        c.mesh.rotation.x += c.w.x * dt;
        c.mesh.rotation.y += c.w.y * dt;
        c.mesh.rotation.z += c.w.z * dt;
      }
      // Fade skid marks far behind (cheap: hide by count only, they scroll away with the world)
      if (focus) {
        skidMat.opacity = 0.85;
      }
    },
    puff(x, y, z, { size = 0.9, life = 0.9, color = 0xd8d8dc, alpha = 0.5, vx = 0, vy = 0.6, vz = 0 } = {}) {
      if (puffs.length >= smokeBudget) {
        const old = puffs.shift();
        smokeGroup.remove(old.sprite);
      }
      const mat = smokeMat.clone();
      mat.color.setHex(color);
      const sprite = new THREE.Sprite(mat);
      sprite.position.set(x, y, z);
      sprite.scale.set(size * 0.6, size * 0.6, 1);
      smokeGroup.add(sprite);
      puffs.push({ sprite, life, max: life, size, alpha, vx, vy, vz });
    },
    sparks(x, y, z, n = 8, dirX = 0) {
      for (let i = 0; i < n; i++) {
        if (sparks.length > 60) break;
        const sprite = new THREE.Sprite(sparkMat);
        sprite.position.set(x, y, z);
        scene.add(sprite);
        sparks.push({
          sprite, life: 0.35 + Math.random() * 0.3, max: 0.6,
          vx: dirX * 4 + (Math.random() - 0.5) * 6, vy: 2 + Math.random() * 4, vz: (Math.random() - 0.3) * 6,
        });
      }
    },
    /** Crash debris: small chunks of body/glass on ballistic arcs that bounce and settle. */
    debris(x, y, z, n = 12, { vz = 0 } = {}) {
      for (let i = 0; i < n; i++) {
        if (chunks.length > 48) { const old = chunks.shift(); scene.remove(old.mesh); }
        const glass = i % 3 === 0;
        const mesh = new THREE.Mesh(glass ? glassGeo : chunkGeo, glass ? glassMat : chunkMat);
        mesh.position.set(x + (Math.random() - 0.5) * 1.2, y, z + (Math.random() - 0.5));
        const s = 0.5 + Math.random() * 0.9;
        mesh.scale.set(s, s, s);
        mesh.castShadow = true;
        scene.add(mesh);
        chunks.push({
          mesh, life: 2.2,
          v: new THREE.Vector3((Math.random() - 0.5) * 7, 2 + Math.random() * 5, vz * (0.4 + Math.random() * 0.6)),
          w: new THREE.Vector3(Math.random() * 12, Math.random() * 12, Math.random() * 12),
        });
      }
    },
    skid(x, z, yaw = 0) {
      if (skidBudget <= 0) return;
      _p.set(x, 0.022, z);
      _q.setFromAxisAngle(_up, yaw);
      _m.compose(_p, _q, _s);
      skidMesh.setMatrixAt(skidHead, _m);
      skidZ[skidHead] = z;
      skidHead = (skidHead + 1) % skidBudget;
      skidMesh.count = Math.min(skidBudget, Math.max(skidMesh.count, skidHead === 0 ? skidBudget : skidHead));
      skidMesh.instanceMatrix.needsUpdate = true;
    },
    debug() { return { rain: rainGeo.instanceCount, rainVis: rain.visible, snow: snowGeo.drawRange.count, wx: { ...wx }, budget: { ...budget } }; },
    clear() {
      for (const p of puffs) smokeGroup.remove(p.sprite);
      puffs.length = 0;
      for (const s of sparks) scene.remove(s.sprite);
      sparks.length = 0;
      for (const c of chunks) scene.remove(c.mesh);
      chunks.length = 0;
      skidMesh.count = 0;
      skidHead = 0;
    },
  };
}
