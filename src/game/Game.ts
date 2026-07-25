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

  private readonly throwBtn: HTMLButtonElement;
  private readonly discBag: DiscBag;
  private readonly thumbEl: HTMLElement;
  private readonly thumbCanvas: HTMLCanvasElement;
  private readonly speedLabel: HTMLElement;

  constructor(canvas: HTMLCanvasElement) {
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
      200,
    );

    this.scene.background = new THREE.Color("#c5d6c8");
    this.scene.fog = new THREE.Fog("#c5d6c8", 40, 110);

    this.world.defaultContactMaterial.friction = 0.005;
    this.world.defaultContactMaterial.restitution = 0.1;
    this.world.broadphase = new CANNON.SAPBroadphase(this.world);

    this.buildLights();
    this.terrain = this.buildGroundAndObstacles();

    this.discMat = new THREE.MeshStandardMaterial({
      color: DEFAULT_DISC.color,
      roughness: 0.42,
      metalness: 0.08,
      vertexColors: true,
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
    const ambient = new THREE.AmbientLight(0xaabbcc, 0.7);
    this.scene.add(ambient);
    const sun = new THREE.DirectionalLight(0xffffff, 0.85);
    sun.position.set(-10, 40, 20);
    this.scene.add(sun);
  }

  private buildGroundAndObstacles(): Terrain {
    const terrain = createTerrain();
    this.scene.add(terrain.mesh);
    this.world.addBody(terrain.body);

    const boxMat = new THREE.MeshStandardMaterial({
      color: "#8b7355",
      roughness: 0.85,
    });

    const obstacles: {
      size: [number, number, number];
      xz: [number, number];
    }[] = [
      { size: [1.2, 1.6, 3.5], xz: [-3.5, -8] },
      { size: [2.5, 2.2, 1.0], xz: [4, -12] },
      { size: [1.0, 3.0, 1.0], xz: [0.5, -18] },
    ];

    for (const o of obstacles) {
      const [x, z] = o.xz;
      const y = terrain.sampleHeight(x, z) + o.size[1] / 2;
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(...o.size),
        boxMat,
      );
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.scene.add(mesh);

      const body = new CANNON.Body({
        type: CANNON.Body.STATIC,
        shape: new CANNON.Box(
          new CANNON.Vec3(o.size[0] / 2, o.size[1] / 2, o.size[2] / 2),
        ),
        position: new CANNON.Vec3(x, y, z),
      });
      this.world.addBody(body);
    }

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

    drawThrowThumbnail(
      this.thumbCanvas,
      result.path,
      result.padWidth,
      result.padHeight,
    );
    this.speedLabel.textContent = `${getThrowVelocity(result.power, MAX_THROW_VELOCITY).toFixed(1)} m/s`;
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

    const lim = this.terrain.size * 0.5 - 1.5;
    this.playerPos.x = Math.min(lim, Math.max(-lim, this.playerPos.x));
    this.playerPos.z = Math.min(lim, Math.max(-lim, this.playerPos.z));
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
    }

    this.world.step(1 / 60, dt, 3);

    if (this.didThrow) {
      this.flight.lockSpin(this.discBody);
    } else {
      this.holdDiscInHand();
    }

    this.syncDiscMesh();
    this.renderer.render(this.scene, this.camera);
  }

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
