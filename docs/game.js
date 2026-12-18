/**
 * Endless Chase — NES WebGL client bootstrap + run loop.
 *
 * Entry: imported from index.html. Wires Three.js scene, HUD panels, input,
 * worldgen segments, pooled traffic, heat/gas/siren, and garage meta.
 *
 * Flow: loadSave → preload vehicles → menu → startRun → rAF tick
 *   (steer / brake → advance world → traffic AI → collisions → HUD).
 * Biomes: city 4-lane (2 opposing), rural 2-way, highway 2 one-way.
 * Debug: window.__endlessChase. Persist via save.js (localStorage).
 */
import * as THREE from "three";
import {
  SEG_LEN, NES_W, NES_H, NES, MAX_UPGRADE,
  BRAKE_DURATION, BRAKE_SPEED_MUL, BASE_MAX_SPEED, BASE_ACCEL, BASE_BRAKE,
  HEAT_SLOW_THRESHOLD, HEAT_RISE, HEAT_DECAY,
  TURN_COOLDOWN_SEGS, TURN_WINDOW, TURN_YAW, MIN_SWIPE, TAP_MAX_MS, TOUCH_MOUSE_GUARD_MS,
  INTERSECTION_COOLDOWN_SEGS,
  LIGHT_GREEN, LIGHT_YELLOW, LIGHT_RED, LIGHT_HUD_AHEAD, NPC_STOP_OFFSET,
  CROSS_SPAWN_X, CROSS_SPEED, CROSS_HAZARD_SPEED, CROSS_MAX, CROSS_SPAWN_INTERVAL,
  CROSS_STOP_PAD, CROSS_ENTER_CUTOFF,
  NEAR_MISS_Z, NEAR_MISS_LATERAL_MIN, NEAR_MISS_LATERAL_MAX,
  NEAR_MISS_CROSS_Z, NEAR_MISS_CROSS_X, NEAR_MISS_BOOST_MUL, NEAR_MISS_BOOST_DURATION,
  GAS_START_MIN, GAS_START_MAX, GAS_DRAIN_PER_SEC, GAS_DRAIN_BOOST_MUL, GAS_DRAIN_BRAKE_MUL,
  GAS_EMPTY_SPEED_MUL, GAS_STATION_COOLDOWN_SEGS, GAS_HUD_AHEAD, GAS_INTERACT_RANGE,
  GAS_COLOR_OK, GAS_COLOR_LOW,
  GAS_HOLD_FILL_PER_SEC, GAS_VISIT_HEAT_PER_SEC, GAS_MERGE_HEAT_PER_SEC, GAS_HOLD_HEAT_PER_SEC, GAS_PULL_DURATION, GAS_CAM_PAN,
  GAS_COP_Z_FAR, GAS_COP_Z_NEAR,
  SIREN_ONSET, SIREN_VOL_NEAR, SIREN_VOL_ONSET, SIREN_OPENING, SIREN_OPENING_FADE,
  TRAFFIC_TIMER_START,
  difficulty01, trafficSpawnInterval, trafficOncomingChance, heatGraceFor, heatPressureMul,
  layoutFor, biomeLabel, poolKey,
} from "./js/constants.js?v=200";
import {
  loadSave, writeSave, trySetHighScore, topSpeedFactor, accelFactor, handlingFactor, brakesFactor, costFor, tryUpgrade,
  tryBuyCar, selectCar, isUnlocked,
} from "./js/save.js?v=200";
import {
  TRACK_KEYS, ensureMissions, resetMissionProgress, applyRunStats, trackSnapshot, closestTrack,
} from "./js/missions.js?v=200";
import { BUYABLE_CARS, getCar, pickDistinctMenuDecoIds, previewUrl } from "./js/cars.js?v=200";
import { preloadVehicles, createVehicle, replacePlayerVehicle, animateVehicle } from "./js/vehicle.js?v=200";
import {
  rentCivilian, returnTrafficCar, rentPolice, rentCross, returnCross,
} from "./js/carPool.js?v=200";
import { Pool } from "./js/pool.js?v=200";
import {
  createTextures, addSky, makeCoin, makeSegment, updateLightVisual, pulseLightGlow,
  pulseGasSignFlicker,
  makeCone, makeBarricade, applyRoadTaper, resetRoadTaper, addGasStationVisuals,
  applyMixBiomeOverlay, clearMixBiomeOverlay, applyBiomeAtmosphere, lerpBiomeAtmosphere, makeDustMote,
  makeBankLandmark, relight, districtFor, setTurnSignLabels,
} from "./js/nes.js?v=200";
import { makeCrewMember, crewSeatWorld, animateCrew, makeLootBag } from "./js/crew.js?v=200";
import {
  mulberry32, hash2, pickTurnBiomes, decideSegment, buildTransitionPlan,
  nearestUsableLane, getTransitionDef,
} from "./js/worldgen.js?v=200";
import {
  unlockSirenAudio, resumeSirenAudio, startSiren, stopSiren, setSirenVolume,
  sirenLevelFromProximity, getSirenDebug,
  playSfx, stopSfx, stopAllSfx,
  startEngine, stopEngine, setEngineState, startMusic, stopMusic, setMusicIntensity, setMusicSeed,
  musicStinger, setAmbience, stopAmbience, thunder, setSkid, playPassBy, setSirenSpatial, audioTick, duck, getAudioContext,
} from "./js/audio/index.js?v=200";
import { getSettings, onSettingsChange, actionForKey } from "./js/settings.js";
import * as ui from "./js/ui/index.js";
import { unlock as unlockAchievement, achievementCount } from "./js/achievements.js?v=200";
import { createGfx } from "./js/gfx/renderer.js?v=200";
import { createAtmosphere, rollConditions } from "./js/gfx/atmosphere.js?v=200";
import { createParticles } from "./js/gfx/particles.js?v=200";
import { createCrowd } from "./js/gfx/crowd.js?v=200";
import { getTextures } from "./js/gfx/textures.js?v=200";
import { pbr, updateDecals } from "./js/gfx/materials.js?v=200";

/** How far ahead NPCs scan for closed lanes; actual merge trigger is jittered per car. */
const MERGE_LOOKAHEAD = 28;
/** Highway speed state: higher limiter while on the highway biome. */
const HIGHWAY_SPEED_MUL = 1.22;
const MERGE_DIST_MIN = 18;
const MERGE_DIST_MAX = 26;
const MERGE_DELAY_MIN = 0.4;
const MERGE_DELAY_MAX = 2.2;
const ZIPPER_GAP = 7;
const HEADWAY_GAP = 5.5;
const CAR_HALF_LEN = 2.0;

const save = loadSave();
ensureMissions(save);

// ---------- DOM ----------
const canvas = document.getElementById("c");
const panels = {
  menu: document.getElementById("panel-menu"),
  hud: document.getElementById("panel-hud"),
  gameover: document.getElementById("panel-gameover"),
  upgrades: document.getElementById("panel-upgrades"),
  pump: document.getElementById("panel-pump"),
  howto: document.getElementById("panel-howto"),
};
const menuMissions = document.getElementById("menu-missions");
const hudMission = document.getElementById("hud-mission");
const hudMissionClear = document.getElementById("hud-mission-clear");
const goMissions = document.getElementById("go-missions");
const HINTS_KEY = "EndlessChase.Hints.v1";
const HOWTO_STEPS = [
  {
    title: "STEER",
    body: "Swipe left/right (or A/D, ←/→, gamepad D-pad) to change lanes. In the city the right-hand lanes are oncoming — the highway is one-way.",
    callout: "",
  },
  {
    title: "BRAKE & GO",
    body: "Swipe down (S / ↓) for a sticky brake; swipe up (W / ↑ / Space) to go again. Braking dodges trouble but lets the cops close in.",
    callout: "",
  },
  {
    title: "NOS & COMBOS",
    body: "Skim past cars for near-misses. Chain them inside the timer for a combo payout. Near-misses, cash and busted roadblocks charge NOS — swipe up (or tap the NOS ring) when it glows.",
    callout: "Close weave = BOOST · full ring = NOS",
  },
  {
    title: "THE HEAT",
    body: "The COPS meter is how close they are. Cops ride your bumper and flank you; a cop that wobbles toward you is about to ram — change lanes. Roadblocks always leave one gap. Max heat brings a helicopter: juke out of its searchlight.",
    callout: "Drive fast to cool off · slow down and they catch you",
  },
  {
    title: "ROUTES & GAS",
    body: "Forks show a sign: steer into the side you want — on-ramps lead to the faster highway, exits bring you back. Flickering GAS sign? Pull into the curb lane, swipe toward it and HOLD TO FILL before the cops arrive.",
    callout: "Every run rolls new weather and time of day",
  },
];
const howtoStepEl = document.getElementById("howto-step");
const howtoTitleEl = document.getElementById("howto-title");
const howtoBodyEl = document.getElementById("howto-body");
const howtoCalloutEl = document.getElementById("howto-callout");
const btnHowtoNext = document.getElementById("btn-howto-next");
const btnHowtoSkip = document.getElementById("btn-howto-skip");
const hudCoach = document.getElementById("hud-coach");
const hudCoachText = document.getElementById("hud-coach-text");
const btnCoachNext = document.getElementById("btn-coach-next");
let howtoIndex = 0;
let howtoThenPlay = false;
let coachQueue = [];
let coachActive = false;
const hudDistance = document.getElementById("hud-distance");
const hudHigh = document.getElementById("hud-high");
const hudCoins = document.getElementById("hud-coins");
const menuHigh = document.getElementById("menu-high");
const menuHero = document.getElementById("menu-hero");
const menuBoardingEl = document.getElementById("menu-boarding");
const menuBoardingLine = document.getElementById("menu-boarding-line");
const hudBoost = document.getElementById("hud-boost");
const hudLight = document.getElementById("hud-light");
const hudHeatFill = document.getElementById("hud-heat-fill");
const hudHeat = document.getElementById("hud-heat");
const hudGasBlock = document.getElementById("hud-gas-block");
const hudGasFill = document.getElementById("hud-gas-fill");
const hudGasHint = document.getElementById("hud-gas-hint");
const hudGasWarn = document.getElementById("hud-gas-warn");
const hudStationFloat = document.getElementById("hud-station-float");
const hudMergeBtn = document.getElementById("hud-merge-btn");
const hudTurn = document.getElementById("hud-turn");
const hudLaneWarn = document.getElementById("hud-lane-warn");
const hudSpeed = document.getElementById("hud-speed");
const pumpCurrent = document.getElementById("pump-current");
const pumpPreview = document.getElementById("pump-preview");
const pumpBarNow = document.getElementById("pump-bar-now");
const pumpHeatFill = document.getElementById("pump-heat-fill");
const btnPumpHold = document.getElementById("btn-pump-hold");
const goTitle = document.getElementById("go-title");
const goScore = document.getElementById("go-score");
const goHigh = document.getElementById("go-high");
const goCoins = document.getElementById("go-coins");
const upCoins = document.getElementById("up-coins");
const upCarName = document.getElementById("up-car-name");
const carListEl = document.getElementById("car-list");
const btnCarAction = document.getElementById("btn-car-action");
const upSpeedLabel = document.getElementById("up-speed-label");
const upAccelLabel = document.getElementById("up-accel-label");
const upHandlingLabel = document.getElementById("up-handling-label");
const upBrakesLabel = document.getElementById("up-brakes-label");
const btnUpSpeed = document.getElementById("btn-up-speed");
const btnUpAccel = document.getElementById("btn-up-accel");
const btnUpHandling = document.getElementById("btn-up-handling");
const btnUpBrakes = document.getElementById("btn-up-brakes");
const fxFlash = document.getElementById("fx-flash");
const fxHeatVignette = document.getElementById("fx-heat-vignette");
const fxSpeedlines = document.getElementById("fx-speedlines");
const pumpShell = document.getElementById("pump-shell");
const btnRetry = document.getElementById("btn-retry");
const upSpeedPips = document.getElementById("up-speed-pips");
const upAccelPips = document.getElementById("up-accel-pips");
const upHandlingPips = document.getElementById("up-handling-pips");
const upBrakesPips = document.getElementById("up-brakes-pips");

/** Garage browse highlight (may differ from equipped selectedCar while shopping). */
let garageFocusId = save.selectedCar;
let activePanelName = "menu";
let goScoreTarget = 0;
let goScoreDisplay = 0;
let goRetryTimer = 0;
let shakeAmp = 0;
let shakeTime = 0;
let camFovTarget = 72;
let camRoll = 0;
/** Vertical FOV that keeps the original horizontal framing at the current aspect. */
let baseFov = 72;
const FOV_REF_ASPECT = 160 / 256;
let exhaustFlicker = null;
let prevBoostActive = false;

/** Stackable NOS pop — keeps the stronger mul / longer remaining timer. */
function applySpeedBoost(mul, duration) {
  boostMul = Math.max(boostMul, mul);
  boostTimer = Math.max(boostTimer, duration);
}

/** Lateral / cross-traffic graze: juice + short skill boost (not a red-light mission). */
function registerNearMiss(car) {
  if (!car || car.userData.nearMissed) return false;
  car.userData.nearMissed = true;
  applySpeedBoost(NEAR_MISS_BOOST_MUL, NEAR_MISS_BOOST_DURATION);
  triggerShake(0.14, 0.16);
  playSfx("nearMiss");
  if (car.position) playPassBy({ pan: THREE.MathUtils.clamp((laneX - car.position.x) / 3, -1, 1), relSpeed01: Math.min(1, speed / 30), big: false });
  addComboHit();
  addNos(0.22);
  return true;
}

function triggerShake(amp, duration = 0.22) {
  shakeAmp = Math.max(shakeAmp, amp);
  shakeTime = Math.max(shakeTime, duration);
}

function triggerFlash(kind = "wreck") {
  if (!fxFlash) return;
  fxFlash.className = `fx-flash flash-${kind}`;
  // Restart CSS animation
  void fxFlash.offsetWidth;
  fxFlash.classList.add("active");
}

function updateHeatVignette() {
  if (!fxHeatVignette) return;
  const t = Math.max(0, (heat - 45) / 55);
  // Stepped NES opacity
  const stepped = Math.round(t * 5) / 5;
  fxHeatVignette.style.opacity = String(stepped * 0.85);
}

function setSpeedlines(on) {
  if (!fxSpeedlines) return;
  fxSpeedlines.classList.toggle("hidden", !on);
}

function applyCameraShake(dt) {
  if (shakeTime <= 0) {
    shakeAmp = 0;
    return;
  }
  shakeTime -= dt;
  const falloff = Math.max(0, shakeTime);
  const st = getSettings();
  const a = shakeAmp * Math.min(1, falloff * 4) * (st.reduceMotion ? 0 : st.cameraShake);
  // Stepped jitter — not smooth noise
  const sx = ((Math.random() * 2 - 1) * a);
  const sy = ((Math.random() * 2 - 1) * a * 0.55);
  camera.position.x += sx;
  camera.position.y += sy;
}

function ensureExhaustFlicker() {
  if (exhaustFlicker || !player) return;
  exhaustFlicker = new THREE.Sprite(new THREE.SpriteMaterial({
    map: getTextures().glow, color: NES.orange, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  }));
  exhaustFlicker.scale.set(0.35, 0.35, 1);
  exhaustFlicker.position.set(0, 0.35, -1.55);
  exhaustFlicker.name = "exhaustFlicker";
  player.add(exhaustFlicker);
}

function renderUpgradePips(el, level) {
  if (!el) return;
  el.innerHTML = "";
  for (let i = 0; i < MAX_UPGRADE; i++) {
    const pip = document.createElement("span");
    pip.className = "pip" + (i < level ? " on" : "");
    el.appendChild(pip);
  }
}

function formatHighScore(meters) {
  return `BEST ${Math.max(0, meters | 0)} m`;
}

function refreshHighScoreUI({ isNew = false } = {}) {
  const best = save.highScore | 0;
  const label = formatHighScore(best);
  if (menuHigh) menuHigh.textContent = label;
  if (hudHigh) hudHigh.textContent = label;
  if (goHigh) {
    goHigh.textContent = isNew ? `NEW BEST ${best} m` : label;
    goHigh.classList.toggle("is-new", !!isNew);
  }
}

function refreshCoinUI() {
  if (hudCoins) hudCoins.textContent = `$${save.coins}`;
  if (upCoins && activePanelName === "upgrades") upCoins.textContent = `CASH $${save.coins}`;
}

function refreshMissionsUI() {
  const snap = trackSnapshot(save);
  if (menuMissions) {
    let html = `<p class="menu-missions-title">MISSIONS</p>`;
    for (const goal of TRACK_KEYS) {
      const t = snap[goal];
      const prog = Math.min(t.progress, t.target);
      html += `<div class="menu-mission-row">`
        + `<span class="mission-label">${t.label}</span>`
        + `<span class="mission-prog">${prog}/${t.target}</span>`
        + `<span class="mission-pay">$${t.reward}</span>`
        + `</div>`;
    }
    menuMissions.innerHTML = html;
  }
  if (hudMission) {
    const closest = closestTrack(save);
    if (closest) {
      const prog = Math.min(closest.progress, closest.target);
      hudMission.textContent = `${closest.hud} ${prog}/${closest.target}`;
      hudMission.classList.remove("hidden");
    }
  }
}

function showMissionClearCue(completed, coinsEarned) {
  if (!hudMissionClear || !coinsEarned) return;
  const first = completed[0];
  const tag = first ? first.hud : "MISSION";
  hudMissionClear.textContent = `${tag} CLEAR +$${coinsEarned}`;
  hudMissionClear.classList.remove("hidden");
  clearTimeout(showMissionClearCue._timer);
  showMissionClearCue._timer = setTimeout(() => {
    hudMissionClear.classList.add("hidden");
  }, 1600);
}

function refreshGoMissionsUI() {
  if (!goMissions) return;
  if (!runClearedMissions.length && !runMissionBonus) {
    goMissions.innerHTML = "";
    return;
  }
  let html = "";
  for (const c of runClearedMissions) {
    html += `<p class="go-mission-line">${c.hud} CLEAR +$${c.reward}</p>`;
  }
  if (runMissionBonus > 0) {
    html += `<p class="go-mission-bonus">BONUS +$${runMissionBonus}</p>`;
  }
  goMissions.innerHTML = html;
}

/** Apply current runStats to mission tracks; award + persist on clears. */
function flushMissions() {
  const { completed, coinsEarned } = applyRunStats(save, runStats);
  if (coinsEarned > 0) {
    runMissionBonus += coinsEarned;
    for (const c of completed) runClearedMissions.push(c);
    writeSave(save);
    refreshCoinUI();
    showMissionClearCue(completed, coinsEarned);
  }
  refreshMissionsUI();
  return { completed, coinsEarned };
}

/** Update one run stat and sync progressive mission tracks. */
function noteMissionStat(key, delta = 1) {
  if (!TRACK_KEYS.includes(key)) return { completed: [], coinsEarned: 0 };
  if (key === "distance") {
    // Monotonic within a run so debug grants are not wiped by the next tick
    runStats.distance = Math.max(runStats.distance | 0, Math.floor(distance));
  } else {
    runStats[key] = Math.max(0, (runStats[key] | 0) + (delta | 0));
  }
  return flushMissions();
}

function showPanel(name) {
  for (const k of Object.keys(panels)) {
    if (!panels[k]) continue;
    // Pump overlay sits on top of HUD — don't force-hide via this helper
    if (k === "pump") continue;
    const el = panels[k];
    const show = k === name;
    if (show) {
      el.classList.remove("hidden");
      el.classList.remove("panel-enter");
      void el.offsetWidth;
      el.classList.add("panel-enter");
    } else {
      el.classList.add("hidden");
      el.classList.remove("panel-enter");
    }
  }
  activePanelName = name;
  if (name !== "gameover" && panels.gameover) {
    panels.gameover.classList.remove("go-wreck", "go-bust");
  }
  if (name === "menu" || name === "hud") {
    refreshHighScoreUI();
    refreshMissionsUI();
  }
  if (menuHero) menuHero.classList.toggle("hidden", name !== "menu");
  if (menuBoardingEl) menuBoardingEl.classList.add("hidden");
}

function loadHintsSeen() {
  try {
    const raw = localStorage.getItem(HINTS_KEY);
    if (!raw) return { howto: false, coach: false };
    const d = JSON.parse(raw);
    return { howto: !!d.howto, coach: !!d.coach };
  } catch {
    return { howto: false, coach: false };
  }
}

function writeHintsSeen(partial) {
  const cur = loadHintsSeen();
  const next = { ...cur, ...partial };
  localStorage.setItem(HINTS_KEY, JSON.stringify(next));
}

function renderHowtoStep() {
  const step = HOWTO_STEPS[howtoIndex];
  if (!step) return;
  if (howtoStepEl) howtoStepEl.textContent = `${howtoIndex + 1} / ${HOWTO_STEPS.length}`;
  if (howtoTitleEl) howtoTitleEl.textContent = step.title;
  if (howtoBodyEl) howtoBodyEl.textContent = step.body;
  if (howtoCalloutEl) {
    const has = !!step.callout;
    howtoCalloutEl.textContent = step.callout || "";
    howtoCalloutEl.classList.toggle("show", has);
    howtoCalloutEl.setAttribute("aria-hidden", has ? "false" : "true");
  }
  if (btnHowtoNext) {
    const last = howtoIndex >= HOWTO_STEPS.length - 1;
    btnHowtoNext.textContent = howtoThenPlay
      ? (last ? "Start Engine" : "Next")
      : (last ? "Got it" : "Next");
  }
  if (btnHowtoSkip) {
    btnHowtoSkip.textContent = howtoThenPlay ? "Skip & Drive" : "Back";
  }
}

function openHowto({ thenPlay = false, startIndex = 0 } = {}) {
  howtoThenPlay = !!thenPlay;
  howtoIndex = Math.max(0, Math.min(HOWTO_STEPS.length - 1, startIndex | 0));
  renderHowtoStep();
  showPanel("howto");
}

function finishHowto({ play }) {
  writeHintsSeen({ howto: true });
  if (play) {
    unlockSirenAudio();
    startRun();
    maybeStartCoach();
  } else {
    setupMenuScene();
    showPanel("menu");
  }
}

function hideCoach() {
  coachActive = false;
  coachQueue = [];
  if (hudCoach) hudCoach.classList.add("hidden");
}

function showCoachTip(text) {
  if (!hudCoach || !hudCoachText) return;
  coachActive = true;
  hudCoachText.textContent = text;
  hudCoach.classList.remove("hidden");
}

function advanceCoach() {
  if (!coachQueue.length) {
    hideCoach();
    writeHintsSeen({ coach: true });
    return;
  }
  showCoachTip(coachQueue.shift());
}

function maybeStartCoach() {
  const seen = loadHintsSeen();
  if (seen.coach) return;
  coachQueue = [
    "Top meter = how close the COPS are. Slowing or braking lets them catch up — full = Busted!",
    "Near-misses charge the NOS ring (bottom right). When it glows, swipe up to fire it.",
    "Bottom green = FUEL. Keep it topped at curb stations or you will coast into the cops.",
  ];
  // Defer until boarding + pull-out finish so the tip sits on a live HUD
  const wait = () => {
    if (!alive) return;
    if (boarding || intro) {
      requestAnimationFrame(wait);
      return;
    }
    if (running) advanceCoach();
  };
  requestAnimationFrame(wait);
}

function showPumpPanel(show) {
  if (!panels.pump) return;
  if (show) {
    panels.pump.classList.remove("hidden");
    panels.pump.classList.remove("panel-enter");
    void panels.pump.offsetWidth;
    panels.pump.classList.add("panel-enter");
  } else {
    panels.pump.classList.add("hidden");
    panels.pump.classList.remove("panel-enter");
    if (pumpShell) pumpShell.classList.remove("threat-mid", "threat-high");
  }
}

function refreshUpgradesUI() {
  upCoins.textContent = `CASH $${save.coins}`;
  if (!garageFocusId) garageFocusId = save.selectedCar;
  const focus = getCar(garageFocusId);
  if (upCarName) upCarName.textContent = focus.name;

  if (carListEl && !carListEl.dataset.built) {
    carListEl.innerHTML = "";
    for (const c of BUYABLE_CARS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "car-card";
      btn.dataset.carId = c.id;
      btn.setAttribute("role", "listitem");
      btn.innerHTML = `<img src="${previewUrl(c.id)}" alt="${c.name}" loading="lazy" /><span class="car-card-label">${c.name}</span>`;
      btn.onclick = () => {
        garageFocusId = c.id;
        refreshUpgradesUI();
      };
      carListEl.appendChild(btn);
    }
    carListEl.dataset.built = "1";
  }

  if (carListEl) {
    for (const btn of carListEl.querySelectorAll(".car-card")) {
      const id = btn.dataset.carId;
      const unlocked = isUnlocked(save, id);
      const def = getCar(id);
      btn.classList.toggle("selected", id === garageFocusId);
      btn.classList.toggle("equipped", id === save.selectedCar);
      btn.classList.toggle("locked", !unlocked);
      const label = btn.querySelector(".car-card-label");
      if (label) {
        if (!unlocked) {
          label.innerHTML = `${def.name}<br><span class="car-card-cost">$${def.cost}</span>`;
        } else if (id === save.selectedCar) {
          label.textContent = `${def.name} ★`;
        } else {
          label.textContent = def.name;
        }
      }
    }
  }

  const unlockedFocus = isUnlocked(save, garageFocusId);
  if (btnCarAction) {
    if (!unlockedFocus) {
      const cost = focus.cost;
      btnCarAction.textContent = save.coins >= cost ? `Buy $${cost}` : `Need $${cost}`;
      btnCarAction.disabled = save.coins < cost;
    } else if (garageFocusId === save.selectedCar) {
      btnCarAction.textContent = "Equipped";
      btnCarAction.disabled = true;
    } else {
      btnCarAction.textContent = "Select";
      btnCarAction.disabled = false;
    }
  }

  const levels = save.cars[garageFocusId] || { topSpeedLevel: 0, accelerationLevel: 0, handlingLevel: 0, brakesLevel: 0 };
  const bind = (labelEl, btn, title, key, pipsEl) => {
    const level = levels[key] | 0;
    const cost = costFor(level);
    labelEl.textContent = `${title}` + (cost < 0 ? " MAX" : ` $${cost}`);
    btn.disabled = !unlockedFocus || cost < 0 || save.coins < cost;
    renderUpgradePips(pipsEl, level);
  };
  bind(upSpeedLabel, btnUpSpeed, "SPEED", "topSpeedLevel", upSpeedPips);
  bind(upAccelLabel, btnUpAccel, "ACCEL", "accelerationLevel", upAccelPips);
  bind(upHandlingLabel, btnUpHandling, "HANDL", "handlingLevel", upHandlingPips);
  bind(upBrakesLabel, btnUpBrakes, "BRAKES", "brakesLevel", upBrakesPips);
}

// ---------- Renderer ----------
const gfx = createGfx(canvas);
const renderer = gfx.renderer;
// Fonts must be ready before canvas textures (storefront signs, gantries) are painted
try { await Promise.race([document.fonts?.ready, new Promise((r) => setTimeout(r, 1500))]); } catch (_) { /* ignore */ }
getTextures({ anisotropy: gfx.profile.anisotropy });

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(72, 9 / 16, 0.1, 400);
scene.add(camera);

const tex = createTextures();
const atmo = createAtmosphere({ scene, camera, gfx });
const sky = atmo.sky;
const particles = createParticles(scene, camera, getTextures());
particles.setBudget(gfx.profile);
gfx.onTierChange((p) => particles.setBudget(p));
/** Sidewalk band (|x| range) for pedestrians at world z, or null where nobody should walk. */
function sidewalkAt(z) {
  const seg = getSegmentAt(z);
  if (!seg || !seg.visible) return null;
  const biome = seg.userData.layoutBiome || seg.userData.biome;
  if (biome === "highway" || seg.userData.biome === "highway") return null;
  if (seg.userData.intersection && Math.abs(z - seg.position.z) < 6.5) return null; // don't stroll across the junction
  if (seg.userData.turnOffer && Math.abs(z - seg.position.z) < 5.5) return null;
  const half = (seg.userData.layoutWidth || seg.userData.baseWidth || 16) / 2;
  if (biome === "rural") return { inner: half + 0.6, outer: half + 2.0 };
  if (seg.userData.district === "industrial") return { inner: half + 0.9, outer: half + 2.7 };
  return { inner: half + 0.9, outer: half + 3.1 };
}
const crowd = createCrowd(scene, { sidewalkAt });
crowd.setBudget(gfx.profile);
gfx.onTierChange((p) => crowd.setBudget(p));
atmo.onThunder = (dist) => {
  thunder(dist);
  if (dist < 0.3) playSfx("thunderClose");
};

// Permanent ground under the road so the void never reads as bare
const worldGround = new THREE.Mesh(
  new THREE.PlaneGeometry(220, 520),
  pbr(0x1c1e20, { roughness: 0.95, key: "worldGround" })
);
worldGround.rotation.x = -Math.PI / 2;
worldGround.position.set(0, -0.05, 80);
worldGround.receiveShadow = true;
scene.add(worldGround);

/** Run conditions (time of day × weather) rolled from a seed. */
let runConditions = null;
let nextConditionsSeed = (Date.now() ^ 0x9e3779b9) >>> 0;
let dailyRun = false;
let fromGameOverKeepConditions = false;

function dailySeed() {
  const d = new Date();
  return ((d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate()) * 2654435761) >>> 0;
}

/** Apply a conditions seed to sky, lights, weather particles and ambience. */
function applyConditions(seed) {
  runConditions = rollConditions(seed >>> 0);
  atmo.setConditions(runConditions);
  particles.setWeather({
    rain: atmo.rain,
    snow: atmo.snow,
    wind: runConditions.weather === "storm" ? 0.8 : runConditions.weather === "snow" ? 0.25 : 0.1,
  });
  particles.setRainColor(atmo.lightsOn > 0.5 ? 0x9fb6d0 : 0xc8d4e0, atmo.lightsOn > 0.5 ? 0.9 : 0.55);
  crowd.setWeather({ umbrellas: runConditions.weather === "rain" || runConditions.weather === "storm" || runConditions.weather === "snow" });
  setAmbience({ weather: runConditions.weather, timeOfDay: runConditions.timeOfDay, intensity01: runConditions.intensity ?? 1 });
  setMusicSeed(seed >>> 0);
  updatePlayerHeadlight();
  return runConditions;
}

/** Real spotlight for the player's headlights on High/Ultra; beams-only on lower tiers. */
let playerSpot = null;
function updatePlayerHeadlight() {
  const want = gfx.profile.headlightSpots > 0 && atmo.lightsOn > 0.25;
  if (want && !playerSpot) {
    playerSpot = new THREE.SpotLight(0xfff1dc, 60, 38, 0.52, 0.55, 1.6);
    playerSpot.castShadow = false;
    playerSpot.position.set(0, 1.0, 1.6);
    playerSpot.target.position.set(0, 0, 14);
    scene.add(playerSpot, playerSpot.target);
  }
  if (playerSpot) playerSpot.visible = want;
}
gfx.onTierChange(() => updatePlayerHeadlight());

// ---------- Menu / intro camera ----------
/** City curb sits at ±8.2; park fully on the left sidewalk just outside it. */
const MENU_PARK = { x: -10.25, z: 2.8, yaw: 0.06 };
/** Bank landmark sits behind the parked getaway car on the left sidewalk. */
const BANK_POS = { x: -14.15, z: 4.0 };
/** Long enough to read the steer-out → straighten arc. */
const INTRO_DURATION = 2.05;
/** Crew run from bank doors into the car before pull-out. */
const BOARDING_DURATION = 2.45;
const BOARDING_CUES = [
  { at: 0, text: "ALARM!" },
  { at: 0.35, text: "CREW COMING OUT!" },
  { at: 1.05, text: "BAGS IN THE BACK!" },
  { at: 1.85, text: "GO GO GO!" },
];

const _menuCamPos = new THREE.Vector3(-2.8, 3.1, -2.2);
const _menuCamLook = new THREE.Vector3(-11.4, 1.0, 4.8);
const _camLook = new THREE.Vector3().copy(_menuCamLook);
const _tmpV = new THREE.Vector3();
const _tmpV2 = new THREE.Vector3();

function gameplayCamPos(lx, pz, out = _tmpV) {
  return out.set(lx * 0.08, 8.4, pz - 14);
}
function gameplayCamLook(lx, pz, out = _tmpV2) {
  return out.set(lx * 0.05, 1.0, pz + 14);
}
/** Camera panned toward a roadside gas station (side: -1 left, +1 right). */
function stationCamPos(lx, pz, side, out = _tmpV) {
  return out.set(lx * 0.08 + side * GAS_CAM_PAN, 7.6, pz - 11);
}
function stationCamLook(lotX, pz, out = _tmpV2) {
  return out.set(lotX * 0.72, 1.4, pz + 5);
}
function setCameraLook(x, y, z) {
  _camLook.set(x, y, z);
  camera.lookAt(_camLook);
}
function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}
function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}
function easeInCubic(t) {
  return t * t * t;
}
/** Cubic Bezier scalar. */
function bezier3(a, b, c, d, t) {
  const u = 1 - t;
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
}
/** Cubic Bezier derivative (path tangent). */
function bezier3Deriv(a, b, c, d, t) {
  const u = 1 - t;
  return 3 * u * u * (b - a) + 6 * u * t * (c - b) + 3 * t * t * (d - c);
}

// ---------- State ----------
let running = false;
let alive = false;
/** @type {null | {
 *   t:number, duration:number,
 *   fromCam:THREE.Vector3, fromLook:THREE.Vector3,
 *   toCam:THREE.Vector3, toLook:THREE.Vector3,
 *   laneX:number,
 *   p1x:number, p1z:number, p2x:number, p2z:number, p3x:number, p3z:number,
 *   yaw:number, roll:number
 * }} */
let intro = null;
/**
 * Bank boarding cutscene before curb pull-out.
 * @type {null | {
 *   t: number,
 *   duration: number,
 *   members: Array<{
 *     mesh: THREE.Object3D,
 *     from: THREE.Vector3,
 *     to: THREE.Vector3,
 *     delay: number,
 *     enterAt: number,
 *     seated: boolean
 *   }>,
 *   punch: number
 * }}
 */
let boarding = null;
/** @type {THREE.Group | null} */
let bankLandmark = null;
/** Menu easter egg: tap BANK sign this many times for a cash dump. */
const BANK_SIGN_TAP_GOAL = 5;
const BANK_SIGN_TAP_WINDOW_MS = 2200;
const BANK_SIGN_EGG_COINS = 99999;
let bankSignTaps = 0;
let bankSignLastTapAt = 0;
/** Seconds of bright sign flash after a successful egg grant (or per-tap nudge). */
let bankSignFlash = 0;
const _bankRaycaster = new THREE.Raycaster();
const _bankPointerNdc = new THREE.Vector2();
/** @type {THREE.Object3D[]} */
let menuCrew = [];
/** @type {THREE.Object3D[]} */
let menuLoot = [];
/** @type {THREE.Object3D[]} */
let menuHeadlights = [];
/** @type {THREE.Object3D[]} */
let menuTireDust = [];
let activeBiome = "city";
let lane = 2;
let laneX = 0;
/** Swipe/reset/gas-chosen X only — never retargeted by biome layout changes. */
let laneTargetX = 0;
let laneVel = 0;
let playerZ = 0;
let speed = 0;
let distance = 0;
let runCoins = 0;
/** Per-run mission counters (reset each startRun). */
let runStats = { gasVisits: 0, coins: 0, distance: 0, boosts: 0 };
let runMissionBonus = 0;
/** @type {Array<{ goal: string, tier: number, target: number, reward: number, hud: string, label: string }>} */
let runClearedMissions = [];
let lastMissionDistanceFloor = -1;
let boostTimer = 0;
let boostMul = 1;
let nextSpawnZ = 0;
let spawnIndex = 0;
let fromGameOver = false;
let trafficTimer = 0;
let braking = false;
let brakeTimer = 0;
let heat = 0;
let gas = 50;
let slowTimer = 0;
let turnCooldown = 4;
let intersectionCooldown = 2;
let gasCooldown = 12;
let turnActive = null;
/** @type {null | { seg: object }} */
let nearbyStation = null;
/**
 * Gas visit state machine: pullIn → pumping → waitClear → pullOut (or bust).
 * @type {null | {
 *   phase: "pullIn"|"pumping"|"waitClear"|"pullOut",
 *   seg: object,
 *   side: 1|-1,
 *   requiredLane: number,
 *   fromX: number, fromZ: number, fromYaw: number,
 *   lotX: number, lotZ: number,
 *   outX: number, outZ: number,
 *   t: number, duration: number,
 *   holding: boolean,
 *   cop: object|null,
 *   camPan: number,
 * }}
 */
let gasVisit = null;
let gasHintTimer = 0;
let turnYaw = 0;
let turnYawVel = 0;
let onRampPending = false;
let pursuit = null;
let bustPending = false;
/** Seconds remaining for the opening chase siren boost (0 = faded) */
let sirenOpeningT = 0;
/** Smoothed siren level so volume tracks distance without frame jitter */
let sirenSmoothVol = 0;
let keysBrake = false;
/** Active pointer gesture: { x, y, t, id } or null */
let touchStart = null;
/** True once this gesture already fired a swipe (threshold-on-move). */
let swipeConsumed = false;
/** Last real touch timestamp — suppresses ghost mouse events on mobile. */
let lastTouchAt = 0;
/** One buffered swipe while intro is playing (applied when driving starts). */
let pendingSwipe = null;
let last = performance.now();
let worldSeed = 1;
let transitionQueue = [];
let transitionFrom = null;
let transitionTo = null;
let transitioning = false;
/** Closing lane indices for the active corridor (kept after queue drains). */
let transitionCloseLanes = [];
let menuTime = 0;
let crossSpawnTimer = 0;

const activeSegments = [];
const activeTraffic = [];
const activeCoins = [];
const activeCross = [];
const activeObstacles = [];

await preloadVehicles();

/** @type {THREE.Group} */
let player = createVehicle(save.selectedCar, { tint: false });
scene.add(player);

function syncPlayerCar() {
  exhaustFlicker = null;
  player = replacePlayerVehicle(scene, player, save.selectedCar);
  ensureExhaustFlicker();
}

let segBuildCounter = 0;
function segFactory(biome, kind, district = "midtown") {
  segBuildCounter++;
  const opts = { distance, seed: (segBuildCounter * 2654435761 + 12345) >>> 0, district, shadows: gfx.profile.shadows };
  if (kind === "I") opts.intersection = true;
  if (kind === "T") opts.turnOffer = true;
  if (kind === "R") opts.onRamp = true;
  if (kind === "G") opts.gasStation = true;
  const s = makeSegment(tex, biome, opts);
  scene.add(s);
  return s;
}

const segmentPool = {
  city: new Pool(() => segFactory("city", "", "midtown"), 4),
  "city@downtown": new Pool(() => segFactory("city", "", "downtown"), 0),
  "city@midtown": null,
  "city@industrial": new Pool(() => segFactory("city", "", "industrial"), 0),
  "city@waterfront": new Pool(() => segFactory("city", "", "waterfront"), 0),
  cityI: new Pool(() => segFactory("city", "I"), 2),
  cityT: new Pool(() => segFactory("city", "T"), 1),
  cityR: new Pool(() => segFactory("city", "R"), 1),
  cityG: new Pool(() => segFactory("city", "G"), 1),
  rural: new Pool(() => segFactory("rural", ""), 3),
  ruralI: new Pool(() => segFactory("rural", "I"), 2),
  ruralT: new Pool(() => segFactory("rural", "T"), 1),
  ruralR: new Pool(() => segFactory("rural", "R"), 1),
  ruralG: new Pool(() => segFactory("rural", "G"), 1),
  highway: new Pool(() => segFactory("highway", ""), 3),
  highwayI: new Pool(() => segFactory("highway", "I"), 1),
  highwayT: new Pool(() => segFactory("highway", "T"), 1),
  highwayR: new Pool(() => segFactory("highway", "R"), 1),
  highwayG: new Pool(() => segFactory("highway", "G"), 1),
};

segmentPool["city@midtown"] = segmentPool.city;

/** Pool key for a plain/special tile, routing plain city tiles to their district pool. */
function segPoolKey(biome, kind, district) {
  if (biome === "city" && !kind && district) return `city@${district}`;
  return poolKey(biome, kind);
}

const coinPool = new Pool(() => { const c = makeCoin(); scene.add(c); return c; }, 10);
const conePool = new Pool(() => { const o = makeCone(); scene.add(o); return o; }, 24);
const barricadePool = new Pool(() => { const o = makeBarricade(); scene.add(o); return o; }, 12);
const dustPool = new Pool(() => { const o = makeDustMote(); scene.add(o); return o; }, 16);

/** Layout for global biome (traffic defaults / HUD). Player control uses segment layout. */
function currentLayout() { return layoutFor(activeBiome); }

/** Segment under a world Z (segment centers at position.z, length SEG_LEN). */
function getSegmentAt(z) {
  const half = SEG_LEN / 2;
  for (const seg of activeSegments) {
    if (z >= seg.position.z - half && z < seg.position.z + half) return seg;
  }
  return null;
}

function layoutBiomeForSegment(seg) {
  if (!seg) return activeBiome;
  return seg.userData.layoutBiome || seg.userData.biome || activeBiome;
}

function layoutForSegment(seg) {
  return layoutFor(layoutBiomeForSegment(seg));
}

function usableLanesForSegment(seg) {
  const layout = layoutForSegment(seg);
  if (seg && Array.isArray(seg.userData.usableLanes) && seg.userData.usableLanes.length) {
    return seg.userData.usableLanes.filter((i) => i >= 0 && i < layout.count);
  }
  return [...Array(layout.count).keys()];
}

function playerControlLayout() {
  const seg = getSegmentAt(playerZ);
  const layout = layoutForSegment(seg);
  const usable = usableLanesForSegment(seg);
  return { seg, layout, usable };
}

function stampSegmentDefaults(seg) {
  const layout = layoutFor(seg.userData.biome);
  seg.userData.layoutBiome = seg.userData.biome;
  seg.userData.usableLanes = [...Array(layout.count).keys()];
  seg.userData.adoptBiome = false;
  seg.userData.closedLaneXs = [];
  seg.userData.transitionPhase = null;
  seg.userData.widthStart = layout.width;
  seg.userData.widthEnd = layout.width;
  seg.userData.atmosT = 0;
}

function returnObstacle(o) {
  o.rotation.set(0, 0, 0);
  o.position.y = 0;
  if (o.userData.kind === "roadblockCar") { o.userData.kind = "car"; o.userData.roadblock = false; returnTrafficCar(o); return; }
  if (o.userData.kind === "barricade") barricadePool.return(o);
  else if (o.userData.kind === "dust") dustPool.return(o);
  else conePool.return(o);
}

function spawnTransitionObstacles(seg, closedLaneXs) {
  if (!closedLaneXs || !closedLaneXs.length) return;
  const zBase = seg.position.z;
  for (const x of closedLaneXs) {
    // Barricade near approach edge of the tile
    const bar = barricadePool.rent();
    bar.position.set(x, 0, zBase - SEG_LEN * 0.28);
    bar.rotation.y = 0;
    activeObstacles.push(bar);
    // Cone row along the closed lane
    for (let i = 0; i < 4; i++) {
      const cone = conePool.rent();
      cone.position.set(x + (i % 2 === 0 ? 0 : 0.15), 0, zBase - SEG_LEN * 0.15 + i * 3.2);
      cone.rotation.y = 0;
      cone.userData.wobblePhase = Math.random() * Math.PI * 2;
      activeObstacles.push(cone);
    }
    // Sparse dust motes so closed lanes feel hazardous
    for (let d = 0; d < 2; d++) {
      const dust = dustPool.rent();
      dust.position.set(
        x + (Math.random() - 0.5) * 1.2,
        0.08 + Math.random() * 0.15,
        zBase - SEG_LEN * 0.1 + d * 4.5 + Math.random() * 2
      );
      dust.userData.wobblePhase = Math.random() * Math.PI * 2;
      activeObstacles.push(dust);
    }
  }
}

function adoptBiomeFromSegment(seg) {
  if (!seg || !seg.userData.adoptBiome) return;
  const next = seg.userData.biome;
  if (!next || next === activeBiome) {
    if (
      next &&
      next === activeBiome &&
      !transitionQueue.length &&
      transitioning &&
      transitionTo === next
    ) {
      transitioning = false;
      transitionFrom = null;
      transitionTo = null;
      transitionCloseLanes = [];
      applyBiomeAtmosphere(scene, sky, worldGround, activeBiome, renderer);
    }
    return;
  }
  activeBiome = next;
  // Atmosphere keeps lerping via updateTransitionAtmosphere — snap only if already near done
  const t = seg.userData.atmosT;
  if (t == null || t >= 0.9) {
    applyBiomeAtmosphere(scene, sky, worldGround, activeBiome, renderer);
  }
  syncPlayerLaneIndexIfAligned();
  if (!transitionQueue.length && transitioning && transitionTo === next) {
    transitioning = false;
    transitionFrom = null;
    transitionTo = null;
    transitionCloseLanes = [];
  }
}

/** Soft fog/sky/ground blend while driving the transition corridor (no hard pop). */
function updateTransitionAtmosphere() {
  if (!transitioning || !transitionFrom || !transitionTo) return;
  const seg = getSegmentAt(playerZ);
  let t = 0.35;
  if (seg?.userData?.atmosT != null) t = seg.userData.atmosT;
  else if (seg?.userData?.transitionPhase === "enter" || seg?.userData?.adoptBiome) t = 0.92;
  else if (seg?.userData?.transitionPhase === "exit") t = 0.08;
  else if (seg?.userData?.transitionPhase === "settle") t = 1;
  lerpBiomeAtmosphere(scene, sky, worldGround, transitionFrom, transitionTo, t, renderer);
}

/**
 * Keep `lane` coherent with the commanded target / physical X.
 * Never moves laneX / laneTargetX — lane indices are not portable across biomes
 * (city lane 1 ≠ rural lane 1), so index validity alone must not retarget the spring.
 *
 * Important: while a swipe spring is in flight, prefer `laneTargetX` over physical
 * `laneX`. Inferring from laneX mid-change snapped the index back to the old lane
 * and ate rapid side-to-side swipes / smoke assertions.
 */
function syncPlayerLaneIndexIfAligned() {
  const { layout, usable } = playerControlLayout();
  // Commanded lane center wins while the spring is still heading there
  for (let i = 0; i < layout.count; i++) {
    if (Math.abs(laneTargetX - layout.xs[i]) < 0.75) {
      lane = i;
      return;
    }
  }
  // Orphaned target (closed / biome flip): infer from physical X only
  if (lane >= 0 && lane < layout.count && Math.abs(laneX - layout.xs[lane]) < 0.75) {
    return;
  }
  for (const i of usable) {
    if (i >= 0 && i < layout.count && Math.abs(laneX - layout.xs[i]) < 0.75) {
      lane = i;
      return;
    }
  }
  for (let i = 0; i < layout.count; i++) {
    if (Math.abs(laneX - layout.xs[i]) < 0.75) {
      lane = i;
      return;
    }
  }
}

/** Lane index implied by the active spring target (falls back to `lane`). */
function commandedLaneIndex(layout) {
  for (let i = 0; i < layout.count; i++) {
    if (Math.abs(laneTargetX - layout.xs[i]) < 0.75) return i;
  }
  return lane;
}

function clearAheadTrafficSoft() {
  // Only cull traffic far ahead so the corridor isn't jammed with wrong-biome cars
  for (let i = activeTraffic.length - 1; i >= 0; i--) {
    const t = activeTraffic[i];
    if (t.userData.pursuit) continue;
    if (t.position.z > playerZ + 55) {
      activeTraffic.splice(i, 1);
      returnTrafficCar(t);
    }
  }
}

function roadHalfForSegment(seg) {
  if (!seg) return layoutFor(activeBiome).width / 2;
  const wStart = seg.userData.widthStart;
  const wEnd = seg.userData.widthEnd;
  if (wStart != null && wEnd != null) return Math.min(wStart, wEnd) / 2;
  if (seg.userData.layoutWidth) return seg.userData.layoutWidth / 2;
  return layoutForSegment(seg).width / 2;
}

function clampTrafficX(x, seg) {
  const half = Math.max(1.2, roadHalfForSegment(seg) - 0.6);
  return THREE.MathUtils.clamp(x, -half, half);
}

/** Most restrictive usable-lane set along [fromZ, fromZ+range]. */
function restrictiveUsableAhead(fromZ, range = 40) {
  let best = null;
  let bestCount = Infinity;
  let bestSeg = getSegmentAt(fromZ);
  for (let z = fromZ; z <= fromZ + range; z += SEG_LEN * 0.5) {
    const seg = getSegmentAt(z);
    if (!seg) continue;
    const u = usableLanesForSegment(seg);
    if (u.length < bestCount) {
      bestCount = u.length;
      best = u;
      bestSeg = seg;
    }
  }
  return { usable: best, seg: bestSeg };
}

function effectiveCloseLanes() {
  if (transitionCloseLanes.length) return transitionCloseLanes;
  if (transitionFrom && transitionTo) {
    return getTransitionDef(transitionFrom, transitionTo).closeLaneIndices || [];
  }
  return [];
}

function trafficLaneOf(t) {
  if (t.userData.mergeActive && t.userData.mergeLane != null) return t.userData.mergeLane;
  return t.userData.lane;
}

/** Nearest same-dir car ahead in the same lane (or merging into it). */
function findLeadCar(t) {
  const dir = t.userData.dir || 1;
  const myLane = trafficLaneOf(t);
  let best = null;
  let bestDist = Infinity;
  for (const o of activeTraffic) {
    if (o === t || o.userData.pursuit || o.userData.gasThreat) continue;
    if ((o.userData.dir || 1) !== dir) continue;
    if (trafficLaneOf(o) !== myLane) continue;
    const dz = (o.position.z - t.position.z) * dir;
    if (dz <= 0.4) continue;
    if (dz < bestDist) {
      bestDist = dz;
      best = o;
    }
  }
  return best ? { car: best, dist: bestDist } : null;
}

function laneWindowClear(laneIdx, z, dir, exclude, behind = 3, ahead = 7) {
  for (const o of activeTraffic) {
    if (o === exclude || o.userData.pursuit || o.userData.gasThreat) continue;
    if ((o.userData.dir || 1) !== dir) continue;
    if (trafficLaneOf(o) !== laneIdx) continue;
    const dz = (o.position.z - z) * dir;
    if (dz > -behind && dz < ahead) return false;
  }
  return true;
}

function applyHeadway(t, dt) {
  const dir = t.userData.dir || 1;
  if (dir !== 1 && dir !== -1) return;
  const lead = findLeadCar(t);
  const cruise = t.userData.cruiseSpeed || t.userData.speed || 8;
  let target = cruise;
  if (lead) {
    const gap = lead.dist - CAR_HALF_LEN * 2;
    if (gap < HEADWAY_GAP) {
      const leadSp = lead.car.userData.speed || 0;
      target = gap < 1.2 ? Math.min(leadSp * 0.5, 1.5) : Math.min(cruise, Math.max(0, leadSp + (gap - HEADWAY_GAP) * 1.6));
    }
  }
  t.userData.speed = THREE.MathUtils.damp(t.userData.speed, target, 5, dt);
}

function pickMergeTarget(t, layout, openLanes) {
  const dir = t.userData.dir || 1;
  const sameDir = openLanes.filter((i) => layout.dirs[i] === dir);
  const pool = sameDir.length ? sameDir : openLanes;
  if (!pool.length) return null;
  return nearestUsableLane(layout, t.position.x, pool, dir === 1);
}

/** Schedule a staggered merge (delay only — does not start slide yet). */
function scheduleMerge(t, targetLane, layout) {
  if (t.userData.mergeScheduled || t.userData.mergeActive) return;
  t.userData.mergeScheduled = true;
  t.userData.mergeTargetLane = targetLane;
  t.userData.mergeTargetX = layout.xs[targetLane];
  t.userData.mergeDelay = MERGE_DELAY_MIN + Math.random() * (MERGE_DELAY_MAX - MERGE_DELAY_MIN);
  t.userData.mergeDist = MERGE_DIST_MIN + Math.random() * (MERGE_DIST_MAX - MERGE_DIST_MIN);
  t.userData.mergeActive = false;
  t.userData.mergeX = null;
  t.userData.mergeLane = null;
}

function zipperAllowsStart(t) {
  const dir = t.userData.dir || 1;
  const target = t.userData.mergeTargetLane;
  if (target == null) return false;
  // Among cars ready to start (delay done), only the farthest-ahead may go
  let best = t;
  let bestKey = dir === 1 ? t.position.z : -t.position.z;
  for (const o of activeTraffic) {
    if (o === t || o.userData.pursuit || o.userData.gasThreat) continue;
    if ((o.userData.dir || 1) !== dir) continue;
    if (!o.userData.mergeScheduled || o.userData.mergeActive) continue;
    if (o.userData.mergeTargetLane !== target) continue;
    if ((o.userData.mergeDelay || 0) > 0) continue;
    const key = dir === 1 ? o.position.z : -o.position.z;
    if (key > bestKey) {
      best = o;
      bestKey = key;
    }
  }
  if (best !== t) return false;
  // Another car currently sliding into the same target must clear zipper gap first
  for (const o of activeTraffic) {
    if (o === t || o.userData.pursuit || o.userData.gasThreat) continue;
    if ((o.userData.dir || 1) !== dir) continue;
    if (o.userData.mergeActive && o.userData.mergeTargetLane === target) {
      if (Math.abs(o.position.z - t.position.z) < ZIPPER_GAP) return false;
    }
  }
  return true;
}

function setNpcBlinkers(t, side /* -1 left, 1 right, 0 off */) {
  const L = t.userData.blinkerL;
  const R = t.userData.blinkerR;
  if (!L || !R) return;
  if (side === 0) {
    L.visible = false;
    R.visible = false;
    return;
  }
  // ~3 Hz flash with longer ON duty so the amber blob sticks in peripheral vision
  const now = performance.now();
  const phase = now % 280;
  const on = phase < 180;
  const pulse = 0.75 + 0.25 * Math.abs(Math.sin(now * 0.03));
  const apply = (blinker, active) => {
    blinker.visible = active;
    const glow = blinker.userData && blinker.userData.blinkerGlow;
    const bloom = blinker.userData && blinker.userData.blinkerBloom;
    if (glow && glow.material) {
      glow.material.opacity = active ? 0.85 + 0.15 * pulse : 0;
      const s = active ? 2.6 + 0.6 * pulse : 2.8;
      glow.scale.set(s, s, 1);
    }
    if (bloom && bloom.material) {
      bloom.material.opacity = active ? 0.45 + 0.35 * pulse : 0;
      const s = active ? 4.6 + 1.2 * pulse : 5;
      bloom.scale.set(s, s, 1);
    }
  };
  apply(L, side < 0 && on);
  apply(R, side > 0 && on);
}

/** Solid red rear lamps — on while braking / stopped (no blinker-style flash). */
function setBrakeLights(root, on) {
  const L = root.userData.brakeL;
  const R = root.userData.brakeR;
  if (!L || !R) return;
  const now = performance.now();
  const pulse = on ? 0.88 + 0.12 * Math.abs(Math.sin(now * 0.018)) : 0;
  const apply = (lamp) => {
    lamp.visible = !!on;
    const glow = lamp.userData && lamp.userData.brakeGlow;
    const bloom = lamp.userData && lamp.userData.brakeBloom;
    if (glow && glow.material) {
      glow.material.opacity = on ? 0.9 + 0.1 * pulse : 0;
      const s = on ? 2.2 + 0.4 * pulse : 2.4;
      glow.scale.set(s, s, 1);
    }
    if (bloom && bloom.material) {
      bloom.material.opacity = on ? 0.4 + 0.3 * pulse : 0;
      const s = on ? 3.8 + 0.9 * pulse : 4.2;
      bloom.scale.set(s, s, 1);
    }
  };
  apply(L);
  apply(R);
}

/** True when longitudinal speed is falling, held well below cruise, or stopped. */
function isNpcBraking(t, dt) {
  const speed = t.userData.speed || 0;
  const cruise = t.userData.cruiseSpeed || 0;
  const prev = t.userData._prevSpeed;
  t.userData._prevSpeed = speed;
  if (t.userData.stopped) return true;
  // Crawl / hold (light, headway, merge wait) — not only the decelerating frames
  if (cruise > 0.5 && speed < cruise * 0.82) return true;
  if (prev == null) return false;
  const decel = (prev - speed) / Math.max(dt, 1e-4);
  return decel > 1.2;
}

/** Cross-traffic braking from |vx| drop, crawl below cruise, or stop-line hold. */
function isCrossBraking(t, dt) {
  const absV = Math.abs(t.userData.vx || 0);
  const cruise = Math.abs(t.userData.cruiseVx || 0);
  const prev = t.userData._prevAbsVx;
  t.userData._prevAbsVx = absV;
  if (t.userData.stopped) return true;
  if (cruise > 0.5 && absV < cruise * 0.82) return true;
  if (prev == null) return false;
  const decel = (prev - absV) / Math.max(dt, 1e-4);
  return decel > 1.2;
}

function clearMergeState(t) {
  t.userData.mergeScheduled = false;
  t.userData.mergeActive = false;
  t.userData.mergeDelay = 0;
  t.userData.mergeX = null;
  t.userData.mergeLane = null;
  t.userData.mergeTargetLane = null;
  t.userData.mergeTargetX = null;
  t.userData.needsCloseMerge = false;
  setNpcBlinkers(t, 0);
}

/**
 * Seed staggered merge schedules on nearby NPCs in closing lanes.
 * Slide starts after random delay + zipper/gap checks (not instantly).
 */
function kickClosingLaneMerges(fromBiome, toBiome) {
  const def = getTransitionDef(fromBiome, toBiome);
  const closeOrder = def.closeLaneIndices || [];
  if (!closeOrder.length) return;
  const closeSet = new Set(closeOrder);
  const fromLayout = layoutFor(fromBiome);
  const openLanes = [...Array(fromLayout.count).keys()].filter((i) => !closeSet.has(i));
  if (!openLanes.length) return;
  for (const t of activeTraffic) {
    if (t.userData.pursuit || t.userData.gasThreat) continue;
    if (!closeSet.has(t.userData.lane)) continue;
    if (t.position.z < playerZ - 5 || t.position.z > playerZ + 90) continue;
    const target = pickMergeTarget(t, fromLayout, openLanes);
    if (target == null || target === t.userData.lane) continue;
    scheduleMerge(t, target, fromLayout);
  }
}

function distToLaneClosure(t) {
  const dir = t.userData.dir || 1;
  const laneIdx = t.userData.lane;

  // Already on a closed / invalid lane
  const curr = getSegmentAt(t.position.z);
  if (curr) {
    const usable = usableLanesForSegment(curr);
    const layout = layoutForSegment(curr);
    if (laneIdx == null || laneIdx < 0 || laneIdx >= layout.count || !usable.includes(laneIdx)) {
      return 0;
    }
  }

  for (let d = 4; d <= MERGE_LOOKAHEAD + 8; d += 4) {
    const seg = getSegmentAt(t.position.z + dir * d);
    if (!seg) continue;
    const usable = usableLanesForSegment(seg);
    const layout = layoutForSegment(seg);
    if (laneIdx == null || laneIdx < 0 || laneIdx >= layout.count || !usable.includes(laneIdx)) {
      return d;
    }
  }
  return Infinity;
}

/**
 * Soft-merge NPC out of a closing lane: schedule → delay → zipper → gap check → slide.
 */
function updateNpcLaneMerge(t, dt) {
  if (t.userData.pursuit || t.userData.gasThreat) return;
  const dir = t.userData.dir || 1;

  // Look-ahead: schedule when a closed lane is within jittered merge distance
  if (!t.userData.mergeScheduled && !t.userData.mergeActive) {
    const dist = distToLaneClosure(t);
    const trigger =
      t.userData.mergeDist ||
      MERGE_DIST_MIN + Math.random() * (MERGE_DIST_MAX - MERGE_DIST_MIN);
    t.userData.mergeDist = trigger;
    if (dist <= trigger) {
      const aheadSeg =
        getSegmentAt(t.position.z + dir * Math.min(Math.max(dist, 4), MERGE_LOOKAHEAD)) ||
        getSegmentAt(t.position.z);
      const layout = aheadSeg
        ? layoutForSegment(aheadSeg)
        : transitionFrom
          ? layoutFor(transitionFrom)
          : currentLayout();
      let usable = aheadSeg
        ? usableLanesForSegment(aheadSeg)
        : [...Array(layout.count).keys()];
      const close = effectiveCloseLanes();
      if (close.length) {
        const open = usable.filter((i) => !close.includes(i));
        if (open.length) usable = open;
      } else {
        // Prefer lanes that remain usable at the closed tile ahead
        const closedSeg = getSegmentAt(t.position.z + dir * Math.max(dist, 4));
        if (closedSeg) usable = usableLanesForSegment(closedSeg);
      }
      const target = pickMergeTarget(t, layout, usable);
      if (target != null && target !== t.userData.lane) {
        scheduleMerge(t, target, layout);
      }
    }
  }

  // Highway: occasional signalled lane changes keep the flow alive (blinkers telegraph ~1 s)
  if (
    !t.userData.mergeScheduled && !t.userData.mergeActive && dir === 1 && !t.userData.curbParked &&
    (t.userData.speed || 0) > 4 && Math.random() < dt * 0.07
  ) {
    const seg = getSegmentAt(t.position.z);
    if (seg && layoutBiomeForSegment(seg) === "highway" && !seg.userData.transitionPhase) {
      const layout = layoutForSegment(seg);
      const usable = usableLanesForSegment(seg);
      const cur = trafficLaneOf(t);
      const opts = [cur - 1, cur + 1].filter((i) => usable.includes(i) && layout.dirs[i] === 1);
      if (opts.length) {
        scheduleMerge(t, opts[(Math.random() * opts.length) | 0], layout);
        t.userData.mergeDelay = 0.9 + Math.random() * 0.6;
        t.userData.voluntaryMerge = true;
      }
    }
  }

  if (t.userData.mergeScheduled && !t.userData.mergeActive) {
    const side = (t.userData.mergeTargetX ?? t.position.x) >= t.position.x ? 1 : -1;
    setNpcBlinkers(t, side);
    t.userData.mergeDelay = Math.max(0, (t.userData.mergeDelay || 0) - dt);
    if (t.userData.mergeDelay <= 0 && zipperAllowsStart(t)) {
      const target = t.userData.mergeTargetLane;
      // Fairness: never slide into the player's lane right beside / just ahead of them
      const playerBlocks = target != null && Math.abs(laneTargetX - (t.userData.mergeTargetX ?? 0)) < 1.2 &&
        (t.position.z - playerZ) > -4 && (t.position.z - playerZ) < 9;
      if (playerBlocks && t.userData.voluntaryMerge) {
        clearMergeState(t);
        t.userData.voluntaryMerge = false;
        setNpcBlinkers(t, 0);
      } else if (target != null && !playerBlocks && laneWindowClear(target, t.position.z, dir, t, 3, 7)) {
        t.userData.mergeActive = true;
        t.userData.mergeLane = target;
        t.userData.mergeX = t.userData.mergeTargetX;
      } else {
        // Hold / slight slow while waiting for a hole
        t.userData.speed = THREE.MathUtils.damp(
          t.userData.speed,
          Math.max(2, (t.userData.cruiseSpeed || 8) * 0.55),
          4,
          dt
        );
      }
    }
  }

  if (!t.userData.mergeActive || t.userData.mergeX == null) return;

  const side = t.userData.mergeX >= t.position.x ? 1 : -1;
  setNpcBlinkers(t, side);
  // Abort slide if target became blocked mid-merge and we're still mostly in old lane
  if (!laneWindowClear(t.userData.mergeLane, t.position.z, dir, t, 2, 5)) {
    if (Math.abs(t.position.x - t.userData.mergeX) > 1.2) {
      t.userData.mergeActive = false;
      t.userData.mergeX = null;
      t.userData.mergeScheduled = true;
      t.userData.mergeDelay = 0.35 + Math.random() * 0.5;
      return;
    }
  }

  t.position.x = THREE.MathUtils.damp(t.position.x, t.userData.mergeX, 4.2, dt);
  const seg = getSegmentAt(t.position.z);
  t.position.x = clampTrafficX(t.position.x, seg);

  if (Math.abs(t.position.x - t.userData.mergeX) < 0.2) {
    t.position.x = t.userData.mergeX;
    if (t.userData.mergeLane != null) t.userData.lane = t.userData.mergeLane;
    clearMergeState(t);
  }
}

function beginBiomeTransition(toBiome) {
  if (transitioning && transitionTo === toBiome) return;
  const from = activeBiome;
  transitionFrom = from;
  transitionTo = toBiome;
  transitionQueue = buildTransitionPlan(from, toBiome);
  transitioning = true;
  const def = getTransitionDef(from, toBiome);
  transitionCloseLanes = (def.closeLaneIndices || []).slice();
  turnCooldown = TURN_COOLDOWN_SEGS + transitionQueue.length + 2;
  intersectionCooldown = Math.max(intersectionCooldown, INTERSECTION_COOLDOWN_SEGS + 1);
  gasCooldown = Math.max(gasCooldown, 4);
  turnActive = null;
  nearbyStation = null;
  hideStationFloat();
  clearAheadTrafficSoft();
  kickClosingLaneMerges(from, toBiome);
  if (hudTurn) hudTurn.classList.add("hidden");
  if (hudLight) {
    hudLight.textContent = `→ ${biomeLabel(toBiome)}`;
    hudLight.style.color = "#ffec27";
    hudLight.classList.remove("hidden");
    setTimeout(() => hudLight.classList.add("hidden"), 1400);
  }
}

function applyBiomeSwitch(biome) {
  beginBiomeTransition(biome);
}

function recycleSegment(seg) {
  clearMixBiomeOverlay(seg);
  resetRoadTaper(seg);
  stampSegmentDefaults(seg);
  seg.visible = false;
  const b = seg.userData.biome;
  let key = b;
  if (seg.userData.turnOffer) key = poolKey(b, "T");
  else if (seg.userData.onRamp) key = poolKey(b, "R");
  else if (seg.userData.intersection) key = poolKey(b, "I");
  else if (seg.userData.gasStation) key = poolKey(b, "G");
  else if (b === "city" && seg.userData.district) key = `city@${seg.userData.district}`;
  if (!segmentPool[key]) key = b;
  segmentPool[key].return(seg);
}

function configureGantry(seg) {
  const g = seg.userData.gantryGroup;
  const o = seg.userData.overpassGroup;
  const hwy = seg.userData.biome === "highway" && !seg.userData.gasStation;
  // Gantry sign ~every 120 m; an overpass every ~200 m, never on the same tile
  if (g) g.visible = hwy && spawnIndex > 2 && spawnIndex % 6 === 0;
  if (o) o.visible = hwy && !seg.userData.turnOffer && spawnIndex % 10 === 3;
}

function placeSegment(seg) {
  seg.userData.resolved = false;
  seg.userData.lightState = "green";
  seg.userData.lightTimer = LIGHT_GREEN * (0.4 + Math.random() * 0.6);
  seg.userData.turnResolved = false;
  seg.userData.gasResolved = false;
  if (seg.userData.lightGroup) updateLightVisual(seg);
  if (seg.userData.gantryGroup) seg.userData.gantryGroup.visible = false;
  if (seg.userData.overpassGroup) seg.userData.overpassGroup.visible = false;
  if (seg.userData.gasStation) configureGasStationSide(seg);
  seg.visible = true;
  seg.position.set(0, 0, nextSpawnZ + SEG_LEN / 2);
  configureGantry(seg);
  activeSegments.push(seg);
  nextSpawnZ += SEG_LEN;
  spawnIndex++;
}

/** Rebuild gas station visuals on a random left/right berm each spawn. */
function configureGasStationSide(seg) {
  if (seg.userData.gasGroup) {
    seg.remove(seg.userData.gasGroup);
    seg.userData.gasGroup = null;
  }
  const side = Math.random() < 0.5 ? -1 : 1;
  const half = (seg.userData.baseWidth || layoutFor(seg.userData.biome).width) / 2;
  seg.userData.gasSide = side;
  seg.userData.gasGroup = addGasStationVisuals(seg, half, seg.userData.biome, side);
}

function spawnTransitionStep(plan) {
  const key = poolKey(plan.biome, plan.kind || "");
  const seg = segmentPool[key].rent();
  seg.userData.transitionPhase = plan.phase;
  seg.userData.usableLanes = (plan.usableLanes || []).slice();
  seg.userData.closedLaneXs = (plan.closedLaneXs || []).slice();
  seg.userData.widthStart = plan.widthStart;
  seg.userData.widthEnd = plan.widthEnd;
  seg.userData.layoutBiome = plan.layoutBiome || plan.biome;
  seg.userData.adoptBiome = !!plan.adopt;
  seg.userData.atmosT = plan.atmosT ?? 0;
  // Do NOT flip activeBiome here — adoption is player-position based
  placeSegment(seg);

  if (
    plan.widthStart != null &&
    plan.widthEnd != null &&
    (plan.phase === "taper" || Math.abs(plan.widthStart - plan.widthEnd) > 0.01)
  ) {
    applyRoadTaper(seg, plan.widthStart, plan.widthEnd, plan.markT);
  }
  if (plan.mixBiome) {
    applyMixBiomeOverlay(seg, plan.mixBiome, tex, plan.mixWeight ?? 0.55);
  } else {
    clearMixBiomeOverlay(seg);
  }
  if (plan.closedLaneXs && plan.closedLaneXs.length) {
    spawnTransitionObstacles(seg, plan.closedLaneXs);
  }
}

function spawnSegment() {
  // Seamless transition corridor — pooled tiles + taper metadata
  if (transitionQueue.length) {
    const step = transitionQueue.shift();
    spawnTransitionStep(step);
    // Keep transitionFrom / transitionCloseLanes until player adopts enter tile
    return;
  }

  const biome = activeBiome;
  const rng = mulberry32(hash2(spawnIndex, worldSeed ^ 0x9e3779b9));
  const decided = decideSegment(
    biome, spawnIndex, turnCooldown, rng, intersectionCooldown, gasCooldown
  );
  let kind = decided.kind;

  if (kind === "T") turnCooldown = TURN_COOLDOWN_SEGS;
  else if (turnCooldown > 0) turnCooldown--;

  if (kind === "I") intersectionCooldown = INTERSECTION_COOLDOWN_SEGS;
  else if (intersectionCooldown > 0) intersectionCooldown--;
  // Turns also push lights apart so a light isn't glued to an on-ramp
  if (kind === "T" && intersectionCooldown < 2) intersectionCooldown = 2;

  if (kind === "G") gasCooldown = GAS_STATION_COOLDOWN_SEGS;
  else if (gasCooldown > 0) gasCooldown--;
  // Keep stations away from turns/lights
  if ((kind === "T" || kind === "I") && gasCooldown < 3) gasCooldown = 3;

  const key = segPoolKey(biome, kind, districtFor(spawnIndex, worldSeed));
  const seg = (segmentPool[key] || segmentPool[poolKey(biome, kind)]).rent();
  stampSegmentDefaults(seg);

  if (seg.userData.turnOffer) {
    const pair = pickTurnBiomes(biome, distance, rng);
    seg.userData.turnLeftBiome = pair.left;
    seg.userData.turnRightBiome = pair.right;
    setTurnSignLabels(seg, pair.left, pair.right);
  }

  placeSegment(seg);

  const layout = layoutFor(biome);
  const usable = usableLanesForSegment(seg);
  if (rng() < 0.55 && kind !== "T") {
    const coin = coinPool.rent();
    const sameDir = [];
    for (const i of usable) if (layout.dirs[i] === 1) sameDir.push(i);
    const li = sameDir.length ? sameDir[(rng() * sameDir.length) | 0] : (usable[0] ?? layout.defaultLane);
    coin.position.set(layout.xs[li], 1.0, seg.position.z);
    activeCoins.push(coin);
  }
}

function clearWorld() {
  clearMenuProps();
  while (activeSegments.length) recycleSegment(activeSegments.pop());
  while (activeTraffic.length) {
    const t = activeTraffic.pop();
    returnTrafficCar(t);
  }
  while (activeCross.length) returnCross(activeCross.pop());
  while (activeCoins.length) coinPool.return(activeCoins.pop());
  while (activeObstacles.length) returnObstacle(activeObstacles.pop());
  clearChase();
  pursuit = null;
  transitionQueue = [];
  transitioning = false;
  transitionFrom = null;
  transitionTo = null;
  transitionCloseLanes = [];
  nearbyStation = null;
  endGasVisit({ resume: false, busted: false });
  hideStationFloat();
  hideGasHint();
}

function clearMenuProps() {
  if (bankLandmark) {
    scene.remove(bankLandmark);
    bankLandmark = null;
  }
  for (const c of menuCrew) scene.remove(c);
  menuCrew = [];
  for (const b of menuLoot) scene.remove(b);
  menuLoot = [];
  for (const h of menuHeadlights) {
    if (h.parent) h.parent.remove(h);
    else scene.remove(h);
  }
  menuHeadlights = [];
  for (const d of menuTireDust) scene.remove(d);
  menuTireDust = [];
  boarding = null;
  if (menuBoardingEl) menuBoardingEl.classList.add("hidden");
}

function updateHeatUI() {
  if (!hudHeatFill) return;
  if (hudHeat) hudHeat.classList.toggle("hot", heat >= 70);
  updateHeatVignette();
}

/**
 * Siren volume tracks the HUD police distance bar immediately:
 * silent below 60% fill, on at 60%, louder as the bar climbs.
 * Opening cue still plays at run start.
 * @param {number} dt
 */
function updateSirenAudio(dt) {
  if (!alive || (!running && !gasVisit && !intro)) {
    stopSiren();
    sirenSmoothVol = 0;
    return;
  }
  if (sirenOpeningT > 0) sirenOpeningT = Math.max(0, sirenOpeningT - dt);
  const opening = sirenOpeningT > 0
    ? SIREN_OPENING * (sirenOpeningT / SIREN_OPENING_FADE)
    : 0;

  resumeSirenAudio();
  startSiren();

  // Exact same value that drives the police distance bar width
  const bar = Math.max(0, Math.min(1, heat / 100));
  const target = sirenLevelFromProximity(
    { bar, opening },
    {
      onset: SIREN_ONSET,
      volNear: SIREN_VOL_NEAR,
      volOnset: SIREN_VOL_ONSET,
    },
  );
  // Fast attack when the bar crosses 60% so sirens kick in right away
  const damp = target > sirenSmoothVol ? 14 : 6;
  sirenSmoothVol = THREE.MathUtils.damp(sirenSmoothVol, target, damp, dt);
  setSirenVolume(sirenSmoothVol);
}

/** Begin chase audio — called when gameplay (or intro) starts. */
function beginChaseSiren() {
  unlockSirenAudio();
  resumeSirenAudio();
  sirenOpeningT = SIREN_OPENING_FADE;
  sirenSmoothVol = SIREN_OPENING;
  startSiren();
  setSirenVolume(SIREN_OPENING);
}

/**
 * Spawn a trailing police car behind the player (visual chase presence).
 */
function spawnOpeningChaseCop() {
  const layout = currentLayout();
  const car = rentPolice(scene);
  const tLane = Math.min(Math.max(0, lane), layout.count - 1);
  const behind = 34;
  car.position.set(layout.xs[tLane], 0, playerZ - behind);
  car.rotation.y = 0;
  car.userData.police = true;
  car.userData.pursuit = false;
  car.userData.gasThreat = false;
  car.userData.curbParked = false;
  car.userData.openingChase = true;
  car.userData.dir = 1;
  car.userData.speed = Math.max(8, speed * 0.92);
  car.userData.cruiseSpeed = car.userData.speed;
  car.userData.lane = tLane;
  car.userData.stopped = false;
  activeTraffic.push(car);
}

/** Last gas UI tier for edge-triggered low/critical SFX: "ok" | "low" | "critical" */
let gasUiTier = "ok";

function gasTierFor(g) {
  if (g < GAS_COLOR_LOW) return "critical";
  if (g < GAS_COLOR_OK) return "low";
  return "ok";
}

function updateGasUI() {
  const g = Math.max(0, Math.min(100, gas));
  if (hudGasFill) hudGasFill.style.width = `${g}%`;
  const tier = gasTierFor(g);
  const critical = tier === "critical";
  if (hudGasBlock) {
    hudGasBlock.classList.remove("ok", "low", "critical");
    hudGasBlock.classList.add(tier);
  }
  if (tier !== gasUiTier) {
    if (running && alive) {
      if (tier === "critical") playSfx("gasCritical");
      else if (tier === "low") playSfx("gasLow");
    }
    gasUiTier = tier;
  }
  if (hudGasWarn) {
    const show = critical && alive && (running || !!gasVisit);
    if (hudGasWarn.classList.contains("hidden") && show) {
      hudGasWarn.classList.remove("hidden");
      // Retrigger pop animation when crossing into critical
      void hudGasWarn.offsetWidth;
    } else {
      hudGasWarn.classList.toggle("hidden", !show);
    }
  }
}

function randomStartGas() {
  return GAS_START_MIN + Math.random() * (GAS_START_MAX - GAS_START_MIN);
}

function hideStationFloat() {
  if (hudStationFloat) {
    hudStationFloat.classList.add("hidden");
    hudStationFloat.style.left = "";
    hudStationFloat.style.top = "";
  }
}

function hideMergeBtn() {
  if (hudMergeBtn) hudMergeBtn.classList.add("hidden");
}

function showMergeBtn() {
  if (hudMergeBtn) hudMergeBtn.classList.remove("hidden");
}

function hideGasHint() {
  if (hudGasHint) hudGasHint.classList.add("hidden");
  gasHintTimer = 0;
}

function showGasHint(msg = "Move closer to enter") {
  if (!hudGasHint) return;
  hudGasHint.textContent = msg;
  hudGasHint.classList.remove("hidden");
  gasHintTimer = 1.4;
}

/** Static SWIPE TO ENTER CTA — only in the curb lane while alongside an open station. */
function updateStationFloat(seg) {
  if (!hudStationFloat || !seg || gasVisit || seg.userData.gasResolved) {
    hideStationFloat();
    return;
  }
  const dz = seg.position.z - playerZ;
  // Hide once past the lot or still too far ahead
  if (dz < -2 || Math.abs(dz) > GAS_INTERACT_RANGE) {
    hideStationFloat();
    return;
  }
  if (!playerInStationLane(seg)) {
    hideStationFloat();
    return;
  }
  const side = seg.userData.gasSide < 0 ? -1 : 1;
  // Inverted steering: swipe left pulls right (into a right-side lot)
  hudStationFloat.textContent = side > 0 ? "SWIPE ← TO ENTER" : "SWIPE → TO ENTER";
  hudStationFloat.classList.remove("hidden");
}

function findInteractableStation() {
  let best = null;
  let bestAbs = Infinity;
  for (const seg of activeSegments) {
    if (!seg.userData.gasStation || seg.userData.gasResolved) continue;
    const dz = seg.position.z - playerZ;
    if (dz < -6 || dz > GAS_HUD_AHEAD) continue;
    const a = Math.abs(dz);
    if (a < bestAbs) {
      bestAbs = a;
      best = seg;
    }
  }
  return best;
}

/** Literal outermost lane: left station → lane 0, right → last index. */
function requiredLaneForStation(seg) {
  const layout = layoutForSegment(seg);
  const side = seg.userData.gasSide < 0 ? -1 : 1;
  return side < 0 ? 0 : layout.count - 1;
}

function playerInStationLane(seg) {
  return lane === requiredLaneForStation(seg);
}

function stationLotX(seg) {
  const group = seg.userData.gasGroup;
  if (!group) return laneX;
  const anchor = group.getObjectByName("gasAnchor");
  if (anchor) {
    const w = new THREE.Vector3();
    anchor.getWorldPosition(w);
    return w.x;
  }
  const half = (seg.userData.baseWidth || layoutForSegment(seg).width) / 2;
  const side = seg.userData.gasSide < 0 ? -1 : 1;
  return side * (half + (seg.userData.biome === "city" ? 6.2 : 5.4));
}

function applyStationCamera(side, lotX, pz, blend = 1) {
  const panSide = side < 0 ? -1 : 1;
  const defPos = gameplayCamPos(laneX, pz, new THREE.Vector3());
  const stPos = stationCamPos(laneX, pz, panSide, new THREE.Vector3());
  const defLook = gameplayCamLook(laneX, pz, new THREE.Vector3());
  const stLook = stationCamLook(lotX, pz, new THREE.Vector3());
  camera.position.lerpVectors(defPos, stPos, blend);
  _camLook.lerpVectors(defLook, stLook, blend);
  camera.lookAt(_camLook);
}

function spawnGasThreatCop() {
  if (!gasVisit || gasVisit.cop) return;
  const car = rentPolice(scene);
  car.position.set(gasVisit.lotX * 0.35, 0, playerZ - GAS_COP_Z_FAR);
  car.rotation.y = 0;
  car.userData.police = true;
  car.userData.pursuit = false;
  car.userData.openingChase = false;
  car.userData.curbParked = false;
  car.userData.gasThreat = true;
  car.userData.dir = 1;
  car.userData.speed = 0;
  activeTraffic.push(car);
  gasVisit.cop = car;
}

/** Heat + threat cop keep advancing for the whole stop (enter → merge wait). */
function tickGasVisitThreat(dt) {
  if (!gasVisit) return false;
  const holding = gasVisit.phase === "pumping" && gasVisit.holding;
  const waiting = gasVisit.phase === "waitClear";
  let rate = GAS_VISIT_HEAT_PER_SEC;
  if (holding) rate = GAS_HOLD_HEAT_PER_SEC;
  else if (waiting) rate = GAS_MERGE_HEAT_PER_SEC;
  heat = Math.min(100, heat + rate * dt);

  const threat = heat / 100;
  const zOff = THREE.MathUtils.lerp(GAS_COP_Z_FAR, GAS_COP_Z_NEAR, threat);
  if (gasVisit.cop) {
    const targetZ = playerZ - zOff;
    // Creep slower while waiting to merge so the player can find a gap
    const catchUp = holding ? 5 : waiting ? 1.1 : 2.4;
    gasVisit.cop.position.z = THREE.MathUtils.damp(
      gasVisit.cop.position.z,
      targetZ,
      catchUp,
      dt
    );
    gasVisit.cop.position.x = THREE.MathUtils.damp(gasVisit.cop.position.x, laneX, waiting ? 1.6 : 3, dt);
  }

  updateHeatUI();
  if (pumpHeatFill) pumpHeatFill.style.width = `${Math.min(100, heat)}%`;
  if (pumpShell) {
    pumpShell.classList.toggle("threat-mid", heat >= 40 && heat < 70);
    pumpShell.classList.toggle("threat-high", heat >= 70);
  }
  if (heat >= 100) {
    bustAtPump();
    return true;
  }
  return false;
}

function beginGasVisit(seg) {
  if (gasVisit || !seg || !alive) return;
  nearbyStation = null;
  hideStationFloat();
  hideMergeBtn();
  hideGasHint();
  seg.userData.gasResolved = true;

  const requiredLane = requiredLaneForStation(seg);
  const layout = layoutForSegment(seg);
  const lotX = stationLotX(seg);
  const lotZ = seg.position.z;
  const side = seg.userData.gasSide < 0 ? -1 : 1;

  gasVisit = {
    phase: "pullIn",
    seg,
    side,
    requiredLane,
    fromX: laneX,
    fromZ: playerZ,
    fromYaw: turnYaw,
    lotX,
    lotZ,
    outX: layout.xs[requiredLane],
    outZ: playerZ + 2.5,
    t: 0,
    duration: GAS_PULL_DURATION,
    holding: false,
    cop: null,
    camPan: 0,
  };
  speed = 0;
  braking = true;
  running = false;
  showPumpPanel(false);
  // Cops close in as soon as you pull in — heat bar keeps moving
  spawnGasThreatCop();
  updateHeatUI();
}

function startPumpingPhase() {
  if (!gasVisit) return;
  gasVisit.phase = "pumping";
  gasVisit.holding = false;
  gasVisit.t = 0;
  spawnGasThreatCop();
  showPumpPanel(true);
  hideMergeBtn();
  updatePumpHoldUI();
}

/** After pumping: wait for player to choose when traffic is clear. */
function enterWaitClear() {
  if (!gasVisit || gasVisit.phase === "waitClear" || gasVisit.phase === "pullOut") return;
  setPumpHolding(false);
  showPumpPanel(false);
  // Keep threat cop — heat / distance bar still climb while waiting to merge
  gasVisit.phase = "waitClear";
  gasVisit.holding = false;
  showMergeBtn();
  updatePumpHoldUI();
  updateHeatUI();
}

function beginPullOut() {
  if (!gasVisit || gasVisit.phase === "pullOut") return;
  setPumpHolding(false);
  showPumpPanel(false);
  hideMergeBtn();
  if (gasVisit.cop) {
    const idx = activeTraffic.indexOf(gasVisit.cop);
    if (idx >= 0) activeTraffic.splice(idx, 1);
    returnTrafficCar(gasVisit.cop);
    gasVisit.cop = null;
  }
  gasVisit.phase = "pullOut";
  gasVisit.t = 0;
  gasVisit.duration = GAS_PULL_DURATION;
  gasVisit.fromX = laneX;
  gasVisit.fromZ = playerZ;
  gasVisit.fromYaw = turnYaw || player.rotation.y || 0;
  const layout = layoutForSegment(gasVisit.seg);
  lane = gasVisit.requiredLane;
  gasVisit.outX = layout.xs[Math.min(Math.max(0, gasVisit.requiredLane), layout.count - 1)];
  laneTargetX = gasVisit.outX;
  gasVisit.outZ = playerZ + 4.5;
}

function endGasVisit({ resume = true, busted = false } = {}) {
  stopSfx("gasFill");
  if (gasVisit?.cop) {
    const idx = activeTraffic.indexOf(gasVisit.cop);
    if (idx >= 0) activeTraffic.splice(idx, 1);
    returnTrafficCar(gasVisit.cop);
  }
  const was = !!gasVisit;
  gasVisit = null;
  showPumpPanel(false);
  hideMergeBtn();
  if (btnPumpHold) btnPumpHold.classList.remove("holding");
  if (busted) {
    heat = 100;
    updateHeatUI();
    bust();
    return;
  }
  if (resume && was && alive) {
    running = true;
    // Smooth blend back into traffic — don't leave speed at 0
    speed = Math.max(speed, 10 * topSpeedFactor(save));
    laneVel = 0;
    turnYaw = 0;
    turnYawVel = 0;
    resumeThrottle();
    updateGasUI();
    updateHeatUI();
    noteMissionStat("gasVisits", 1);
  }
}

function bustAtPump() {
  // Snap cop onto the player then end run
  if (gasVisit?.cop) {
    gasVisit.cop.position.set(laneX, 0, playerZ - 1.5);
  }
  showPumpPanel(false);
  endGasVisit({ resume: false, busted: true });
}

function setPumpHolding(on) {
  if (!gasVisit || gasVisit.phase !== "pumping") return;
  const next = !!on;
  const was = !!gasVisit.holding;
  gasVisit.holding = next;
  if (btnPumpHold) btnPumpHold.classList.toggle("holding", next);
  if (next && !was) playSfx("gasFill");
  else if (!next && was) stopSfx("gasFill");
}

function updatePumpHoldUI() {
  const now = Math.max(0, Math.min(100, gas));
  if (pumpCurrent) pumpCurrent.textContent = `FUEL ${Math.round(now)}%`;
  if (pumpBarNow) pumpBarNow.style.width = `${now}%`;
  if (pumpHeatFill) pumpHeatFill.style.width = `${Math.min(100, heat)}%`;
  if (pumpPreview) {
    pumpPreview.classList.toggle("hot", heat >= 70);
    if (heat >= 85) pumpPreview.textContent = "COPS CLOSING IN — RELEASE & MERGE!";
    else if (gasVisit?.holding) pumpPreview.textContent = "FILLING… DANGER RISING";
    else pumpPreview.textContent = "HOLD TO FILL · COPS CLOSING IN";
  }
  updateGasUI();
  updateHeatUI();
}

function updateGasVisit(dt) {
  if (!gasVisit || !alive) return;

  if (gasVisit.phase === "pullIn") {
    gasVisit.t += dt;
    const u = easeInOutCubic(Math.min(1, gasVisit.t / gasVisit.duration));
    laneX = THREE.MathUtils.lerp(gasVisit.fromX, gasVisit.lotX, u);
    playerZ = THREE.MathUtils.lerp(gasVisit.fromZ, gasVisit.lotZ, u);
    distance = playerZ;
    const yawTarget = Math.atan2(gasVisit.lotX - gasVisit.fromX, Math.max(1, gasVisit.lotZ - gasVisit.fromZ));
    turnYaw = THREE.MathUtils.lerp(gasVisit.fromYaw, yawTarget * 0.65, u);
    player.position.set(laneX, 0, playerZ);
    player.rotation.set(0, turnYaw, turnYaw * -0.15);
    gasVisit.camPan = u;
    applyStationCamera(gasVisit.side, gasVisit.lotX, playerZ, u);
    if (tickGasVisitThreat(dt)) return;
    if (u >= 1) {
      turnYaw = 0;
      lane = gasVisit.requiredLane;
      startPumpingPhase();
    }
    return;
  }

  if (gasVisit.phase === "pumping") {
    player.position.set(laneX, 0, playerZ);
    player.rotation.set(0, 0, 0);
    gasVisit.camPan = 1;
    applyStationCamera(gasVisit.side, gasVisit.lotX, playerZ, 1);

    if (gasVisit.holding) {
      gas = Math.min(100, gas + GAS_HOLD_FILL_PER_SEC * dt);
    }

    if (tickGasVisitThreat(dt)) return;
    updatePumpHoldUI();

    if (gas >= 100) {
      gas = 100;
      stopSfx("gasFill");
      playSfx("gasFull");
      enterWaitClear();
      return;
    }
    return;
  }

  if (gasVisit.phase === "waitClear") {
    // Parked at the pump — heat / cops still close in while waiting for a gap
    player.position.set(laneX, 0, playerZ);
    player.rotation.set(0, 0, 0);
    gasVisit.camPan = 1;
    applyStationCamera(gasVisit.side, gasVisit.lotX, playerZ, 1);
    tickGasVisitThreat(dt);
    return;
  }

  if (gasVisit.phase === "pullOut") {
    gasVisit.t += dt;
    const u = easeInOutCubic(Math.min(1, gasVisit.t / gasVisit.duration));
    laneX = THREE.MathUtils.lerp(gasVisit.fromX, gasVisit.outX, u);
    playerZ = THREE.MathUtils.lerp(gasVisit.fromZ, gasVisit.outZ, u);
    distance = playerZ;
    // Ease yaw back to straight while merging into the curb lane
    turnYaw = THREE.MathUtils.lerp(gasVisit.fromYaw, 0, u);
    // Soft speed ramp so resume doesn't feel stuck
    speed = THREE.MathUtils.lerp(0, 12 * topSpeedFactor(save), u);
    player.position.set(laneX, 0, playerZ);
    player.rotation.set(0, turnYaw, turnYaw * -0.08);
    gasVisit.camPan = 1 - u;
    applyStationCamera(gasVisit.side, gasVisit.lotX, playerZ, 1 - u);
    if (u >= 1) {
      lane = gasVisit.requiredLane;
      laneTargetX = gasVisit.outX;
      turnYaw = 0;
      player.rotation.set(0, 0, 0);
      endGasVisit({ resume: true, busted: false });
    }
  }
}

function tryBeginGasVisit(seg) {
  if (!seg || gasVisit || !alive || !running) return false;
  if (!playerInStationLane(seg)) {
    showGasHint("Move closer to enter");
    return false;
  }
  const dz = Math.abs(seg.position.z - playerZ);
  if (dz > GAS_INTERACT_RANGE) return false;
  beginGasVisit(seg);
  return true;
}

/**
 * Swipe into the curb lot: when already in the station lane, a lateral swipe
 * toward the berm (inverted: left→right lot, right→left lot) pulls in.
 * Returns true when the gesture was consumed (enter or blocked).
 */
function trySwipeEnterGas(dir) {
  if (!running || !alive || gasVisit) return false;
  if (dir !== "left" && dir !== "right") return false;
  const seg = nearbyStation || findInteractableStation();
  if (!seg) return false;
  const dz = Math.abs(seg.position.z - playerZ);
  if (dz > GAS_INTERACT_RANGE) return false;
  if (!playerInStationLane(seg)) return false;
  const side = seg.userData.gasSide < 0 ? -1 : 1;
  const towardStation = (side > 0 && dir === "left") || (side < 0 && dir === "right");
  if (!towardStation) return false;
  return tryBeginGasVisit(seg);
}

function startBrake() {
  braking = true;
}

function resumeThrottle() {
  braking = false;
  keysBrake = false;
  brakeTimer = 0;
}

function spawnPursuit() {
  if (pursuit) return;
  const layout = currentLayout();
  // The closest chaser makes the final lunge (no cop teleporting in from nowhere)
  let car = null;
  let best = Infinity;
  let bestI = -1;
  activeChasers.forEach((c, i) => { const d = playerZ - c.position.z; if (d > 0 && d < best) { best = d; car = c; bestI = i; } });
  if (car) {
    activeChasers.splice(bestI, 1);
    car.userData.chaser = false;
    car.userData.pursuit = true;
    car.userData.dir = 1;
    car.userData.speed = speed + 2;
    activeTraffic.push(car);
    pursuit = car;
    bustPending = true;
    return;
  }
  car = rentPolice(scene);
  ensureLightbar(car);
  const tLane = Math.min(lane, layout.count - 1);
  car.position.set(layout.xs[tLane], 0, playerZ - 18);
  car.rotation.y = 0;
  car.userData.police = true;
  car.userData.openingChase = false;
  car.userData.gasThreat = false;
  car.userData.curbParked = false;
  car.userData.pursuit = true;
  car.userData.dir = 1;
  car.userData.speed = speed + 2;
  car.userData.lane = tLane;
  activeTraffic.push(car);
  pursuit = car;
  bustPending = true;
}

function lightDuration(state) {
  if (state === "yellow") return LIGHT_YELLOW;
  if (state === "red") return LIGHT_RED;
  return LIGHT_GREEN;
}

function findAheadIntersection(fromZ, maxAhead = 40) {
  let best = null;
  let bestDz = Infinity;
  for (const seg of activeSegments) {
    if (!seg.userData.intersection) continue;
    const dz = seg.position.z - fromZ;
    if (dz < -2 || dz > maxAhead) continue;
    if (dz < bestDz) {
      bestDz = dz;
      best = seg;
    }
  }
  return best;
}

function findNearbyRedIntersection() {
  let best = null;
  let bestAbs = Infinity;
  for (const seg of activeSegments) {
    if (!seg.userData.intersection) continue;
    if (seg.userData.lightState !== "red") continue;
    const dz = seg.position.z - playerZ;
    if (dz < -8 || dz > 40) continue;
    const a = Math.abs(dz);
    if (a < bestAbs) {
      bestAbs = a;
      best = seg;
    }
  }
  return best;
}

/** True while main-road red still has enough time for cross traffic to enter. */
function crossMayEnter(seg) {
  return (
    !!seg &&
    seg.userData.lightState === "red" &&
    seg.userData.lightTimer > CROSS_ENTER_CUTOFF
  );
}

/** Absolute X of the cross-street stop line for a given travel direction. */
function crossStopX(seg, fromLeft) {
  const half = roadHalfForSegment(seg);
  const edge = half + CROSS_STOP_PAD;
  return fromLeft ? -edge : edge;
}

/** Spawn cross traffic far off-screen so approach is visible (no curb teleport). */
function spawnCrossVehicle(seg, { hazard = false, fromLeft = Math.random() < 0.5 } = {}) {
  if (activeCross.length >= CROSS_MAX && !hazard) return null;
  if (activeCross.length >= CROSS_MAX + 1) return null;
  // Ambient cross cars need time to reach the box before main goes green
  if (!hazard && !crossMayEnter(seg)) return null;
  const car = rentCross(scene);
  const speed = hazard ? CROSS_HAZARD_SPEED : CROSS_SPEED * (0.85 + Math.random() * 0.3);
  const laneZ = seg.position.z + (Math.random() - 0.5) * 3.2;
  const startX = fromLeft ? -CROSS_SPAWN_X : CROSS_SPAWN_X;
  car.position.set(startX, 0, laneZ);
  car.rotation.y = fromLeft ? Math.PI / 2 : -Math.PI / 2;
  car.userData.vx = fromLeft ? speed : -speed;
  car.userData.cruiseVx = car.userData.vx;
  car.userData.crossKind = "van";
  car.userData.crossSeg = seg;
  car.userData.fromLeft = fromLeft;
  car.userData.hazard = hazard;
  car.userData.police = false;
  car.userData.pursuit = false;
  car.userData.stopped = false;
  car.userData.nearMissed = false;
  activeCross.push(car);
  return car;
}

function spawnTrafficCar() {
  // Prefer layout of the segment where the car will spawn (~40–70m ahead)
  // Spawn beyond the fog-softened distance so cars never pop in mid-frame
  const spawnZ = playerZ + 90;
  const { usable: restrictive, seg: restrictSeg } = restrictiveUsableAhead(spawnZ, 40);
  const aheadSeg = restrictSeg || getSegmentAt(spawnZ) || getSegmentAt(playerZ);
  const layout = aheadSeg ? layoutForSegment(aheadSeg) : currentLayout();
  let usable = restrictive && restrictive.length
    ? restrictive.slice()
    : aheadSeg
      ? usableLanesForSegment(aheadSeg)
      : [...Array(layout.count).keys()];

  // During biome corridor, never spawn into lanes that are closing ahead
  const close = effectiveCloseLanes();
  if (close.length) {
    const open = usable.filter((i) => !close.includes(i));
    if (open.length) usable = open;
  }

  const oncomingIdx = [];
  const sameIdx = [];
  for (const i of usable) {
    if (i < 0 || i >= layout.count) continue;
    // Also reject lanes whose X sits outside the tapered asphalt
    const half = roadHalfForSegment(aheadSeg);
    if (Math.abs(layout.xs[i]) > half - 0.4) continue;
    if (layout.dirs[i] === -1) oncomingIdx.push(i);
    else sameIdx.push(i);
  }
  // Progressive curve: sparse early, full oncoming pressure later in the run
  const wantOncoming = oncomingIdx.length > 0 && Math.random() < trafficOncomingChance(distance);
  const poolLanes = wantOncoming ? oncomingIdx : sameIdx;
  if (!poolLanes.length) return;

  let tLane = poolLanes[(Math.random() * poolLanes.length) | 0];
  // Prefer not to stack the player's lane in the opening stretch
  if (!wantOncoming && tLane === lane && Math.random() < (distance < 180 ? 0.7 : 0.4)) {
    const alt = poolLanes.filter((i) => i !== lane);
    if (alt.length) tLane = alt[(Math.random() * alt.length) | 0];
    else tLane = poolLanes[(tLane + 1) % poolLanes.length];
  }

  // Avoid stacking same-dir cars in a red/yellow stop box
  let zTry;
  if (!wantOncoming) {
    const ahead = findAheadIntersection(playerZ + 70, 60);
    zTry = playerZ + 78 + Math.random() * 28;
    if (ahead && (ahead.userData.lightState === "red" || ahead.userData.lightState === "yellow")) {
      const stopZ = ahead.position.z - NPC_STOP_OFFSET;
      if (Math.abs(zTry - stopZ) < 8) return;
    }
  } else {
    zTry = playerZ + 95 + Math.random() * 35;
  }

  // Headway: don't spawn on top of same-lane traffic
  for (const o of activeTraffic) {
    if (o.userData.pursuit || o.userData.gasThreat) continue;
    if (trafficLaneOf(o) !== tLane) continue;
    if (Math.abs(o.position.z - zTry) < HEADWAY_GAP + 1.5) return;
  }

  // Police only via chase/pursuit/gas threat — never as random traffic NPCs.
  const car = rentCivilian(scene);
  const dir = layout.dirs[tLane];
  let x = clampTrafficX(layout.xs[tLane], aheadSeg);
  car.position.set(x, 0, zTry);
  car.rotation.y = dir === -1 ? Math.PI : 0;
  // Early runs: slightly slower NPCs so gaps stay readable
  const speedScale = 0.72 + 0.28 * difficulty01(distance);
  const onHighway = layoutBiomeForSegment(aheadSeg) === "highway";
  if (dir === -1) {
    car.userData.speed = (14 + Math.random() * 8) * speedScale;
  } else if (onHighway) {
    // Speed-flow: highway traffic moves fast, so passing is about weaving, not dodging statues
    car.userData.speed = (12 + Math.random() * 7) * speedScale;
  } else {
    car.userData.speed = (6 + Math.random() * 6) * speedScale;
  }
  car.userData.cruiseSpeed = car.userData.speed;
  car.userData.police = false;
  // Role flags must be cleared — pool reuse can leave curbParked / chase /
  // gasThreat set, which freezes the car and skips player collision.
  car.userData.pursuit = false;
  car.userData.curbParked = false;
  car.userData.openingChase = false;
  car.userData.gasThreat = false;
  car.userData.dir = dir;
  car.userData.lane = tLane;
  car.userData.stopped = false;
  clearMergeState(car);
  car.userData.mergeDist = MERGE_DIST_MIN + Math.random() * (MERGE_DIST_MAX - MERGE_DIST_MIN);
  car.userData.nearMissed = false;
  activeTraffic.push(car);
}

/** Highway on-ramp merger: appears on the shoulder ahead and signals into the outer lane. */
function spawnRampMerger() {
  const z = playerZ + 55 + Math.random() * 20;
  const seg = getSegmentAt(z);
  if (!seg || layoutBiomeForSegment(seg) !== "highway" || seg.userData.transitionPhase) return spawnTrafficCar();
  const layout = layoutForSegment(seg);
  const side = Math.random() < 0.5 ? -1 : 1;
  const laneIdx = side < 0 ? 0 : layout.count - 1;
  if (!laneWindowClear(laneIdx, z, 1, null, 6, 10)) return;
  const car = rentCivilian(scene);
  const half = layout.width / 2;
  car.position.set(side * (half - 0.9), 0, z); // on the merge gore, half out of the lane
  car.rotation.y = 0;
  Object.assign(car.userData, {
    police: false, pursuit: false, curbParked: false, openingChase: false, gasThreat: false,
    dir: 1, lane: laneIdx, stopped: false, nearMissed: false,
  });
  car.userData.speed = (13 + Math.random() * 4) * (0.72 + 0.28 * difficulty01(distance));
  car.userData.cruiseSpeed = car.userData.speed;
  clearMergeState(car);
  scheduleMerge(car, laneIdx, layout);
  car.userData.mergeDelay = 1.1;
  activeTraffic.push(car);
}

function endRun(reason, { quiet = false } = {}) {
  if (!alive) return;
  crashSeq = null;
  alive = false;
  running = false;
  intro = null;
  boarding = null;
  if (menuBoardingEl) menuBoardingEl.classList.add("hidden");
  hideCoach();
  sirenOpeningT = 0;
  stopAllSfx();
  stopSiren();
  sirenSmoothVol = 0;
  setSpeedlines(false);
  stopDrivingAudio({ stinger: reason === "bust" ? "bust" : "wreck" });
  gfx.flash(reason === "bust" ? 0.5 : 0.8, reason === "bust" ? 0x6a8cff : 0xffd0b0);
  particles.sparks(player.position.x, 0.6, player.position.z + 1.5, 18, 0);
  if (reason === "bust") {
    if (!quiet) playSfx("arrested");
    triggerFlash("bust");
    triggerShake(0.55, 0.45);
  } else {
    playSfx(quiet ? "impactLight" : "crash");
    triggerFlash("wreck");
    triggerShake(0.7, 0.4);
  }
  if (gasVisit?.cop) {
    const idx = activeTraffic.indexOf(gasVisit.cop);
    if (idx >= 0) activeTraffic.splice(idx, 1);
    returnTrafficCar(gasVisit.cop);
  }
  gasVisit = null;
  showPumpPanel(false);
  hideMergeBtn();
  nearbyStation = null;
  hideStationFloat();
  hideGasHint();
  if (hudGasWarn) hudGasWarn.classList.add("hidden");
  if (goTitle) goTitle.textContent = reason === "bust" ? "Busted!" : "Wrecked!";
  if (dailyRun && distance > 100) award("daily");
  ui.flashDamage?.();
  ui.haptic?.(reason === "bust" ? [40, 60, 40] : [80]);
  ui.setCinematic?.(false);
  ui.setGameOverStats?.([
    { label: "Top speed", value: `${runExtras.topSpeed} mph` },
    { label: "Near misses", value: String(runExtras.nearMisses) },
    { label: "Best combo", value: runExtras.maxCombo ? `${runExtras.maxCombo}×` : "—" },
    { label: "Roadblocks", value: String(runExtras.roadblocksCleared) },
    { label: "Conditions", value: runConditions?.label || "—" },
  ]);
  goScoreTarget = Math.floor(distance);
  goScoreDisplay = 0;
  if (goScore) goScore.textContent = `0 m`;
  goCoins.textContent = `+$${runCoins}`;
  noteMissionStat("distance", 0);
  refreshGoMissionsUI();
  resetMissionProgress(save);
  const isNewBest = trySetHighScore(save, goScoreTarget);
  writeSave(save);
  refreshHighScoreUI({ isNew: isNewBest });
  fromGameOver = true;
  setupMenuScene(); // rebuild city title street under game-over UI
  if (panels.gameover) {
    panels.gameover.classList.toggle("go-bust", reason === "bust");
    panels.gameover.classList.toggle("go-wreck", reason !== "bust");
  }
  if (btnRetry) {
    btnRetry.disabled = true;
    goRetryTimer = 0.45;
  }
  showPanel("gameover");
  // Keep NEW BEST label after showPanel('gameover') — menu/hud refresh path skipped
  refreshHighScoreUI({ isNew: isNewBest });
  refreshGoMissionsUI();
  updateHeatVignette();
}

// ---------- Progressive damage (scrapes dent the body; heavy damage smokes) ----------
let playerDamage = 0;
function dentPlayer(sideX, localZ) {
  const body = player.userData.body;
  if (!body) return;
  body.updateMatrixWorld(true);
  const hit = new THREE.Vector3(sideX * 1.0, 0.65, localZ);
  player.localToWorld(hit);
  body.traverse((m) => {
    if (!m.isMesh || m.userData.wheelPart || m.userData.wheel) return;
    if (!m.userData.ownGeometry) { m.geometry = m.geometry.clone(); m.userData.ownGeometry = true; }
    const pos = m.geometry.attributes.position;
    const inv = new THREE.Matrix4().copy(m.matrixWorld).invert();
    const hl = hit.clone().applyMatrix4(inv);
    const sc = new THREE.Vector3().setFromMatrixScale(m.matrixWorld);
    const radius = 0.95 / Math.max(1e-3, sc.x);
    const depth = 0.13 / Math.max(1e-3, sc.x);
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const d = v.distanceTo(hl);
      if (d > radius) continue;
      const f = 1 - d / radius;
      v.x -= Math.sign(hl.x || sideX) * depth * f * f * (0.7 + 0.6 * Math.random());
      v.y -= depth * 0.25 * f * Math.random();
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    pos.needsUpdate = true;
    m.geometry.computeVertexNormals();
  });
}
function updateDamageFx(dt) {
  if (playerDamage < 2 || !(running && alive)) return;
  if (Math.random() < dt * (playerDamage >= 3 ? 9 : 4)) {
    _tmpW.set((Math.random() - 0.5) * 0.6, 0.9, 1.3);
    player.localToWorld(_tmpW);
    particles.puff(_tmpW.x, _tmpW.y, _tmpW.z, { size: 0.9, life: 0.9, alpha: playerDamage >= 3 ? 0.45 : 0.28, color: 0x3a3a3e, vy: 1.2, vz: -speed * 0.35 });
  }
  if (playerDamage >= 3 && Math.random() < dt * 2) {
    _tmpW.set((Math.random() - 0.5) * 1.4, 0.25, -1.6);
    player.localToWorld(_tmpW);
    particles.sparks(_tmpW.x, _tmpW.y, _tmpW.z, 2, 0);
  }
}

/** Side-swipe: sparks, shove, speed loss and some heat — the run survives. */
function scrapeCar(t) {
  t.userData.scraped = true;
  const side = Math.sign(laneX - t.position.x) || 1;
  playerDamage = Math.min(3, playerDamage + 1);
  // dent the side that touched (player-local: +x is the car's left)
  const localSide = -side;
  dentPlayer(localSide, THREE.MathUtils.clamp((t.position.z - playerZ) * 0.5, -1.4, 1.4));
  laneVel += side * 6;
  speed *= 0.82;
  heat = Math.min(99, heat + 6);
  combo.timer = 0;
  combo.count = 0;
  triggerShake(0.3, 0.25);
  gfx.flash(0.15, 0xffc080);
  particles.sparks((laneX + t.position.x) / 2, 0.55, playerZ, 14, side);
  playSfx("impactLight");
  ui.flashDamage?.();
  ui.haptic?.([30]);
  showHudToast("SCRAPED!", "info");
  setTimeout(() => { if (alive) award("scrape"); }, 1500);
}

/**
 * Crash: the car becomes a rigid body for ~1.2 s — impulse from the hit, tumble, gravity,
 * ground bounces with friction — while the struck car/obstacle is knocked away and the camera
 * swings around in slow motion. Then the game-over card.
 */
let crashSeq = null;
function crash(other = null) { beginCrashSeq("wreck", other); }
function bust() { beginCrashSeq("bust", pursuit); }
let lastCrashTrace = "";

const CAR_CY = 0.62; // body centre height used as the tumble pivot
function makeBody(obj, { v, w, cy = CAR_CY }) {
  const q = obj.quaternion.clone();
  const c = new THREE.Vector3(obj.position.x, obj.position.y + cy, obj.position.z);
  return { obj, c, v: v.clone(), w: w.clone(), q, cy, rest: false };
}
const _dq = new THREE.Quaternion();
const _wv = new THREE.Vector3();
const _off = new THREE.Vector3();
function stepBody(b, dt) {
  if (b.rest) return;
  b.v.y -= 24 * dt;
  b.c.addScaledVector(b.v, dt);
  // integrate angular velocity (world space)
  const wl = b.w.length();
  if (wl > 1e-4) {
    _dq.setFromAxisAngle(_wv.copy(b.w).divideScalar(wl), wl * dt);
    b.q.premultiply(_dq).normalize();
  }
  // ground contact: a car-ish ellipsoid → lowest point depends on how tipped it is
  _off.set(0, 1, 0).applyQuaternion(b.q);
  const minY = 0.38 + 0.42 * Math.abs(_off.y);
  if (b.c.y < minY) {
    b.c.y = minY;
    if (b.v.y < 0) b.v.y = -b.v.y * 0.32;
    b.v.x *= 0.82; b.v.z *= 0.82;
    b.w.multiplyScalar(0.78);
    if (Math.abs(b.v.y) < 0.6 && b.v.length() < 1.2 && b.w.length() < 0.8) b.rest = true;
  }
  b.obj.quaternion.copy(b.q);
  // keep the body centre (not the wheel-base origin) as the rotation pivot
  _off.set(0, b.cy, 0).applyQuaternion(b.q);
  b.obj.position.set(b.c.x - _off.x, b.c.y - _off.y, b.c.z - _off.z);
}

function beginCrashSeq(reason, other = null) {
  if (crashSeq || !alive) return;
  lastCrashTrace = reason + " " + (new Error().stack || "").split("\n").slice(2, 5).join(" | ");
  if (getSettings().reduceMotion) { endRun(reason); return; }
  const fwd = Math.max(6, speed);
  const ox = other ? other.position.x : laneX + (Math.random() - 0.5);
  const side = Math.sign(laneX - ox) || (Math.random() < 0.5 ? -1 : 1);
  const head = other ? Math.abs(other.position.x - laneX) < 0.9 : true;
  const bodies = [];
  if (reason === "wreck") {
    const hard = Math.min(1, fwd / 25);
    bodies.push(makeBody(player, {
      v: new THREE.Vector3(side * (head ? 2.5 : 6) * hard, (head ? 5.5 : 3.2) * hard + 1, fwd * (head ? 0.25 : 0.55)),
      w: new THREE.Vector3((head ? -4.5 : 1.2) * hard, side * (2 + Math.random() * 2.5), side * (head ? 1.2 : 5.5) * hard),
    }));
    if (other && other.isObject3D && other.userData.kind !== "cone" && other.userData.kind !== "barricade") {
      bodies.push(makeBody(other, {
        v: new THREE.Vector3(-side * 3.5, 1.5, fwd * 0.6 * (other.userData.dir === -1 ? -0.3 : 1)),
        w: new THREE.Vector3(Math.random() - 0.5, -side * 2.4, -side * 1.6),
      }));
    } else if (other && other.isObject3D) {
      // cones / barricades go flying
      bodies.push(makeBody(other, { v: new THREE.Vector3(-side * 2 + (Math.random() - 0.5) * 3, 6, fwd * 0.9), w: new THREE.Vector3(8, 4, 6), cy: 0.4 }));
    }
    particles.debris(player.position.x, 0.6, player.position.z + 1.6, 14, { vz: fwd * 0.5 });
  } else {
    // Bust: the cop noses you sideways and you slide to a stop
    bodies.push(makeBody(player, { v: new THREE.Vector3(side * 2, 0, fwd * 0.45), w: new THREE.Vector3(0, side * 1.4, 0) }));
  }
  crashSeq = { reason, t: 0, dur: reason === "bust" ? 0.85 : 1.25, bodies, camAng: 0 };
  ui.setCinematic?.(true);
  running = false;
  playSfx(reason === "bust" ? "arrested" : "impactHeavy");
  stopDrivingAudio({ stinger: null });
  duck(0.7, 1.4);
  gfx.flash(reason === "bust" ? 0.45 : 0.7, reason === "bust" ? 0x6a8cff : 0xffd0b0);
  triggerShake(reason === "bust" ? 0.35 : 0.6, 0.35);
  particles.sparks(player.position.x, 0.6, player.position.z + 1.6, 26, side);
  for (let i = 0; i < 6; i++) particles.puff(player.position.x + (Math.random() - 0.5), 0.5, player.position.z + 1, { size: 1.6, life: 1.6, alpha: 0.45, color: 0x8a8a90, vy: 1.2 });
  ui.flashDamage?.();
  ui.haptic?.(reason === "bust" ? [40, 60, 40] : [90]);
}

function updateCrashSeq(dt) {
  const c = crashSeq;
  c.t += dt;
  const k = Math.min(1, c.t / c.dur);
  const e = 1 - Math.pow(1 - k, 3);
  for (const b of c.bodies) stepBody(b, dt);
  const focus = c.bodies[0].c;
  if (Math.random() < dt * 14) particles.puff(focus.x, focus.y, focus.z, { size: 1.3, life: 1.2, alpha: 0.35, color: 0x6a6a70, vy: 1.4 });
  // Camera: swing round and drop toward the wreck (slow-mo handled by the caller)
  const ang = -0.95 * e;
  const r = 13 - 4.5 * e;
  camera.position.set(focus.x + Math.sin(ang) * r, 8.4 - 3.6 * e, focus.z - Math.cos(ang) * r);
  setCameraLook(focus.x, Math.max(0.6, focus.y * 0.8), focus.z + 1.5 * (1 - e));
  if (k >= 1) {
    crashSeq = null;
    running = false;
    endRun(c.reason, { quiet: true });
  }
}

function parkPlayerCurbside() {
  player.position.set(MENU_PARK.x, 0, MENU_PARK.z);
  player.rotation.set(0, MENU_PARK.yaw, 0);
}

function applyMenuCamera() {
  camera.position.copy(_menuCamPos);
  setCameraLook(_menuCamLook.x, _menuCamLook.y, _menuCamLook.z);
}

/** Attract / title street: bank curb + player parked for the getaway. */
function setupMenuScene() {
  clearWorld();
  particles.clear();
  stopDrivingAudio();
  // Preview the next run's conditions on the title street (daily run keeps its fixed seed)
  if (!fromGameOverKeepConditions) nextConditionsSeed = dailyRun ? dailySeed() : ((Math.random() * 0xffffffff) >>> 0);
  fromGameOverKeepConditions = false;
  applyConditions(window.__EC_FORCE_SEED ?? nextConditionsSeed);
  stopAllSfx();
  stopSiren();
  sirenOpeningT = 0;
  sirenSmoothVol = 0;
  running = false;
  alive = false;
  intro = null;
  boarding = null;
  activeBiome = "city";
  applyBiomeAtmosphere(scene, sky, worldGround, "city", renderer);
  nextSpawnZ = -SEG_LEN;
  spawnIndex = 0;
  worldSeed = 0xc0ffee;
  playerZ = 0;
  distance = 0;
  speed = 0;
  turnYaw = 0;
  turnYawVel = 0;
  turnActive = null;
  heat = 0;
  braking = false;

  // Plain city blocks only — no intersections / turn offers on the title street
  for (let i = 0; i < 7; i++) {
    const seg = segmentPool.city.rent();
    seg.userData.resolved = false;
    seg.userData.lightState = "green";
    seg.userData.lightTimer = 2;
    if (seg.userData.lightGroup) updateLightVisual(seg);
    seg.position.set(0, 0, nextSpawnZ + SEG_LEN / 2);
    configureGantry(seg);
    activeSegments.push(seg);
    nextSpawnZ += SEG_LEN;
    spawnIndex++;
  }

  spawnBankLandmark();
  crowd.reset(0);
  spawnMenuCrewAtDoor();
  spawnMenuLoot();
  spawnCurbDecoCars();
  spawnIdleRollingDeco();
  syncPlayerCar();
  parkPlayerCurbside();
  ensureMenuHeadlights();
  applyMenuCamera();
  menuTime = 0;
  ensureExhaustFlicker();
  updateHeatVignette();
  setSpeedlines(false);
  if (menuBoardingEl) menuBoardingEl.classList.add("hidden");
}

function spawnBankLandmark() {
  bankLandmark = makeBankLandmark(tex);
  bankLandmark.position.set(BANK_POS.x, 0, BANK_POS.z);
  scene.add(bankLandmark);
  bankSignTaps = 0;
  bankSignLastTapAt = 0;
  bankSignFlash = 0;
}

function clientToCanvasNdc(clientX, clientY, out) {
  const rect = canvas.getBoundingClientRect();
  const w = rect.width || 1;
  const h = rect.height || 1;
  out.x = ((clientX - rect.left) / w) * 2 - 1;
  out.y = -((clientY - rect.top) / h) * 2 + 1;
  return out;
}

/** True when the pointer hits the BANK marquee / $ crest on the title street. */
function hitBankSign(clientX, clientY) {
  if (!bankLandmark || activePanelName !== "menu" || boarding || running) return false;
  clientToCanvasNdc(clientX, clientY, _bankPointerNdc);
  _bankRaycaster.setFromCamera(_bankPointerNdc, camera);
  const hits = _bankRaycaster.intersectObject(bankLandmark, true);
  for (const hit of hits) {
    let obj = hit.object;
    while (obj) {
      if (obj.userData?.bankSign) return true;
      obj = obj.parent;
    }
  }
  return false;
}

/** Menu easter egg — 5 taps on the BANK sign dumps 99999 coins into the save. */
function tryBankSignEasterEgg(clientX, clientY) {
  if (!hitBankSign(clientX, clientY)) return false;
  const now = performance.now();
  if (now - bankSignLastTapAt > BANK_SIGN_TAP_WINDOW_MS) bankSignTaps = 0;
  bankSignLastTapAt = now;
  bankSignTaps += 1;
  bankSignFlash = Math.max(bankSignFlash, 0.18);
  playSfx(bankSignTaps >= BANK_SIGN_TAP_GOAL ? "coin" : "uiBlip");
  if (bankSignTaps < BANK_SIGN_TAP_GOAL) return true;
  bankSignTaps = 0;
  save.coins = BANK_SIGN_EGG_COINS;
  writeSave(save);
  refreshCoinUI();
  bankSignFlash = 1.2;
  return true;
}

function bankDoorWorld() {
  const local = bankLandmark?.userData?.doorWorld;
  if (!bankLandmark || !local) {
    return new THREE.Vector3(MENU_PARK.x - 1.2, 0, MENU_PARK.z + 1.1);
  }
  return new THREE.Vector3(
    bankLandmark.position.x + local.x,
    0,
    bankLandmark.position.z + local.z
  );
}

function spawnMenuCrewAtDoor() {
  // (crew meshes are relit to PBR after creation below)
  for (const c of menuCrew) scene.remove(c);
  menuCrew = [];
  const door = bankDoorWorld();
  for (let i = 0; i < 2; i++) {
    const crew = makeCrewMember({
      coat: i === 0 ? 0x15171c : 0x1c2433,
      bag: i === 0 ? 0x2a3a24 : 0x3a2a1c,
      hat: i === 0 ? 0x8a1020 : 0x1a1a1a,
      seed: i * 7 + 3,
    });
    // Idle just outside the doors, street-facing so the menu cam reads them
    crew.position.set(door.x + 0.7 + 0.5 * i, 0, door.z - 0.4 + 1.0 * i);
    crew.rotation.y = -0.55 + i * 0.2;
    crew.visible = true;
    relight(crew);
    scene.add(crew);
    menuCrew.push(crew);
  }
}

function spawnMenuLoot() {
  for (const b of menuLoot) scene.remove(b);
  menuLoot = [];
  const door = bankDoorWorld();
  const bag = relight(makeLootBag(NES.yellow));
  bag.position.set(door.x + 1.1, 0, door.z + 0.85);
  bag.rotation.y = 0.4;
  scene.add(bag);
  menuLoot.push(bag);
}

/** Neon-ish headlight boxes parented to the parked getaway car. */
function ensureMenuHeadlights() {
  for (const h of menuHeadlights) {
    if (h.parent) h.parent.remove(h);
  }
  menuHeadlights = [];
  if (!player) return;
  // Cars carry real emissive lamps + halos now; legacy NES headlight boxes are retired.
  for (const x of []) {
    const lamp = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.14, 0.12),
      new THREE.MeshBasicMaterial({ color: NES.yellow })
    );
    lamp.position.set(x, 0.55, 1.45);
    lamp.name = "menuHeadlight";
    player.add(lamp);
    menuHeadlights.push(lamp);
  }
}

function updateBankAlarm(t, hot = false) {
  if (!bankLandmark) return;
  const alarm = bankLandmark.userData.alarm;
  const spill = bankLandmark.userData.doorSpill;
  const foyer = bankLandmark.userData.foyerGlow;
  const signMat = bankLandmark.userData.signMat;
  const rate = hot ? 14 : 3.4;
  const on = Math.sin(t * rate) > 0;
  if (alarm?.material) {
    alarm.material.color.setHex(on ? NES.red : 0x0033ff);
  }
  if (signMat) {
    if (bankSignFlash > 0) {
      // Easter-egg / tap feedback — hold the marquee bright yellow
      signMat.opacity = 0.55 + 0.45 * Math.abs(Math.sin(t * 28));
    } else {
      signMat.opacity = hot ? (on ? 1 : 0.3) : (Math.sin(t * 3.2) > -0.2 ? 1 : 0.45);
    }
    signMat.transparent = true;
  }
  if (spill?.material) {
    spill.material.opacity = hot ? 0.75 : 0.4 + 0.2 * Math.sin(t * 2.5);
  }
  if (foyer?.material) {
    foyer.material.opacity = hot ? 0.9 : 0.55 + 0.15 * Math.sin(t * 2.2);
  }
}

function setBoardingCue(text) {
  if (menuBoardingLine) menuBoardingLine.textContent = text;
}

function spawnTireDustBurst() {
  for (const d of menuTireDust) scene.remove(d);
  menuTireDust = [];
  for (let i = 0; i < 5; i++) {
    const dust = makeDustMote();
    dust.material.color.setHex(NES.gray);
    dust.material.opacity = 0.55;
    dust.position.set(
      MENU_PARK.x + 0.4 + (i % 3) * 0.35,
      0.08,
      MENU_PARK.z - 0.6 - i * 0.25
    );
    dust.scale.setScalar(0.7 + i * 0.15);
    dust.userData.menuDust = true;
    dust.userData.life = 0.9 + i * 0.08;
    scene.add(dust);
    menuTireDust.push(dust);
  }
}

function updateTireDust(dt) {
  for (let i = menuTireDust.length - 1; i >= 0; i--) {
    const d = menuTireDust[i];
    d.userData.life -= dt;
    d.position.y += dt * 0.35;
    d.position.x += dt * 0.4;
    d.material.opacity = Math.max(0, d.userData.life);
    d.scale.multiplyScalar(1 + dt * 0.8);
    if (d.userData.life <= 0) {
      scene.remove(d);
      menuTireDust.splice(i, 1);
    }
  }
}

/** Slow far-lane passer for title-street life — loops while menu is idle. */
function spawnIdleRollingDeco() {
  const layout = layoutFor("city");
  const farLane = layout.count - 1;
  const deco = rentCivilian(scene, pickDistinctMenuDecoIds(1, [save.selectedCar])[0] || "coupe");
  deco.position.set(layout.xs[farLane], 0, 38);
  deco.rotation.y = 0;
  deco.userData.police = false;
  deco.userData.pursuit = false;
  deco.userData.dir = 1;
  deco.userData.speed = 5.5;
  deco.userData.cruiseSpeed = 5.5;
  deco.userData.lane = farLane;
  deco.userData.curbParked = false;
  deco.userData.menuIdleRoll = true;
  clearMergeState(deco);
  activeTraffic.push(deco);
}

/** Parked curb cars on the title street — kept through intro until they scroll out of view. */
function spawnCurbDecoCars() {
  const decoZs = [15, 27];
  const decoIds = pickDistinctMenuDecoIds(decoZs.length, [save.selectedCar]);
  for (let i = 0; i < decoZs.length; i++) {
    const deco = rentCivilian(scene, decoIds[i] || "coupe");
    deco.position.set(MENU_PARK.x - 0.15 * i, 0, decoZs[i]);
    deco.rotation.y = i === 0 ? 0.04 : -0.03;
    deco.userData.police = false;
    deco.userData.pursuit = false;
    deco.userData.dir = 1;
    deco.userData.speed = 0;
    deco.userData.cruiseSpeed = 0;
    deco.userData.lane = -1;
    deco.userData.curbParked = true;
    clearMergeState(deco);
    activeTraffic.push(deco);
  }
}

function resetRunState() {
  activeBiome = "city";
  applyBiomeAtmosphere(scene, sky, worldGround, "city", renderer);
  const layout = layoutFor(activeBiome);
  lane = layout.defaultLane;
  laneX = layout.xs[lane];
  laneTargetX = laneX;
  laneVel = 0;
  playerZ = 0;
  speed = 12;
  distance = 0;
  runCoins = 0;
  runStats = { gasVisits: 0, coins: 0, distance: 0, boosts: 0 };
  runMissionBonus = 0;
  runClearedMissions = [];
  lastMissionDistanceFloor = -1;
  resetMissionProgress(save);
  boostTimer = 0;
  boostMul = 1;
  nextSpawnZ = -2 * SEG_LEN;
  spawnIndex = 0;
  braking = false;
  brakeTimer = 0;
  heat = 0;
  gas = randomStartGas();
  slowTimer = 0;
  turnCooldown = 10;
  intersectionCooldown = 6;
  gasCooldown = 18;
  turnActive = null;
  nearbyStation = null;
  gasVisit = null;
  gasHintTimer = 0;
  turnYaw = 0;
  turnYawVel = 0;
  onRampPending = false;
  bustPending = false;
  keysBrake = false;
  pendingSwipe = null;
  touchStart = null;
  swipeConsumed = false;
  crossSpawnTimer = 0.4;
  worldSeed = (Date.now() ^ (Math.random() * 0x7fffffff)) >>> 0;
  transitionQueue = [];
  transitioning = false;
  transitionFrom = null;
  transitionTo = null;
  transitionCloseLanes = [];
  sirenOpeningT = 0;
  sirenSmoothVol = 0;
  nosCharge = 0.35;
  playerDamage = 0;
  heliExposure = 0;
  weatherDistStart = 0;
  camRoll = 0;
}

/**
 * Build the run world (or promote the menu street), then board crew → curb pull-out.
 * @param {{instant?: boolean}} [opts]
 */
function startRun(opts = {}) {
  if (intro || boarding) return;
  const instant = !!opts.instant;

  if (instant) {
    clearWorld();
    particles.clear();
    if (!dailyRun) nextConditionsSeed = (Math.random() * 0xffffffff) >>> 0;
    applyConditions(window.__EC_FORCE_SEED ?? (dailyRun ? dailySeed() : nextConditionsSeed));
    resetRunState();
    syncPlayerCar();
    for (let i = 0; i < 10; i++) spawnSegment();
    crowd.reset(0);
    spawnCurbDecoCars();

    showPanel("hud");
    showPumpPanel(false);
    hudCoins.textContent = `$${save.coins}`;
    if (hudTurn) hudTurn.classList.add("hidden");
    hideStationFloat();
    hideGasHint();
    if (hudLaneWarn) hudLaneWarn.classList.add("hidden");
    if (hudGasWarn) hudGasWarn.classList.add("hidden");
    prevBoostActive = false;
    setSpeedlines(false);
    shakeAmp = 0;
    shakeTime = 0;
    camFovTarget = baseFov;
    ensureExhaustFlicker();
    updateHeatUI();
    updateGasUI();
    trafficTimer = TRAFFIC_TIMER_START;

    const toCam = gameplayCamPos(laneX, 0).clone();
    const toLook = gameplayCamLook(laneX, 0).clone();
    beginChaseSiren();
    intro = null;
    boarding = null;
    running = true;
    alive = true;
    player.position.set(laneX, 0, 0);
    player.rotation.set(0, 0, 0);
    camera.position.copy(toCam);
    setCameraLook(toLook.x, toLook.y, toLook.z);
    spawnOpeningChaseCop();
    return;
  }

  // Seamless: keep the bank street, board crew, then pull out into the lane
  prepareRunFromMenu();
  beginBoarding();
}

/** Reset run counters without wiping the title-street geometry. */
function prepareRunFromMenu() {
  const keepSeed = worldSeed;
  const keepNextZ = nextSpawnZ;
  const keepSpawnIndex = spawnIndex;

  activeBiome = "city";
  applyBiomeAtmosphere(scene, sky, worldGround, "city", renderer);
  const layout = layoutFor(activeBiome);
  lane = layout.defaultLane;
  laneX = layout.xs[lane];
  laneTargetX = laneX;
  laneVel = 0;
  playerZ = MENU_PARK.z;
  speed = 12;
  distance = 0;
  runCoins = 0;
  runStats = { gasVisits: 0, coins: 0, distance: 0, boosts: 0 };
  runMissionBonus = 0;
  runClearedMissions = [];
  lastMissionDistanceFloor = -1;
  resetMissionProgress(save);
  boostTimer = 0;
  boostMul = 1;
  braking = false;
  brakeTimer = 0;
  heat = 0;
  gas = randomStartGas();
  slowTimer = 0;
  turnCooldown = 10;
  intersectionCooldown = 6;
  gasCooldown = 18;
  turnActive = null;
  nearbyStation = null;
  gasVisit = null;
  gasHintTimer = 0;
  turnYaw = 0;
  turnYawVel = 0;
  onRampPending = false;
  bustPending = false;
  keysBrake = false;
  pendingSwipe = null;
  touchStart = null;
  swipeConsumed = false;
  crossSpawnTimer = 0.4;
  worldSeed = keepSeed;
  nextSpawnZ = keepNextZ;
  spawnIndex = keepSpawnIndex;
  transitionQueue = [];
  transitioning = false;
  transitionFrom = null;
  transitionTo = null;
  transitionCloseLanes = [];
  pursuit = null;
  sirenOpeningT = 0;
  sirenSmoothVol = 0;
  coachQueue = [];
  coachActive = false;
  nosCharge = 0.35;
  playerDamage = 0;
  heliExposure = 0;
  weatherDistStart = 0;
  camRoll = 0;

  // Extend the quiet street ahead so pull-out has road to land on
  while (activeSegments.length < 10) spawnSegment();

  // Stop the idle roller so it doesn't become mid-run traffic unexpectedly
  for (let i = activeTraffic.length - 1; i >= 0; i--) {
    const t = activeTraffic[i];
    if (t.userData.menuIdleRoll) {
      activeTraffic.splice(i, 1);
      returnTrafficCar(t);
    }
  }

  syncPlayerCar();
  parkPlayerCurbside();
  if (!menuCrew.length) spawnMenuCrewAtDoor();
  ensureExhaustFlicker();
  updateHeatUI();
  updateGasUI();
  trafficTimer = TRAFFIC_TIMER_START;
  prevBoostActive = false;
  setSpeedlines(false);
  shakeAmp = 0;
  shakeTime = 0;
  camFovTarget = baseFov;
  if (hudTurn) hudTurn.classList.add("hidden");
  hideStationFloat();
  hideGasHint();
  if (hudLaneWarn) hudLaneWarn.classList.add("hidden");
  if (hudGasWarn) hudGasWarn.classList.add("hidden");
  showPumpPanel(false);
}

function setBoardingUI(on) {
  if (on) {
    for (const k of Object.keys(panels)) {
      if (!panels[k] || k === "pump") continue;
      panels[k].classList.add("hidden");
      panels[k].classList.remove("panel-enter");
    }
    if (menuHero) menuHero.classList.add("hidden");
    if (menuBoardingEl) menuBoardingEl.classList.remove("hidden");
    activePanelName = "boarding";
  } else if (menuBoardingEl) {
    menuBoardingEl.classList.add("hidden");
  }
}

function beginBoarding() {
  ui.setCinematic?.(true);
  const door = bankDoorWorld();
  if (!menuCrew.length) spawnMenuCrewAtDoor();

  const members = menuCrew.map((mesh, i) => {
    const seat = crewSeatWorld(MENU_PARK.x, MENU_PARK.z, i);
    // Burst from the ajar door, arc into the street, dive for the car
    const from = new THREE.Vector3(
      door.x + 0.35,
      0,
      door.z + (i === 0 ? -0.15 : 0.45)
    );
    const mid = new THREE.Vector3(
      MENU_PARK.x + 1.6 + i * 0.25,
      0,
      MENU_PARK.z + 1.4 - i * 0.9
    );
    mesh.position.copy(from);
    mesh.visible = true;
    mesh.scale.set(1, 1, 1);
    mesh.rotation.y = -0.2;
    return {
      mesh,
      from,
      mid,
      to: new THREE.Vector3(seat.x, seat.y, seat.z),
      delay: 0.22 + i * 0.42,
      enterAt: 0.84,
      seated: false,
    };
  });

  for (const bag of menuLoot) bag.visible = true;

  boarding = {
    t: 0,
    duration: BOARDING_DURATION,
    members,
    punch: 0,
    cueIndex: 0,
    alarmHot: true,
  };
  running = false;
  alive = true;
  intro = null;
  parkPlayerCurbside();
  ensureMenuHeadlights();
  applyMenuCamera();
  setBoardingCue(BOARDING_CUES[0].text);
  setBoardingUI(true);
  triggerFlash("boost");
  triggerShake(0.12, 0.18);
  if (fxHeatVignette) fxHeatVignette.style.opacity = "0.25";
}

function skipBoarding() {
  if (!boarding) return;
  for (const m of boarding.members) {
    m.mesh.visible = false;
    m.seated = true;
  }
  for (const bag of menuLoot) bag.visible = false;
  boarding = null;
  beginCurbPullOut();
}

function updateBoarding(dt) {
  if (!boarding) return;
  boarding.t += dt;
  const uLinear = Math.min(1, boarding.t / boarding.duration);

  while (
    boarding.cueIndex < BOARDING_CUES.length - 1
    && boarding.t >= BOARDING_CUES[boarding.cueIndex + 1].at
  ) {
    boarding.cueIndex += 1;
    setBoardingCue(BOARDING_CUES[boarding.cueIndex].text);
  }

  ensureExhaustFlicker();
  ensureMenuHeadlights();
  const rev = 1 + Math.min(1, boarding.t / boarding.duration) * 0.8;
  player.position.set(MENU_PARK.x, 0, MENU_PARK.z);
  player.rotation.y = MENU_PARK.yaw + Math.sin(boarding.t * 2.4 * rev) * 0.05;
  player.rotation.z = Math.sin(boarding.t * 2.8 * rev) * 0.02;
  if (exhaustFlicker) {
    exhaustFlicker.visible = Math.sin(boarding.t * 22) > -0.2;
    exhaustFlicker.material.color.setHex(Math.sin(boarding.t * 18) > 0 ? NES.orange : NES.yellow);
    exhaustFlicker.scale.setScalar(1 + Math.abs(Math.sin(boarding.t * 20)) * 0.6);
  }
  for (const h of menuHeadlights) {
    h.material.color.setHex(Math.sin(boarding.t * 16) > 0 ? NES.yellow : NES.white);
  }

  const bob = Math.sin(boarding.t * 1.4) * 0.05;
  const lookNudge = easeOutCubic(Math.min(1, boarding.t / 1.2)) * 0.45;
  camera.position.set(
    _menuCamPos.x + bob * 0.2,
    _menuCamPos.y + bob * 0.1 + lookNudge * 0.15,
    _menuCamPos.z + lookNudge * 0.4
  );
  if (boarding.punch > 0) {
    boarding.punch = Math.max(0, boarding.punch - dt);
    camera.position.x += (Math.random() - 0.5) * boarding.punch * 0.8;
    camera.position.y += boarding.punch * 0.15;
  }
  setCameraLook(
    _menuCamLook.x + lookNudge * 0.2,
    _menuCamLook.y,
    _menuCamLook.z - lookNudge * 0.25
  );

  updateBankAlarm(boarding.t, true);

  let allSeated = true;
  for (let mi = 0; mi < boarding.members.length; mi++) {
    const m = boarding.members[mi];
    const span = 1 - m.delay / boarding.duration;
    const localT = Math.max(0, Math.min(1, (uLinear - m.delay / boarding.duration) / Math.max(0.001, span)));
    if (localT <= 0) {
      m.mesh.position.copy(m.from);
      animateCrew(m.mesh, boarding.t + m.delay, "idle");
      allSeated = false;
      continue;
    }
    const u = easeInOutCubic(localT);
    const x = bezier3(m.from.x, m.mid.x, m.mid.x, m.to.x, u);
    const z = bezier3(m.from.z, m.mid.z, m.mid.z, m.to.z, u);
    m.mesh.position.set(x, Math.abs(Math.sin(u * Math.PI * 5)) * 0.12 * (1 - u), z);
    const tx = bezier3Deriv(m.from.x, m.mid.x, m.mid.x, m.to.x, Math.min(0.99, u));
    const tz = bezier3Deriv(m.from.z, m.mid.z, m.mid.z, m.to.z, Math.min(0.99, u));
    m.mesh.rotation.y = Math.atan2(tx, Math.max(0.001, tz));
    animateCrew(m.mesh, boarding.t * 2 + localT * 8, "run", 1 - u * 0.3);

    if (mi === 0 && menuLoot[0]?.visible && localT > 0.35 && localT < 0.55) {
      menuLoot[0].visible = false;
      triggerShake(0.04, 0.08);
    }

    if (localT >= m.enterAt && !m.seated) {
      m.seated = true;
      m.mesh.visible = false;
      boarding.punch = 0.22;
      triggerShake(0.1, 0.14);
      triggerFlash("boost");
    }
    if (!m.seated) allSeated = false;
  }

  if (fxHeatVignette) {
    fxHeatVignette.style.opacity = String(0.2 + uLinear * 0.35);
  }

  worldGround.position.z = 80;

  if (uLinear >= 1 || allSeated) {
    for (const m of boarding.members) {
      m.mesh.visible = false;
      m.seated = true;
    }
    for (const bag of menuLoot) bag.visible = false;
    boarding = null;
    beginCurbPullOut();
  }
}

/** Start the existing curb Bezier pull-out after crew is aboard. */
function beginCurbPullOut() {
  setBoardingUI(false);
  showPanel("hud");
  hudCoins.textContent = `$${save.coins}`;
  refreshMissionsUI();

  for (const c of menuCrew) c.visible = false;
  for (const bag of menuLoot) bag.visible = false;

  parkPlayerCurbside();
  ensureMenuHeadlights();
  applyMenuCamera();
  running = false;
  alive = true;

  spawnTireDustBurst();
  triggerShake(0.16, 0.22);
  triggerFlash("boost");
  setSpeedlines(true);

  const toCam = gameplayCamPos(laneX, 0).clone();
  const toLook = gameplayCamLook(laneX, 0).clone();
  beginChaseSiren();

  const p0x = MENU_PARK.x;
  const p0z = MENU_PARK.z;
  intro = {
    t: 0,
    duration: INTRO_DURATION,
    fromCam: camera.position.clone(),
    fromLook: _camLook.clone(),
    toCam,
    toLook,
    laneX,
    p1x: p0x + 1.1,
    p1z: p0z + 3.4,
    p2x: laneX + 0.6,
    p2z: p0z + 9.5,
    p3x: laneX,
    p3z: p0z + 17,
    yaw: MENU_PARK.yaw,
    roll: 0,
  };
}

function finishIntro() {
  ui.setCinematic?.(false);
  if (!intro) return;
  const pz = Math.max(0, intro.p3z);
  playerZ = pz;
  laneX = intro.laneX;
  laneTargetX = laneX;
  player.position.set(laneX, 0, pz);
  player.rotation.set(0, 0, 0);
  camera.position.copy(gameplayCamPos(laneX, pz));
  const look = gameplayCamLook(laneX, pz);
  setCameraLook(look.x, look.y, look.z);
  distance = pz;
  turnYaw = 0;
  intro = null;
  boarding = null;
  running = true;
  alive = true;
  // Bank stays in world until it scrolls out of recycle range with segments;
  // remove landmark props once chase starts so they don't float mid-run.
  clearMenuProps();
  spawnOpeningChaseCop();
  if (pendingSwipe) {
    const dir = pendingSwipe;
    pendingSwipe = null;
    onSwipe(dir);
  }
}

/**
 * Parallel-park pull-out along a Bezier whose tangent sets yaw —
 * nose leads the turn; body follows the arc (not a sideways slide).
 */
function updateIntro(dt) {
  if (!intro) return;
  intro.t += dt;
  const uLinear = Math.min(1, intro.t / intro.duration);
  // Ease-in so the first beat is a slow curb creep, then it opens up
  const u = easeInOutCubic(uLinear);

  const x = bezier3(MENU_PARK.x, intro.p1x, intro.p2x, intro.p3x, u);
  const z = bezier3(MENU_PARK.z, intro.p1z, intro.p2z, intro.p3z, u);
  const tx = bezier3Deriv(MENU_PARK.x, intro.p1x, intro.p2x, intro.p3x, u);
  const tz = bezier3Deriv(MENU_PARK.z, intro.p1z, intro.p2z, intro.p3z, u);
  // Game convention: yaw 0 faces +Z; positive yaw noses toward +X (into the road
  // from the left curb) — same sign as gameplay turnYaw when changing to a rightward lane.
  const tangentYaw = Math.atan2(tx, Math.max(0.001, tz));
  intro.yaw = THREE.MathUtils.damp(intro.yaw, tangentYaw, 18, dt);

  const rollTarget = THREE.MathUtils.clamp(-intro.yaw * 0.2, -0.1, 0.1);
  intro.roll = THREE.MathUtils.damp(intro.roll, uLinear > 0.88 ? 0 : rollTarget, 10, dt);

  player.position.set(x, 0, z);
  player.rotation.set(intro.roll * 0.35, intro.yaw, intro.roll);

  playerZ = Math.max(0, z);
  distance = playerZ;
  // Feed chase-cam a blended lateral so it doesn't whip while we arc
  laneX = THREE.MathUtils.lerp(x, intro.laneX, Math.min(1, Math.max(0, (u - 0.45) / 0.55)));

  // Hold the curb framing while the nose cuts out, then rise into chase cam
  const camU = easeInOutCubic(Math.max(0, (uLinear - 0.22) / 0.78));
  gameplayCamPos(laneX, playerZ, intro.toCam);
  gameplayCamLook(laneX, playerZ, intro.toLook);
  camera.position.lerpVectors(intro.fromCam, intro.toCam, camU);
  _camLook.lerpVectors(intro.fromLook, intro.toLook, camU);
  camera.lookAt(_camLook);

  if (uLinear >= 1) {
    setSpeedlines(false);
    finishIntro();
  }
}

function onSwipe(dir) {
  if (!alive || gasVisit) return;
  if (!running) {
    // Boarding: any gesture skips to curb pull-out
    if (boarding) {
      skipBoarding();
      return;
    }
    // Intro ignores live control — keep the latest gesture so it isn't lost
    if (intro) pendingSwipe = dir;
    return;
  }
  pendingSwipe = null;
  if (turnActive && (dir === "left" || dir === "right")) {
    const biome = dir === "left" ? turnActive.left : turnActive.right;
    turnYawVel = dir === "left" ? TURN_YAW * 4 : -TURN_YAW * 4;
    turnActive.seg.userData.turnResolved = true;
    turnActive = null;
    if (hudTurn) hudTurn.classList.add("hidden");
    applyBiomeSwitch(biome);
    return;
  }
  const { layout, usable } = playerControlLayout();
  // Inverted side-to-side: swipe left → move right lane, swipe right → move left
  if (dir === "left" || dir === "right") {
    // Curb-lane swipe toward a station pulls in (replaces tap-to-enter)
    if (trySwipeEnterGas(dir)) return;
    const delta = dir === "left" ? 1 : -1;
    // Use commanded target so mid-spring swipes stack instead of re-issuing the same lane
    const current = commandedLaneIndex(layout);
    let next = current + delta;
    // Walk toward the swipe until we hit a usable lane; block if none
    while (next >= 0 && next < layout.count && !usable.includes(next)) next += delta;
    if (next >= 0 && next < layout.count && usable.includes(next) && next !== current) {
      lane = next;
      laneTargetX = layout.xs[lane];
      // Stronger yaw kick into the lane change
      turnYawVel = -delta * TURN_YAW * 3.4;
      triggerShake(0.08, 0.1);
    }
  }
  if (dir === "down") startBrake();
  if (dir === "up") {
    if (braking) resumeThrottle();
    else if (!activateNos()) resumeThrottle();
  }
}

function emitSwipeFromDelta(dx, dy) {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  // Prefer lateral steering: thumbs often arc slightly vertical on phones, and a
  // pure abs(dx)>abs(dy) check turned many side swipes into brake/resume.
  if (ax >= ay * 0.85) onSwipe(dx > 0 ? "right" : "left");
  else onSwipe(dy > 0 ? "down" : "up");
}

function pointerDown(x, y, id = 0) {
  touchStart = { x, y, t: performance.now(), id };
  swipeConsumed = false;
}

function pointerMove(x, y, id = 0) {
  if (!touchStart || swipeConsumed) return;
  if (id !== touchStart.id) return;
  const dx = x - touchStart.x;
  const dy = y - touchStart.y;
  if (Math.hypot(dx, dy) < MIN_SWIPE) return;
  // Fire as soon as the swipe crosses the threshold — no time cutoff.
  // Slow deliberate swipes used to miss when only resolved on release within 450ms.
  swipeConsumed = true;
  if (gasVisit) return;
  emitSwipeFromDelta(dx, dy);
}

function pointerUp(x, y, id = 0) {
  if (!touchStart) return;
  if (id !== touchStart.id) return;
  const start = touchStart;
  touchStart = null;
  if (swipeConsumed) {
    swipeConsumed = false;
    return;
  }
  if (gasVisit) return;
  const dx = x - start.x;
  const dy = y - start.y;
  const dt = performance.now() - start.t;
  const dist = Math.hypot(dx, dy);
  // Tap (not swipe) — skip boarding, or menu BANK-sign easter egg
  if (dist < MIN_SWIPE) {
    if (dt < TAP_MAX_MS && boarding) skipBoarding();
    else if (dt < TAP_MAX_MS && activePanelName === "menu") tryBankSignEasterEgg(x, y);
    return;
  }
  // Swipe completed on release (threshold not hit during move, e.g. very fast flick)
  emitSwipeFromDelta(dx, dy);
}

function pointerCancel(id = 0) {
  if (!touchStart) return;
  if (id !== touchStart.id) return;
  touchStart = null;
  swipeConsumed = false;
}

function isGhostMouse() {
  return performance.now() - lastTouchAt < TOUCH_MOUSE_GUARD_MS;
}

function touchPoint(e, preferId = null) {
  const list = e.changedTouches || e.touches;
  if (!list || !list.length) return null;
  if (preferId != null) {
    for (let i = 0; i < list.length; i++) {
      if (list[i].identifier === preferId) {
        return { x: list[i].clientX, y: list[i].clientY, id: list[i].identifier };
      }
    }
  }
  const t = list[0];
  return { x: t.clientX, y: t.clientY, id: t.identifier };
}

function activeTouchPoint(e, preferId) {
  let pt = touchPoint(e, preferId);
  if (pt || preferId == null || !e.touches) return pt;
  for (let i = 0; i < e.touches.length; i++) {
    if (e.touches[i].identifier === preferId) {
      return { x: e.touches[i].clientX, y: e.touches[i].clientY, id: e.touches[i].identifier };
    }
  }
  return null;
}

canvas.addEventListener("touchstart", (e) => {
  if (e.cancelable) e.preventDefault();
  lastTouchAt = performance.now();
  // Start a new gesture only when idle — ignore extra fingers mid-swipe
  if (touchStart) return;
  const p = touchPoint(e);
  if (p) pointerDown(p.x, p.y, p.id);
}, { passive: false });
canvas.addEventListener("touchmove", (e) => {
  if (e.cancelable) e.preventDefault();
  lastTouchAt = performance.now();
  if (!touchStart) return;
  const pt = activeTouchPoint(e, touchStart.id);
  if (pt) pointerMove(pt.x, pt.y, pt.id);
}, { passive: false });
canvas.addEventListener("touchend", (e) => {
  if (e.cancelable) e.preventDefault();
  lastTouchAt = performance.now();
  const p = touchPoint(e, touchStart?.id);
  if (p) pointerUp(p.x, p.y, p.id);
}, { passive: false });
canvas.addEventListener("touchcancel", (e) => {
  lastTouchAt = performance.now();
  const p = touchPoint(e, touchStart?.id);
  pointerCancel(p ? p.id : touchStart?.id ?? 0);
}, { passive: true });

canvas.addEventListener("mousedown", (e) => {
  if (isGhostMouse()) return;
  if (e.button !== 0) return;
  pointerDown(e.clientX, e.clientY, -1);
});
window.addEventListener("mousemove", (e) => {
  if (!touchStart || touchStart.id !== -1) return;
  pointerMove(e.clientX, e.clientY, -1);
});
window.addEventListener("mouseup", (e) => {
  if (e.button !== 0) return;
  if (!touchStart || touchStart.id !== -1) return;
  pointerUp(e.clientX, e.clientY, -1);
});
window.addEventListener("blur", () => pointerCancel(touchStart?.id ?? 0));

function gameKey(e) {
  if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowDown") return e.key;
  if (e.key === " ") return " ";
  if (e.key === "Enter") return "Enter";
  if (e.key.length === 1) return e.key.toLowerCase();
  return e.key;
}

window.addEventListener("keydown", (e) => {
  const key = gameKey(e);
  if (gasVisit?.phase === "pumping") {
    if (key === " " || key === "f") {
      e.preventDefault();
      setPumpHolding(true);
    }
    return;
  }
  if (gasVisit?.phase === "waitClear") {
    if (key === " " || key === "Enter" || key === "w" || key === "ArrowUp") {
      e.preventDefault();
      beginPullOut();
    }
    return;
  }
  if (gasVisit) return;
  if (boarding) {
    if (key === "a" || key === "ArrowLeft" || key === "d" || key === "ArrowRight"
      || key === "w" || key === "ArrowUp" || key === " " || key === "Enter"
      || key === "s" || key === "ArrowDown") {
      e.preventDefault();
      skipBoarding();
    }
    return;
  }
  // Ignore OS key-repeat so held A/D does not skip lanes
  if (e.repeat) return;
  if (paused) return;
  const action = actionForKey(e.code);
  if (action === "left") {
    e.preventDefault();
    onSwipe("left");
  } else if (action === "right") {
    e.preventDefault();
    onSwipe("right");
  } else if (action === "brake") {
    e.preventDefault();
    if (braking) resumeThrottle(); else startBrake();
  } else if (action === "boost") {
    e.preventDefault();
    if (braking) resumeThrottle();
    else activateNos();
  }
});

window.addEventListener("keyup", (e) => {
  const key = gameKey(e);
  if (gasVisit?.phase === "pumping" && (key === " " || key === "f")) {
    if (gasVisit.holding) {
      setPumpHolding(false);
      enterWaitClear();
    }
    return;
  }
  // Sticky brake: release of S does not resume — only swipe up / W / Space
  if (actionForKey(e.code) === "brake") keysBrake = false;
});

if (hudMergeBtn) {
  hudMergeBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (gasVisit?.phase === "waitClear") beginPullOut();
  });
}

function bindPumpHold(el) {
  if (!el) return;
  const down = (e) => {
    e.preventDefault();
    setPumpHolding(true);
  };
  const up = (e) => {
    e.preventDefault();
    if (gasVisit?.phase === "pumping" && gasVisit.holding) {
      setPumpHolding(false);
      enterWaitClear();
    }
  };
  el.addEventListener("mousedown", down);
  el.addEventListener("mouseup", up);
  el.addEventListener("mouseleave", up);
  el.addEventListener("touchstart", down, { passive: false });
  el.addEventListener("touchend", up, { passive: false });
  el.addEventListener("touchcancel", up, { passive: false });
}
bindPumpHold(btnPumpHold);
document.body.addEventListener("touchmove", (e) => {
  if (e.target === canvas || canvas.contains(e.target)) {
    if (e.cancelable) e.preventDefault();
  }
}, { passive: false });

/** Car stats (0..1) for the loadout bars: base car × current upgrades. */
function loadoutStats(id) {
  const car = getCar(id) || {};
  const ups = save.cars?.[id] || {};
  const k = (base, lvl) => Math.max(0.05, Math.min(1, ((base || 1) - 0.7) / 0.7 + (lvl | 0) * 0.06));
  return {
    speed: k(car.speed, ups.topSpeedLevel),
    accel: k(car.accel, ups.accelerationLevel),
    handling: k(car.handling, ups.handlingLevel),
    brakes: k(car.brakes, ups.brakesLevel),
  };
}

function openRunLoadout({ daily = dailyRun } = {}) {
  const seed = daily ? dailySeed() : nextConditionsSeed;
  ui.openLoadout({
    save,
    stats: loadoutStats,
    conditions: { ...rollConditions(seed), seed, label: (daily ? "Daily run · " : "") + rollConditions(seed).label },
    dailyAvailable: true,
    daily,
  });
}

document.getElementById("btn-play").onclick = () => {
  unlockSirenAudio();
  playSfx("uiBlip");
  if (!loadHintsSeen().howto) {
    openHowto({ thenPlay: true });
    return;
  }
  openRunLoadout();
};

ui.initUi();
ui.initHud();
ui.setUiActionHandler((action, payload = {}) => {
  switch (action) {
    case "pause": pauseGame(); break;
    case "resume": resumeGame(); break;
    case "restart":
      resumeGame();
      if (running || alive || gasVisit) { alive = true; endRunQuiet(); }
      startRun({ instant: true });
      break;
    case "quit":
      resumeGame();
      endRunQuiet();
      fromGameOver = false;
      setupMenuScene();
      showPanel("menu");
      break;
    case "dailyRun":
      dailyRun = true;
      fromGameOverKeepConditions = false;
      applyConditions(dailySeed());
      openRunLoadout({ daily: true });
      break;
    case "loadoutDaily":
      dailyRun = !!payload.daily;
      applyConditions(dailyRun ? dailySeed() : nextConditionsSeed);
      ui.setLoadoutConditions?.({ ...runConditions, label: (dailyRun ? "Daily run · " : "") + runConditions.label });
      break;
    case "loadoutStart": {
      unlockSirenAudio();
      dailyRun = !!payload.daily;
      if (payload.carId && isUnlocked(save, payload.carId) && payload.carId !== save.selectedCar) {
        selectCar(save, payload.carId);
        syncPlayerCar();
        parkPlayerCurbside();
      }
      if (dailyRun) applyConditions(dailySeed());
      startRun();
      maybeStartCoach();
      break;
    }
    default: break;
  }
});

/** Abort a live run without the game-over screen (pause → restart / quit). */
function endRunQuiet() {
  alive = false;
  running = false;
  intro = null;
  boarding = null;
  stopAllSfx();
  stopSiren();
  stopDrivingAudio();
  gasVisit = null;
  showPumpPanel(false);
  ui.setCinematic?.(false);
}
document.getElementById("btn-howto")?.addEventListener("click", () => {
  openHowto({ thenPlay: false });
});
btnHowtoNext?.addEventListener("click", () => {
  if (howtoIndex < HOWTO_STEPS.length - 1) {
    howtoIndex += 1;
    renderHowtoStep();
    return;
  }
  finishHowto({ play: howtoThenPlay });
});
btnHowtoSkip?.addEventListener("click", () => {
  finishHowto({ play: howtoThenPlay });
});
btnCoachNext?.addEventListener("click", (e) => {
  e.preventDefault();
  e.stopPropagation();
  advanceCoach();
});
document.getElementById("btn-retry").onclick = () => {
  unlockSirenAudio();
  playSfx("uiBlip");
  hideCoach();
  if (btnRetry) btnRetry.disabled = false;
  startRun({ instant: true });
};
// pointerdown unlocks earlier than click — critical for mobile Safari audio
for (const id of ["btn-play", "btn-retry", "btn-howto-next", "btn-howto-skip"]) {
  const el = document.getElementById(id);
  if (!el) continue;
  el.addEventListener("pointerdown", () => unlockSirenAudio(), { passive: true });
  el.addEventListener("touchstart", () => unlockSirenAudio(), { passive: true });
}
document.getElementById("btn-menu").onclick = () => {
  fromGameOver = false;
  hideCoach();
  setupMenuScene();
  showPanel("menu");
};
document.getElementById("btn-upgrades-menu").onclick = () => {
  fromGameOver = false;
  garageFocusId = save.selectedCar;
  refreshUpgradesUI();
  showPanel("upgrades");
};
document.getElementById("btn-upgrades-go").onclick = () => {
  fromGameOver = true;
  garageFocusId = save.selectedCar;
  refreshUpgradesUI();
  showPanel("upgrades");
};
document.getElementById("btn-up-back").onclick = () => {
  if (fromGameOver) showPanel("gameover");
  else {
    setupMenuScene();
    showPanel("menu");
  }
};
btnUpSpeed.onclick = () => {
  if (tryUpgrade(save, "topSpeedLevel", garageFocusId)) refreshUpgradesUI();
};
btnUpAccel.onclick = () => {
  if (tryUpgrade(save, "accelerationLevel", garageFocusId)) refreshUpgradesUI();
};
btnUpHandling.onclick = () => {
  if (tryUpgrade(save, "handlingLevel", garageFocusId)) refreshUpgradesUI();
};
btnUpBrakes.onclick = () => {
  if (tryUpgrade(save, "brakesLevel", garageFocusId)) refreshUpgradesUI();
};
if (btnCarAction) {
  btnCarAction.onclick = () => {
    if (!isUnlocked(save, garageFocusId)) {
      if (tryBuyCar(save, garageFocusId)) {
        syncPlayerCar();
        refreshUpgradesUI();
      }
    } else if (selectCar(save, garageFocusId)) {
      syncPlayerCar();
      refreshUpgradesUI();
    }
  };
}

function layoutCanvas() {
  // Portrait (9:16-ish) stage. Phones fill the screen; landscape windows letterbox the stage.
  const vw = Math.max(1, window.innerWidth);
  const vh = Math.max(1, window.innerHeight);
  const isPortrait = vh >= vw;
  const stage = document.getElementById("game-stage") || canvas;
  let cssW;
  let cssH;
  if (isPortrait) {
    stage.style.width = "100%";
    stage.style.height = "100%";
    stage.style.maxWidth = "none";
    stage.style.maxHeight = "none";
    cssW = vw;
    cssH = vh;
  } else {
    cssH = vh;
    cssW = Math.round(cssH * (9 / 16));
    stage.style.width = `${cssW}px`;
    stage.style.height = `${cssH}px`;
  }
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  const aspect = cssW / cssH;
  camera.aspect = aspect;
  // Hold the original horizontal FOV (72° vertical at 160×256) so outer lanes stay visible
  const hHalf = Math.atan(Math.tan(THREE.MathUtils.degToRad(36)) * FOV_REF_ASPECT);
  baseFov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(hHalf) / aspect)), 60, 92);
  camera.fov = baseFov;
  camera.updateProjectionMatrix();
  gfx.resize(cssW, cssH);
}
window.addEventListener("resize", layoutCanvas);
window.addEventListener("orientationchange", () => setTimeout(layoutCanvas, 150));
layoutCanvas();


// ============================================================================
// Chase director — rubber-banding chasers, flank/ram telegraphs, roadblock waves,
// helicopter, near-miss combos. Heat (0–100) is the single pressure value:
// it decides how many cops are on you, how close they ride, and what they try.
// ============================================================================
const activeChasers = [];
/** @type {null | {z:number, gapLane:number, gapX:number, cars:object[], warned:boolean, cleared:boolean, laneXs:number[]}} */
let roadblock = null;
let nextWaveAt = 520;
/** @type {null | THREE.Group} */
let heli = null;
let heliTimer = 0;
let heatHighTime = 0;
let inSearchlight = false;
const combo = { count: 0, timer: 0, best: 0, mult: 1 };
const COMBO_WINDOW = 2.6;
const runExtras = { nearMisses: 0, topSpeed: 0, roadblocksCleared: 0, rams: 0, maxCombo: 0 };

// Shared strobe materials: every police light bar on screen flips together (1 update/frame)
const strobeRed = new THREE.SpriteMaterial({ map: getTextures().glow, color: new THREE.Color(0xff1030).multiplyScalar(4), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
const strobeBlue = new THREE.SpriteMaterial({ map: getTextures().glow, color: new THREE.Color(0x1050ff).multiplyScalar(4), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
const strobePoolMat = new THREE.MeshBasicMaterial({ map: getTextures().pool, color: 0xff1030, transparent: true, opacity: 0.0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });

function ensureLightbar(car) {
  if (car.userData.lightbar) return;
  const top = (car.userData.lightDims?.top ?? 1.4) + 0.05;
  const g = new THREE.Group();
  g.name = "lightbar";
  const r = new THREE.Sprite(strobeRed);
  r.position.set(-0.32, top, 0);
  r.scale.set(1.1, 1.1, 1);
  const b = new THREE.Sprite(strobeBlue);
  b.position.set(0.32, top, 0);
  b.scale.set(1.1, 1.1, 1);
  const poolGeo = new THREE.PlaneGeometry(7, 9);
  poolGeo.rotateX(-Math.PI / 2);
  const pool = new THREE.Mesh(poolGeo, strobePoolMat);
  pool.position.set(0, 0.04, 0);
  pool.renderOrder = 2;
  g.add(r, b, pool);
  car.add(g);
  car.userData.lightbar = g;
}

function updateStrobes(t) {
  const phase = Math.floor(t * 7) % 4;
  const redOn = phase === 0 || phase === 1;
  strobeRed.opacity = redOn ? 1 : 0.08;
  strobeBlue.opacity = redOn ? 0.08 : 1;
  strobePoolMat.color.setHex(redOn ? 0xff1030 : 0x1050ff);
  strobePoolMat.opacity = 0.16 + 0.22 * atmo.lightsOn;
}

function desiredChaserCount() {
  if (pursuit || !running) return activeChasers.length;
  const cap = distance < 400 ? 1 : distance < 1200 ? 2 : 3;
  const n = heat < 30 ? 0 : heat < 55 ? 1 : heat < 80 ? 2 : 3;
  return Math.min(cap, n);
}

function spawnChaser() {
  const { layout, usable } = playerControlLayout();
  const fwd = usable.filter((i) => layout.dirs[i] === 1);
  const pool = fwd.length ? fwd : usable;
  const li = pool[(Math.random() * pool.length) | 0] ?? layout.defaultLane;
  let car = null;
  // Promote the opening trailing cop if present (keeps continuity: he was already behind you)
  const idx = activeTraffic.findIndex((t) => t.userData.openingChase);
  if (idx >= 0) {
    car = activeTraffic[idx];
    activeTraffic.splice(idx, 1);
    car.userData.openingChase = false;
  } else {
    car = rentPolice(scene);
    car.position.set(layout.xs[li], 0, playerZ - 42);
    car.rotation.y = 0;
  }
  ensureLightbar(car);
  Object.assign(car.userData, {
    police: true, pursuit: false, chaser: true, dir: 1, lane: li,
    slot: activeChasers.length, ram: null, ramCooldown: 3 + Math.random() * 2, speed: speed,
    laneX: car.position.x, retreat: false,
  });
  activeChasers.push(car);
}

function removeChaser(i) {
  const car = activeChasers[i];
  activeChasers.splice(i, 1);
  car.userData.chaser = false;
  returnTrafficCar(car);
  activeChasers.forEach((c, k) => { c.userData.slot = k; });
}

function laneBlockedForCop(x, z, ahead = 9) {
  for (const o of activeTraffic) {
    if (o.userData.police) continue;
    if (Math.abs(o.position.x - x) > 1.6) continue;
    const dz = o.position.z - z;
    if (dz > -2 && dz < ahead) return true;
  }
  return false;
}

function updateChasers(dt) {
  const want = desiredChaserCount();
  if (activeChasers.length < want && !gasVisit) spawnChaser();
  const heat01 = heat / 100;
  const { layout, usable } = playerControlLayout();
  const playerLane = commandedLaneIndex(layout);
  for (let i = activeChasers.length - 1; i >= 0; i--) {
    const c = activeChasers[i];
    const u = c.userData;
    if (u.pursuit) continue; // the bust car is driven by the pursuit block
    u.retreat = i >= want;
    if (gasVisit) {
      c.position.z = Math.min(c.position.z, playerZ - 12 - i * 4);
      continue;
    }
    // Slot targets: lead cop rides your bumper-lane, the others flank in adjacent lanes
    let targetLane = playerLane;
    let gap = THREE.MathUtils.lerp(30, 7.5, heat01) + u.slot * 4;
    if (u.slot > 0) {
      const side = u.slot % 2 === 1 ? -1 : 1;
      let cand = playerLane + side;
      if (!usable.includes(cand)) cand = playerLane - side;
      if (usable.includes(cand)) targetLane = cand;
      gap = THREE.MathUtils.lerp(24, 2.5, heat01) + (u.slot - 1) * 3;
    }
    if (u.retreat) gap = 70;
    const tx = layout.xs[Math.max(0, Math.min(layout.count - 1, targetLane))];
    // Avoid rear-ending civilians: hop to a clear adjacent lane
    let laneX = tx;
    if (laneBlockedForCop(laneX, c.position.z)) {
      for (const alt of [targetLane - 1, targetLane + 1]) {
        if (alt < 0 || alt >= layout.count) continue;
        if (!laneBlockedForCop(layout.xs[alt], c.position.z)) { laneX = layout.xs[alt]; break; }
      }
    }
    // Ram telegraph → strike → recover
    u.ramCooldown -= dt;
    const alongside = Math.abs(c.position.z - playerZ) < 3.2 && Math.abs(c.position.x - laneX) < 0.5 && Math.abs(laneX - player.position.x) > 2.5 && Math.abs(laneX - player.position.x) < 4.6;
    if (!u.ram && heat > 68 && u.slot > 0 && alongside && u.ramCooldown <= 0 && distance > 350) {
      u.ram = { phase: "tell", t: 0.95, fromX: c.position.x };
      playSfx("roadblockWarn");
    }
    if (u.ram) {
      u.ram.t -= dt;
      if (u.ram.phase === "tell") {
        // Wobble toward the player = readable intent
        c.position.x = u.ram.fromX + Math.sin((0.95 - u.ram.t) * 22) * 0.12;
        if (u.ram.t <= 0) { u.ram.phase = "strike"; u.ram.t = 0.42; u.ram.toX = player.position.x; }
      } else if (u.ram.phase === "strike") {
        c.position.x = THREE.MathUtils.damp(c.position.x, u.ram.toX, 9, dt);
        if (Math.abs(c.position.z - playerZ) < 2.4 && Math.abs(c.position.x - player.position.x) < 1.45) {
          runExtras.rams++;
          crash(c);
          return;
        }
        if (u.ram.t <= 0) { u.ram.phase = "recover"; u.ram.t = 0.6; }
      } else {
        c.position.x = THREE.MathUtils.damp(c.position.x, laneX, 4, dt);
        if (u.ram.t <= 0) { u.ram = null; u.ramCooldown = 3.5 + Math.random() * 2.5; registerDodge(c); }
      }
    } else {
      c.position.x = THREE.MathUtils.damp(c.position.x, laneX, 2.6, dt);
    }
    // Rubber band toward the slot (fast catch-up from far, gentle near)
    const targetZ = playerZ - gap;
    // Way off-screen behind (e.g. after a ramp teleport)? Re-enter just outside the view.
    if (!u.retreat && targetZ - c.position.z > 70) c.position.z = playerZ - 48;
    const err = targetZ - c.position.z;
    const sp = speed + THREE.MathUtils.clamp(err * 1.4, -10, 14);
    u.speed = THREE.MathUtils.damp(u.speed, Math.max(0, sp), 3, dt);
    c.position.z += u.speed * dt;
    // Never overlap the player from behind outside an actual ram
    if (!u.ram && Math.abs(c.position.x - player.position.x) < 1.6) c.position.z = Math.min(c.position.z, playerZ - 3.2);
    c.rotation.y = THREE.MathUtils.clamp((laneX - c.position.x) * 0.08, -0.25, 0.25);
    if (u.retreat && c.position.z < playerZ - 55) removeChaser(i);
  }
}

/** Dodged a ram: small reward + heat relief. */
function registerDodge(cop) {
  if (!running || !alive) return;
  heat = Math.max(0, heat - 6);
  playSfx("whoosh", { pan: cop.position.x > player.position.x ? -0.6 : 0.6 });
  showHudToast("DODGED!", "milestone");
  award("dodge");
}

// ---------------- roadblocks ----------------
function spawnRoadblock() {
  const z = playerZ + 150;
  const seg = getSegmentAt(z);
  if (!seg || seg.userData.intersection || seg.userData.transitionPhase || seg.userData.turnOffer || seg.userData.gasStation || transitioning) return false;
  const layout = layoutForSegment(seg);
  const usable = usableLanesForSegment(seg);
  if (usable.length < 2) return false;
  const gapLane = usable[(Math.random() * usable.length) | 0];
  const cars = [];
  for (const li of usable) {
    if (li === gapLane) continue;
    const x = layout.xs[li];
    const cop = rentPolice(scene);
    ensureLightbar(cop);
    cop.position.set(x, 0, z);
    cop.rotation.y = (li % 2 ? 1 : -1) * 1.1;
    cop.userData.kind = "roadblockCar";
    cop.userData.hitHalfX = 1.5;
    cop.userData.hitHalfZ = 1.3;
    cop.userData.roadblock = true;
    activeObstacles.push(cop);
    cars.push(cop);
    const bar = barricadePool.rent();
    bar.position.set(x, 0, z - 3.2);
    bar.rotation.y = 0;
    activeObstacles.push(bar);
  }
  // Clear civilian traffic out of the gap so the escape route is honest
  for (let i = activeTraffic.length - 1; i >= 0; i--) {
    const t = activeTraffic[i];
    if (t.userData.police) continue;
    if (t.position.z > z - 40 && t.position.z < z + 12) {
      activeTraffic.splice(i, 1);
      returnTrafficCar(t);
    }
  }
  roadblock = { z, gapLane, gapX: layout.xs[gapLane], cars, warned: false, cleared: false };
  return true;
}

function updateRoadblocks() {
  const waveEvery = THREE.MathUtils.lerp(620, 340, difficulty01(distance));
  if (!roadblock && distance > nextWaveAt && heat > 40 && !gasVisit) {
    if (spawnRoadblock()) {
      nextWaveAt = distance + waveEvery;
      playSfx("roadblockWarn");
      showHudToast("ROADBLOCK AHEAD", "info");
    } else nextWaveAt = distance + 40;
  } else if (!roadblock && distance > nextWaveAt + 400) {
    nextWaveAt = distance + waveEvery * 0.5;
  }
  if (roadblock && !roadblock.cleared && playerZ > roadblock.z + 2) {
    roadblock.cleared = true;
    runExtras.roadblocksCleared++;
    addNos(0.5);
    heat = Math.max(0, heat - 15);
    runCoins += 10;
    save.coins += 10;
    writeSave(save);
    playSfx("powerup");
    musicStinger("milestone");
    showHudToast("ROADBLOCK BUSTED  +$10", "milestone");
  }
  if (roadblock && playerZ > roadblock.z + 30) roadblock = null;
}

// ---------------- helicopter ----------------
function makeHelicopter() {
  const g = new THREE.Group();
  g.name = "helicopter";
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.9, 2.2, 6, 12), pbr(0x1c2230, { roughness: 0.35, metalness: 0.6 }));
  body.rotation.x = Math.PI / 2;
  const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.25, 3.4, 8), pbr(0x1c2230, { roughness: 0.4, metalness: 0.6 }));
  boom.rotation.x = Math.PI / 2;
  boom.position.set(0, 0.25, -2.6);
  const rotor = new THREE.Mesh(new THREE.CircleGeometry(3.4, 24), new THREE.MeshBasicMaterial({ color: 0x111111, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false }));
  rotor.rotation.x = -Math.PI / 2;
  rotor.position.y = 1.15;
  const blade = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.04, 0.22), pbr(0x0a0a0a));
  blade.position.y = 1.18;
  blade.name = "blade";
  const nav = new THREE.Sprite(strobeRed);
  nav.position.set(0, -0.6, 1.2);
  nav.scale.set(1.4, 1.4, 1);
  const beamGeo = new THREE.ConeGeometry(1.7, 16, 20, 1, true);
  beamGeo.translate(0, -8, 0);
  const beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ map: getTextures().beam, color: 0xdfe8ff, transparent: true, opacity: 0.045, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.FrontSide, fog: false }));
  beam.name = "beam";
  const spotGeo = new THREE.PlaneGeometry(6, 6);
  spotGeo.rotateX(-Math.PI / 2);
  const spot = new THREE.Mesh(spotGeo, new THREE.MeshBasicMaterial({ map: getTextures().pool, color: 0xe8f0ff, transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  spot.name = "spot";
  spot.renderOrder = 2;
  g.add(body, boom, rotor, blade, nav, beam);
  g.userData.spot = spot;
  scene.add(spot);
  return g;
}

function updateHelicopter(dt, nowSec) {
  heatHighTime = heat >= 80 && running ? heatHighTime + dt : Math.max(0, heatHighTime - dt * 0.5);
  const want = running && alive && (heatHighTime > 4 || (heli && heat > 50));
  if (want && !heli) {
    heli = makeHelicopter();
    heli.position.set(player.position.x + 10, 24, playerZ + 40);
    scene.add(heli);
    heliTimer = 0;
    playSfx("helicopter");
    showHudToast("AIR SUPPORT INBOUND", "info");
  }
  if (!heli) { inSearchlight = false; return; }
  heliTimer += dt;
  const leaving = !want;
  const tx = leaving ? player.position.x + 40 : player.position.x + Math.sin(nowSec * 0.4) * 4;
  const tz = leaving ? playerZ + 60 : playerZ + 9;
  heli.position.x = THREE.MathUtils.damp(heli.position.x, tx, leaving ? 0.8 : 1.2, dt);
  heli.position.z = THREE.MathUtils.damp(heli.position.z, tz, leaving ? 0.6 : 1.4, dt);
  heli.position.y = THREE.MathUtils.damp(heli.position.y, leaving ? 30 : 15 + Math.sin(nowSec * 0.8) * 0.6, 1, dt);
  heli.rotation.z = THREE.MathUtils.clamp((tx - heli.position.x) * -0.03, -0.25, 0.25);
  heli.rotation.x = 0.12;
  const blade = heli.getObjectByName("blade");
  if (blade) blade.rotation.y += dt * 40;
  // Searchlight lags behind the player — juking left/right shakes it off
  const spot = heli.userData.spot;
  const lagX = player.position.x + Math.sin(nowSec * 1.3) * 1.2;
  spot.position.x = THREE.MathUtils.damp(spot.position.x || lagX, lagX, 1.6, dt);
  spot.position.z = THREE.MathUtils.damp(spot.position.z || playerZ, playerZ + 1, 3.5, dt);
  spot.position.y = 0.05;
  const beam = heli.getObjectByName("beam");
  if (beam) {
    const d = new THREE.Vector3(spot.position.x - heli.position.x, -heli.position.y, spot.position.z - heli.position.z);
    beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), d.clone().normalize());
    beam.scale.set(1, d.length() / 16, 1);
    beam.quaternion.premultiply(heli.quaternion.clone().invert());
  }
  inSearchlight = !leaving && Math.abs(spot.position.x - player.position.x) < 2.2 && Math.abs(spot.position.z - playerZ) < 2.6;
  if (leaving && heli.position.z > playerZ + 55) {
    stopSfx("helicopter");
    scene.remove(heli);
    scene.remove(spot);
    heli = null;
  }
}

function clearChase() {
  while (activeChasers.length) removeChaser(activeChasers.length - 1);
  roadblock = null;
  nextWaveAt = 520;
  if (heli) {
    scene.remove(heli);
    scene.remove(heli.userData.spot);
    heli = null;
    stopSfx("helicopter");
  }
  heatHighTime = 0;
  inSearchlight = false;
  combo.count = 0; combo.timer = 0; combo.best = 0; combo.mult = 1;
  Object.assign(runExtras, { nearMisses: 0, topSpeed: 0, roadblocksCleared: 0, rams: 0, maxCombo: 0 });
}

// ---------------- combo ----------------
function addComboHit() {
  combo.count = combo.timer > 0 ? combo.count + 1 : 1;
  combo.timer = COMBO_WINDOW;
  combo.mult = Math.min(4, 1 + Math.floor(combo.count / 2) * 0.5);
  combo.best = Math.max(combo.best, combo.count);
  runExtras.maxCombo = Math.max(runExtras.maxCombo, combo.count);
  runExtras.nearMisses++;
  heat = Math.max(0, heat - 3);
  if (combo.count >= 2) playSfx("combo", { level: combo.count });
}

function updateCombo(dt) {
  if (combo.timer <= 0) return;
  combo.timer -= dt;
  if (combo.timer <= 0) {
    if (combo.count >= 3) {
      const bonus = Math.floor(Math.pow(combo.count, 1.3));
      runCoins += bonus;
      save.coins += bonus;
      writeSave(save);
      showHudToast(`${combo.count}× COMBO  +$${bonus}`, "milestone");
      playSfx("coin");
    }
    combo.count = 0;
    combo.mult = 1;
  }
}

/** Minimum heat for this far into a run — ramps 0 → 62 so chasers show up mid-run. */
function heatFloor() {
  const d = difficulty01(distance);
  return d < 0.08 ? 0 : 12 + 50 * d;
}

/** Per-frame chase update (driving only). */
function updateChaseDirector(dt, nowSec) {
  updateStrobes(nowSec);
  if (!(running && alive)) return;
  updateChasers(dt);
  updateRoadblocks();
  updateHelicopter(dt, nowSec);
  updateCombo(dt);
  runExtras.topSpeed = Math.max(runExtras.topSpeed, Math.round(speed * 4));
}

/** Toast shim — routed to the HUD module once it is wired. */
function showHudToast(text, kind = "info") {
  ui.showToast(text, { kind: kind === "milestone" ? "milestone" : kind === "achievement" ? "achievement" : "info" });
}

// ---------- Achievements ----------
let heliExposure = 0;
let weatherDistStart = 0;
function award(id) {
  const def = unlockAchievement(id);
  if (!def) return;
  const { done, total } = achievementCount();
  ui.showToast(def.title, { kind: "achievement", sub: `${def.desc} · ${done}/${total}` });
  playSfx("achievement");
}
function checkAchievements(dt) {
  if (!(running && alive)) return;
  if (distance >= 1000) award("d1000");
  if (distance >= 3000) award("d3000");
  if (combo.count >= 5) award("combo5");
  if (combo.count >= 10) award("combo10");
  if (runExtras.roadblocksCleared >= 1) award("roadblock");
  if (runExtras.roadblocksCleared >= 3) award("roadblock3");
  if (activeBiome === "highway") award("onramp");
  heliExposure = heli ? heliExposure + dt : 0;
  if (heliExposure >= 20) award("heli");
  const w = runConditions?.weather;
  if (distance - weatherDistStart >= 500) {
    if (w === "storm") award("storm");
    if (w === "snow") award("snow");
  }
}

// ---------- Per-frame presentation (gfx / audio / vehicle feel) ----------
const frameFx = { speed01: 0, boost: false, heat01: 0, flash: 0 };
let prevSpeedForAccel = 0;
let smoothAccel = 0;
let skidAmt = 0;
let skidStampT = 0;
let engineOn = false;
let musicOn = false;
let fpsAccum = 0;
let fpsFrames = 0;
const _focus = new THREE.Vector3();
const _tmpW = new THREE.Vector3();

function topSpeedNow() {
  return BASE_MAX_SPEED * topSpeedFactor(save);
}

/** Extra FOV at highway speed — sells the faster state without lowering the camera. */
function highwayFovKick() {
  if (getSettings().reduceMotion) return 0;
  if (activeBiome !== "highway") return 0;
  return 3 + 4 * Math.min(1, speed / Math.max(1, topSpeedNow() * HIGHWAY_SPEED_MUL));
}

function startDrivingAudio() {
  if (!engineOn) { startEngine(); engineOn = true; }
  if (!musicOn) { startMusic(1.2); musicOn = true; }
}
function stopDrivingAudio({ stinger = null } = {}) {
  if (engineOn) { stopEngine(0.4); engineOn = false; }
  if (musicOn) { stopMusic(stinger ? 0.6 : 1.2); musicOn = false; }
  if (stinger) musicStinger(stinger);
  setSkid(0);
}

function updateFrameFx(dt) {
  const s = getSettings();
  const driving = !!(running && alive && !gasVisit);
  const top = Math.max(1, topSpeedNow());
  frameFx.speed01 = driving ? Math.min(1.3, speed / top) : 0;
  frameFx.boost = driving && boostTimer > 0;
  frameFx.heat01 = driving ? heat / 100 : 0;

  // Atmosphere / particles follow the player (menu: the parked car)
  _focus.set(player.position.x, 0, player.position.z);
  atmo.update(dt, { focus: _focus, biome: activeBiome });
  particles.update(dt, { speed: driving ? speed : 0, focus: _focus });
  crowd.update(dt, { playerZ: player.position.z, playerX: player.position.x, speed: driving ? speed : 0 });

  // Player headlight spot rides the car
  if (playerSpot && playerSpot.visible) {
    _tmpW.set(0, 1.0, 1.7);
    player.localToWorld(_tmpW);
    playerSpot.position.copy(_tmpW);
    _tmpW.set(0, 0, 16);
    player.localToWorld(_tmpW);
    playerSpot.target.position.copy(_tmpW);
  }

  // Vehicle rigs: wheels, steer, suspension
  const accel = dt > 0 ? (speed - prevSpeedForAccel) / dt : 0;
  prevSpeedForAccel = speed;
  smoothAccel += (accel - smoothAccel) * Math.min(1, dt * 8);
  const steer = driving ? THREE.MathUtils.clamp(laneVel * 0.12, -1, 1) : 0;
  animateVehicle(player, {
    dt,
    speed: driving || intro ? speed : 0,
    steer,
    accel: braking ? -18 : smoothAccel,
    lateral: driving ? -laneVel * (0.6 + speed / top) : 0,
    rough: activeBiome === "rural" ? 0.008 : 0.004,
  });
  for (const x of activeCross) animateVehicle(x, { dt, speed: Math.abs(x.userData.vx || 0), steer: 0, accel: 0, lateral: 0 });
  for (const c of activeChasers) animateVehicle(c, { dt, speed: c.userData.speed || 0, steer: 0, accel: 0, lateral: 0 });
  for (const t of activeTraffic) {
    animateVehicle(t, { dt, speed: t.userData.speed || 0, steer: t.userData.mergeActive ? 0.25 * Math.sign((t.userData.mergeX ?? t.position.x) - t.position.x) : 0, accel: 0, lateral: 0 });
  }

  // Drift: hard lane changes at speed lay rubber + smoke, screech scales with slip
  const slip = driving ? Math.abs(laneVel) * (speed / top) : 0;
  const targetSkid = slip > 5.5 ? Math.min(1, (slip - 5.5) / 6) : 0;
  skidAmt += (targetSkid - skidAmt) * Math.min(1, dt * 10);
  setSkid(skidAmt > 0.05 ? skidAmt : 0);
  if (skidAmt > 0.12) {
    skidStampT -= dt;
    if (skidStampT <= 0) {
      skidStampT = 0.035;
      const yaw = player.rotation.y;
      for (const sx of [-0.78, 0.78]) {
        _tmpW.set(sx, 0, -1.15);
        player.localToWorld(_tmpW);
        particles.skid(_tmpW.x, _tmpW.z, yaw);
      }
      if (Math.random() < skidAmt * 0.8) {
        _tmpW.set((Math.random() - 0.5) * 1.4, 0.25, -1.4);
        player.localToWorld(_tmpW);
        particles.puff(_tmpW.x, _tmpW.y, _tmpW.z, { size: 1.2 + skidAmt, life: 0.9, alpha: 0.32 + skidAmt * 0.2, vz: -speed * 0.25, vy: 0.5, color: atmo.lightsOn > 0.5 ? 0x9a9aa4 : 0xdedee4 });
      }
    }
  }

  updateDamageFx(dt);
  // Idle exhaust pop is a title-screen flourish only
  if (exhaustFlicker && (running || intro)) exhaustFlicker.visible = false;

  // Engine + music + siren spatial
  if (driving) {
    startDrivingAudio();
    setEngineState({ speed01: Math.min(1, speed / (top * 1.25)), throttle01: braking ? 0 : (speed < top * 0.98 ? 1 : 0.55), boost: boostTimer > 0, braking });
    const pursuitHeat = pursuit ? 1 : heat / 100;
    setMusicIntensity(Math.min(1, 0.22 + pursuitHeat * 0.78 + (activeBiome === "highway" ? 0.1 : 0)));
  } else if (gasVisit) {
    setEngineState({ speed01: 0, throttle01: 0, boost: false, braking: true });
    setMusicIntensity(Math.min(1, 0.3 + heat / 100 * 0.7));
  }
  if (driving) {
    const closing = Math.max(0, Math.min(1, heat / 100));
    setSirenSpatial({ pan: THREE.MathUtils.clamp(-laneX / 8, -0.6, 0.6), dist01: 1 - closing, closingSpeed01: closing });
  }
  audioTick(dt);

  ui.showFps(dt * 1000);
  void s; void fpsAccum; void fpsFrames;
}

// ---------- NOS (player-fired nitro, charged by skilful driving) ----------
let nosCharge = 0.35;
function addNos(amount) {
  const before = nosCharge;
  nosCharge = Math.min(1, nosCharge + amount);
  if (before < 1 && nosCharge >= 1) { playSfx("powerup"); showHudToast("NOS READY", "info"); ui.haptic?.([10, 30, 10]); }
}
function activateNos() {
  if (!(running && alive) || gasVisit || nosCharge < 1) return false;
  nosCharge = 0;
  award("nos");
  applySpeedBoost(1.38, 2.4);
  heat = Math.max(heatFloor(), heat - 10);
  playSfx("boost");
  musicStinger("boost");
  gfx.flash(0.18, 0x9fe8ff);
  return true;
}
document.getElementById("hud-boost-gauge")?.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  e.stopPropagation();
  activateNos();
});

// ---------- Pause ----------
let paused = false;
function pauseGame() {
  if (paused || !(running && alive) && !gasVisit) return;
  paused = true;
  getAudioCtxSafe()?.suspend?.();
  ui.showPause({ subtitle: runConditions?.label || "" });
}
function resumeGame() {
  if (!paused) return;
  paused = false;
  getAudioCtxSafe()?.resume?.();
  ui.hidePause();
  last = performance.now();
}
function getAudioCtxSafe() {
  try { return getAudioContext(); } catch (_) { return null; }
}

// ---------- Gamepad ----------
const padPrev = {};
function pollGamepad() {
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  for (const gp of pads) {
    if (!gp) continue;
    const ax = gp.axes[0] || 0;
    const btn = (i) => !!gp.buttons[i]?.pressed;
    const state = {
      left: btn(14) || btn(4) || ax < -0.6,
      right: btn(15) || btn(5) || ax > 0.6,
      brake: btn(1) || btn(6) || btn(13),
      boost: btn(0) || btn(7) || btn(12),
      pause: btn(9),
    };
    const edge = (k) => state[k] && !padPrev[k];
    if (edge("pause")) { if (paused) resumeGame(); else pauseGame(); }
    if (!paused) {
      if (edge("left")) onSwipe("left");
      if (edge("right")) onSwipe("right");
      if (edge("brake")) startBrake();
      if (edge("boost")) { if (braking) resumeThrottle(); else if (!activateNos()) resumeThrottle(); }
    }
    Object.assign(padPrev, state);
    break;
  }
}

// ---------- HUD state ----------
const _hudState = {
  speed: 0, distance: 0, coins: 0, gas01: 0, heat01: 0,
  boost: { active: false, t01: 0, charge: 0 }, combo: { count: 0, mult: 1, t01: 0 },
  pursuer: { count: 0, nearestDist01: 1, helicopter: false }, threats: [], upcoming: null,
  lanes: { count: 4, current: 1, closed: [], oncoming: [] }, highwayMode: false, biome: "city", paused: false,
};
let lastHintKey = "";
function buildHudState() {
  const h = _hudState;
  const { layout, usable } = playerControlLayout();
  h.speed = gasVisit?.phase === "pumping" ? 0 : Math.round(speed * 4);
  h.distance = Math.floor(distance);
  h.coins = save.coins;
  h.gas01 = Math.max(0, Math.min(1, gas / 100));
  h.heat01 = Math.max(0, Math.min(1, heat / 100));
  h.boost.active = boostTimer > 0;
  h.boost.t01 = boostTimer > 0 ? Math.min(1, boostTimer / 2.5) : 0;
  h.boost.charge = nosCharge;
  h.combo.count = combo.count;
  h.combo.mult = combo.mult;
  h.combo.t01 = combo.timer > 0 ? combo.timer / COMBO_WINDOW : 0;
  let nearest = Infinity;
  for (const c of activeChasers) nearest = Math.min(nearest, Math.max(0, playerZ - c.position.z));
  if (pursuit) nearest = Math.min(nearest, Math.max(0, playerZ - pursuit.position.z));
  h.pursuer.count = activeChasers.length + (pursuit ? 1 : 0);
  h.pursuer.nearestDist01 = Number.isFinite(nearest) ? Math.min(1, nearest / 40) : 1;
  h.pursuer.helicopter = !!heli;
  // Threats: chasers by side, ram tells, roadblock, cross-traffic hazards, helicopter light
  const threats = [];
  for (const c of activeChasers) {
    const dz = c.position.z - playerZ;
    const dx = c.position.x - player.position.x;
    const side = Math.abs(dx) < 1.5 ? 0 : (dx > 0 ? -1 : 1); // world +X is screen-left
    if (c.userData.ram) threats.push({ side: side || 0, kind: "cop", urgency01: 1 });
    else if (dz > -14) threats.push({ side: dz > -4 ? side : 0, kind: "cop", urgency01: Math.min(1, 1 - (-dz) / 14) });
  }
  if (roadblock && !roadblock.cleared) {
    const d = roadblock.z - playerZ;
    if (d > 0 && d < 140) threats.push({ side: 0, kind: "roadblock", urgency01: Math.min(1, 1 - d / 140) });
  }
  for (const c of activeCross) {
    if (!c.userData.hazard) continue;
    const d = c.position.z - playerZ;
    if (d > -2 && d < 30) threats.push({ side: c.userData.vx > 0 ? 1 : -1, kind: "cross", urgency01: Math.min(1, 1 - d / 30) });
  }
  if (inSearchlight) threats.push({ side: 0, kind: "helicopter", urgency01: 0.6 });
  h.threats = threats;
  // Upcoming: fork/exit, roadblock, gas, light
  let up = null;
  if (turnActive) {
    up = forkCard(turnActive.left, turnActive.right, 0);
  } else {
    for (const seg of activeSegments) {
      const d = seg.position.z - playerZ;
      if (d < 0 || d > 90) continue;
      if (seg.userData.turnOffer && !seg.userData.turnResolved) { up = forkCard(seg.userData.turnLeftBiome, seg.userData.turnRightBiome, d); break; }
    }
  }
  if (!up && roadblock && !roadblock.cleared) {
    const d = roadblock.z - playerZ;
    if (d > 0) {
      const gx = roadblock.gapX;
      const dir = Math.abs(gx - laneTargetX) < 1 ? null : (gx > laneTargetX ? "left" : "right");
      up = { kind: "roadblock", label: dir ? "GAP " + (dir === "left" ? "◀" : "▶") : "GAP AHEAD — HOLD", distM: Math.round(d), options: dir ? [{ dir, label: "GAP", input: dir }] : [] };
    }
  }
  if (!up && transitioning && transitionTo) {
    up = { kind: transitionTo === "highway" ? "onramp" : "offramp", label: biomeLabel(transitionTo), distM: 0 };
  }
  h.upcoming = up;
  h.lanes.count = layout.count;
  h.lanes.current = Math.max(0, commandedLaneIndex(layout));
  h.lanes.closed = [...Array(layout.count).keys()].filter((i) => !usable.includes(i));
  h.lanes.oncoming = [...Array(layout.count).keys()].filter((i) => layout.dirs[i] === -1);
  h.highwayMode = activeBiome === "highway";
  h.biome = activeBiome;
  h.paused = paused;
  // Contextual control hint near forks
  const hintKey = up && up.kind === "fork" && up.distM < 40 ? "fork" : "";
  if (hintKey !== lastHintKey) {
    lastHintKey = hintKey;
    if (hintKey) ui.showControlHint("left", "STEER INTO A RAMP TO TAKE IT");
    else ui.hideControlHint();
  }
  return h;
}
function forkCard(left, right, d) {
  return {
    kind: "fork",
    label: left === "highway" || right === "highway" ? "HIGHWAY ON-RAMP" : activeBiome === "highway" ? "EXIT" : "JUNCTION",
    distM: Math.round(d),
    options: [
      { dir: "left", label: biomeLabel(left), input: "left" },
      { dir: "right", label: biomeLabel(right), input: "right" },
    ],
  };
}

function tick(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  pollGamepad();
  if (paused) {
    gfx.render(scene, camera, 0, frameFx);
    requestAnimationFrame(tick);
    return;
  }

  if (gasHintTimer > 0) {
    gasHintTimer -= dt;
    if (gasHintTimer <= 0) hideGasHint();
  }

  const atPump = !!(gasVisit && alive);
  const driving = !!(running && alive && !gasVisit);

  if (atPump) {
    updateGasVisit(dt);
    setBrakeLights(player, false);
  } else if (driving) {
    // Continuous accel toward per-car limiter; sticky brake decelerates to floor.
    const limiter = BASE_MAX_SPEED * topSpeedFactor(save) * (boostTimer > 0 ? boostMul : 1) * (activeBiome === "highway" ? HIGHWAY_SPEED_MUL : 1);
    const brakeFloor = limiter * BRAKE_SPEED_MUL;
    const accelRate = BASE_ACCEL * accelFactor(save);
    const brakeRate = BASE_BRAKE * brakesFactor(save);
    if (braking) {
      speed = Math.max(brakeFloor, speed - brakeRate * dt);
    } else if (gas <= 0) {
      gas = 0;
      const coast = limiter * GAS_EMPTY_SPEED_MUL;
      if (speed > coast) speed = Math.max(coast, speed - brakeRate * 0.35 * dt);
      else speed = Math.min(coast, speed + accelRate * 0.25 * dt);
    } else {
      speed = Math.min(limiter, speed + accelRate * dt);
    }
    playerZ += speed * dt;
    distance = playerZ;

    // Drain gas while moving; boost burns more, brake burns less
    if (speed > 0.5 && gas > 0) {
      let drain = GAS_DRAIN_PER_SEC * (speed / BASE_MAX_SPEED) * dt;
      if (boostTimer > 0) drain *= GAS_DRAIN_BOOST_MUL;
      if (braking) drain *= GAS_DRAIN_BRAKE_MUL;
      gas = Math.max(0, gas - drain);
    }
    updateGasUI();

    if (speed < HEAT_SLOW_THRESHOLD || braking || gas <= 0) {
      slowTimer += dt;
      if (slowTimer > heatGraceFor(distance)) {
        heat = Math.min(100, heat + HEAT_RISE * heatPressureMul(distance) * dt);
      }
    } else {
      slowTimer = 0;
      // Fast driving shakes the heat; the helicopter searchlight pins it
      heat = Math.max(0, heat - HEAT_DECAY * (inSearchlight ? 0.25 : 1) * (activeBiome === "highway" ? 1.25 : 1) * dt);
    }
    // Escalating baseline pressure: the city never fully forgets you (difficulty curve)
    heat = Math.max(heat, heatFloor());
    if (heat >= 100 && !bustPending) spawnPursuit();
    updateHeatUI();
    if (heat >= 85 && Math.random() < 0.22) triggerShake(0.04, 0.06);

    const { seg: playerSeg, layout, usable } = playerControlLayout();
    updateTransitionAtmosphere();
    adoptBiomeFromSegment(playerSeg);
    // Rebind lane index to physical X after layoutBiome flips — never retarget laneTargetX.
    syncPlayerLaneIndexIfAligned();
    // Player never auto-merges. Spring only toward swipe/reset/gas targets so a biome
    // enter tile cannot yank them across the road (e.g. city lane 1 → rural oncoming).
    // Closed / orphaned Xs keep their target so pylons can wreck them.
    const targetX = laneTargetX;
    const smooth = THREE.MathUtils.lerp(0.22, 0.11, Math.min(1, (handlingFactor(save) - 1) / 0.5));
    const omega = 2 / Math.max(0.05, smooth);
    const x = omega * dt;
    const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const change = laneX - targetX;
    const temp = (laneVel + omega * change) * dt;
    laneVel = (laneVel - omega * temp) * exp;
    laneX = targetX + (change + temp) * exp;

    // Subtle steer yaw with lateral motion, then settle straight — amplified for juice
    const laneYawTarget = THREE.MathUtils.clamp(laneVel * 0.035, -TURN_YAW * 0.55, TURN_YAW * 0.55);
    turnYaw += turnYawVel * dt;
    turnYaw = THREE.MathUtils.damp(turnYaw, laneYawTarget, 9, dt);
    turnYawVel = THREE.MathUtils.damp(turnYawVel, 0, 8, dt);

    // Weightier bank into lane changes
    const laneRoll = THREE.MathUtils.clamp(-laneVel * 0.038, -0.16, 0.16);

    player.position.set(laneX, 0, playerZ);
    player.rotation.set(laneRoll * 0.35, turnYaw, laneRoll);
    setBrakeLights(player, braking);

    if (hudLaneWarn) {
      // Use the commanded spring target, not physical mid-slide X.
      // The old !onCenter check treated every lane change as "closed" and
      // flashed WRONG WAY even when switching between same-direction lanes.
      const cmd = commandedLaneIndex(layout);
      const targetingLane =
        cmd >= 0 && cmd < layout.count && Math.abs(laneTargetX - layout.xs[cmd]) < 0.75;
      const oncoming = targetingLane && layout.dirs[cmd] === -1;
      const closed = !targetingLane || !usable.includes(cmd);
      const warn = oncoming || closed;
      if (hudLaneWarn.classList.contains("hidden") && warn) {
        hudLaneWarn.classList.remove("hidden");
        // retrigger pop animation
        hudLaneWarn.classList.remove("cue-replay");
        void hudLaneWarn.offsetWidth;
      } else {
        hudLaneWarn.classList.toggle("hidden", !warn);
      }
    }

    const boostActive = boostTimer > 0;
    if (boostActive && !prevBoostActive) {
      triggerFlash("boost");
      triggerShake(0.2, 0.18);
    }
    prevBoostActive = boostActive;
    if (boostTimer > 0) {
      boostTimer -= dt;
      if (boostTimer <= 0) { boostTimer = 0; boostMul = 1; }
    }
    setSpeedlines(boostActive && !gasVisit);

    // Portrait chase cam + brake dive / boost FOV
    const camPos = gameplayCamPos(laneX, playerZ);
    if (braking) camPos.y -= 0.55;
    if (boostActive) camPos.z += 0.6;
    camera.position.copy(camPos);
    const look = gameplayCamLook(laneX, playerZ);
    if (braking) look.y -= 0.35;
    setCameraLook(look.x, look.y, look.z);
    // Bank the camera into lane changes (subtle; off with reduce-motion)
    if (!getSettings().reduceMotion) {
      camRoll = THREE.MathUtils.damp(camRoll, THREE.MathUtils.clamp(laneVel * 0.0065, -0.055, 0.055), 6, dt);
      camera.rotateZ(camRoll);
    }
    camFovTarget = baseFov + (boostActive ? 5 : 0) - (braking ? 3.5 : 0) + highwayFovKick();
    worldGround.position.z = playerZ + 80;
  }

  // World keeps simulating while driving OR stopped at a pump (NPCs still move)
  if (alive && (running || gasVisit)) {
    while (nextSpawnZ < playerZ + 8 * SEG_LEN) spawnSegment();

    for (let i = activeSegments.length - 1; i >= 0; i--) {
      const seg = activeSegments[i];
      if (seg.position.z + SEG_LEN < playerZ - 2 * SEG_LEN) {
        activeSegments.splice(i, 1);
        recycleSegment(seg);
        continue;
      }

      if (!gasVisit && seg.userData.turnOffer && !seg.userData.turnResolved) {
        const dz = seg.position.z - playerZ;
        if (dz < 12 && dz > -2) {
          if (!turnActive || turnActive.seg !== seg) {
            turnActive = {
              seg,
              left: seg.userData.turnLeftBiome,
              right: seg.userData.turnRightBiome,
              timer: TURN_WINDOW,
            };
            if (hudTurn) {
              hudTurn.textContent = `← ${biomeLabel(turnActive.left)}  ·  ${biomeLabel(turnActive.right)} →`;
              hudTurn.classList.remove("hidden");
            }
          }
        }
        if (turnActive && turnActive.seg === seg) {
          turnActive.timer -= dt;
          if (turnActive.timer <= 0 || dz < -2) {
            seg.userData.turnResolved = true;
            turnActive = null;
            if (hudTurn) hudTurn.classList.add("hidden");
          }
        }
      }

      if (seg.userData.gasStation && !seg.userData.gasResolved && !gasVisit) {
        pulseGasSignFlicker(seg, now / 1000);
        const aheadDz = seg.position.z - playerZ;
        // Passed the station without stopping — dismiss prompt and lock it out
        if (aheadDz < -2) {
          seg.userData.gasResolved = true;
          if (nearbyStation === seg) {
            nearbyStation = null;
            hideStationFloat();
          }
        }
      }

      if (seg.userData.intersection && seg.userData.lightGroup) {
        seg.userData.lightTimer -= dt;
        if (seg.userData.lightTimer <= 0) {
          const order = ["green", "yellow", "red"];
          const idx = order.indexOf(seg.userData.lightState);
          seg.userData.lightState = order[(idx + 1) % 3];
          seg.userData.lightTimer = lightDuration(seg.userData.lightState);
          updateLightVisual(seg);
        }
        pulseLightGlow(seg, now / 1000);
        if (!gasVisit) {
          const dz = Math.abs(playerZ - seg.position.z);
          const aheadDz = seg.position.z - playerZ;
          if (aheadDz > 0 && aheadDz < LIGHT_HUD_AHEAD && !seg.userData.resolved) {
            const state = seg.userData.lightState;
            // Avoid ● — Press Start 2P has no bullet glyph (rendered as ".")
            hudLight.textContent = state === "red" ? "RED" : state === "yellow" ? "YELLOW" : "GREEN";
            hudLight.style.color = state === "red" ? "#ff004d" : state === "yellow" ? "#ffec27" : "#00e436";
            hudLight.classList.remove("hidden");
          }
          if (!seg.userData.resolved && dz < 4) {
            seg.userData.resolved = true;
            const state = seg.userData.lightState;
            const goingFast = speed > 12 && !braking;
            if (state === "red") {
              if (goingFast) {
                applySpeedBoost(1.35, 2.5);
                heat = Math.min(100, heat + 22 * heatPressureMul(distance));
                spawnCrossVehicle(seg, { hazard: true, fromLeft: Math.random() < 0.5 });
                hudLight.textContent = "RED! BOOST";
                hudLight.style.color = "#ff004d";
                noteMissionStat("boosts", 1);
                playSfx("boost");
              } else {
                hudLight.textContent = "RED SLOW";
                hudLight.style.color = "#ffa300";
              }
              hudLight.classList.remove("hidden");
            } else if (state === "yellow" && goingFast) {
              heat = Math.min(100, heat + 8 * heatPressureMul(distance));
              hudLight.textContent = "YELLOW!";
              hudLight.style.color = "#ffec27";
              hudLight.classList.remove("hidden");
            } else {
              hudLight.textContent = "GREEN OK";
              hudLight.style.color = "#00e436";
              hudLight.classList.remove("hidden");
            }
            setTimeout(() => hudLight.classList.add("hidden"), 1200);
          }
        }
      }
    }

    crossSpawnTimer -= dt;
    if (crossSpawnTimer <= 0) {
      // Cross traffic densifies with distance so early red lights are calmer
      crossSpawnTimer = CROSS_SPAWN_INTERVAL * (1.35 - 0.35 * difficulty01(distance));
      const redSeg = findNearbyRedIntersection();
      if (redSeg && activeCross.length < CROSS_MAX) {
        spawnCrossVehicle(redSeg, { hazard: false });
      }
    }

    trafficTimer -= dt;
    if (trafficTimer <= 0) {
      const hwy = activeBiome === "highway";
      trafficTimer = trafficSpawnInterval(distance) * (hwy ? 0.72 : 1);
      if (hwy && Math.random() < 0.18) spawnRampMerger();
      else spawnTrafficCar();
    }

    for (let i = activeTraffic.length - 1; i >= 0; i--) {
      const t = activeTraffic[i];
      if (t.userData.gasThreat) {
        // Threat cop is driven by updateGasVisit; just cull if orphaned
        if (!gasVisit) {
          activeTraffic.splice(i, 1);
          returnTrafficCar(t);
        }
        continue;
      }
      if (t.userData.curbParked) {
        // Stay put on the curb until behind the chase cam
        if (t.position.z < playerZ - 25) {
          activeTraffic.splice(i, 1);
          returnTrafficCar(t);
        }
        continue;
      }
      if (t.userData.openingChase) {
        // Visual trailing cop only — does not drive siren audio.
        // Hold a steady far gap so braking / speed never yank volume.
        if (pursuit) {
          activeTraffic.splice(i, 1);
          returnTrafficCar(t);
          continue;
        }
        if (gasVisit) {
          t.position.z = Math.min(t.position.z, playerZ - 14);
          continue;
        }
        const zOff = 34;
        const targetZ = playerZ - zOff;
        t.position.z = THREE.MathUtils.damp(t.position.z, targetZ, 2.2, dt);
        const lx = currentLayout().xs[Math.min(lane, currentLayout().count - 1)];
        t.position.x = THREE.MathUtils.damp(t.position.x, lx, 2.2, dt);
        t.userData.lane = Math.min(lane, currentLayout().count - 1);
        continue;
      }
      if (t.userData.pursuit) {
        if (gasVisit) {
          // Hold pursuit behind the lot while pumping
          t.position.z = Math.min(t.position.z, playerZ - 10);
          continue;
        }
        t.userData.speed = speed + 2.5;
        const lx = currentLayout().xs[Math.min(lane, currentLayout().count - 1)];
        t.position.x = THREE.MathUtils.damp(t.position.x, lx, 4, dt);
        t.position.z += t.userData.speed * dt;
        if (t.position.z >= playerZ - 2.5) { bust(); break; }
        continue;
      }
      const dir = t.userData.dir || 1;
      let lightControlled = false;
      if (dir === 1) {
        const cruise = t.userData.cruiseSpeed || t.userData.speed || 8;
        const ix = findAheadIntersection(t.position.z - 1, 28);
        if (ix && (ix.userData.lightState === "red" || ix.userData.lightState === "yellow")) {
          const stopZ = ix.position.z - NPC_STOP_OFFSET;
          const distToStop = stopZ - t.position.z;
          if (distToStop > -1.5 && distToStop < 22) {
            const target = distToStop < 1.2 ? 0 : Math.min(cruise, Math.max(0, distToStop * 1.8));
            t.userData.speed = THREE.MathUtils.damp(t.userData.speed, target, 6, dt);
            t.userData.stopped = t.userData.speed < 0.4;
            lightControlled = true;
          }
        } else if (t.userData.stopped || t.userData.speed < cruise * 0.95) {
          t.userData.speed = THREE.MathUtils.damp(t.userData.speed, cruise, 3, dt);
          if (t.userData.speed > cruise * 0.85) t.userData.stopped = false;
        }
      }
      if (!lightControlled) applyHeadway(t, dt);
      updateNpcLaneMerge(t, dt);
      setBrakeLights(t, isNpcBraking(t, dt));
      t.position.z += (dir === -1 ? -t.userData.speed : t.userData.speed) * dt;
      // Keep on asphalt if road narrowed under the car
      t.position.x = clampTrafficX(t.position.x, getSegmentAt(t.position.z));
      if (t.position.z < playerZ - 25 || t.position.z > playerZ + 160) {
        activeTraffic.splice(i, 1);
        returnTrafficCar(t);
        continue;
      }
      if (!gasVisit && Math.abs(t.position.z - playerZ) < 2.2 && Math.abs(t.position.x - laneX) < 1.35) {
        // Forgiving edge: already steering away with most of the car clear → paint-trading scrape, not death
        const awayDir = Math.sign(laneX - t.position.x);
        const dodging = Math.abs(t.position.x - laneX) > 0.95 && Math.sign(laneVel) === awayDir && Math.abs(laneVel) > 2;
        if (dodging && !t.userData.scraped) {
          scrapeCar(t);
        } else if (!t.userData.scraped || Math.abs(t.position.x - laneX) < 0.95) {
          crash(t);
          break;
        }
      }
      // Near-miss weave boost (adjacent lane skim)
      if (
        !gasVisit &&
        !t.userData.nearMissed &&
        Math.abs(t.position.z - playerZ) < NEAR_MISS_Z &&
        Math.abs(t.position.x - laneX) > NEAR_MISS_LATERAL_MIN &&
        Math.abs(t.position.x - laneX) < NEAR_MISS_LATERAL_MAX
      ) {
        registerNearMiss(t);
      }
    }

    for (let i = activeCross.length - 1; i >= 0; i--) {
      const t = activeCross[i];
      // Ambient cross traffic obeys the signal: stop before the box when main
      // is green/yellow (or red is about to end). Hazard cars always barge.
      if (!t.userData.hazard) {
        const seg = t.userData.crossSeg;
        const cruise = Math.abs(t.userData.cruiseVx || t.userData.vx) || CROSS_SPEED;
        const fromLeft = t.userData.fromLeft ?? ((t.userData.cruiseVx || t.userData.vx) >= 0);
        const sign = fromLeft ? 1 : -1;
        const segLive = seg && seg.userData.intersection && activeSegments.includes(seg);
        if (!segLive) {
          // Intersection recycled — don't sit forever on a dead stop line
          if (t.userData.stopped || Math.abs(t.position.x) < CROSS_SPAWN_X) {
            activeCross.splice(i, 1);
            returnCross(t);
            continue;
          }
        } else {
          const stopX = crossStopX(seg, fromLeft);
          const distToStop = fromLeft ? stopX - t.position.x : t.position.x - stopX;
          const pastStop = distToStop < -0.35;
          if (!pastStop) {
            if (crossMayEnter(seg)) {
              const next = THREE.MathUtils.damp(Math.abs(t.userData.vx), cruise, 4, dt);
              t.userData.vx = sign * next;
              t.userData.stopped = false;
            } else {
              // Brake hard enough to settle on the stop line (no box overshoot)
              let target = 0;
              if (distToStop > 0.35) {
                const maxV = Math.sqrt(2 * 14 * distToStop);
                target = Math.min(cruise, maxV);
              }
              const next = THREE.MathUtils.damp(Math.abs(t.userData.vx), target, 10, dt);
              t.userData.vx = sign * (next < 0.2 ? 0 : next);
              t.userData.stopped = Math.abs(t.userData.vx) < 0.25;
              if (distToStop <= 0.35 || (t.userData.stopped && distToStop < 1.4)) {
                t.position.x = stopX;
                t.userData.vx = 0;
                t.userData.stopped = true;
              }
            }
          } else if (Math.abs(t.userData.vx) < cruise * 0.85) {
            // Already committed through the box — finish clearing at cruise
            t.userData.vx = sign * THREE.MathUtils.damp(Math.abs(t.userData.vx), cruise, 5, dt);
            t.userData.stopped = false;
          }
        }
      }
      setBrakeLights(t, isCrossBraking(t, dt));
      t.position.x += t.userData.vx * dt;
      if (Math.abs(t.position.x) > CROSS_SPAWN_X + 4) {
        activeCross.splice(i, 1);
        returnCross(t);
        continue;
      }
      if (!gasVisit && Math.abs(t.position.z - playerZ) < 2.5 && Math.abs(t.position.x - laneX) < 2.0) {
        crash(t);
        break;
      }
      // Near-miss: graze cross traffic (crash path above already exited on hit)
      if (
        !gasVisit &&
        !t.userData.nearMissed &&
        Math.abs(t.position.z - playerZ) < NEAR_MISS_CROSS_Z &&
        Math.abs(t.position.x - laneX) < NEAR_MISS_CROSS_X
      ) {
        registerNearMiss(t);
      }
    }

    for (let i = activeCoins.length - 1; i >= 0; i--) {
      const c = activeCoins[i];
      c.rotation.y += dt * 4;
      if (c.position.z < playerZ - 10) {
        activeCoins.splice(i, 1);
        coinPool.return(c);
        continue;
      }
      if (!gasVisit && Math.abs(c.position.z - playerZ) < 1.2 && Math.abs(c.position.x - laneX) < 1.2) {
        activeCoins.splice(i, 1);
        coinPool.return(c);
        runCoins += 1;
        save.coins += 1;
        writeSave(save);
        noteMissionStat("coins", 1);
        playSfx("coin");
        addNos(0.04);
      }
    }

    for (let i = activeObstacles.length - 1; i >= 0; i--) {
      const o = activeObstacles[i];
      if (o.position.z < playerZ - 25) {
        activeObstacles.splice(i, 1);
        returnObstacle(o);
        continue;
      }
      if (o.userData.kind === "cone" || o.userData.kind === "dust") {
        const phase = (o.userData.wobblePhase || 0) + now / 1000;
        if (o.userData.kind === "cone") {
          o.rotation.z = Math.sin(phase * 6) * 0.08;
        } else {
          o.position.y = 0.1 + Math.abs(Math.sin(phase * 4)) * 0.25;
          o.material.opacity = 0.3 + 0.25 * Math.abs(Math.sin(phase * 5));
        }
      }
      if (gasVisit) continue;
      if (o.userData.kind === "dust") continue;
      const hx = o.userData.hitHalfX || 0.5;
      const hz = o.userData.hitHalfZ || 0.5;
      if (Math.abs(o.position.z - playerZ) < hz + 1.1 && Math.abs(o.position.x - laneX) < hx + 0.7) {
        crash(o);
        break;
      }
    }

    if (!gasVisit) { updateChaseDirector(dt, now / 1000); checkAchievements(dt); }
    else updateStrobes(now / 1000);
    ui.updateHud(buildHudState());
    const distFloor = Math.floor(distance);
    if (distFloor !== lastMissionDistanceFloor) {
      lastMissionDistanceFloor = distFloor;
      noteMissionStat("distance", 0);
    }

    if (braking && boostTimer <= 0 && !gasVisit) {
      hudBoost.textContent = "BRAKE";
      hudBoost.classList.add("brake-mode");
      hudBoost.classList.remove("hidden");
    } else {
      hudBoost.textContent = "BOOST";
      hudBoost.classList.remove("brake-mode");
      hudBoost.classList.toggle("hidden", boostTimer <= 0 || !!gasVisit);
    }

    if (!gasVisit) {
      const station = findInteractableStation();
      nearbyStation = station || null;
      if (nearbyStation) updateStationFloat(nearbyStation);
      else hideStationFloat();
    } else {
      hideStationFloat();
    }
  } else if (crashSeq) {
    updateCrashSeq(dt * (0.35 + 0.65 * Math.min(1, crashSeq.t * 1.2)));
  } else if (boarding) {
    updateBoarding(dt);
    updateTireDust(dt);
    worldGround.position.z = 80;
    setBrakeLights(player, false);
  } else if (intro) {
    updateIntro(dt);
    updateTireDust(dt);
    worldGround.position.z = playerZ + 80;
    setBrakeLights(player, false);
  } else if (!running) {
    menuTime += dt;
    setBrakeLights(player, false);
    // Idle curb pose — impatient wheelman sway + exhaust
    ensureExhaustFlicker();
    ensureMenuHeadlights();
    player.position.set(MENU_PARK.x, 0, MENU_PARK.z);
    player.rotation.y = MENU_PARK.yaw + Math.sin(menuTime * 0.85) * 0.07;
    player.rotation.z = Math.sin(menuTime * 1.1) * 0.025;
    if (exhaustFlicker) {
      exhaustFlicker.visible = Math.sin(menuTime * 18) > 0.15;
      exhaustFlicker.material.color.setHex(Math.sin(menuTime * 22) > 0 ? NES.orange : NES.yellow);
      exhaustFlicker.scale.setScalar(1 + Math.abs(Math.sin(menuTime * 14)) * 0.35);
    }
    for (const h of menuHeadlights) {
      h.visible = true;
      h.material.color.setHex(Math.sin(menuTime * 9) > -0.4 ? NES.yellow : NES.white);
    }
    // Slow camera drift so the bank street feels alive
    const driftX = Math.sin(menuTime * 0.35) * 0.22;
    const driftY = Math.sin(menuTime * 0.48) * 0.08;
    const driftZ = Math.sin(menuTime * 0.22) * 0.18;
    camera.position.set(_menuCamPos.x + driftX, _menuCamPos.y + driftY, _menuCamPos.z + driftZ);
    setCameraLook(_menuCamLook.x + driftX * 0.4, _menuCamLook.y, _menuCamLook.z + driftZ * 0.15);
    if (bankSignFlash > 0) bankSignFlash = Math.max(0, bankSignFlash - dt);
    updateBankAlarm(menuTime, false);
    // Crew fidget outside the doors; loot bag twitches
    for (let i = 0; i < menuCrew.length; i++) {
      const baseYaw = -0.55 + i * 0.2;
      menuCrew[i].rotation.y = baseYaw + Math.sin(menuTime * 0.9 + i) * 0.15;
      animateCrew(menuCrew[i], menuTime + i * 1.7, "idle");
      menuCrew[i].position.y = Math.abs(Math.sin(menuTime * 2.2 + i)) * 0.03;
    }
    for (const bag of menuLoot) {
      bag.rotation.y = menuTime * 0.4;
      bag.position.y = Math.abs(Math.sin(menuTime * 3)) * 0.04;
    }
    // Idle roller on the far lane
    for (const t of activeTraffic) {
      if (!t.userData.menuIdleRoll) continue;
      t.position.z -= t.userData.speed * dt;
      if (t.position.z < -12) t.position.z = 48 + Math.random() * 10;
    }
    worldGround.position.z = 80;
    setSpeedlines(false);
  }

  // Game-over score count-up + delayed retry
  if (activePanelName === "gameover" && goRetryTimer > 0) {
    goRetryTimer -= dt;
    if (goRetryTimer <= 0 && btnRetry) btnRetry.disabled = false;
  }
  if (activePanelName === "gameover" && goScoreDisplay < goScoreTarget) {
    goScoreDisplay = Math.min(goScoreTarget, goScoreDisplay + Math.max(3, goScoreTarget * dt * 2.8));
    if (goScore) goScore.textContent = `${Math.floor(goScoreDisplay)} m`;
  }

  // Damped FOV for boost / brake (layoutCanvas resets base aspect)
  if (!driving) camFovTarget = baseFov;
  if (Math.abs(camera.fov - camFovTarget) > 0.05) {
    camera.fov = THREE.MathUtils.damp(camera.fov, camFovTarget, 8, dt);
    camera.updateProjectionMatrix();
  }

  applyCameraShake(dt);
  updateSirenAudio(dt);
  updateFrameFx(dt);

  gfx.render(scene, camera, dt, frameFx);
  requestAnimationFrame(tick);
}

setupMenuScene();
showPanel("menu");
requestAnimationFrame(tick);

window.__endlessChase = {
  startRun,
  rollConditions,
  getRenderInfo: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, programs: renderer.info.programs?.length ?? 0 }),
  setupMenuScene,
  beginBiomeTransition,
  getSave: () => ({
    ...save,
    unlocked: [...save.unlocked],
    cars: { ...save.cars },
    missions: {
      tracks: Object.fromEntries(
        TRACK_KEYS.map((k) => {
          const t = save.missions.tracks[k];
          return [k, { tier: t.tier | 0, progress: t.progress | 0 }];
        })
      ),
    },
  }),
  getPlayer: () => player,
  getState: () => ({
    running, alive, intro: !!intro, boarding: !!boarding, distance, lane, laneX: +laneX.toFixed(2), laneTargetX: +laneTargetX.toFixed(2),
    difficulty: +difficulty01(distance).toFixed(3),
    trafficInterval: +trafficSpawnInterval(distance).toFixed(2),
    boostTimer: +boostTimer.toFixed(2),
    boostMul: +boostMul.toFixed(2),
    turnActive: !!turnActive,
    controlUsable: playerControlLayout().usable.slice(),
    biome: activeBiome, heat, gas, braking, coins: save.coins, highScore: save.highScore | 0,
    nearbyStation: !!nearbyStation,
    gasVisit: gasVisit ? { phase: gasVisit.phase, holding: gasVisit.holding, requiredLane: gasVisit.requiredLane } : null,
    transitioning, transitionQueue: transitionQueue.length,
    policeBar: +heat.toFixed(1),
    sirenOpeningT: +sirenOpeningT.toFixed(2),
    sirenVol: +sirenSmoothVol.toFixed(3),
    siren: getSirenDebug(),
    sfx: { gasUiTier },
    playerX: +player.position.x.toFixed(2),
    playerZ: +player.position.z.toFixed(2),
    playerYaw: +player.rotation.y.toFixed(3),
    carId: player.userData.carId,
    conditions: runConditions ? { ...runConditions } : null,
    gfx: { tier: gfx.tier, pixelRatio: +gfx.pixelRatio.toFixed(2), emaMs: +gfx.emaMs.toFixed(1) },
    runStats: { ...runStats },
    runMissionBonus,
    missions: trackSnapshot(save),
  }),
  getSegmentAt,
  buildTransitionPlan,
  getTraffic: () => activeTraffic.map((t) => ({
    x: +t.position.x.toFixed(2),
    z: +t.position.z.toFixed(1),
    lane: t.userData.lane,
    mergeX: t.userData.mergeX ?? null,
    mergeLane: t.userData.mergeLane ?? null,
    mergeScheduled: !!t.userData.mergeScheduled,
    mergeActive: !!t.userData.mergeActive,
    mergeDelay: t.userData.mergeDelay ?? null,
    dir: t.userData.dir,
    pursuit: !!t.userData.pursuit,
  })),
  /** Debug: shove non-pursuit traffic into a lane, then optionally kick merges. */
  debugPutTrafficInLane: (laneIndex) => {
    const layout = currentLayout();
    const x = layout.xs[Math.min(Math.max(0, laneIndex), layout.count - 1)];
    let n = 0;
    for (const t of activeTraffic) {
      if (t.userData.pursuit || t.userData.gasThreat) continue;
      clearMergeState(t);
      t.userData.lane = laneIndex;
      t.userData.dir = layout.dirs[laneIndex] || 1;
      t.position.x = x;
      n++;
    }
    return n;
  },
  getTransitionSegments: () => activeSegments
    .filter((s) => s.userData.transitionPhase)
    .map((s) => ({
      phase: s.userData.transitionPhase,
      biome: s.userData.biome,
      usable: s.userData.usableLanes,
      closed: s.userData.closedLaneXs,
      tapered: !!s.userData.tapered,
      mix: !!s.userData.mixGroup,
      taperMarks: !!s.userData.taperMarkGroup,
      ground: !!s.userData.taperGround,
      atmosT: s.userData.atmosT ?? null,
      z: +s.position.z.toFixed(1),
    })),
  /** QA: force heat (0–100) and inspect the chase director. */
  debugSetHeat: (v) => { heat = Math.max(0, Math.min(100, +v || 0)); return heat; },
  debugChase: () => ({
    chasers: activeChasers.map((c) => ({ x: +c.position.x.toFixed(1), dz: +(c.position.z - playerZ).toFixed(1), slot: c.userData.slot, ram: c.userData.ram?.phase || null })),
    roadblock: roadblock ? { dz: +(roadblock.z - playerZ).toFixed(1), gapLane: roadblock.gapLane, cars: roadblock.cars.length } : null,
    heli: !!heli, inSearchlight, combo: { ...combo }, nextWaveAt, extras: { ...runExtras }, heat,
  }),
  debugSpawnRoadblock: () => spawnRoadblock(),
  /** QA: freeze the sim + HUD writes without opening the pause menu. */
  debugFreeze: (on = true) => { paused = !!on; if (!on) last = performance.now(); return paused; },
  debugParticles: () => ({ ...particles.debug(), crowd: crowd.count }),
  debugLastCrash: () => lastCrashTrace,
  debugCrash: () => { const t = activeTraffic.find((c) => !c.userData.police && Math.abs(c.position.z - playerZ) < 60) || null; if (t) { t.position.z = playerZ + 1.5; t.position.x = laneX + 0.4; } crash(t); return !!t; },
  debugScrape: () => { const t = activeTraffic.find((c) => !c.userData.police) || null; if (!t) return false; t.position.set(laneX - 1.1, 0, playerZ + 0.5); scrapeCar(t); return playerDamage; },
  debugClearCivilians: () => { for (let i = activeTraffic.length - 1; i >= 0; i--) { const t = activeTraffic[i]; if (t.userData.police) continue; activeTraffic.splice(i, 1); returnTrafficCar(t); } while (activeCross.length) returnCross(activeCross.pop()); },
  _scene: () => scene,
  _gfx: () => gfx,
  debugRainColor: (hex, op) => particles.setRainColor(hex, op),
  /** QA: take the next on-ramp immediately. */
  debugGoHighway: () => { beginBiomeTransition("highway"); return { transitioning, to: transitionTo }; },
  /** Snap player into a usable lane center (QA / playtest). */
  debugSetLane: (laneIndex) => {
    const { layout, usable } = playerControlLayout();
    let i = laneIndex;
    if (i == null || !usable.includes(i)) {
      i = usable.includes(layout.defaultLane) ? layout.defaultLane : usable[0];
    }
    if (i == null || i < 0 || i >= layout.count) return null;
    lane = i;
    laneX = layout.xs[i];
    laneTargetX = layout.xs[i];
    laneVel = 0;
    player.position.x = laneX;
    return { lane, laneX, usable: usable.slice() };
  },
  debugAdvance: (meters = 40) => {
    const d = Math.max(0, +meters || 0);
    playerZ += d;
    distance = playerZ;
    player.position.z = playerZ;
    while (nextSpawnZ < playerZ + 8 * SEG_LEN) spawnSegment();
    return { playerZ, distance, queue: transitionQueue.length, transitioning };
  },
  getCross: () => activeCross.map((c) => ({
    x: +c.position.x.toFixed(2),
    z: +c.position.z.toFixed(2),
    vx: c.userData.vx,
    stopped: !!c.userData.stopped,
    hazard: !!c.userData.hazard,
    kind: c.userData.crossKind,
  })),
  getIntersections: () => activeSegments
    .filter((s) => s.userData.intersection)
    .map((s) => ({
      z: +s.position.z.toFixed(1),
      light: s.userData.lightState,
      dz: +(s.position.z - playerZ).toFixed(1),
    })),
  debugSpawnCross: (hazard = false) => {
    let seg = findAheadIntersection(playerZ - 5, 100);
    if (!seg) seg = activeSegments.find((s) => s.userData.intersection);
    if (!seg) return { ok: false, reason: "no-intersection" };
    seg.userData.lightState = "red";
    seg.userData.lightTimer = Math.max(seg.userData.lightTimer || 0, LIGHT_RED);
    updateLightVisual(seg);
    const car = spawnCrossVehicle(seg, { hazard, fromLeft: true });
    return {
      ok: !!car,
      segZ: seg.position.z,
      cross: car ? { x: car.position.x, vx: car.userData.vx } : null,
    };
  },
  /** Inspect gas pylons on active station tiles (flicker / spawn checks). */
  getGasStations: () => activeSegments
    .filter((s) => s.userData.gasStation && s.userData.gasGroup)
    .map((s) => {
      const g = s.userData.gasGroup;
      const letters = g.getObjectByName("gasSignLetters");
      const glowOpacity = letters && letters.userData.flickerLit != null
        ? +Number(letters.userData.flickerLit).toFixed(3)
        : (letters ? 1 : null);
      return {
        z: +s.position.z.toFixed(1),
        dz: +(s.position.z - playerZ).toFixed(1),
        side: s.userData.gasSide < 0 ? -1 : 1,
        resolved: !!s.userData.gasResolved,
        hasPylon: !!g.getObjectByName("gasPylon"),
        hasLetters: !!letters,
        glowOpacity,
        requiredLane: requiredLaneForStation(s),
      };
    }),
  /** Test helper: attempt curb-lane swipe enter without a real gesture. */
  debugTrySwipeEnterGas: (dir = "left") => {
    const stations = activeSegments
      .filter((s) => s.userData.gasStation && !s.userData.gasResolved)
      .map((s) => ({
        dz: +(s.position.z - playerZ).toFixed(2),
        side: s.userData.gasSide,
        laneOk: playerInStationLane(s),
        req: requiredLaneForStation(s),
      }));
    const ok = trySwipeEnterGas(dir);
    return {
      ok,
      dir,
      lane,
      running,
      alive,
      nearbyStation: !!nearbyStation,
      gasVisit: gasVisit ? gasVisit.phase : null,
      stations,
    };
  },
  /** Test helper: stamp a gas station on a clear segment ahead. */
  debugSpawnGas: (side = 1, preferDz = 18) => {
    side = side < 0 ? -1 : 1;
    const target = Math.max(12, preferDz);
    let seg = null;
    let best = Infinity;
    for (const s of activeSegments) {
      if (s.userData.intersection || s.userData.turnOffer || s.userData.transitionPhase) continue;
      const dz = s.position.z - playerZ;
      if (dz < 10 || dz > 55) continue;
      const err = Math.abs(dz - target);
      if (err < best) {
        best = err;
        seg = s;
      }
    }
    if (!seg) return { ok: false, reason: "no-seg" };
    if (seg.userData.gasGroup) {
      seg.remove(seg.userData.gasGroup);
      seg.userData.gasGroup = null;
    }
    seg.userData.gasStation = true;
    seg.userData.gasResolved = false;
    seg.userData.gasSide = side;
    const half = (seg.userData.baseWidth || layoutForSegment(seg).width) / 2;
    seg.userData.gasGroup = addGasStationVisuals(seg, half, seg.userData.biome, side);
    nearbyStation = null;
    return {
      ok: true,
      side,
      z: +seg.position.z.toFixed(1),
      dz: +(seg.position.z - playerZ).toFixed(1),
      requiredLane: requiredLaneForStation(seg),
    };
  },
  /** Test helper: force the nearest intersection light phase. */
  debugSetLight: (state = "green", timer = 2) => {
    let seg = findAheadIntersection(playerZ - 5, 100);
    if (!seg) seg = activeSegments.find((s) => s.userData.intersection);
    if (!seg) return { ok: false, reason: "no-intersection" };
    seg.userData.lightState = state;
    seg.userData.lightTimer = timer;
    updateLightVisual(seg);
    return {
      ok: true,
      light: seg.userData.lightState,
      timer: seg.userData.lightTimer,
      z: +seg.position.z.toFixed(1),
    };
  },
  /** Test helper: force a near-miss boost as if traffic was grazed. */
  debugNearMissBoost: () => {
    const dummy = { userData: { nearMissed: false } };
    registerNearMiss(dummy);
    return {
      ok: true,
      boostTimer: +boostTimer.toFixed(2),
      boostMul: +boostMul.toFixed(2),
    };
  },
  /** Test helper: strip civ traffic / pylons / cross traffic so corridor logic can be asserted. */
  debugClearHazards: () => {
    let traffic = 0;
    for (let i = activeTraffic.length - 1; i >= 0; i--) {
      const t = activeTraffic[i];
      if (t.userData.pursuit) continue;
      activeTraffic.splice(i, 1);
      returnTrafficCar(t);
      traffic++;
    }
    while (activeObstacles.length) returnObstacle(activeObstacles.pop());
    while (activeCross.length) {
      const c = activeCross.pop();
      returnTrafficCar(c);
    }
    heat = 0;
    return { traffic, obstaclesCleared: true };
  },
  /** Test helper: end the run optionally at a forced distance (for high-score checks). */
  debugEndRun: (reason = "wreck", meters) => {
    if (typeof meters === "number" && Number.isFinite(meters)) {
      distance = Math.max(0, meters);
      playerZ = distance;
    }
    endRun(reason === "bust" ? "bust" : "wreck");
    return {
      distance: Math.floor(distance),
      highScore: save.highScore | 0,
      runMissionBonus,
      missions: trackSnapshot(save),
    };
  },
  /** Test helper: grant mission progress through the real flush path (does not teleport). */
  debugGrantMissionStat: (key, amount = 1) => {
    if (!TRACK_KEYS.includes(key)) return { ok: false, reason: "bad-key" };
    const n = Math.max(0, amount | 0);
    if (key === "distance") {
      // Raise mission distance only — keep playerZ so world/lane tests stay valid
      runStats.distance = Math.max(runStats.distance | 0, n);
    } else {
      runStats[key] = Math.max(0, (runStats[key] | 0) + n);
    }
    const result = flushMissions();
    return {
      ok: true,
      key,
      runStats: { ...runStats },
      coins: save.coins,
      ...result,
      missions: trackSnapshot(save),
    };
  },
  /** Test helper: set tank % and refresh HUD (for low-fuel UI checks). */
  debugSetGas: (pct) => {
    gas = Math.max(0, Math.min(100, Number(pct) || 0));
    updateGasUI();
    return { gas, critical: gas < GAS_COLOR_LOW };
  },
  /**
   * Test helper: project the BANK marquee to screen and register one easter-egg tap.
   * Call 5× on the title menu to grant 99999 coins.
   */
  debugTapBankSign: () => {
    if (!bankLandmark || activePanelName !== "menu" || boarding || running) {
      return { ok: false, reason: "not-on-menu", taps: bankSignTaps, coins: save.coins };
    }
    const world = new THREE.Vector3(3.1, 3.55, 0);
    bankLandmark.localToWorld(world);
    world.project(camera);
    const rect = canvas.getBoundingClientRect();
    const x = (world.x * 0.5 + 0.5) * rect.width + rect.left;
    const y = (-world.y * 0.5 + 0.5) * rect.height + rect.top;
    const hit = tryBankSignEasterEgg(x, y);
    return {
      ok: hit,
      taps: bankSignTaps,
      coins: save.coins,
      flash: +bankSignFlash.toFixed(2),
      x: +x.toFixed(1),
      y: +y.toFixed(1),
    };
  },
};
