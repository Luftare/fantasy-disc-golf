import * as THREE from "three";
import * as CANNON from "cannon-es";
import {
  DEFAULT_DISC,
  DISCS,
  DISC_HEIGHT,
  DISC_RADIUS,
  HOLD_DISTANCE,
  HOLD_Y_OFFSET,
  MAX_THROW_VELOCITY,
  PLAYER_EYE_HEIGHT,
  THROW_SPIN,
  type DiscStats,
} from "./constants";
import { DiscFlight, getThrowVelocity } from "./discFlight";
import { createDiscGeometry, createDiscStamp, disposeDiscGeometries, updateDiscStamp } from "./discMesh";
import { createTerrain, type Terrain } from "./terrain";
import { placeCourseProps, isInsideOakCanopy, OAK_CANOPY_DAMP, type CourseProps } from "./courseProps";
import {
  BASKET_DAMP,
  BASKET_SCORE_HOLD_MS,
  isInsideBasketTrigger,
} from "./basket";
import {
  loadTerrainTextures,
  setupMeadowEnvironment,
  type MeadowAtmosphere,
} from "./environment";
import { DiscBag } from "../ui/DiscBag";
import { Joystick } from "../ui/Joystick";
import { PlayerControls } from "../ui/PlayerControls";
import {
  ThrowPad,
  drawThrowThumbnail,
  type ThrowResult,
} from "../ui/ThrowPad";

const DISC_LIST = Object.values(DISCS) as DiscStats[];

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
  private readonly throwPad: ThrowPad;

  private readonly discMesh: THREE.Mesh;
  private readonly discStamp: THREE.Mesh;
  private readonly discMat: THREE.MeshStandardMaterial;
  private readonly discBody: CANNON.Body;
  private readonly flight: DiscFlight;
  private readonly terrain: Terrain;
  private atmosphere: MeadowAtmosphere | null = null;
  private courseProps: CourseProps | null = null;
  private readonly tempQuat = new CANNON.Quaternion();
  private readonly pitchQuat = new CANNON.Quaternion();
  private readonly rollQuat = new CANNON.Quaternion();
  private readonly throwDir = new CANNON.Vec3();
  private readonly lookDir = new THREE.Vector3();

  private didThrow = false;
  private throwUiOpen = false;
  private pendingThrowTimer = 0;
  private pendingOrientation = { pitch: 0, roll: 0 };
  private currentDisc: DiscStats = DEFAULT_DISC;
  private discIndex = DISC_LIST.indexOf(DEFAULT_DISC);
  private raf = 0;
  private canvasTap:
    | { x: number; y: number; t: number; id: number }
    | null = null;
  private basketHoldMs = 0;
  private scoredBasket = false;
  private basketToastTimer = 0;

  private readonly throwBtn: HTMLButtonElement;
  private readonly discBag: DiscBag;
  private readonly thumbEl: HTMLElement;
  private readonly thumbCanvas: HTMLCanvasElement;
  private readonly speedLabel: HTMLElement;

  static async create(canvas: HTMLCanvasElement): Promise<Game> {
    const textures = await loadTerrainTextures();
    const game = new Game(canvas, textures);
    game.atmosphere = await setupMeadowEnvironment(game.scene, game.renderer);
    game.courseProps = await placeCourseProps(
      game.scene,
      game.world,
      game.terrain.sampleHeight,
      textures,
      game.terrain.islandMask,
    );
    return game;
  }

  private constructor(
    canvas: HTMLCanvasElement,
    textures: Awaited<ReturnType<typeof loadTerrainTextures>>,
  ) {
    this.canvas = canvas;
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
      220,
    );

    this.world.defaultContactMaterial.friction = 0.005;
    this.world.defaultContactMaterial.restitution = 0.1;
    this.world.broadphase = new CANNON.SAPBroadphase(this.world);

    this.buildLights();
    this.terrain = this.buildGroundAndObstacles(textures);

    this.discMat = new THREE.MeshStandardMaterial({
      color: DEFAULT_DISC.color,
      roughness: 0.42,
      metalness: 0.08,
      vertexColors: true,
      envMapIntensity: 0.45,
    });
    // Lathe skin for rendering; collider stays a flat cylinder below.
    this.discMesh = new THREE.Mesh(
      createDiscGeometry(DEFAULT_DISC),
      this.discMat,
    );
    this.discMesh.castShadow = true;
    this.discMesh.receiveShadow = true;
    this.discStamp = createDiscStamp(DEFAULT_DISC);
    this.discMesh.add(this.discStamp);
    this.scene.add(this.discMesh);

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

    this.throwBtn = document.getElementById("throw-btn") as HTMLButtonElement;
    this.thumbEl = document.getElementById("throw-thumbnail")!;
    this.thumbCanvas = document.getElementById(
      "throw-thumb-canvas",
    ) as HTMLCanvasElement;
    this.speedLabel = document.getElementById("throw-speed-label")!;

    this.throwPad = new ThrowPad({
      onThrow: (r) => this.commitThrow(r),
      onCancel: () => {
        this.throwUiOpen = false;
      },
    });

    this.discBag = new DiscBag({
      discs: DISC_LIST,
      selected: this.currentDisc,
      canSelect: () =>
        !this.didThrow && !this.pendingThrowTimer && !this.throwUiOpen,
      onSelect: (disc, index) => {
        this.discIndex = index;
        this.applyDiscSelection(disc);
      },
    });

    this.throwBtn.addEventListener("click", () => this.onCenterButton());
    this.canvas.addEventListener("pointerdown", this.onCanvasPointerDown);
    this.canvas.addEventListener("pointerup", this.onCanvasPointerUp);
    this.canvas.addEventListener("pointercancel", this.onCanvasPointerCancel);

    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("resize", this.onResize);
    this.applyDiscSelection(this.currentDisc);
    this.resetDisc();
  }

  start() {
    this.clock.start();
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      this.update();
    };
    loop();
  }

  private buildLights() {
    const hemi = new THREE.HemisphereLight(0xe8d4f4, 0x3a4a3a, 0.62);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff0e4, 1.12);
    sun.position.set(-18, 32, 12);
    this.scene.add(sun);
    // Soft mystical fill — pink/violet from the lee side
    const myst = new THREE.DirectionalLight(0xc890ff, 0.22);
    myst.position.set(14, 10, -18);
    this.scene.add(myst);
  }

  private buildGroundAndObstacles(
    textures: Awaited<ReturnType<typeof loadTerrainTextures>>,
  ): Terrain {
    const terrain = createTerrain({ textures });
    this.scene.add(terrain.mesh);
    this.scene.add(terrain.decor);
    this.world.addBody(terrain.body);
    return terrain;
  }

  private onCenterButton() {
    if (this.didThrow || this.pendingThrowTimer) {
      this.resetDisc();
      return;
    }
    this.openThrowUi();
  }

  private setCenterMode(mode: "throw" | "reset") {
    if (mode === "reset") {
      this.throwBtn.textContent = "Reset";
      this.throwBtn.setAttribute("aria-label", "Reset disc");
      this.throwBtn.classList.add("is-reset");
      this.discBag.setEnabled(false);
    } else {
      this.throwBtn.textContent = "Throw";
      this.throwBtn.setAttribute("aria-label", "Open throw");
      this.throwBtn.classList.remove("is-reset");
      this.discBag.setEnabled(true);
    }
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

  private openThrowUi() {
    if (this.didThrow || this.pendingThrowTimer) return;
    this.throwUiOpen = true;
    this.throwPad.open();
  }

  private commitThrow(result: ThrowResult) {
    this.throwPad.close();
    this.throwUiOpen = false;
    this.pendingOrientation.pitch = result.pitch;
    this.pendingOrientation.roll = result.roll;
    this.setCenterMode("reset");

    drawThrowThumbnail(this.thumbCanvas, result.roll);
    this.speedLabel.textContent = result.speedLabel;
    this.thumbEl.classList.remove("hidden");
    this.thumbEl.classList.add("spawn-from-pad");
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        this.thumbEl.classList.remove("spawn-from-pad");
      });
    });

    window.clearTimeout(this.pendingThrowTimer);
    this.pendingThrowTimer = window.setTimeout(() => {
      this.pendingThrowTimer = 0;
      this.performThrow(result.power);
    }, 1000);
  }

  private performThrow(power: number) {
    if (this.didThrow) return;
    this.didThrow = true;
    this.setCenterMode("reset");

    this.camera.getWorldDirection(this.lookDir);
    this.throwDir.set(this.lookDir.x, this.lookDir.y, this.lookDir.z);
    if (this.throwDir.length() > 1e-6) this.throwDir.normalize();

    const speed = getThrowVelocity(power, MAX_THROW_VELOCITY);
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

  private resetDisc() {
    window.clearTimeout(this.pendingThrowTimer);
    this.pendingThrowTimer = 0;
    this.didThrow = false;
    this.basketHoldMs = 0;
    this.scoredBasket = false;
    this.setCenterMode("throw");
    this.flight.onReset();
    this.discBody.velocity.setZero();
    this.discBody.angularVelocity.setZero();
    this.discBody.angularFactor.set(1, 1, 1);
    this.discMesh.visible = true;
    this.pendingOrientation.pitch = 0;
    this.pendingOrientation.roll = 0;
    this.thumbEl.classList.add("hidden");
    this.thumbEl.classList.remove("spawn-from-pad");
    this.throwPad.close();
    this.throwUiOpen = false;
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
  }

  private update() {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const locked = this.throwUiOpen;

    this.controls.update(
      dt,
      this.moveStick.axes,
      this.lookStick.axes,
      locked,
    );

    const lim = this.terrain.clampToIsland(
      this.playerPos.x,
      this.playerPos.z,
      0.9,
    );
    this.playerPos.x = lim.x;
    this.playerPos.z = lim.z;
    this.playerPos.y =
      this.terrain.sampleHeight(this.playerPos.x, this.playerPos.z) +
      PLAYER_EYE_HEIGHT;
    this.camera.position.set(
      this.playerPos.x,
      this.playerPos.y,
      this.playerPos.z,
    );

    if (this.didThrow) {
      this.flight.tick(this.discBody, dt);
      this.applyOakCanopyDrag(dt);
      this.applyBasketInteraction(dt);
    }

    this.world.step(1 / 60, dt, 3);

    if (this.didThrow) {
      this.flight.lockSpin(this.discBody);
      if (this.discBody.position.y < -20) this.resetDisc();
    } else {
      this.holdDiscInHand();
    }

    this.syncDiscMesh();
    this.terrain.tick(this.clock.elapsedTime);
    this.atmosphere?.tick(this.clock.elapsedTime, this.camera);
    this.renderer.render(this.scene, this.camera);
  }

  /** Soften horizontal speed while the disc is inside an oak canopy sphere. */
  private applyOakCanopyDrag(dt: number) {
    const canopies = this.courseProps?.oakCanopies;
    if (!canopies?.length) return;
    const p = this.discBody.position;
    if (!isInsideOakCanopy(canopies, p.x, p.y, p.z)) return;
    const factor = Math.pow(OAK_CANOPY_DAMP, dt * 60);
    this.discBody.velocity.x *= factor;
    this.discBody.velocity.z *= factor;
  }

  /**
   * Demo basket: damp while in the chains cylinder; after ~1s still inside, score.
   */
  private applyBasketInteraction(dt: number) {
    const baskets = this.courseProps?.baskets;
    if (!baskets?.length) return;

    const p = this.discBody.position;
    let inside = false;
    for (const b of baskets) {
      if (isInsideBasketTrigger(b.trigger, p.x, p.y, p.z)) {
        inside = true;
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

    if (this.scoredBasket) return;

    this.basketHoldMs += dt * 1000;
    if (this.basketHoldMs >= BASKET_SCORE_HOLD_MS) {
      this.scoredBasket = true;
      this.onBasketScore();
    }
  }

  private onBasketScore() {
    const toast = document.getElementById("basket-toast");
    if (toast) {
      toast.textContent = "Basket!";
      toast.classList.add("is-visible");
      window.clearTimeout(this.basketToastTimer);
      this.basketToastTimer = window.setTimeout(() => {
        toast.classList.remove("is-visible");
      }, 2200);
    }
  }

  private onCanvasPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    if (this.throwUiOpen) return;
    this.canvasTap = {
      x: e.clientX,
      y: e.clientY,
      t: performance.now(),
      id: e.pointerId,
    };
  };

  private onCanvasPointerUp = (e: PointerEvent) => {
    const tap = this.canvasTap;
    this.canvasTap = null;
    if (!tap || e.pointerId !== tap.id) return;
    if (this.throwUiOpen) return;
    const dt = performance.now() - tap.t;
    const dist = Math.hypot(e.clientX - tap.x, e.clientY - tap.y);
    // Require a short, mostly-stationary tap (not a drag)
    if (dt > 450 || dist > 14) return;
    this.onCenterButton();
  };

  private onCanvasPointerCancel = () => {
    this.canvasTap = null;
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.code === "KeyR") this.resetDisc();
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
    this.canvas.removeEventListener("pointerdown", this.onCanvasPointerDown);
    this.canvas.removeEventListener("pointerup", this.onCanvasPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onCanvasPointerCancel);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("resize", this.onResize);
    this.controls.dispose();
    this.moveStick.dispose();
    this.lookStick.dispose();
    this.throwPad.dispose();
    this.discBag.dispose();
    disposeDiscGeometries();
    this.renderer.dispose();
  }
}
