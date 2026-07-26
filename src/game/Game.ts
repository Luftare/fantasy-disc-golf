import * as THREE from "three";
import * as CANNON from "cannon-es";
import {
  DEFAULT_DISC,
  DISCS,
  DISC_HEIGHT,
  DISC_RADIUS,
  HOLD_DISTANCE,
  HOLD_Y_OFFSET,
  LIE_RADIUS,
  MAX_THROW_VELOCITY,
  OOB_BELOW_GROUND,
  PICKUP_RADIUS,
  PLAYER_EYE_HEIGHT,
  THROW_SPIN,
  type DiscStats,
} from "./constants";
import { DiscFlight, getThrowVelocity } from "./discFlight";
import {
  createDiscGeometry,
  createDiscStamp,
  disposeDiscGeometries,
  updateDiscStamp,
} from "./discMesh";
import { createTerrain, type Terrain } from "./terrain";
import {
  placeCourseProps,
  isInsideOakCanopy,
  OAK_CANOPY_DAMP,
  type CourseProps,
} from "./courseProps";
import {
  BASKET_DAMP,
  BASKET_SCORE_HOLD_MS,
  isInsideBasketTrigger,
  setBasketScored,
  type Basket,
} from "./basket";
import { createLightBeam, disposeLightBeam } from "./lightBeam";
import {
  loadTerrainTextures,
  setupMeadowEnvironment,
  type MeadowAtmosphere,
  type TerrainTextures,
} from "./environment";
import {
  layoutTrees,
  levelBaskets,
  recordLevelFinish,
  scoreLabel,
  type LevelDef,
} from "./levels";
import {
  createBirdsEyeStation,
  createHoleOverview,
  teeEyePose,
  type BirdsEyeStation,
  type HoleOverview,
  type OverviewFocus,
} from "./holeOverview";
import { DiscBag } from "../ui/DiscBag";
import { Joystick } from "../ui/Joystick";
import { PlayerControls } from "../ui/PlayerControls";
import { PauseMenu } from "../ui/PauseMenu";
import { ResultModal } from "../ui/ResultModal";
import { OverviewHud } from "../ui/OverviewHud";
import {
  evaluateScreenThrow,
  type ThrowResult,
} from "../ui/throwGesture";

const DISC_LIST = Object.values(DISCS) as DiscStats[];

/** overview/intro before play; then ready → flight → grounded → complete */
type Phase =
  | "overview"
  | "intro"
  | "ready"
  | "flight"
  | "grounded"
  | "complete";

export type GameCallbacks = {
  pauseMenu: PauseMenu;
  resultModal: ResultModal;
  onExitToMenu: () => void;
};

export class Game {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly canvas: HTMLCanvasElement;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly world = new CANNON.World({
    gravity: new CANNON.Vec3(0, -9.82, 0),
  });

  private readonly clock = new THREE.Clock();
  private readonly playerPos = new THREE.Vector3();
  private readonly controls: PlayerControls;
  private readonly moveStick: Joystick;
  private readonly lookStick: Joystick;

  private readonly discMesh: THREE.Mesh;
  private readonly discStamp: THREE.Mesh;
  private readonly discMat: THREE.MeshStandardMaterial;
  private readonly discBeam: THREE.Mesh;
  private readonly discBody: CANNON.Body;
  private readonly flight: DiscFlight;
  private readonly terrain: Terrain;
  private atmosphere: MeadowAtmosphere | null = null;
  private courseProps: CourseProps | null = null;
  private overview: HoleOverview | null = null;
  private overviewStation: BirdsEyeStation | null = null;
  private overviewFocus: OverviewFocus = "tee";
  private overviewCamT = 1;
  private overviewFogSaved: number | null = null;
  private readonly tempQuat = new CANNON.Quaternion();
  private readonly pitchQuat = new CANNON.Quaternion();
  private readonly rollQuat = new CANNON.Quaternion();
  private readonly throwDir = new CANNON.Vec3();
  private readonly lookDir = new THREE.Vector3();
  private readonly introFromPos = new THREE.Vector3();
  private readonly introFromQuat = new THREE.Quaternion();
  private readonly introToPos = new THREE.Vector3();
  private readonly introToQuat = new THREE.Quaternion();
  private readonly worldUp = new THREE.Vector3(0, 1, 0);
  private readonly overviewFromQuat = new THREE.Quaternion();
  private readonly overviewToQuat = new THREE.Quaternion();
  private introT = 0;

  private level: LevelDef;
  private phase: Phase = "ready";
  private strokes = 0;
  /** Lie / tee center the player is constrained to after pickup */
  private markX = 0;
  private markZ = 0;
  private pendingOrientation = { pitch: 0, roll: 0 };
  private currentDisc: DiscStats = DEFAULT_DISC;
  private discIndex = DISC_LIST.indexOf(DEFAULT_DISC);
  private raf = 0;
  private pointerGesture:
    | { x: number; y: number; t: number; id: number }
    | null = null;
  private basketHoldMs = 0;
  private scoredBasket = false;
  private toastTimer = 0;

  private readonly discBag: DiscBag;
  private readonly pauseMenu: PauseMenu;
  private readonly resultModal: ResultModal;
  private readonly overviewHud: OverviewHud;
  private readonly onExitToMenu: () => void;
  private readonly strokeEl: HTMLElement;
  private readonly hudEl: HTMLElement;
  private readonly pickupBtn: HTMLButtonElement;
  private readonly onHudMenuClick: () => void;
  private readonly onPickupClick: () => void;

  static async create(
    canvas: HTMLCanvasElement,
    level: LevelDef,
    callbacks: GameCallbacks,
  ): Promise<Game> {
    const textures = await loadTerrainTextures();
    const game = new Game(canvas, textures, level, callbacks);
    game.atmosphere = await setupMeadowEnvironment(game.scene, game.renderer);
    const trees = layoutTrees(level);
    game.courseProps = await placeCourseProps(
      game.scene,
      game.world,
      game.terrain.sampleHeight,
      textures,
      {
        pines: trees.pines,
        oaks: trees.oaks,
        rocks: trees.rocks,
        baskets: levelBaskets(level),
        tee: level.tee,
      },
      game.terrain.islandMask,
    );
    game.beginOverview();
    return game;
  }

  private constructor(
    canvas: HTMLCanvasElement,
    textures: TerrainTextures,
    level: LevelDef,
    callbacks: GameCallbacks,
  ) {
    this.canvas = canvas;
    this.level = level;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.camera = new THREE.PerspectiveCamera(
      60,
      window.innerWidth / window.innerHeight,
      0.1,
      Math.max(220, (level.terrainSize ?? 80) * 1.6),
    );

    this.world.defaultContactMaterial.friction = 0.005;
    this.world.defaultContactMaterial.restitution = 0.1;
    this.world.broadphase = new CANNON.SAPBroadphase(this.world);

    this.buildLights();
    this.terrain = this.buildGroundAndObstacles(textures, level);

    this.discMat = new THREE.MeshStandardMaterial({
      color: DEFAULT_DISC.color,
      roughness: 0.42,
      metalness: 0.08,
      vertexColors: true,
      envMapIntensity: 0.45,
    });
    this.discMesh = new THREE.Mesh(
      createDiscGeometry(DEFAULT_DISC),
      this.discMat,
    );
    this.discMesh.castShadow = true;
    this.discMesh.receiveShadow = true;
    this.discStamp = createDiscStamp(DEFAULT_DISC);
    this.discMesh.add(this.discStamp);
    this.scene.add(this.discMesh);

    this.discBeam = createLightBeam(LIE_RADIUS, 28, 0xb8d8f0, 0.12);
    this.discBeam.visible = false;
    this.scene.add(this.discBeam);

    this.discBody = new CANNON.Body({
      mass: 5,
      shape: new CANNON.Cylinder(DISC_RADIUS, DISC_RADIUS, DISC_HEIGHT, 16),
      linearDamping: 0.01,
      angularDamping: 0.05,
    });
    this.world.addBody(this.discBody);

    this.flight = new DiscFlight(DEFAULT_DISC);

    this.controls = new PlayerControls(this.camera, this.playerPos);
    this.moveStick = new Joystick(
      document.getElementById("joystick-left")!,
    );
    this.lookStick = new Joystick(
      document.getElementById("joystick-right")!,
    );

    this.hudEl = document.getElementById("hud")!;
    this.strokeEl = document.getElementById("stroke-hud")!;
    this.pickupBtn = document.getElementById("pickup-btn") as HTMLButtonElement;
    this.onPickupClick = () => this.pickupDisc();
    this.pickupBtn.addEventListener("click", this.onPickupClick);

    this.discBag = new DiscBag({
      discs: DISC_LIST,
      selected: this.currentDisc,
      canSelect: () => this.phase === "ready",
      onSelect: (disc, index) => {
        this.discIndex = index;
        this.applyDiscSelection(disc);
      },
    });

    this.pauseMenu = callbacks.pauseMenu;
    this.resultModal = callbacks.resultModal;
    this.onExitToMenu = callbacks.onExitToMenu;
    this.overviewHud = new OverviewHud({
      onConfirm: () => this.confirmOverview(),
      onBack: () => {
        this.overviewHud.hide();
        this.restoreOverviewFog();
        this.onExitToMenu();
      },
      onFocus: (focus) => this.setOverviewFocus(focus),
    });

    this.onHudMenuClick = () => {
      if (
        this.phase === "complete" ||
        this.phase === "overview" ||
        this.phase === "intro"
      ) {
        return;
      }
      this.pauseMenu.setDropEnabled(this.phase === "ready");
      this.pauseMenu.toggle();
    };
    document
      .getElementById("hud-menu-btn")!
      .addEventListener("click", this.onHudMenuClick);

    this.canvas.addEventListener("pointerdown", this.onCanvasPointerDown);
    this.canvas.addEventListener("pointerup", this.onCanvasPointerUp);
    this.canvas.addEventListener("pointercancel", this.onCanvasPointerCancel);

    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("resize", this.onResize);
    this.applyDiscSelection(this.currentDisc);
  }

  start() {
    this.clock.start();
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      this.update();
    };
    loop();
  }

  private showHud(visible: boolean) {
    this.hudEl.classList.toggle("hidden", !visible);
    if (!visible) this.setPickupVisible(false);
  }

  private setPickupVisible(visible: boolean) {
    this.pickupBtn.classList.toggle("hidden", !visible);
  }

  /** Top-down hole map before the player tees off. */
  private beginOverview() {
    this.phase = "overview";
    this.strokes = 0;
    this.basketHoldMs = 0;
    this.scoredBasket = false;
    this.showHud(false);
    this.overviewHud.show({
      name: this.level.name,
      hole: this.level.id,
      par: this.level.par,
      meta:
        this.level.mode === "range"
          ? "Practice range · free throws"
          : undefined,
    });

    this.clearOverview();
    this.overview = createHoleOverview(
      this.level,
      this.terrain.sampleHeight,
    );
    this.scene.add(this.overview.group);
    this.overviewStation = createBirdsEyeStation(
      this.level,
      this.terrain.sampleHeight,
    );

    this.discMesh.visible = false;
    this.discBeam.visible = false;
    this.discBag.setEnabled(false);
    this.applyOverviewFog();
    this.camera.up.copy(this.worldUp);
    this.camera.position.copy(this.overviewStation.position);
    this.snapOverviewLook("tee");
  }

  private applyOverviewFog() {
    const fog = this.scene.fog;
    if (fog instanceof THREE.FogExp2) {
      this.overviewFogSaved = fog.density;
      // Large ranges need thinner fog so the tee still reads from birds-eye
      fog.density = this.isRangeMode() ? 0.004 : 0.011;
    }
  }

  private restoreOverviewFog() {
    const fog = this.scene.fog;
    if (fog instanceof THREE.FogExp2 && this.overviewFogSaved !== null) {
      fog.density = this.overviewFogSaved;
    }
    this.overviewFogSaved = null;
  }

  private lookQuatFor(focus: OverviewFocus): THREE.Quaternion {
    const station = this.overviewStation!;
    return focus === "tee" ? station.lookTee : station.lookBasket;
  }

  private snapOverviewLook(focus: OverviewFocus) {
    this.overviewFocus = focus;
    this.overviewCamT = 1;
    this.camera.up.copy(this.worldUp);
    if (this.overviewStation) {
      this.camera.position.copy(this.overviewStation.position);
    }
    this.camera.quaternion.copy(this.lookQuatFor(focus));
    this.overviewToQuat.copy(this.camera.quaternion);
    this.overviewHud.setFocus(focus);
  }

  private setOverviewFocus(focus: OverviewFocus) {
    if (this.phase !== "overview" || !this.overviewStation) return;
    if (focus === this.overviewFocus && this.overviewCamT >= 1) return;

    this.overviewFromQuat.copy(this.camera.quaternion);
    this.overviewToQuat.copy(this.lookQuatFor(focus));
    this.overviewFocus = focus;
    this.overviewCamT = 0;
    this.overviewHud.setFocus(focus);
  }

  private updateOverviewCamera(dt: number) {
    if (this.overviewStation) {
      this.camera.position.copy(this.overviewStation.position);
    }
    this.camera.up.copy(this.worldUp);

    if (this.overviewCamT >= 1) {
      this.camera.quaternion.copy(this.overviewToQuat);
      return;
    }
    this.overviewCamT = Math.min(1, this.overviewCamT + dt / 0.7);
    const t =
      this.overviewCamT * this.overviewCamT * (3 - 2 * this.overviewCamT);
    this.camera.quaternion.slerpQuaternions(
      this.overviewFromQuat,
      this.overviewToQuat,
      t,
    );
  }

  private clearOverview() {
    if (this.overview) {
      this.scene.remove(this.overview.group);
      this.overview.dispose();
      this.overview = null;
    }
    this.overviewStation = null;
  }

  private confirmOverview() {
    if (this.phase !== "overview") return;
    this.overviewHud.hide();
    this.restoreOverviewFog();

    this.introFromPos.copy(this.camera.position);
    this.introFromQuat.copy(this.camera.quaternion);

    const tee = teeEyePose(
      this.level,
      this.terrain.sampleHeight,
      PLAYER_EYE_HEIGHT,
    );
    this.introToPos.copy(tee.position);
    this.introToQuat.copy(tee.quaternion);
    this.introT = 0;
    this.phase = "intro";
  }

  private finishIntro() {
    this.camera.up.set(0, 1, 0);
    this.clearOverview();
    this.spawnAtTee();
    this.showHud(true);
  }

  private updateIntro(dt: number) {
    this.introT = Math.min(1, this.introT + dt / 1.35);
    const t = this.introT * this.introT * (3 - 2 * this.introT);

    this.camera.up.lerp(this.worldUp, Math.min(1, t * 1.4));
    this.camera.up.normalize();
    this.camera.position.lerpVectors(this.introFromPos, this.introToPos, t);
    this.camera.quaternion.slerpQuaternions(
      this.introFromQuat,
      this.introToQuat,
      t,
    );

    if (this.overview) {
      const fade = 1 - t;
      this.overview.group.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.LineSegments) {
          const mat = obj.material as THREE.Material & { opacity?: number };
          if (mat.transparent && typeof mat.opacity === "number") {
            mat.opacity = Math.max(0.05, fade * 0.9);
          }
        }
        if (obj instanceof THREE.Sprite) {
          obj.material.opacity = fade;
        }
      });
    }

    if (this.introT >= 1) this.finishIntro();
  }

  restartLevel() {
    this.resultModal.hide();
    this.pauseMenu.hide();
    this.overviewHud.hide();
    this.restoreOverviewFog();
    this.clearOverview();
    this.camera.up.set(0, 1, 0);
    this.resetBasketLooks();
    this.spawnAtTee();
    this.showHud(true);
  }

  private spawnAtTee() {
    this.strokes = 0;
    this.phase = "ready";
    this.basketHoldMs = 0;
    this.scoredBasket = false;
    this.markX = this.level.tee.x;
    this.markZ = this.level.tee.z;
    const y =
      this.terrain.sampleHeight(this.markX, this.markZ) +
      PLAYER_EYE_HEIGHT +
      0.18;
    this.controls.setPose(this.markX, y, this.markZ, 0, 0);
    this.controls.faceToward(this.level.basket.x, this.level.basket.z);
    this.putDiscInHand();
    this.updateStrokeHud();
    this.discBag.setEnabled(true);
  }

  private resetBasketLooks() {
    const baskets = this.courseProps?.baskets;
    if (!baskets) return;
    for (const b of baskets) setBasketScored(b, false);
  }

  private isRangeMode() {
    return this.level.mode === "range";
  }

  private buildLights() {
    const hemi = new THREE.HemisphereLight(0xe8d4f4, 0x3a4a3a, 0.62);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff0e4, 1.12);
    sun.position.set(-18, 32, 12);
    this.scene.add(sun);
    const myst = new THREE.DirectionalLight(0xc890ff, 0.22);
    myst.position.set(14, 10, -18);
    this.scene.add(myst);
  }

  private buildGroundAndObstacles(
    textures: TerrainTextures,
    level: LevelDef,
  ): Terrain {
    const size = level.terrainSize ?? 80;
    const terrain = createTerrain({
      textures,
      size,
      segments: size > 120 ? 128 : undefined,
      hillAmp: level.hillAmp,
      midAmp: level.midAmp,
      tee: level.tee,
      teeFlatRadius: level.teeFlatRadius ?? 6,
      hills: level.hills,
    });
    this.scene.add(terrain.mesh);
    this.scene.add(terrain.decor);
    this.world.addBody(terrain.body);
    return terrain;
  }

  private updateStrokeHud() {
    if (this.isRangeMode()) {
      this.strokeEl.textContent = `${this.strokes} throws`;
      return;
    }
    this.strokeEl.textContent = `${this.strokes} · Par ${this.level.par}`;
  }

  private applyDiscSelection(disc: DiscStats) {
    this.currentDisc = disc;
    this.flight.setDisc(disc);
    this.discMat.color.set(disc.color);
    this.discMesh.geometry = createDiscGeometry(disc);
    updateDiscStamp(this.discStamp, disc);
    this.discBag.setSelected(this.discIndex);
    document.documentElement.style.setProperty("--disc", disc.color);
  }

  private putDiscInHand() {
    this.phase = "ready";
    this.flight.onReset();
    this.discBody.velocity.setZero();
    this.discBody.angularVelocity.setZero();
    this.discBody.angularFactor.set(1, 1, 1);
    this.discMesh.visible = true;
    this.pendingOrientation.pitch = 0;
    this.pendingOrientation.roll = 0;
    this.discBag.setEnabled(true);
    this.setPickupVisible(false);
  }

  /** Place the disc back on the lie so the player can wander freely. */
  dropDisc() {
    if (this.phase !== "ready") return;
    this.phase = "grounded";
    this.discBag.setEnabled(false);
    this.flight.onReset();
    const y = this.terrain.sampleHeight(this.markX, this.markZ) + 0.05;
    this.discBody.position.set(this.markX, y, this.markZ);
    this.discBody.velocity.setZero();
    this.discBody.angularVelocity.setZero();
    this.discBody.quaternion.setFromEuler(0, 0, 0);
    this.discMesh.visible = true;
    this.setPickupVisible(false);
    this.updatePickupPrompt();
  }

  private pickupDisc() {
    if (this.phase !== "grounded") return;
    const dx = this.playerPos.x - this.discBody.position.x;
    const dz = this.playerPos.z - this.discBody.position.z;
    if (Math.hypot(dx, dz) > PICKUP_RADIUS) return;
    this.markX = this.discBody.position.x;
    this.markZ = this.discBody.position.z;
    this.putDiscInHand();
  }

  private updatePickupPrompt() {
    if (this.phase !== "grounded") {
      this.setPickupVisible(false);
      return;
    }
    const dx = this.playerPos.x - this.discBody.position.x;
    const dz = this.playerPos.z - this.discBody.position.z;
    this.setPickupVisible(Math.hypot(dx, dz) <= PICKUP_RADIUS);
  }

  private performThrow(result: ThrowResult) {
    if (this.phase !== "ready" || this.pauseMenu.isOpen) return;
    this.phase = "flight";
    this.strokes += 1;
    this.updateStrokeHud();
    this.basketHoldMs = 0;
    this.scoredBasket = false;
    // Lie for OB / reset is where this throw left from
    this.markX = this.playerPos.x;
    this.markZ = this.playerPos.z;
    this.pendingOrientation.pitch = result.pitch;
    this.pendingOrientation.roll = result.roll;
    this.discBag.setEnabled(false);

    this.camera.getWorldDirection(this.lookDir);
    this.throwDir.set(this.lookDir.x, this.lookDir.y, this.lookDir.z);
    if (this.throwDir.length() > 1e-6) this.throwDir.normalize();

    const speed = getThrowVelocity(result.power, MAX_THROW_VELOCITY);
    this.discBody.velocity.set(
      this.throwDir.x * speed,
      this.throwDir.y * speed,
      this.throwDir.z * speed,
    );

    this.applyDiscOrientation();
    this.flight.onThrow(this.discBody, THROW_SPIN);
  }

  private applyDiscOrientation() {
    this.discBody.quaternion.copy(
      this.cannonFromThree(this.camera.quaternion),
    );
    this.pitchQuat.setFromAxisAngle(
      new CANNON.Vec3(1, 0, 0),
      this.pendingOrientation.pitch,
    );
    this.rollQuat.setFromAxisAngle(
      new CANNON.Vec3(0, 0, 1),
      this.pendingOrientation.roll,
    );
    this.discBody.quaternion.mult(this.pitchQuat, this.discBody.quaternion);
    this.discBody.quaternion.mult(this.rollQuat, this.discBody.quaternion);
    this.discBody.quaternion.normalize();
  }

  private cannonFromThree(q: THREE.Quaternion) {
    this.tempQuat.set(q.x, q.y, q.z, q.w);
    return this.tempQuat;
  }

  /** OOB when the disc's altitude drops below the local ground. */
  private isDiscOutOfBounds(x: number, y: number, z: number): boolean {
    if (y < -5) return true;
    const ground = this.terrain.sampleHeight(x, z);
    return y < ground - OOB_BELOW_GROUND;
  }

  /** OOB: place the disc back at the throw lie (stroke already counted). */
  private returnOutOfBounds() {
    if (this.phase !== "flight") return;
    this.showToast("Out of bounds");
    this.phase = "grounded";
    this.flight.onReset();
    this.discBag.setEnabled(false);
    const y = this.terrain.sampleHeight(this.markX, this.markZ) + 0.05;
    this.discBody.position.set(this.markX, y, this.markZ);
    this.discBody.velocity.setZero();
    this.discBody.angularVelocity.setZero();
    this.discBody.quaternion.setFromEuler(0, 0, 0);
    this.discMesh.visible = true;
    this.setPickupVisible(false);
    this.updatePickupPrompt();
  }

  /** Practice range: recall disc to hand at the player's current spot. */
  private returnDiscForRange() {
    this.markX = this.playerPos.x;
    this.markZ = this.playerPos.z;
    this.putDiscInHand();
    this.scoredBasket = false;
    this.basketHoldMs = 0;
  }

  private onDiscLanded() {
    if (this.phase !== "flight") return;
    const p = this.discBody.position;
    if (this.isDiscOutOfBounds(p.x, p.y, p.z)) {
      this.returnOutOfBounds();
      return;
    }
    this.phase = "grounded";
    this.markX = p.x;
    this.markZ = p.z;
    this.discBody.velocity.setZero();
    this.discBody.angularVelocity.setZero();
    this.setPickupVisible(false);
    this.updatePickupPrompt();
  }

  private constrainToMark() {
    if (this.isRangeMode()) return;
    const dx = this.playerPos.x - this.markX;
    const dz = this.playerPos.z - this.markZ;
    const r = Math.hypot(dx, dz);
    if (r <= LIE_RADIUS || r < 1e-6) return;
    const s = LIE_RADIUS / r;
    this.playerPos.x = this.markX + dx * s;
    this.playerPos.z = this.markZ + dz * s;
  }

  private holdDiscInHand() {
    const cam = this.camera;
    const x = -Math.sin(cam.rotation.y) * HOLD_DISTANCE;
    const y = Math.sin(cam.rotation.x) * HOLD_DISTANCE;
    const z = -Math.cos(cam.rotation.y) * HOLD_DISTANCE;

    this.discBody.position.set(
      this.playerPos.x + x,
      this.playerPos.y + y + HOLD_Y_OFFSET,
      this.playerPos.z + z,
    );
    this.discBody.velocity.setZero();
    this.discBody.angularVelocity.setZero();
    this.applyDiscOrientation();
  }

  private syncDiscMesh() {
    this.discMesh.position.set(
      this.discBody.position.x,
      this.discBody.position.y,
      this.discBody.position.z,
    );
    this.discMesh.quaternion.set(
      this.discBody.quaternion.x,
      this.discBody.quaternion.y,
      this.discBody.quaternion.z,
      this.discBody.quaternion.w,
    );
    this.discBeam.position.set(
      this.discBody.position.x,
      this.discBody.position.y,
      this.discBody.position.z,
    );
    this.discBeam.visible = this.phase === "grounded" && this.discMesh.visible;
  }

  private update() {
    const dt = Math.min(this.clock.getDelta(), 0.05);

    if (this.phase === "overview") {
      this.updateOverviewCamera(dt);
      this.overview?.tick(this.clock.elapsedTime);
      this.terrain.tick(this.clock.elapsedTime);
      this.atmosphere?.tick(this.clock.elapsedTime, this.camera);
      this.renderer.render(this.scene, this.camera);
      return;
    }

    if (this.phase === "intro") {
      this.updateIntro(dt);
      this.overview?.tick(this.clock.elapsedTime);
      this.terrain.tick(this.clock.elapsedTime);
      this.atmosphere?.tick(this.clock.elapsedTime, this.camera);
      this.renderer.render(this.scene, this.camera);
      return;
    }

    const uiBlocked =
      this.pauseMenu.isOpen ||
      this.resultModal.isOpen ||
      this.phase === "complete";
    const moveLocked = uiBlocked;

    this.controls.update(
      dt,
      this.moveStick.axes,
      this.lookStick.axes,
      moveLocked,
    );

    if (this.phase === "ready") {
      this.constrainToMark();
    }

    const lim = this.terrain.clampToIsland(
      this.playerPos.x,
      this.playerPos.z,
      0.9,
    );
    this.playerPos.x = lim.x;
    this.playerPos.z = lim.z;

    if (this.phase === "ready") this.constrainToMark();

    const groundY = this.terrain.sampleHeight(
      this.playerPos.x,
      this.playerPos.z,
    );
    this.playerPos.y = groundY + PLAYER_EYE_HEIGHT;
    this.camera.position.set(
      this.playerPos.x,
      this.playerPos.y,
      this.playerPos.z,
    );

    if (this.phase === "flight") {
      this.flight.tick(this.discBody, dt);
      this.applyOakCanopyDrag(dt);
      const inBasket = this.isDiscInBasket();
      this.applyBasketInteraction(dt);

      const p = this.discBody.position;
      if (this.isDiscOutOfBounds(p.x, p.y, p.z)) {
        this.returnOutOfBounds();
      } else if (this.flight.isLanded && !inBasket) {
        // Don't "land out" of scoring while the disc is in the chains/tray
        this.onDiscLanded();
      }
    } else if (this.phase === "grounded") {
      this.applyBasketInteraction(dt);
      this.updatePickupPrompt();
    }

    this.world.step(1 / 60, dt, 3);

    if (this.phase === "flight") {
      this.flight.lockSpin(this.discBody);
    } else if (this.phase === "ready") {
      this.holdDiscInHand();
    }

    this.syncDiscMesh();
    this.terrain.tick(this.clock.elapsedTime);
    this.atmosphere?.tick(this.clock.elapsedTime, this.camera);
    this.renderer.render(this.scene, this.camera);
  }

  private applyOakCanopyDrag(dt: number) {
    const canopies = this.courseProps?.oakCanopies;
    if (!canopies?.length) return;
    const p = this.discBody.position;
    if (!isInsideOakCanopy(canopies, p.x, p.y, p.z)) return;
    const factor = Math.pow(OAK_CANOPY_DAMP, dt * 60);
    this.discBody.velocity.x *= factor;
    this.discBody.velocity.z *= factor;
  }

  private isDiscInBasket(): boolean {
    const baskets = this.courseProps?.baskets;
    if (!baskets?.length) return false;
    const p = this.discBody.position;
    for (const b of baskets) {
      if (isInsideBasketTrigger(b.trigger, p.x, p.y, p.z)) return true;
    }
    return false;
  }

  private applyBasketInteraction(dt: number) {
    if (this.scoredBasket) return;
    if (this.phase !== "flight" && this.phase !== "grounded") return;
    const baskets = this.courseProps?.baskets;
    if (!baskets?.length) return;

    const p = this.discBody.position;
    let inside: Basket | null = null;
    for (const b of baskets) {
      if (isInsideBasketTrigger(b.trigger, p.x, p.y, p.z)) {
        inside = b;
        break;
      }
    }

    if (!inside) {
      this.basketHoldMs = 0;
      return;
    }

    const factor = Math.pow(BASKET_DAMP, dt * 60);
    this.discBody.velocity.x *= factor;
    this.discBody.velocity.z *= factor;

    this.basketHoldMs += dt * 1000;
    if (this.basketHoldMs >= BASKET_SCORE_HOLD_MS) {
      this.scoredBasket = true;
      this.onBasketScore(inside);
    }
  }

  private onBasketScore(basket: Basket) {
    setBasketScored(basket, true);
    this.discBody.velocity.setZero();
    this.discBody.angularVelocity.setZero();
    this.flight.onReset();
    this.flight.isLanded = true;

    if (this.isRangeMode()) {
      this.showToast("Basket!");
      this.phase = "grounded";
      this.setPickupVisible(false);
      this.updatePickupPrompt();
      return;
    }

    this.phase = "complete";

    const { madePar, unlockedNext } = recordLevelFinish(
      this.level,
      this.strokes,
    );
    const label = scoreLabel(this.strokes, this.level.par);
    const detail = `${this.strokes} throw${this.strokes === 1 ? "" : "s"} · Par ${this.level.par}`;
    let unlockNote: string | undefined;
    if (madePar && unlockedNext) {
      unlockNote = "Next level unlocked!";
    } else if (!madePar) {
      unlockNote = "Finish at or under par to unlock the next level.";
    }

    this.pauseMenu.hide();
    this.resultModal.show({
      title: label,
      detail,
      unlockNote,
    });
  }

  private showToast(text: string) {
    const toast = document.getElementById("basket-toast");
    if (!toast) return;
    toast.textContent = text;
    toast.classList.add("is-visible");
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      toast.classList.remove("is-visible");
    }, 1800);
  }

  private onCanvasPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    if (
      this.pauseMenu.isOpen ||
      this.resultModal.isOpen ||
      this.phase === "complete"
    ) {
      return;
    }
    this.pointerGesture = {
      x: e.clientX,
      y: e.clientY,
      t: performance.now(),
      id: e.pointerId,
    };
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  private onCanvasPointerUp = (e: PointerEvent) => {
    const start = this.pointerGesture;
    this.pointerGesture = null;
    if (!start || e.pointerId !== start.id) return;
    if (
      this.pauseMenu.isOpen ||
      this.resultModal.isOpen ||
      this.phase === "complete" ||
      this.phase === "overview" ||
      this.phase === "intro"
    ) {
      return;
    }

    const end = { x: e.clientX, y: e.clientY, t: performance.now() };
    const result = evaluateScreenThrow(
      start,
      end,
      window.innerWidth,
      window.innerHeight,
    );

    const rangeActive =
      this.isRangeMode() &&
      (this.phase === "flight" || this.phase === "grounded");

    if (result) {
      if (this.phase === "ready" || rangeActive) {
        if (this.phase !== "ready") {
          this.putDiscInHand();
          this.holdDiscInHand();
        }
        this.performThrow(result);
      }
      return;
    }

    // Tap: recall disc on the practice range (even mid-flight)
    if (rangeActive) this.returnDiscForRange();
  };

  private onCanvasPointerCancel = () => {
    this.pointerGesture = null;
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.code === "Escape") {
      if (
        this.phase === "complete" ||
        this.phase === "overview" ||
        this.phase === "intro"
      ) {
        return;
      }
      this.pauseMenu.setDropEnabled(this.phase === "ready");
      this.pauseMenu.toggle();
    }
    if (e.code === "Enter" || e.code === "Space") {
      if (this.phase === "overview") this.confirmOverview();
      else if (this.phase === "grounded" && !this.pickupBtn.classList.contains("hidden")) {
        this.pickupDisc();
      }
    }
  };

  private onResize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  };

  dispose() {
    cancelAnimationFrame(this.raf);
    window.clearTimeout(this.toastTimer);
    this.canvas.removeEventListener("pointerdown", this.onCanvasPointerDown);
    this.canvas.removeEventListener("pointerup", this.onCanvasPointerUp);
    this.canvas.removeEventListener(
      "pointercancel",
      this.onCanvasPointerCancel,
    );
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("resize", this.onResize);
    document
      .getElementById("hud-menu-btn")
      ?.removeEventListener("click", this.onHudMenuClick);
    this.pickupBtn.removeEventListener("click", this.onPickupClick);
    this.controls.dispose();
    this.moveStick.dispose();
    this.lookStick.dispose();
    this.discBag.dispose();
    this.overviewHud.hide();
    this.overviewHud.dispose();
    this.restoreOverviewFog();
    this.clearOverview();
    this.setPickupVisible(false);
    this.showHud(false);

    if (this.courseProps) {
      for (const body of this.courseProps.bodies) {
        this.world.removeBody(body);
      }
      this.scene.remove(this.courseProps.group);
      for (const b of this.courseProps.baskets) {
        this.scene.remove(b.group);
      }
    }
    this.world.removeBody(this.terrain.body);
    this.world.removeBody(this.discBody);
    this.scene.remove(this.terrain.mesh);
    this.scene.remove(this.terrain.decor);
    this.scene.remove(this.discMesh);
    this.scene.remove(this.discBeam);
    disposeLightBeam(this.discBeam);
    disposeDiscGeometries();
    this.renderer.dispose();
  }
}
