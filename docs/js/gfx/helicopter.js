/**
 * Police helicopter model — lathe-turned fuselage, bubble canopy, tapered tail boom with fin and
 * stabiliser, skids, engine cowling, 4-blade main rotor with motion-blur disc, 2-blade tail rotor,
 * POLICE livery, nav lights, strobes and a nose searchlight with a volumetric beam + road spot.
 *
 * Contract used by game.js: children named "blade" (main rotor, spun about Y), "tailRotor"
 * (spun about X), "beam" (searchlight cone, aimed each frame), userData.spot (road decal mesh,
 * added to the scene by the caller).
 */
import * as THREE from "three";

let liveryTex = null;
function livery() {
  if (liveryTex) return liveryTex;
  // Lathe UVs: u wraps around the fuselage, v runs nose↔tail. Side stripes = vertical bands at u≈¼, ¾.
  const S = 512;
  const c = document.createElement("canvas");
  c.width = S;
  c.height = S;
  const x = c.getContext("2d");
  x.fillStyle = "#0f1a33";
  x.fillRect(0, 0, S, S);
  for (const u of [0.25, 0.75]) {
    const cx = u * S;
    x.fillStyle = "#e8ecf2";
    x.fillRect(cx - 34, S * 0.18, 68, S * 0.62);
    x.fillStyle = "#1f4fff";
    x.fillRect(cx + 34, S * 0.18, 8, S * 0.62);
    x.save();
    x.translate(cx, S * 0.49);
    x.rotate(u < 0.5 ? Math.PI / 2 : -Math.PI / 2);
    x.font = "900 44px Orbitron, Rajdhani, Arial Black, sans-serif";
    x.fillStyle = "#0f1a33";
    x.textAlign = "center";
    x.textBaseline = "middle";
    x.fillText("POLICE", 0, 2);
    x.restore();
  }
  liveryTex = new THREE.CanvasTexture(c);
  liveryTex.colorSpace = THREE.SRGBColorSpace;
  liveryTex.anisotropy = 4;
  return liveryTex;
}

/**
 * @param {{ glow: THREE.Texture, pool: THREE.Texture, beam: THREE.Texture }} tex
 * @param {{ red: THREE.SpriteMaterial, blue: THREE.SpriteMaterial }} strobes
 */
export function makeHelicopter(tex, strobes) {
  const g = new THREE.Group();
  g.name = "helicopter";
  const paint = new THREE.MeshPhysicalMaterial({ color: 0x15213d, roughness: 0.35, metalness: 0.5, clearcoat: 1, clearcoatRoughness: 0.1 });
  const sidePaint = new THREE.MeshPhysicalMaterial({ map: livery(), roughness: 0.35, metalness: 0.4, clearcoat: 1, clearcoatRoughness: 0.1 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x0b0c10, roughness: 0.5, metalness: 0.6 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x8a8e96, roughness: 0.35, metalness: 0.85 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x0a1420, roughness: 0.05, metalness: 0.3, clearcoat: 1, transparent: true, opacity: 0.85, envMapIntensity: 1.6 });

  // Fuselage: lathe profile (radius along length), lying along +Z (nose forward)
  const prof = [];
  const L = 4.4;
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    const r = 0.95 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.05)), 0.6) * (t < 0.15 ? 0.85 + t : 1) + 0.02;
    prof.push(new THREE.Vector2(Math.max(0.02, r), (t - 0.5) * L));
  }
  const bodyGeo = new THREE.LatheGeometry(prof, 20);
  bodyGeo.rotateX(Math.PI / 2);
  bodyGeo.scale(0.9, 1, 1);
  const body = new THREE.Mesh(bodyGeo, sidePaint);
  body.castShadow = true;
  g.add(body);
  // Bubble canopy over the nose
  const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.82, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), glass);
  canopy.rotation.x = Math.PI / 2 - 0.35;
  canopy.position.set(0, 0.12, 1.05);
  canopy.scale.set(0.95, 1.15, 1);
  g.add(canopy);
  // Engine cowling + exhaust
  const cowl = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 1.1, 4, 10), paint);
  cowl.rotation.x = Math.PI / 2;
  cowl.position.set(0, 0.88, -0.35);
  cowl.castShadow = true;
  g.add(cowl);
  const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.15, 0.4, 10), dark);
  exhaust.rotation.x = Math.PI / 2;
  exhaust.position.set(0, 0.92, -1.15);
  g.add(exhaust);
  // Tail boom (tapered) + fin + stabiliser
  const boomGeo = new THREE.CylinderGeometry(0.1, 0.32, 4.2, 10);
  boomGeo.rotateX(Math.PI / 2);
  const boom = new THREE.Mesh(boomGeo, paint);
  boom.position.set(0, 0.35, -3.6);
  boom.castShadow = true;
  g.add(boom);
  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0);
  finShape.lineTo(-0.7, 0);
  finShape.lineTo(-1.0, 1.1);
  finShape.lineTo(-0.55, 1.1);
  finShape.closePath();
  const fin = new THREE.Mesh(new THREE.ExtrudeGeometry(finShape, { depth: 0.06, bevelEnabled: false }), paint);
  fin.rotation.y = Math.PI / 2;
  fin.position.set(-0.03, 0.35, -5.3);
  g.add(fin);
  const stab = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.05, 0.35), paint);
  stab.position.set(0, 0.4, -4.8);
  g.add(stab);
  // Skids
  for (const sx of [-1, 1]) {
    const skid = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 3.0, 8), metal);
    skid.rotation.x = Math.PI / 2;
    skid.position.set(sx * 0.85, -1.15, 0.2);
    g.add(skid);
    const tip = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.05, 6, 10, Math.PI / 2), metal);
    tip.rotation.set(0, Math.PI / 2, Math.PI);
    tip.position.set(sx * 0.85, -1.0, 1.7);
    g.add(tip);
    for (const z of [-0.6, 0.9]) {
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.85, 6), metal);
      strut.position.set(sx * 0.68, -0.75, z);
      strut.rotation.z = sx * 0.35;
      g.add(strut);
    }
  }
  // Main rotor: mast, hub, 4 blades + blur disc
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.45, 8), metal);
  mast.position.set(0, 1.4, -0.1);
  g.add(mast);
  const rotor = new THREE.Group();
  rotor.name = "blade";
  rotor.position.set(0, 1.62, -0.1);
  rotor.add(new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.12, 10), dark));
  for (let i = 0; i < 4; i++) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.04, 3.6), dark);
    blade.position.z = 1.85;
    const arm = new THREE.Group();
    arm.rotation.y = (i * Math.PI) / 2;
    arm.add(blade);
    blade.rotation.z = 0.08; // pitch
    rotor.add(arm);
  }
  const disc = new THREE.Mesh(new THREE.CircleGeometry(3.7, 32), new THREE.MeshBasicMaterial({ color: 0x0a0a0a, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }));
  disc.rotation.x = -Math.PI / 2;
  disc.name = "rotorBlur";
  g.add(disc);
  disc.position.set(0, 1.62, -0.1);
  g.add(rotor);
  // Tail rotor
  const tailRotor = new THREE.Group();
  tailRotor.name = "tailRotor";
  tailRotor.position.set(0.12, 0.95, -5.55);
  for (let i = 0; i < 2; i++) {
    const tb = new THREE.Mesh(new THREE.BoxGeometry(0.03, 1.1, 0.12), dark);
    tb.rotation.x = i * Math.PI / 2;
    tailRotor.add(tb);
  }
  g.add(tailRotor);
  // Nav lights + belly strobes
  const navR = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff2020).multiplyScalar(4) }));
  navR.position.set(-0.78, -0.1, 0.4);
  const navG = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(0x20ff60).multiplyScalar(4) }));
  navG.position.set(0.78, -0.1, 0.4);
  g.add(navR, navG);
  const s1 = new THREE.Sprite(strobes.red);
  s1.position.set(0, -0.95, 0.2);
  s1.scale.set(1.6, 1.6, 1);
  const s2 = new THREE.Sprite(strobes.blue);
  s2.position.set(0, 1.0, -5.0);
  s2.scale.set(1.3, 1.3, 1);
  g.add(s1, s2);
  // Nose searchlight housing + bright lens
  const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.35, 12), dark);
  housing.position.set(0, -0.85, 1.6);
  g.add(housing);
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.17, 14), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xeaf2ff).multiplyScalar(3) }));
  lens.rotation.x = Math.PI / 2;
  lens.position.set(0, -1.03, 1.6);
  g.add(lens);
  const lensGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex.glow, color: new THREE.Color(0xdfe8ff).multiplyScalar(1.1), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  lensGlow.position.copy(lens.position);
  lensGlow.scale.set(1.3, 1.3, 1);
  g.add(lensGlow);

  // Volumetric beam (aimed by game.js) + road spot
  const beamGeo = new THREE.ConeGeometry(1.7, 16, 24, 1, true);
  beamGeo.translate(0, -8, 0);
  const beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ map: tex.beam, color: 0xdfe8ff, transparent: true, opacity: 0.05, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.FrontSide, fog: false }));
  beam.name = "beam";
  beam.position.copy(lens.position);
  g.add(beam);
  const spotGeo = new THREE.PlaneGeometry(6, 6);
  spotGeo.rotateX(-Math.PI / 2);
  const spot = new THREE.Mesh(spotGeo, new THREE.MeshBasicMaterial({ map: tex.pool, color: 0xe8f0ff, transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  spot.name = "spot";
  spot.renderOrder = 2;
  g.userData.spot = spot;
  g.scale.setScalar(1.15);
  return g;
}
