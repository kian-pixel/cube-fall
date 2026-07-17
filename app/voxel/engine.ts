import * as THREE from "three";
import { PointerLockControls } from "three/addons/controls/PointerLockControls.js";
import {
  ITEM_DEFINITIONS,
  QUEST_LABELS,
  RECIPES,
  addItem,
  advanceQuest,
  applyDeathPenalty,
  attackDamage,
  bossPhase,
  canCraft,
  consumeSelected,
  countItem,
  craft,
  damageSelectedTool,
  difficultyDamageMultiplier,
  difficultyHungerMultiplier,
  grantBossReward,
  grantRuinReward,
  itemForBlock,
  miningSeconds,
  removeItem,
  xpLevel,
  type Recipe,
} from "./game-rules";
import { findBossRestorePoint } from "./boss-restoration";
import { biomeAt, getStructureSites, isBreakable, isCollidable } from "./generation";
import { ATLAS_COLUMNS, ATLAS_ROWS, type ChunkMeshData, type MeshLayer } from "./mesher";
import { PatchSaveTracker } from "./patch-save-tracker";
import { playerAabbCollides, voxelRaycast } from "./physics";
import {
  BlockId,
  CHUNK_SIZE,
  WORLD_HEIGHT,
  blockIndex,
  chunkKey,
  type ChunkPatch,
  type GameCommand,
  type GameEvent,
  type GraphicsQuality,
  type DeviceSettings,
  type InventorySlot,
  type ItemId,
  type PlayerInputFrame,
  type PlayerSnapshot,
  type SimulationTransport,
  type UiSnapshot,
  type Vec3,
  type WorldManifest,
  type MobKind,
} from "./types";

type ChunkRuntime = {
  key: string;
  cx: number;
  cz: number;
  blocks: Uint8Array;
  meshes: THREE.Mesh[];
  lights: THREE.PointLight[];
};

type MobRuntime = {
  id: string;
  kind: MobKind;
  health: number;
  maxHealth: number;
  position: THREE.Vector3;
  group: THREE.Group;
  hostile: boolean;
  attackCooldown: number;
  telegraph: number;
  attackKind: number;
  indicator?: THREE.Mesh;
};

type EffectBurst = {
  points: THREE.Points;
  velocity: Float32Array;
  life: number;
  total: number;
};

type WorkerResponse = {
  type: "generated" | "remeshed";
  requestId: number;
  cx: number;
  cz: number;
  blocks?: Uint8Array;
  mesh: ChunkMeshData;
};

export type GamePanel = "inventory" | "craft" | "pause" | "death";

export type VoxelEngineOptions = {
  canvas: HTMLCanvasElement;
  manifest: WorldManifest;
  player: PlayerSnapshot;
  patches: ChunkPatch[];
  quality: GraphicsQuality;
  reducedEffects: boolean;
  deviceSettings: DeviceSettings;
  onSnapshot: (snapshot: UiSnapshot) => void;
  onToast: (message: string) => void;
  onPanel: (panel: GamePanel, station?: Recipe["station"]) => void;
  onSaveRequested: () => void;
  onCombatFeedback: (kind: "hit" | "hurt", value: number) => void;
  onSubtitle: (message: string) => void;
};

const QUALITY_CONFIG = {
  low: { radius: 3, shadow: 0, pixelRatio: 1 },
  medium: { radius: 5, shadow: 1024, pixelRatio: 1.45 },
  high: { radius: 7, shadow: 2048, pixelRatio: 2 },
} as const;

const PLAYER_RADIUS = 0.32;
const PLAYER_HEIGHT = 1.75;
const EYE_HEIGHT = 1.62;

function floorDiv(value: number, divisor: number) {
  return Math.floor(value / divisor);
}

function modulo(value: number, divisor: number) {
  return ((value % divisor) + divisor) % divisor;
}

function makeLayerGeometry(layer: MeshLayer) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(layer.positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(layer.normals, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(layer.uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(layer.indices, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

function makeAtlasTexture() {
  const tileSize = 32;
  const canvas = document.createElement("canvas");
  canvas.width = ATLAS_COLUMNS * tileSize;
  canvas.height = ATLAS_ROWS * tileSize;
  const context = canvas.getContext("2d")!;
  const colors = [
    "#6f9c3f", "#5b7f37", "#76513a", "#777d7b", "#c9ae69", "#397fa8", "#dce8e8", "#76502f",
    "#9a6735", "#3e7b3c", "#454b4a", "#8f8274", "#a9763f", "#dd9b36", "#9a673b", "#c99554",
    "#626966", "#9f672f", "#bb5431", "#934d45", "#c4a84f", "#5b4b66", "#56c4c9", "#292c2d",
    "#a99373", "#455150", "#806d4a", "#7d4a35", "#99a7aa", "#47745e", "#9b714c", "#3b4746",
  ];
  const random = (tile: number, pixel: number) => {
    const value = Math.sin(tile * 181.7 + pixel * 73.19) * 43758.5453;
    return value - Math.floor(value);
  };
  for (let tile = 0; tile < colors.length; tile++) {
    const x = (tile % ATLAS_COLUMNS) * tileSize;
    const y = Math.floor(tile / ATLAS_COLUMNS) * tileSize;
    context.fillStyle = colors[tile];
    context.fillRect(x, y, tileSize, tileSize);
    for (let pixel = 0; pixel < 92; pixel++) {
      const px = x + Math.floor(random(tile, pixel) * tileSize);
      const py = y + Math.floor(random(tile + 19, pixel) * tileSize);
      const alpha = 0.08 + random(tile + 41, pixel) * 0.12;
      context.fillStyle = random(tile + 9, pixel) > 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`;
      context.fillRect(px, py, 2, 2);
    }
    context.strokeStyle = "rgba(10,14,13,.13)";
    context.strokeRect(x + 0.5, y + 0.5, tileSize - 1, tileSize - 1);
  }
  const accent = (tile: number, color: string, points: Array<[number, number]>) => {
    const x = (tile % ATLAS_COLUMNS) * tileSize;
    const y = Math.floor(tile / ATLAS_COLUMNS) * tileSize;
    context.fillStyle = color;
    for (const [px, py] of points) context.fillRect(x + px, y + py, 5, 5);
  };
  accent(10, "#1e2222", [[5, 7], [19, 5], [12, 18], [23, 23]]);
  accent(11, "#b36f4b", [[5, 7], [19, 6], [13, 18], [24, 22]]);
  accent(22, "#b7ffff", [[4, 4], [12, 12], [20, 20], [20, 4], [4, 20]]);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestMipmapLinearFilter;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function clonePlayer(player: PlayerSnapshot): PlayerSnapshot {
  return {
    ...player,
    position: { ...player.position }, spawn: { ...player.spawn }, velocity: { ...player.velocity },
    inventory: player.inventory.map((slot) => ({ ...slot })),
    quest: { ...player.quest, ruinsFound: [...player.quest.ruinsFound] },
    boss: { ...player.boss }, discoveredChunks: [...player.discoveredChunks],
    achievements: [...(player.achievements ?? [])],
    containers: Object.fromEntries(Object.entries(player.containers ?? {}).map(([key, slots]) => [key, slots.map((slot) => ({ ...slot }))])),
    cropTimes: { ...(player.cropTimes ?? {}) },
  };
}

export class VoxelGameEngine implements SimulationTransport {
  private canvas: HTMLCanvasElement;
  private manifest: WorldManifest;
  private player: PlayerSnapshot;
  private initialPlayerWasNew: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(75, 1, 0.06, 420);
  private controls: PointerLockControls;
  private worker: Worker;
  private chunks = new Map<string, ChunkRuntime>();
  private desiredChunks = new Set<string>();
  private pending = new Set<string>();
  private loadQueue: Array<{ cx: number; cz: number }> = [];
  private requestId = 0;
  private patchMaps = new Map<string, Map<number, BlockId>>();
  private patchSaveTracker = new PatchSaveTracker();
  private atlasTexture: THREE.Texture;
  private opaqueMaterial: THREE.MeshStandardMaterial;
  private cutoutMaterial: THREE.MeshStandardMaterial;
  private waterMaterial: THREE.MeshPhysicalMaterial;
  private sun = new THREE.DirectionalLight("#fff0cf", 2.3);
  private moon = new THREE.DirectionalLight("#b9c9ff", 0.25);
  private ambient = new THREE.HemisphereLight("#b8d9ff", "#26302b", 1.1);
  private rain: THREE.Points;
  private rainPositions: Float32Array;
  private toolView = new THREE.Group();
  private mobsRoot = new THREE.Group();
  private mobs = new Map<string, MobRuntime>();
  private effects: EffectBurst[] = [];
  private bossSerial = 0;
  private mobSerial = 0;
  private keys = new Set<string>();
  private leftDown = false;
  private paused = false;
  private destroyed = false;
  private animation = 0;
  private lastTime = 0;
  private accumulator = 0;
  private uiAccumulator = 0;
  private survivalAccumulator = 0;
  private hungerAccumulator = 0;
  private mobSpawnAccumulator = 0;
  private chunkAccumulator = 0;
  private weatherAccumulator = 0;
  private nextWeatherAt = 48;
  private grounded = false;
  private previousVerticalVelocity = 0;
  private dashTime = 0;
  private dashCooldown = 0;
  private invulnerable = 0;
  private staminaDelay = 0;
  private attackCooldown = 0;
  private swing = 0;
  private cameraShake = 0;
  private footstepAccumulator = 0;
  private thunderAccumulator = 0;
  private miningTarget = "";
  private miningProgress = 0;
  private currentStation: Recipe["station"] = "hand";
  private frameCounter = 0;
  private fps = 60;
  private fpsTimer = 0;
  private lowFpsDuration = 0;
  private requestedQuality: GraphicsQuality;
  private quality: "low" | "medium" | "high";
  private reducedEffects: boolean;
  private listeners = new Set<(event: GameEvent) => void>();
  private onSnapshot: VoxelEngineOptions["onSnapshot"];
  private onToast: VoxelEngineOptions["onToast"];
  private onPanel: VoxelEngineOptions["onPanel"];
  private onSaveRequested: VoxelEngineOptions["onSaveRequested"];
  private onCombatFeedback: VoxelEngineOptions["onCombatFeedback"];
  private onSubtitle: VoxelEngineOptions["onSubtitle"];
  private resizeObserver: ResizeObserver;
  private audio: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private effectsGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private musicOsc: OscillatorNode | null = null;
  private soundEnabled = true;
  private deviceSettings: DeviceSettings;
  private spawnPlaced = false;
  private activeChestKey: string | null = null;
  private qaInputActive = false;
  private gamepadButtons = new Set<number>();

  constructor(options: VoxelEngineOptions) {
    this.canvas = options.canvas;
    this.manifest = options.manifest;
    this.player = clonePlayer(options.player);
    this.initialPlayerWasNew = this.player.discoveredChunks.length === 0;
    this.requestedQuality = options.quality;
    this.quality = options.quality === "auto" ? "medium" : options.quality;
    this.reducedEffects = options.reducedEffects;
    this.deviceSettings = structuredClone(options.deviceSettings);
    this.onSnapshot = options.onSnapshot;
    this.onToast = options.onToast;
    this.onPanel = options.onPanel;
    this.onSaveRequested = options.onSaveRequested;
    this.onCombatFeedback = options.onCombatFeedback;
    this.onSubtitle = options.onSubtitle;
    for (const patch of options.patches) this.patchMaps.set(patch.key, new Map(patch.edits));

    this.atlasTexture = makeAtlasTexture();
    this.opaqueMaterial = new THREE.MeshStandardMaterial({ map: this.atlasTexture, roughness: 0.88, metalness: 0.02 });
    this.cutoutMaterial = new THREE.MeshStandardMaterial({ map: this.atlasTexture, roughness: 0.82, alphaTest: 0.18, side: THREE.DoubleSide });
    this.waterMaterial = new THREE.MeshPhysicalMaterial({ map: this.atlasTexture, color: "#75bcd8", transparent: true, opacity: 0.58, roughness: 0.22, metalness: 0.04, transmission: 0.05, depthWrite: false });
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: this.quality !== "low", powerPreference: "high-performance" });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.98;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.setAnimationLoop(null);
    this.controls = new PointerLockControls(this.camera, this.canvas);
    this.controls.pointerSpeed = this.deviceSettings.mouseSensitivity;
    this.camera.fov = this.deviceSettings.fov;
    this.camera.updateProjectionMatrix();

    this.scene.background = new THREE.Color("#77a9bd");
    this.scene.fog = new THREE.Fog("#77a9bd", 45, QUALITY_CONFIG[this.quality].radius * CHUNK_SIZE * 1.15);
    this.scene.add(this.ambient, this.sun, this.moon, this.camera, this.mobsRoot);
    this.sun.castShadow = true;
    this.sun.shadow.camera.near = 0.5;
    this.sun.shadow.camera.far = 120;
    this.sun.shadow.camera.left = -42;
    this.sun.shadow.camera.right = 42;
    this.sun.shadow.camera.top = 42;
    this.sun.shadow.camera.bottom = -42;
    this.sun.shadow.bias = -0.00055;
    this.sun.shadow.radius = 2.25;
    this.sun.shadow.blurSamples = 8;
    this.moon.castShadow = false;
    this.configureQuality();
    this.createToolView();
    const rain = this.createRain();
    this.rain = rain.points;
    this.rainPositions = rain.positions;
    this.scene.add(this.rain);

    this.worker = new Worker(new URL("./voxel-worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => this.handleWorker(event.data);
    this.worker.onerror = () => this.toast("区块生成遇到问题，正在重试");

    this.canvas.addEventListener("mousedown", this.handleMouseDown);
    this.canvas.addEventListener("mouseup", this.handleMouseUp);
    this.canvas.addEventListener("contextmenu", this.handleContextMenu);
    window.addEventListener("keydown", this.handleKeyDown, { passive: false });
    window.addEventListener("keyup", this.handleKeyUp);
    this.controls.addEventListener("lock", this.handleLock);
    this.controls.addEventListener("unlock", this.handleUnlock);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.canvas);
    this.resize();
    this.refreshDesiredChunks(true);
    this.animation = requestAnimationFrame(this.frame);
  }

  private configureQuality() {
    const config = QUALITY_CONFIG[this.quality];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, config.pixelRatio));
    this.renderer.shadowMap.enabled = config.shadow > 0;
    this.sun.castShadow = config.shadow > 0;
    this.sun.shadow.mapSize.set(Math.max(1, config.shadow), Math.max(1, config.shadow));
    this.camera.far = Math.max(150, config.radius * CHUNK_SIZE * 1.55);
    this.camera.updateProjectionMatrix();
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.near = config.radius * CHUNK_SIZE * 0.42;
      this.scene.fog.far = config.radius * CHUNK_SIZE * 1.3;
    }
    this.resize();
  }

  private resize() {
    const width = Math.max(1, this.canvas.clientWidth);
    const height = Math.max(1, this.canvas.clientHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  private createToolView() {
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.48, 0.16), new THREE.MeshStandardMaterial({ color: "#c7885c", roughness: 0.9 }));
    hand.position.set(0.46, -0.38, -0.72);
    hand.rotation.z = -0.2;
    hand.castShadow = false;
    const item = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.62, 0.13), new THREE.MeshStandardMaterial({ color: "#9aa4a0", roughness: 0.7 }));
    item.position.set(0.37, -0.18, -0.73);
    item.rotation.z = -0.52;
    item.name = "held-item";
    this.toolView.add(hand, item);
    this.camera.add(this.toolView);
  }

  private createRain() {
    const count = this.quality === "low" ? 220 : this.quality === "high" ? 720 : 420;
    const positions = new Float32Array(count * 3);
    for (let index = 0; index < count; index++) {
      positions[index * 3] = (Math.random() - 0.5) * 54;
      positions[index * 3 + 1] = Math.random() * 34;
      positions[index * 3 + 2] = (Math.random() - 0.5) * 54;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const material = new THREE.PointsMaterial({ color: "#cbe8f4", size: 0.09, transparent: true, opacity: 0.72, depthWrite: false });
    const points = new THREE.Points(geometry, material);
    points.visible = false;
    points.frustumCulled = false;
    return { points, positions };
  }

  private handleMouseDown = (event: MouseEvent) => {
    if ((!this.controls.isLocked && !this.qaInputActive) || this.paused) return;
    this.ensureAudio();
    if (event.button === 0) {
      this.leftDown = true;
      if (this.tryAttack()) this.leftDown = false;
    }
    if (event.button === 2) this.useSelected();
  };

  private handleMouseUp = (event: MouseEvent) => {
    if (event.button === 0) {
      this.leftDown = false;
      this.miningTarget = "";
      this.miningProgress = 0;
    }
  };

  private handleContextMenu = (event: MouseEvent) => event.preventDefault();

  private actionDown(action: keyof DeviceSettings["bindings"]) {
    const code = this.deviceSettings.bindings[action];
    if (this.keys.has(code)) return true;
    if (action === "forward") return this.keys.has("ArrowUp");
    if (action === "backward") return this.keys.has("ArrowDown");
    if (action === "left") return this.keys.has("ArrowLeft");
    if (action === "right") return this.keys.has("ArrowRight");
    return false;
  }

  private handleKeyDown = (event: KeyboardEvent) => {
    const code = event.code;
    if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(code)) event.preventDefault();
    if (event.repeat && [this.deviceSettings.bindings.interact, this.deviceSettings.bindings.craft, this.deviceSettings.bindings.inventory, this.deviceSettings.bindings.dodge].includes(code)) return;
    this.keys.add(code);
    if (/^Digit[1-9]$/.test(code)) this.selectHotbar(Number(code.slice(5)) - 1);
    if (code === this.deviceSettings.bindings.inventory) this.openPanel("inventory");
    if (code === this.deviceSettings.bindings.craft) this.openPanel("craft", "hand");
    if (code === this.deviceSettings.bindings.interact) this.interact();
    if (code === this.deviceSettings.bindings.dodge) this.tryDodge();
    if (code === "F5") this.onSaveRequested();
  };

  private handleKeyUp = (event: KeyboardEvent) => this.keys.delete(event.code);

  private pollGamepad(dt: number) {
    const pad = typeof navigator !== "undefined" && navigator.getGamepads ? navigator.getGamepads()[0] : null;
    if (!pad) {
      this.gamepadButtons.clear();
      return null;
    }
    const deadzone = (value = 0) => Math.abs(value) < 0.16 ? 0 : value;
    const moveX = deadzone(pad.axes[0]);
    const moveY = deadzone(pad.axes[1]);
    const lookX = deadzone(pad.axes[2]);
    const lookY = deadzone(pad.axes[3]);
    if (lookX || lookY) {
      this.camera.rotation.order = "YXZ";
      this.camera.rotation.y -= lookX * dt * 2.2 * this.deviceSettings.mouseSensitivity;
      this.camera.rotation.x = THREE.MathUtils.clamp(this.camera.rotation.x - lookY * dt * 1.8 * this.deviceSettings.mouseSensitivity, -Math.PI * 0.48, Math.PI * 0.48);
    }
    const pressed = new Set<number>();
    pad.buttons.forEach((button, index) => { if (button.pressed || button.value > 0.55) pressed.add(index); });
    const justPressed = (index: number) => pressed.has(index) && !this.gamepadButtons.has(index);
    if (justPressed(1)) this.tryDodge();
    if (justPressed(2)) this.interact();
    if (justPressed(3)) this.openPanel("inventory");
    if (justPressed(7)) {
      this.leftDown = !this.tryAttack();
    } else if (!pressed.has(7) && this.gamepadButtons.has(7)) {
      this.leftDown = false;
      this.miningTarget = "";
      this.miningProgress = 0;
    }
    if (justPressed(6)) this.useSelected();
    this.gamepadButtons = pressed;
    return { moveX, moveY, jump: pressed.has(0), sprint: pressed.has(10) };
  }

  private handleLock = () => {
    this.paused = false;
    this.ensureAudio();
    this.emitSnapshot();
  };

  private handleUnlock = () => {
    this.keys.clear();
    this.leftDown = false;
    if (!this.destroyed && !this.paused) this.onPanel("pause");
    this.emitSnapshot();
  };

  private frame = (now: number) => {
    if (this.destroyed) return;
    const dt = this.lastTime ? Math.min(0.1, (now - this.lastTime) / 1000) : 0;
    this.lastTime = now;
    this.accumulator += dt;
    this.fpsTimer += dt;
    this.frameCounter++;
    while (this.accumulator >= 1 / 60) {
      this.fixedUpdate(1 / 60);
      this.accumulator -= 1 / 60;
    }
    this.renderUpdate(dt);
    if (this.fpsTimer >= 1) {
      this.fps = Math.round(this.frameCounter / this.fpsTimer);
      this.frameCounter = 0;
      this.fpsTimer = 0;
      if (this.requestedQuality === "auto" && this.fps < 45 && this.quality !== "low") {
        this.lowFpsDuration += 1;
        if (this.lowFpsDuration >= 5) {
          this.setQuality(this.quality === "high" ? "medium" : "low", true);
          this.lowFpsDuration = 0;
          this.toast("已自动降低画质，保持流畅探索");
        }
      } else this.lowFpsDuration = 0;
    }
    this.renderer.render(this.scene, this.camera);
    this.animation = requestAnimationFrame(this.frame);
  };

  private fixedUpdate(dt: number) {
    this.uiAccumulator += dt;
    this.chunkAccumulator += dt;
    this.mobSpawnAccumulator += dt;
    this.weatherAccumulator += dt;
    this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    this.dashCooldown = Math.max(0, this.dashCooldown - dt);
    this.invulnerable = Math.max(0, this.invulnerable - dt);
    this.staminaDelay = Math.max(0, this.staminaDelay - dt);
    if (!this.paused && (this.controls.isLocked || this.qaInputActive)) {
      this.updatePlayer(dt);
      this.updateSurvival(dt);
      this.updateMining(dt);
      this.updateMobs(dt);
      this.updateWorldClock(dt);
    }
    if (this.chunkAccumulator >= 0.75) {
      this.chunkAccumulator = 0;
      this.refreshDesiredChunks(false);
    }
    this.pumpChunkQueue();
    if (this.mobSpawnAccumulator >= 6) {
      this.mobSpawnAccumulator = 0;
      this.spawnAmbientMob();
    }
    if (this.uiAccumulator >= 0.1) {
      this.uiAccumulator = 0;
      this.emitSnapshot();
    }
  }

  private updatePlayer(dt: number) {
    const position = this.player.position;
    const velocity = this.player.velocity;
    const inWater = this.getBlock(Math.floor(position.x), Math.floor(position.y + 0.8), Math.floor(position.z)) === BlockId.Water;
    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);
    forward.y = 0;
    if (forward.lengthSq() < 0.001) forward.set(0, 0, -1);
    forward.normalize();
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
    const input = new THREE.Vector3();
    if (this.actionDown("forward")) input.add(forward);
    if (this.actionDown("backward")) input.sub(forward);
    if (this.actionDown("right")) input.add(right);
    if (this.actionDown("left")) input.sub(right);
    const gamepad = this.pollGamepad(dt);
    if (gamepad) input.addScaledVector(right, gamepad.moveX).addScaledVector(forward, -gamepad.moveY);
    if (input.lengthSq() > 0) input.normalize();
    const sprinting = (this.actionDown("sprint") || Boolean(gamepad?.sprint)) && input.lengthSq() > 0 && this.player.stamina > 0 && !inWater;
    if (sprinting) {
      this.player.stamina = Math.max(0, this.player.stamina - 10 * dt);
      this.staminaDelay = 0.75;
    }
    if (this.dashTime > 0) {
      this.dashTime -= dt;
    } else {
      const speed = inWater ? 2.6 : sprinting ? 7 : 4.4;
      velocity.x += (input.x * speed - velocity.x) * Math.min(1, dt * 13);
      velocity.z += (input.z * speed - velocity.z) * Math.min(1, dt * 13);
    }
    if (inWater) {
      velocity.y += ((this.actionDown("jump") || gamepad?.jump ? 4.2 : -0.5) - velocity.y) * Math.min(1, dt * 4);
    } else {
      velocity.y -= 20 * dt;
      if (this.grounded && (this.actionDown("jump") || Boolean(gamepad?.jump))) {
        velocity.y = 7.1;
        this.grounded = false;
        this.tone(260, 0.045, 0.025);
      }
    }
    this.previousVerticalVelocity = velocity.y;
    this.moveAxis("x", velocity.x * dt);
    this.moveAxis("z", velocity.z * dt);
    const wasGrounded = this.grounded;
    this.grounded = false;
    this.moveAxis("y", velocity.y * dt);
    this.grounded = this.collidesAt(position.x, position.y - 0.055, position.z);
    if (!wasGrounded && this.grounded && this.previousVerticalVelocity < -10) {
      const damage = Math.max(1, Math.floor((-this.previousVerticalVelocity - 8) * 0.65));
      this.damagePlayer(damage);
    }
    if (!wasGrounded && this.grounded) {
      this.tone(92, 0.045, 0.025);
      this.caption("脚步落地");
    }
    if (!this.grounded && position.y < 1) this.damagePlayer(20);
    if (this.staminaDelay <= 0 && !sprinting && this.dashTime <= 0) this.player.stamina = Math.min(100, this.player.stamina + 20 * dt);
    const discovered = chunkKey(floorDiv(position.x, CHUNK_SIZE), floorDiv(position.z, CHUNK_SIZE));
    if (!this.player.discoveredChunks.includes(discovered)) {
      this.player.discoveredChunks.push(discovered);
      if (this.player.discoveredChunks.length >= 12) this.unlockAchievement("pathfinder", "远行者");
    }
    const moving = Math.hypot(velocity.x, velocity.z) > 0.8 && this.grounded;
    this.footstepAccumulator = moving ? this.footstepAccumulator + dt : 0;
    if (this.footstepAccumulator >= (sprinting ? 0.32 : 0.46)) {
      this.footstepAccumulator = 0;
      this.tone(this.getBlock(Math.floor(position.x), Math.floor(position.y - 0.1), Math.floor(position.z)) === BlockId.Stone ? 105 : 145, 0.035, 0.012);
    }
    this.camera.position.set(position.x, position.y + EYE_HEIGHT, position.z);
    this.sun.position.set(position.x + 36, position.y + 54, position.z + 22);
    this.sun.target.position.set(position.x, position.y, position.z);
    if (!this.sun.target.parent) this.scene.add(this.sun.target);
  }

  private moveAxis(axis: "x" | "y" | "z", amount: number) {
    if (Math.abs(amount) < 0.000001) return;
    const position = this.player.position;
    const next = { ...position, [axis]: position[axis] + amount };
    if (!this.collidesAt(next.x, next.y, next.z)) {
      position[axis] = next[axis];
      return;
    }
    if (axis !== "y" && this.grounded && !this.collidesAt(next.x, next.y + 0.58, next.z)) {
      position[axis] = next[axis];
      position.y += 0.58;
      return;
    }
    this.player.velocity[axis] = 0;
  }

  private collidesAt(x: number, y: number, z: number) {
    return playerAabbCollides({ x, y, z }, PLAYER_RADIUS, PLAYER_HEIGHT, (bx, by, bz) => this.getBlock(bx, by, bz), isCollidable);
  }

  private updateSurvival(dt: number) {
    this.survivalAccumulator += dt;
    this.hungerAccumulator += dt;
    const hungerPeriod = 26 / difficultyHungerMultiplier(this.manifest.settings.difficulty);
    if (this.hungerAccumulator >= hungerPeriod) {
      this.hungerAccumulator = 0;
      if (this.player.hunger > 0) this.player.hunger = Math.max(0, this.player.hunger - 1);
      else this.damagePlayer(1);
    }
    if (this.survivalAccumulator >= 5) {
      this.survivalAccumulator = 0;
      if (this.player.hunger >= 18 && this.player.health < 20) this.player.health = Math.min(20, this.player.health + 1);
      if (this.nearBeacon() && this.player.health < 20) this.player.health = Math.min(20, this.player.health + 1);
    }
  }

  private updateWorldClock(dt: number) {
    this.player.elapsed += dt;
    const daySeconds = this.manifest.settings.dayLengthMinutes * 60;
    const phase = (this.player.elapsed % daySeconds) / daySeconds;
    const angle = phase * Math.PI * 2 - Math.PI * 0.5;
    const daylight = Math.max(0.04, Math.sin(angle) * 0.5 + 0.5);
    this.sun.intensity = 0.12 + daylight * 2.5;
    this.moon.intensity = 0.08 + (1 - daylight) * 0.5;
    this.ambient.intensity = 0.28 + daylight * 0.95;
    const dayColor = new THREE.Color("#75aebf");
    const duskColor = new THREE.Color("#bf765e");
    const nightColor = new THREE.Color("#101b2d");
    const sky = daylight > 0.28 ? duskColor.clone().lerp(dayColor, Math.min(1, (daylight - 0.28) * 2.5)) : nightColor.clone().lerp(duskColor, daylight / 0.28);
    if (this.player.weather === "storm") sky.multiplyScalar(0.5);
    else if (this.player.weather === "rain") sky.multiplyScalar(0.72);
    this.scene.background = sky;
    if (this.scene.fog instanceof THREE.Fog) this.scene.fog.color.copy(sky);
    this.waterMaterial.opacity = 0.48 + daylight * 0.16;
    if (this.manifest.settings.weatherFrequency > 0 && this.weatherAccumulator >= this.nextWeatherAt / this.manifest.settings.weatherFrequency) {
      this.weatherAccumulator = 0;
      const roll = Math.abs(Math.sin((this.player.elapsed + this.manifest.seed) * 0.017));
      const biome = biomeAt(Math.round(this.player.position.x), Math.round(this.player.position.z), this.manifest.settings);
      this.player.weather = roll > 0.86 ? "storm" : roll > 0.6 ? (biome === "雪峰" ? "snow" : "rain") : "clear";
      this.nextWeatherAt = 48 + roll * 72;
      this.toast(this.player.weather === "clear" ? "云层散去，天空转晴" : this.player.weather === "storm" ? "雷暴正在逼近" : this.player.weather === "snow" ? "雪幕落向群峰" : "细雨开始落下");
    }
    this.rain.visible = this.player.weather !== "clear";
    this.thunderAccumulator = this.player.weather === "storm" ? this.thunderAccumulator + dt : 0;
    if (this.thunderAccumulator >= 13) {
      this.thunderAccumulator = 0;
      this.tone(46, 0.55, 0.06);
      this.caption("远处雷鸣");
      if (!this.reducedEffects) this.cameraShake = Math.max(this.cameraShake, 0.12);
    }
    if (this.musicOsc) this.musicOsc.frequency.setTargetAtTime(daylight < 0.25 ? 98 : 146, this.audio!.currentTime, 1.5);
  }

  private renderUpdate(dt: number) {
    this.swing = Math.max(0, this.swing - dt * 4.4);
    const swingAmount = Math.sin((1 - this.swing) * Math.PI) * (this.swing > 0 ? 1 : 0);
    this.toolView.rotation.x = -swingAmount * 0.85;
    this.toolView.rotation.z = swingAmount * 0.32;
    const bob = this.controls.isLocked && this.grounded ? Math.sin(this.player.elapsed * 9) * Math.min(0.018, Math.hypot(this.player.velocity.x, this.player.velocity.z) * 0.003) : 0;
    this.toolView.position.y = bob;
    this.cameraShake = Math.max(0, this.cameraShake - dt * 2.8);
    this.camera.rotation.z += ((this.cameraShake > 0 && !this.reducedEffects ? Math.sin(this.player.elapsed * 72) * this.cameraShake * 0.035 : 0) - this.camera.rotation.z) * Math.min(1, dt * 18);
    for (let burstIndex = this.effects.length - 1; burstIndex >= 0; burstIndex--) {
      const burst = this.effects[burstIndex];
      burst.life -= dt;
      const attribute = burst.points.geometry.getAttribute("position") as THREE.BufferAttribute;
      const positions = attribute.array as Float32Array;
      for (let index = 0; index < positions.length; index += 3) {
        burst.velocity[index + 1] -= 8.5 * dt;
        positions[index] += burst.velocity[index] * dt;
        positions[index + 1] += burst.velocity[index + 1] * dt;
        positions[index + 2] += burst.velocity[index + 2] * dt;
      }
      attribute.needsUpdate = true;
      (burst.points.material as THREE.PointsMaterial).opacity = Math.max(0, burst.life / burst.total);
      if (burst.life <= 0) {
        this.scene.remove(burst.points);
        burst.points.geometry.dispose();
        (burst.points.material as THREE.Material).dispose();
        this.effects.splice(burstIndex, 1);
      }
    }
    if (this.rain.visible) {
      for (let index = 0; index < this.rainPositions.length; index += 3) {
        this.rainPositions[index + 1] -= dt * (this.player.weather === "snow" ? 3 : 19);
        if (this.rainPositions[index + 1] < -2) this.rainPositions[index + 1] = 32;
      }
      (this.rain.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
      this.rain.position.set(this.player.position.x, this.player.position.y + 4, this.player.position.z);
    }
    this.waterMaterial.color.offsetHSL(0, 0, Math.sin(this.player.elapsed * 0.7) * 0.002);
  }

  private refreshDesiredChunks(force: boolean) {
    const radius = QUALITY_CONFIG[this.quality].radius;
    const centerX = floorDiv(this.player.position.x, CHUNK_SIZE);
    const centerZ = floorDiv(this.player.position.z, CHUNK_SIZE);
    const next = new Set<string>();
    const queue: Array<{ cx: number; cz: number; distance: number }> = [];
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        if (dx * dx + dz * dz > radius * radius + 2) continue;
        const cx = centerX + dx;
        const cz = centerZ + dz;
        const key = chunkKey(cx, cz);
        next.add(key);
        if (!this.chunks.has(key) && !this.pending.has(key)) queue.push({ cx, cz, distance: dx * dx + dz * dz });
      }
    }
    queue.sort((a, b) => a.distance - b.distance);
    if (force) this.loadQueue = queue.map(({ cx, cz }) => ({ cx, cz }));
    else {
      const queued = new Set(this.loadQueue.map((item) => chunkKey(item.cx, item.cz)));
      for (const item of queue) if (!queued.has(chunkKey(item.cx, item.cz))) this.loadQueue.push({ cx: item.cx, cz: item.cz });
    }
    this.desiredChunks = next;
    for (const [key, chunk] of this.chunks) {
      const distance = Math.max(Math.abs(chunk.cx - centerX), Math.abs(chunk.cz - centerZ));
      if (distance <= radius + 2) continue;
      this.disposeChunk(chunk);
      this.chunks.delete(key);
    }
    this.pumpChunkQueue();
  }

  private pumpChunkQueue() {
    while (this.pending.size < 3 && this.loadQueue.length) {
      const next = this.loadQueue.shift()!;
      const key = chunkKey(next.cx, next.cz);
      if (this.chunks.has(key) || this.pending.has(key) || !this.desiredChunks.has(key)) continue;
      this.pending.add(key);
      const patchMap = this.patchMaps.get(key);
      const patch = patchMap ? { worldId: this.manifest.id, key, edits: [...patchMap.entries()], updatedAt: Date.now() } : undefined;
      this.worker.postMessage({ type: "generate", requestId: ++this.requestId, cx: next.cx, cz: next.cz, settings: this.manifest.settings, patch });
    }
  }

  private handleWorker(response: WorkerResponse) {
    if (this.destroyed) return;
    const key = chunkKey(response.cx, response.cz);
    if (response.type === "generated" && response.blocks) {
      this.pending.delete(key);
      if (!this.desiredChunks.has(key)) {
        this.pumpChunkQueue();
        return;
      }
      const existing = this.chunks.get(key);
      if (existing) this.disposeChunk(existing);
      const chunk: ChunkRuntime = { key, cx: response.cx, cz: response.cz, blocks: new Uint8Array(response.blocks), meshes: [], lights: [] };
      chunk.meshes = this.createChunkMeshes(chunk, response.mesh);
      chunk.lights = this.createChunkLights(chunk);
      this.chunks.set(key, chunk);
      if (!this.spawnPlaced && this.initialPlayerWasNew && key === "0,0") this.placeInitialSpawn();
      this.restoreActiveBossIfReady();
      this.pumpChunkQueue();
      return;
    }
    const chunk = this.chunks.get(key);
    if (!chunk) return;
    for (const mesh of chunk.meshes) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
    }
    chunk.meshes = this.createChunkMeshes(chunk, response.mesh);
  }

  private createChunkMeshes(chunk: ChunkRuntime, meshData: ChunkMeshData) {
    const result: THREE.Mesh[] = [];
    const add = (layer: MeshLayer, material: THREE.Material, name: string) => {
      if (!layer.positions.length) return;
      const mesh = new THREE.Mesh(makeLayerGeometry(layer), material);
      mesh.position.set(chunk.cx * CHUNK_SIZE, 0, chunk.cz * CHUNK_SIZE);
      mesh.name = `${chunk.key}:${name}`;
      mesh.userData.chunkKey = chunk.key;
      mesh.userData.layer = name;
      mesh.receiveShadow = name !== "water";
      mesh.castShadow = name === "opaque" && this.quality === "high";
      this.scene.add(mesh);
      result.push(mesh);
    };
    add(meshData.opaque, this.opaqueMaterial, "opaque");
    add(meshData.cutout, this.cutoutMaterial, "cutout");
    add(meshData.water, this.waterMaterial, "water");
    return result;
  }

  private createChunkLights(chunk: ChunkRuntime) {
    const lights: THREE.PointLight[] = [];
    for (let y = 0; y < WORLD_HEIGHT && lights.length < 8; y++) {
      for (let z = 0; z < CHUNK_SIZE && lights.length < 8; z++) {
        for (let x = 0; x < CHUNK_SIZE && lights.length < 8; x++) {
          const block = chunk.blocks[blockIndex(x, y, z)] as BlockId;
          if (block !== BlockId.Torch && block !== BlockId.Campfire && block !== BlockId.Beacon) continue;
          const beacon = block === BlockId.Beacon;
          const light = new THREE.PointLight(beacon ? "#83f0e7" : block === BlockId.Campfire ? "#ff7138" : "#ffc65b", beacon ? 4.8 : 2.2, beacon ? 24 : 10, 1.8);
          light.position.set(chunk.cx * CHUNK_SIZE + x + 0.5, y + 1.15, chunk.cz * CHUNK_SIZE + z + 0.5);
          light.castShadow = false;
          this.scene.add(light);
          lights.push(light);
        }
      }
    }
    return lights;
  }

  private refreshChunkLights(chunk: ChunkRuntime) {
    for (const light of chunk.lights) this.scene.remove(light);
    chunk.lights = this.createChunkLights(chunk);
  }

  private disposeChunk(chunk: ChunkRuntime) {
    for (const mesh of chunk.meshes) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
    }
    for (const light of chunk.lights) this.scene.remove(light);
  }

  private placeInitialSpawn() {
    const y = this.findSurface(0, 0);
    if (y === null) return;
    this.player.position = { x: 0.5, y: y + 1.01, z: 0.5 };
    this.player.spawn = { ...this.player.position };
    this.player.velocity = { x: 0, y: 0, z: 0 };
    this.spawnPlaced = true;
    this.toast(`世界种子 #${this.manifest.seed} · 区块已苏醒`);
  }

  private findSurface(wx: number, wz: number) {
    for (let y = WORLD_HEIGHT - 2; y >= 1; y--) {
      const block = this.getBlock(wx, y, wz);
      if (isCollidable(block) && block !== BlockId.Leaves && block !== BlockId.Wood) return y;
    }
    return null;
  }

  private getBlock(wx: number, y: number, wz: number) {
    if (y < 0) return BlockId.Bedrock;
    if (y >= WORLD_HEIGHT) return BlockId.Air;
    const cx = floorDiv(wx, CHUNK_SIZE);
    const cz = floorDiv(wz, CHUNK_SIZE);
    const chunk = this.chunks.get(chunkKey(cx, cz));
    if (!chunk) return y <= this.manifest.settings.seaLevel ? BlockId.Stone : BlockId.Air;
    return chunk.blocks[blockIndex(modulo(wx, CHUNK_SIZE), y, modulo(wz, CHUNK_SIZE))] as BlockId;
  }

  private setBlock(wx: number, y: number, wz: number, block: BlockId) {
    if (y <= 0 || y >= WORLD_HEIGHT) return false;
    const cx = floorDiv(wx, CHUNK_SIZE);
    const cz = floorDiv(wz, CHUNK_SIZE);
    const key = chunkKey(cx, cz);
    const chunk = this.chunks.get(key);
    if (!chunk) return false;
    const index = blockIndex(modulo(wx, CHUNK_SIZE), y, modulo(wz, CHUNK_SIZE));
    if (chunk.blocks[index] === block) return false;
    chunk.blocks[index] = block;
    let patch = this.patchMaps.get(key);
    if (!patch) {
      patch = new Map();
      this.patchMaps.set(key, patch);
    }
    patch.set(index, block);
    this.patchSaveTracker.markDirty(key);
    this.requestRemesh(chunk);
    this.refreshChunkLights(chunk);
    const lx = modulo(wx, CHUNK_SIZE);
    const lz = modulo(wz, CHUNK_SIZE);
    if (lx === 0) this.requestRemesh(this.chunks.get(chunkKey(cx - 1, cz)));
    if (lx === CHUNK_SIZE - 1) this.requestRemesh(this.chunks.get(chunkKey(cx + 1, cz)));
    if (lz === 0) this.requestRemesh(this.chunks.get(chunkKey(cx, cz - 1)));
    if (lz === CHUNK_SIZE - 1) this.requestRemesh(this.chunks.get(chunkKey(cx, cz + 1)));
    this.emit({ type: "block_changed", position: { x: wx, y, z: wz }, block });
    return true;
  }

  private requestRemesh(chunk?: ChunkRuntime) {
    if (!chunk) return;
    this.worker.postMessage({ type: "remesh", requestId: ++this.requestId, cx: chunk.cx, cz: chunk.cz, blocks: chunk.blocks.slice() });
  }

  private blockRaycast() {
    const direction = new THREE.Vector3();
    this.camera.getWorldDirection(direction);
    return voxelRaycast(
      { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z },
      { x: direction.x, y: direction.y, z: direction.z },
      5,
      (x, y, z) => this.getBlock(x, y, z),
    );
  }

  private updateMining(dt: number) {
    if (!this.leftDown || this.attackCooldown > 0) return;
    const hit = this.blockRaycast();
    if (!hit || !isBreakable(hit.block)) {
      this.miningTarget = "";
      this.miningProgress = 0;
      return;
    }
    const key = `${hit.breakPosition.x},${hit.breakPosition.y},${hit.breakPosition.z}`;
    if (this.miningTarget !== key) {
      this.miningTarget = key;
      this.miningProgress = 0;
    }
    const slot = this.player.inventory[this.player.selectedSlot];
    const seconds = miningSeconds(hit.block, slot);
    if (!Number.isFinite(seconds)) {
      this.toast("需要石镐或铁镐才能开采铁矿");
      this.leftDown = false;
      return;
    }
    this.miningProgress += dt / seconds;
    if (this.miningProgress < 1) return;
    this.miningProgress = 0;
    this.miningTarget = "";
    this.breakBlock(hit.breakPosition, hit.block);
  }

  private breakBlock(position: Vec3, block: BlockId) {
    const blockKey = `${position.x},${position.y},${position.z}`;
    if (block === BlockId.Chest && this.player.containers[blockKey]?.some((slot) => slot.id)) {
      this.toast("先取出储物箱里的物品");
      return;
    }
    if (!this.setBlock(position.x, position.y, position.z, BlockId.Air)) return;
    const item = itemForBlock(block);
    if (item) {
      const added = addItem(this.player.inventory, item, 1);
      this.player.inventory = added.inventory;
      if (added.remaining) this.toast("背包已满，方块掉落在原地");
    }
    delete this.player.containers[blockKey];
    delete this.player.cropTimes[blockKey];
    const selected = this.player.inventory[this.player.selectedSlot];
    if (selected?.id && ITEM_DEFINITIONS[selected.id].tool) {
      const damaged = damageSelectedTool(this.player.inventory, this.player.selectedSlot, 1);
      this.player.inventory = damaged.inventory;
      if (damaged.broken) this.toast("工具耗尽了最后一点耐久");
    }
    this.player.mined++;
    this.player.xp += block === BlockId.IronOre ? 8 : block === BlockId.CoalOre ? 4 : 1;
    this.player.level = xpLevel(this.player.xp);
    if (block === BlockId.Wood) this.progress("wood_gathered");
    if (block === BlockId.IronOre) this.progress("iron_mined");
    this.swing = 1;
    this.spawnBurst(new THREE.Vector3(position.x + 0.5, position.y + 0.5, position.z + 0.5), block === BlockId.Leaves || block === BlockId.Grass ? "#78ad4c" : block === BlockId.Wood ? "#a36c3e" : "#9a9b91", 11);
    this.tone(block === BlockId.Stone || block === BlockId.IronOre ? 95 : 165, 0.055, 0.04);
    this.caption(block === BlockId.Wood ? "木屑迸裂" : "方块碎裂");
    this.emit({ type: "inventory_changed", inventory: this.player.inventory.map((slot) => ({ ...slot })) });
  }

  private useSelected() {
    const slot = this.player.inventory[this.player.selectedSlot];
    if (!slot?.id) return;
    const definition = ITEM_DEFINITIONS[slot.id];
    if (definition.food) {
      if (this.player.hunger >= 20 && (!definition.heal || this.player.health >= 20)) return this.toast("现在还不需要补给");
      this.player.hunger = Math.min(20, this.player.hunger + definition.food);
      if (definition.heal) this.player.health = Math.min(20, this.player.health + definition.heal);
      this.player.inventory = consumeSelected(this.player.inventory, this.player.selectedSlot).inventory;
      this.swing = 1;
      this.tone(330, 0.08, 0.035);
      this.caption("补给恢复体力");
      return;
    }
    if (definition.heal) {
      if (this.player.health >= 20) return this.toast("伤势已经恢复");
      this.player.health = Math.min(20, this.player.health + definition.heal);
      this.player.inventory = consumeSelected(this.player.inventory, this.player.selectedSlot).inventory;
      this.swing = 1;
      this.tone(410, 0.1, 0.03);
      this.caption("绷带收紧，伤势缓解");
      return;
    }
    if (definition.armor) {
      if (this.player.armorDurability > 0) return this.toast("你已经穿着锻铁护甲");
      this.player.armorDurability = definition.maxDurability ?? 180;
      this.player.inventory = consumeSelected(this.player.inventory, this.player.selectedSlot).inventory;
      this.unlockAchievement("armored", "披甲而行");
      this.toast("已装备锻铁护甲 · 伤害降低 35%");
      return;
    }
    if (definition.block === undefined) return;
    const hit = this.blockRaycast();
    if (!hit) return;
    const position = hit.placePosition;
    if (definition.block === BlockId.Crop && hit.block !== BlockId.Grass && hit.block !== BlockId.Dirt) return this.toast("小麦只能播种在草地或泥土上");
    if (this.blockIntersectsPlayer(position)) return this.toast("这里会挡住你");
    if (this.getBlock(position.x, position.y, position.z) !== BlockId.Air && this.getBlock(position.x, position.y, position.z) !== BlockId.Water) return;
    if (!this.setBlock(position.x, position.y, position.z, definition.block)) return;
    this.player.inventory = consumeSelected(this.player.inventory, this.player.selectedSlot).inventory;
    this.player.placed++;
    if (definition.block === BlockId.Workbench) this.progress("workbench_placed");
    if (definition.block === BlockId.Crop) this.player.cropTimes[`${position.x},${position.y},${position.z}`] = this.player.elapsed;
    if (definition.block === BlockId.Beacon) {
      this.progress("beacon_placed");
      this.unlockAchievement("worldheart", "点亮世界之心");
      this.toast("岩心信标点亮了这片土地");
    }
    this.swing = 1;
    this.tone(205, 0.045, 0.03);
  }

  private blockIntersectsPlayer(position: Vec3) {
    return position.x + 1 > this.player.position.x - PLAYER_RADIUS && position.x < this.player.position.x + PLAYER_RADIUS &&
      position.z + 1 > this.player.position.z - PLAYER_RADIUS && position.z < this.player.position.z + PLAYER_RADIUS &&
      position.y + 1 > this.player.position.y && position.y < this.player.position.y + PLAYER_HEIGHT;
  }

  private interact() {
    if ((!this.controls.isLocked && !this.qaInputActive) || this.paused) return;
    const hit = this.blockRaycast();
    if (!hit) return;
    const { breakPosition: position, block } = hit;
    if (block === BlockId.Workbench) return this.openPanel("craft", "workbench");
    if (block === BlockId.Furnace) return this.openPanel("craft", "furnace");
    if (block === BlockId.Campfire) return this.openPanel("craft", "campfire");
    if (block === BlockId.Chest) return this.openChest(position);
    if (block === BlockId.Bed) {
      this.player.spawn = { x: position.x + 0.5, y: position.y + 1.01, z: position.z + 0.5 };
      const daySeconds = this.manifest.settings.dayLengthMinutes * 60;
      const phase = this.player.elapsed % daySeconds;
      if (phase > daySeconds * 0.58 || phase < daySeconds * 0.18) this.player.elapsed += (daySeconds - phase) + daySeconds * 0.26;
      this.player.weather = "clear";
      return this.toast("已设置重生点，晨光驱散了夜色");
    }
    if (block === BlockId.Crop) {
      const cropKey = `${position.x},${position.y},${position.z}`;
      const plantedAt = this.player.cropTimes[cropKey] ?? this.player.elapsed;
      if (this.player.elapsed - plantedAt < 72) return this.toast(`小麦还在生长 · ${Math.max(1, Math.ceil(72 - (this.player.elapsed - plantedAt)))} 秒`);
      this.setBlock(position.x, position.y, position.z, BlockId.Air);
      this.player.inventory = addItem(addItem(this.player.inventory, "wheat", 2).inventory, "wheat_seeds", 1).inventory;
      delete this.player.cropTimes[cropKey];
      this.player.xp += 3;
      return this.toast("收获了成熟小麦");
    }
    if (block === BlockId.Altar) return this.activateAltar(position);
    if (block === BlockId.Beacon) {
      this.player.health = Math.min(20, this.player.health + 4);
      return this.toast("岩心脉冲修复了你的伤势");
    }
  }

  private openChest(position: Vec3) {
    const sites = getStructureSites(this.manifest.settings).filter((site) => site.kind === "ruin");
    const site = sites.find((candidate) => Math.hypot(candidate.x - position.x, candidate.z - position.z) < 7);
    if (!site) {
      const key = `${position.x},${position.y},${position.z}`;
      if (!this.player.containers[key]) this.player.containers[key] = Array.from({ length: 18 }, () => ({ id: null, count: 0 }));
      this.activeChestKey = key;
      return this.openPanel("inventory");
    }
    if (this.player.quest.ruinsFound.includes(site.id)) return this.toast("遗迹宝箱已经空了");
    const reward = grantRuinReward(this.player, site.id);
    if (!reward.ok) return this.toast("背包已满，请先腾出空间再领取岩心符文");
    this.player = reward.player;
    this.toast(`发现 ${site.id.replace("ruin-", "第")} 座遗迹 · 获得岩心符文`);
    this.emit({ type: "quest_changed", quest: { ...this.player.quest, ruinsFound: [...this.player.quest.ruinsFound] } });
  }

  private activateAltar(position: Vec3) {
    if (this.player.boss.defeated) return this.toast("祭坛只剩下安静的岩心余温");
    if (countItem(this.player.inventory, "core_key") < 1) return this.toast("祭坛中央缺少一把完整的岩心钥匙");
    if (this.player.boss.active) return this.toast("远古守卫已经苏醒");
    this.player.inventory = removeItem(this.player.inventory, "core_key", 1).inventory;
    this.player.quest = advanceQuest(this.player.quest, "temple_found");
    this.spawnBoss(position);
    this.toast("岩层震动——远古岩心守卫苏醒了");
  }

  private tryDodge() {
    if ((!this.controls.isLocked && !this.qaInputActive) || this.paused || this.dashCooldown > 0 || this.player.stamina < 30) return;
    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);
    forward.y = 0;
    forward.normalize();
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
    const direction = new THREE.Vector3();
    if (this.actionDown("forward")) direction.add(forward);
    if (this.actionDown("backward")) direction.sub(forward);
    if (this.actionDown("right")) direction.add(right);
    if (this.actionDown("left")) direction.sub(right);
    if (direction.lengthSq() < 0.01) direction.copy(forward);
    direction.normalize();
    this.player.velocity.x = direction.x * 12;
    this.player.velocity.z = direction.z * 12;
    this.player.stamina -= 30;
    this.staminaDelay = 0.75;
    this.dashTime = 0.18;
    this.dashCooldown = 0.65;
    this.invulnerable = 0.22;
    this.swing = 0.45;
    this.tone(420, 0.035, 0.025);
  }

  private tryAttack() {
    if (this.attackCooldown > 0 || this.player.stamina < 10) return false;
    const raycaster = new THREE.Raycaster();
    raycaster.far = 3.5;
    raycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
    const hit = raycaster.intersectObjects(this.mobsRoot.children, true)[0];
    if (!hit) return false;
    let object: THREE.Object3D | null = hit.object;
    while (object && !object.userData.mobId) object = object.parent;
    const mob = object?.userData.mobId ? this.mobs.get(object.userData.mobId) : undefined;
    if (!mob) return false;
    this.player.stamina -= 10;
    this.staminaDelay = 0.75;
    this.attackCooldown = 0.42;
    this.swing = 1;
    mob.hostile = true;
    const damage = attackDamage(this.player.inventory[this.player.selectedSlot]);
    mob.health -= damage;
    const away = mob.position.clone().sub(new THREE.Vector3(this.player.position.x, mob.position.y, this.player.position.z)).normalize();
    mob.position.addScaledVector(away, mob.kind === "boss" || mob.kind === "stonebeetle" ? 0.12 : 0.48);
    this.spawnBurst(hit.point, mob.kind === "frostfang" ? "#b9e8ee" : "#f0a05b", 9);
    this.onCombatFeedback("hit", damage);
    this.cameraShake = Math.max(this.cameraShake, 0.08);
    const selected = this.player.inventory[this.player.selectedSlot];
    if (selected?.id && ITEM_DEFINITIONS[selected.id].tool) this.player.inventory = damageSelectedTool(this.player.inventory, this.player.selectedSlot).inventory;
    mob.group.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material instanceof THREE.MeshStandardMaterial) child.material.emissive.set("#7b2019");
    });
    window.setTimeout(() => mob.group.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material instanceof THREE.MeshStandardMaterial) child.material.emissive.set("#000000");
    }), 90);
    this.tone(115, 0.07, 0.055);
    this.caption(`命中，造成 ${damage} 点伤害`);
    if (mob.kind === "boss") {
      this.player.boss.health = Math.max(0, mob.health);
      this.player.boss.phase = bossPhase(mob.health, mob.maxHealth);
      this.emit({ type: "boss_changed", boss: { ...this.player.boss } });
    }
    if (mob.health <= 0) this.killMob(mob);
    return true;
  }

  private createMobModel(kind: MobRuntime["kind"]) {
    const group = new THREE.Group();
    const material = new THREE.MeshStandardMaterial({
      color: kind === "slime" ? "#67ad63" : kind === "boar" ? "#8b5d45" : kind === "stonebeetle" ? "#68716d" : kind === "frostfang" ? "#a7c3c7" : kind === "shardling" ? "#b66b45" : "#665d57",
      roughness: kind === "boss" ? 0.55 : 0.82,
      metalness: kind === "boss" ? 0.18 : 0,
    });
    if (kind === "slime") {
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.72, 0.9), material);
      body.position.y = 0.36;
      group.add(body);
    } else if (kind === "boar") {
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.72, 0.72), material);
      body.position.y = 0.65;
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.58, 0.58), material);
      head.position.set(0, 0.72, -0.62);
      group.add(body, head);
    } else if (kind === "shardling") {
      const body = new THREE.Mesh(new THREE.OctahedronGeometry(0.58, 0), material);
      body.position.y = 0.62;
      group.add(body);
    } else if (kind === "stonebeetle") {
      const shell = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.55, 1.05), material);
      shell.position.y = 0.48;
      const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.72, 0.82), new THREE.MeshStandardMaterial({ color: "#39423f", roughness: 0.96 }));
      ridge.position.y = 0.72;
      group.add(shell, ridge);
      for (const side of [-1, 1]) for (const z of [-0.35, 0, 0.35]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.12), material);
        leg.position.set(side * 0.78, 0.24, z);
        group.add(leg);
      }
    } else if (kind === "frostfang") {
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.65, 0.62), material);
      body.position.y = 0.68;
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.62, 0.58), material);
      head.position.set(0, 0.78, -0.62);
      const muzzle = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.25, 0.38), new THREE.MeshStandardMaterial({ color: "#d5e8e8", roughness: 0.8 }));
      muzzle.position.set(0, 0.68, -0.98);
      group.add(body, head, muzzle);
    } else {
      const torso = new THREE.Mesh(new THREE.BoxGeometry(2.7, 3.8, 1.8), material);
      torso.position.y = 2.3;
      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.72, 0), new THREE.MeshStandardMaterial({ color: "#e08a43", emissive: "#8c3218", emissiveIntensity: 1.5, roughness: 0.35 }));
      core.position.set(0, 2.4, -0.94);
      const head = new THREE.Mesh(new THREE.BoxGeometry(1.65, 1.35, 1.5), material);
      head.position.y = 4.65;
      group.add(torso, core, head);
    }
    group.traverse((child) => {
      child.userData.mobId = "pending";
      if (child instanceof THREE.Mesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
    return group;
  }

  private addMob(kind: MobRuntime["kind"], position: THREE.Vector3, health: number, hostile: boolean) {
    const id = kind === "boss" ? `boss-${++this.bossSerial}` : `mob-${++this.mobSerial}`;
    const group = this.createMobModel(kind);
    group.position.copy(position);
    group.traverse((child) => { child.userData.mobId = id; });
    group.userData.mobId = id;
    this.mobsRoot.add(group);
    const mob: MobRuntime = { id, kind, health, maxHealth: health, position, group, hostile, attackCooldown: 0, telegraph: 0, attackKind: 0 };
    this.mobs.set(id, mob);
    return mob;
  }

  private spawnAmbientMob() {
    const target = Math.ceil(6 * this.manifest.settings.mobDensity);
    const ambientCount = [...this.mobs.values()].filter((mob) => mob.kind !== "boss" && mob.kind !== "shardling").length;
    if (ambientCount >= target || target <= 0 || this.pending.size > 0) return;
    const angle = Math.abs(Math.sin(this.player.elapsed * 0.017 + this.manifest.seed)) * Math.PI * 2;
    const distance = 14 + Math.abs(Math.cos(this.player.elapsed * 0.021)) * 14;
    const x = Math.round(this.player.position.x + Math.cos(angle) * distance);
    const z = Math.round(this.player.position.z + Math.sin(angle) * distance);
    const y = this.findSurface(x, z);
    if (y === null || y <= this.manifest.settings.seaLevel) return;
    const biome = biomeAt(x, z, this.manifest.settings);
    const roll = Math.sin(x * 3.17 + z * 1.91 + this.manifest.seed);
    const kind: MobKind = biome === "雪峰" ? "frostfang" : biome === "高地" && roll > -0.25 ? "stonebeetle" : roll > 0 ? "boar" : "slime";
    const health = kind === "stonebeetle" ? 20 : kind === "frostfang" ? 16 : kind === "boar" ? 14 : 10;
    this.addMob(kind, new THREE.Vector3(x + 0.5, y + 1.01, z + 0.5), health, false);
  }

  private spawnBoss(altar: Vec3, requestedHealth = this.player.boss.maxHealth) {
    const maxHealth = Math.max(1, this.player.boss.maxHealth);
    const health = Math.max(1, Math.min(maxHealth, requestedHealth));
    const boss = this.addMob("boss", new THREE.Vector3(altar.x + 4.5, altar.y + 1, altar.z + 0.5), health, true);
    boss.maxHealth = maxHealth;
    this.player.boss = {
      ...this.player.boss,
      active: true,
      health,
      maxHealth,
      phase: bossPhase(health, maxHealth),
      altarSite: this.player.boss.altarSite ?? "core-temple",
    };
    boss.attackCooldown = 2.2;
    this.emit({ type: "boss_changed", boss: { ...this.player.boss } });
  }

  private restoreActiveBossIfReady() {
    const restorePoint = findBossRestorePoint(
      this.player.boss,
      getStructureSites(this.manifest.settings),
      [...this.mobs.values()].some((mob) => mob.kind === "boss"),
      (wx, y, wz) => {
        const cx = floorDiv(wx, CHUNK_SIZE);
        const cz = floorDiv(wz, CHUNK_SIZE);
        const key = chunkKey(cx, cz);
        if (!this.desiredChunks.has(key)) return undefined;
        const chunk = this.chunks.get(key);
        if (!chunk) return undefined;
        return chunk.blocks[blockIndex(modulo(wx, CHUNK_SIZE), y, modulo(wz, CHUNK_SIZE))] as BlockId;
      },
    );
    if (restorePoint) this.spawnBoss(restorePoint, this.player.boss.health);
  }

  private updateMobs(dt: number) {
    const playerPosition = new THREE.Vector3(this.player.position.x, this.player.position.y, this.player.position.z);
    const night = this.isNight();
    for (const mob of [...this.mobs.values()]) {
      mob.attackCooldown -= dt;
      const delta = playerPosition.clone().sub(mob.position);
      const distance = delta.length();
      const aggressive = mob.kind === "boss" || mob.kind === "shardling" || mob.hostile || ((night || mob.kind === "frostfang") && this.manifest.settings.difficulty !== "peaceful");
      if (mob.kind === "boss") {
        this.updateBoss(mob, distance, dt);
      } else if (aggressive && distance < 22) {
        delta.y = 0;
        if (delta.lengthSq() > 0.01) delta.normalize();
        const speed = mob.kind === "shardling" ? 3.4 : mob.kind === "frostfang" ? 3.25 : mob.kind === "boar" ? 2.6 : mob.kind === "stonebeetle" ? 1.55 : 2.1;
        mob.position.addScaledVector(delta, speed * dt);
        const surface = this.findSurface(Math.floor(mob.position.x), Math.floor(mob.position.z));
        if (surface !== null) mob.position.y += (surface + 1.01 - mob.position.y) * Math.min(1, dt * 8);
        mob.group.rotation.y = Math.atan2(delta.x, delta.z);
        if (distance < 1.65 && mob.attackCooldown <= 0) {
          const damage = mob.kind === "stonebeetle" ? 5 : mob.kind === "frostfang" ? 4 : mob.kind === "shardling" ? 2 : 3;
          this.damagePlayer(damage * difficultyDamageMultiplier(this.manifest.settings.difficulty));
          mob.attackCooldown = mob.kind === "boar" ? 1.2 : mob.kind === "frostfang" ? 0.95 : mob.kind === "stonebeetle" ? 1.85 : 1.55;
        }
      }
      mob.group.position.copy(mob.position);
      if (mob.kind === "slime") mob.group.scale.y = 0.92 + Math.sin(this.player.elapsed * 5 + Number(mob.id.replace("mob-", ""))) * 0.08;
      if (mob.kind !== "boss" && distance > 64) this.removeMob(mob);
    }
  }

  private updateBoss(mob: MobRuntime, distance: number, dt: number) {
    const phase = bossPhase(mob.health, mob.maxHealth);
    this.player.boss.phase = phase;
    if (mob.telegraph > 0) {
      mob.telegraph -= dt;
      if (mob.indicator) {
        const progress = 1 - mob.telegraph / 0.72;
        mob.indicator.scale.setScalar(0.4 + progress * 0.6);
        (mob.indicator.material as THREE.MeshBasicMaterial).opacity = 0.18 + progress * 0.42;
      }
      if (mob.telegraph <= 0) this.resolveBossAttack(mob, distance, phase);
      return;
    }
    if (distance > 5.2) {
      const direction = new THREE.Vector3(this.player.position.x - mob.position.x, 0, this.player.position.z - mob.position.z).normalize();
      mob.position.addScaledVector(direction, (phase === 3 ? 2.2 : 1.45) * dt);
      mob.group.rotation.y = Math.atan2(direction.x, direction.z);
    }
    if (mob.attackCooldown <= 0 && distance < 10) {
      mob.attackKind = (mob.attackKind + 1) % (phase === 1 ? 2 : 3);
      mob.telegraph = 0.72;
      const radius = mob.attackKind === 0 ? 4.4 : mob.attackKind === 1 ? 7.2 : 8.4;
      const geometry = new THREE.RingGeometry(radius * 0.72, radius, 48);
      const material = new THREE.MeshBasicMaterial({ color: phase === 3 ? "#ff4b2f" : "#ef9247", transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false });
      mob.indicator = new THREE.Mesh(geometry, material);
      mob.indicator.rotation.x = -Math.PI / 2;
      mob.indicator.position.set(mob.position.x, mob.position.y + 0.05, mob.position.z);
      this.scene.add(mob.indicator);
      this.tone(58, 0.35, 0.035);
    }
  }

  private resolveBossAttack(mob: MobRuntime, distance: number, phase: number) {
    const radius = mob.attackKind === 0 ? 4.4 : mob.attackKind === 1 ? 7.2 : 8.4;
    if (mob.indicator) {
      this.scene.remove(mob.indicator);
      mob.indicator.geometry.dispose();
      (mob.indicator.material as THREE.Material).dispose();
      mob.indicator = undefined;
    }
    if (distance <= radius && this.invulnerable <= 0) {
      const base = mob.attackKind === 0 ? 5 : mob.attackKind === 1 ? 4 : 6;
      this.damagePlayer(base * difficultyDamageMultiplier(this.manifest.settings.difficulty));
    } else if (distance <= radius) this.toast("精准闪避！");
    if (phase === 3 && mob.attackKind === 2) {
      for (let index = 0; index < 2; index++) {
        const angle = index * Math.PI + this.player.elapsed;
        this.addMob("shardling", new THREE.Vector3(mob.position.x + Math.cos(angle) * 3, mob.position.y, mob.position.z + Math.sin(angle) * 3), 8, true);
      }
    }
    mob.attackCooldown = phase === 3 ? 1.2 : phase === 2 ? 1.65 : 2.1;
    this.tone(48, 0.18, 0.08);
  }

  private killMob(mob: MobRuntime) {
    if (mob.kind === "boss") {
      const reward = grantBossReward(this.player);
      if (!reward.ok) {
        mob.health = 1;
        this.player.boss = { ...this.player.boss, active: true, defeated: false, health: 1, phase: 3 };
        this.toast("背包已满，请腾出一格后再给守卫最后一击");
        this.emit({ type: "boss_changed", boss: { ...this.player.boss } });
        return;
      }
      this.player = reward.player;
      for (const summoned of [...this.mobs.values()]) {
        if (summoned.kind === "shardling") this.removeMob(summoned);
      }
      this.unlockAchievement("guardian", "守卫终结者");
      this.toast("远古守卫崩解——你获得了远古岩心");
      this.emit({ type: "boss_changed", boss: { ...this.player.boss } });
    } else {
      const drop: ItemId = mob.kind === "boar" || mob.kind === "frostfang" ? "raw_meat" : mob.kind === "slime" || mob.kind === "stonebeetle" ? "coal" : "stone";
      this.player.inventory = addItem(this.player.inventory, drop, mob.kind === "boar" ? 2 : mob.kind === "stonebeetle" ? 2 : 1).inventory;
      this.player.xp += mob.kind === "shardling" ? 6 : mob.kind === "stonebeetle" || mob.kind === "frostfang" ? 8 : 4;
      this.player.kills++;
      if (this.player.kills === 1) this.unlockAchievement("first_blood", "第一次狩猎");
    }
    this.player.level = xpLevel(this.player.xp);
    this.removeMob(mob);
  }

  private removeMob(mob: MobRuntime) {
    if (mob.indicator) {
      this.scene.remove(mob.indicator);
      mob.indicator.geometry.dispose();
      (mob.indicator.material as THREE.Material).dispose();
    }
    mob.group.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) child.material.forEach((material) => material.dispose());
        else child.material.dispose();
      }
    });
    this.mobsRoot.remove(mob.group);
    this.mobs.delete(mob.id);
  }

  private spawnBurst(position: THREE.Vector3, color: string, count: number) {
    if (this.reducedEffects) count = Math.ceil(count * 0.45);
    const positions = new Float32Array(count * 3);
    const velocity = new Float32Array(count * 3);
    for (let index = 0; index < count; index++) {
      const offset = index * 3;
      positions[offset] = position.x;
      positions[offset + 1] = position.y;
      positions[offset + 2] = position.z;
      const angle = (index / count) * Math.PI * 2 + Math.random() * 0.5;
      const speed = 1.2 + Math.random() * 2.1;
      velocity[offset] = Math.cos(angle) * speed;
      velocity[offset + 1] = 1.4 + Math.random() * 2.7;
      velocity[offset + 2] = Math.sin(angle) * speed;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const material = new THREE.PointsMaterial({ color, size: this.reducedEffects ? 0.08 : 0.13, transparent: true, opacity: 0.95, depthWrite: false });
    const points = new THREE.Points(geometry, material);
    this.scene.add(points);
    this.effects.push({ points, velocity, life: 0.52, total: 0.52 });
  }

  private damagePlayer(amount: number) {
    if (this.invulnerable > 0 || this.player.health <= 0) return;
    let damage = Math.max(1, Math.round(amount));
    if (this.player.armorDurability > 0) {
      damage = Math.max(1, Math.round(damage * 0.65));
      this.player.armorDurability = Math.max(0, this.player.armorDurability - Math.max(2, Math.ceil(amount * 1.5)));
      if (this.player.armorDurability === 0) this.toast("锻铁护甲在冲击中破碎");
    }
    this.player.health = Math.max(0, this.player.health - damage);
    this.invulnerable = 0.35;
    this.tone(72, 0.12, 0.07);
    this.onCombatFeedback("hurt", damage);
    this.caption(`受到 ${damage} 点伤害`);
    if (!this.reducedEffects) this.cameraShake = Math.max(this.cameraShake, 0.2);
    if (this.player.health <= 0) {
      this.controls.unlock();
      this.paused = true;
      this.onPanel("death");
    }
  }

  private nearBeacon() {
    for (let x = Math.floor(this.player.position.x) - 12; x <= Math.floor(this.player.position.x) + 12; x += 2) {
      for (let z = Math.floor(this.player.position.z) - 12; z <= Math.floor(this.player.position.z) + 12; z += 2) {
        for (let y = Math.max(1, Math.floor(this.player.position.y) - 4); y <= Math.min(WORLD_HEIGHT - 1, Math.floor(this.player.position.y) + 6); y++) {
          if (this.getBlock(x, y, z) === BlockId.Beacon && Math.hypot(x - this.player.position.x, z - this.player.position.z) <= 12) return true;
        }
      }
    }
    return false;
  }

  private isNight() {
    const daySeconds = this.manifest.settings.dayLengthMinutes * 60;
    const phase = (this.player.elapsed % daySeconds) / daySeconds;
    return phase < 0.18 || phase > 0.69;
  }

  private progress(event: Parameters<typeof advanceQuest>[1]) {
    const before = this.player.quest.step;
    this.player.quest = advanceQuest(this.player.quest, event);
    if (this.player.quest.step !== before) {
      this.toast(`新目标：${QUEST_LABELS[this.player.quest.step]}`);
      this.emit({ type: "quest_changed", quest: { ...this.player.quest, ruinsFound: [...this.player.quest.ruinsFound] } });
    }
  }

  private unlockAchievement(id: string, label: string) {
    if (this.player.achievements.includes(id)) return;
    this.player.achievements.push(id);
    this.toast(`成就解锁：${label}`);
    this.tone(660, 0.12, 0.025);
  }

  private openPanel(panel: GamePanel, station: Recipe["station"] = "hand") {
    this.currentStation = station;
    this.paused = true;
    this.controls.unlock();
    this.onPanel(panel, station);
  }

  private ensureAudio() {
    if (!this.soundEnabled || this.audio) return;
    try {
      this.audio = new AudioContext();
      this.masterGain = this.audio.createGain();
      this.effectsGain = this.audio.createGain();
      this.musicGain = this.audio.createGain();
      this.masterGain.gain.value = this.deviceSettings.masterVolume;
      this.effectsGain.gain.value = this.deviceSettings.effectsVolume;
      this.musicGain.gain.value = 0.05 * this.deviceSettings.musicVolume;
      this.effectsGain.connect(this.masterGain);
      this.musicGain.connect(this.masterGain);
      this.masterGain.connect(this.audio.destination);
      this.musicOsc = this.audio.createOscillator();
      this.musicOsc.type = "sine";
      this.musicOsc.frequency.value = 146;
      this.musicOsc.connect(this.musicGain);
      this.musicOsc.start();
    } catch {
      this.soundEnabled = false;
    }
  }

  private tone(frequency: number, duration: number, volume: number) {
    if (!this.soundEnabled) return;
    this.ensureAudio();
    if (!this.audio) return;
    const oscillator = this.audio.createOscillator();
    const gain = this.audio.createGain();
    oscillator.type = "triangle";
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(volume, this.audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.audio.currentTime + duration);
    oscillator.connect(gain).connect(this.effectsGain ?? this.audio.destination);
    oscillator.start();
    oscillator.stop(this.audio.currentTime + duration);
  }

  private caption(message: string) {
    if (this.deviceSettings.subtitles) this.onSubtitle(message);
  }

  private toast(message: string) {
    this.onToast(message);
    this.emit({ type: "toast", message });
  }

  private emit(event: GameEvent) {
    for (const listener of this.listeners) listener(event);
  }

  private emitSnapshot() {
    const selected = this.player.inventory[this.player.selectedSlot];
    this.onSnapshot({
      ...clonePlayer(this.player),
      fps: this.fps,
      biome: biomeAt(Math.round(this.player.position.x), Math.round(this.player.position.z), this.manifest.settings),
      coordinates: { x: Math.floor(this.player.position.x), y: Math.floor(this.player.position.y), z: Math.floor(this.player.position.z) },
      miningProgress: this.miningProgress,
      selectedName: selected?.id ? ITEM_DEFINITIONS[selected.id].name : "空手",
      selectedCount: selected?.count ?? 0,
      locked: this.controls.isLocked,
      loadingChunks: this.pending.size + this.loadQueue.length,
      quality: this.quality,
      activeContainerKey: this.activeChestKey ?? undefined,
      activeContainer: this.activeChestKey ? this.player.containers[this.activeChestKey]?.map((slot) => ({ ...slot })) : undefined,
      loadedChunks: this.chunks.size,
      activeMobs: this.mobs.size,
    });
  }

  public async enterPointerLock() {
    this.paused = false;
    this.qaInputActive = false;
    try {
      await this.canvas.requestPointerLock();
    } catch {
      this.paused = true;
      this.onPanel("pause");
      this.toast("浏览器拒绝了鼠标锁定，请再次点击“返回世界”或进入经典版");
    }
  }

  public enterQaKeyboardMode() {
    this.qaInputActive = true;
    this.paused = false;
  }

  public prepareQaBossFixture() {
    for (const mob of [...this.mobs.values()]) {
      if (mob.kind === "boss" || mob.kind === "shardling") this.removeMob(mob);
    }
    this.player.inventory = Array.from({ length: 36 }, (): InventorySlot => ({ id: null, count: 0 }));
    this.player.inventory[0] = { id: "iron_sword", count: 1, durability: ITEM_DEFINITIONS.iron_sword.maxDurability };
    this.player.inventory[1] = { id: "cooked_meat", count: 12 };
    this.player.inventory[2] = { id: "iron_ingot", count: 8 };
    this.player.inventory[3] = { id: "stone", count: 16 };
    this.player.selectedSlot = 0;
    this.player.xp = 100;
    this.player.level = xpLevel(this.player.xp);
    this.player.health = 20;
    this.player.hunger = 20;
    this.player.stamina = 100;
    this.player.quest = { step: "defeat_guardian", ruinsFound: ["ruin-west", "ruin-north", "ruin-east"], fragments: 3 };
    this.player.boss = { active: true, defeated: false, health: 18, maxHealth: 120, phase: 3, altarSite: "qa-arena" };

    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);
    forward.y = 0;
    if (forward.lengthSq() < 0.001) forward.set(0, 0, -1);
    forward.normalize();
    const bossX = this.player.position.x + forward.x * 3;
    const bossZ = this.player.position.z + forward.z * 3;
    const surface = this.findSurface(Math.floor(bossX), Math.floor(bossZ));
    const bossY = surface === null ? this.player.position.y : surface + 1.01;
    const boss = this.addMob("boss", new THREE.Vector3(bossX, bossY, bossZ), 18, true);
    boss.maxHealth = 120;
    boss.attackCooldown = 4;
    this.camera.position.set(this.player.position.x, this.player.position.y + EYE_HEIGHT, this.player.position.z);
    this.camera.lookAt(bossX, bossY + 2.25, bossZ);
    this.toast("测试档已就绪：两次铁剑命中即可完成首领验证");
    this.emit({ type: "boss_changed", boss: { ...this.player.boss } });
    this.emitSnapshot();
  }

  public craftQaBeaconFixture() {
    if (!this.player.boss.defeated) {
      this.toast("请先击败远古岩心守卫");
      return false;
    }
    const missingIron = Math.max(0, 8 - countItem(this.player.inventory, "iron_ingot"));
    const missingStone = Math.max(0, 16 - countItem(this.player.inventory, "stone"));
    if (missingIron) this.player.inventory = addItem(this.player.inventory, "iron_ingot", missingIron).inventory;
    if (missingStone) this.player.inventory = addItem(this.player.inventory, "stone", missingStone).inventory;
    return this.craftRecipe("core_beacon", "workbench");
  }

  public placeQaBeaconFixture() {
    const slotIndex = this.player.inventory.findIndex((slot) => slot.id === "core_beacon");
    if (slotIndex < 0) {
      this.toast("请先制作岩心信标");
      return false;
    }
    let position: Vec3 | null = null;
    for (let distance = 2; distance <= 6 && !position; distance++) {
      const x = Math.floor(this.player.position.x) + distance;
      const z = Math.floor(this.player.position.z);
      const surface = this.findSurface(x, z);
      if (surface !== null && this.getBlock(x, surface + 1, z) === BlockId.Air) position = { x, y: surface + 1, z };
    }
    if (!position || !this.setBlock(position.x, position.y, position.z, BlockId.Beacon)) {
      this.toast("附近没有可用的信标基座");
      return false;
    }
    this.player.selectedSlot = slotIndex;
    this.player.inventory = consumeSelected(this.player.inventory, slotIndex).inventory;
    this.player.placed++;
    this.progress("beacon_placed");
    this.unlockAchievement("worldheart", "点亮世界之心");
    this.toast("岩心信标点亮了这片土地");
    this.emitSnapshot();
    return true;
  }

  public resume() {
    this.paused = false;
    this.activeChestKey = null;
    void this.enterPointerLock();
  }

  public pause() {
    this.paused = true;
    this.qaInputActive = false;
    if (this.controls.isLocked) this.controls.unlock();
  }

  public respawn() {
    this.player = applyDeathPenalty(this.player);
    for (const mob of [...this.mobs.values()]) if (mob.kind === "boss" || mob.kind === "shardling") this.removeMob(mob);
    this.paused = false;
    this.refreshDesiredChunks(true);
    this.restoreActiveBossIfReady();
    this.toast("你在重生点醒来，部分普通材料遗落在旅途中");
    void this.enterPointerLock();
  }

  public selectHotbar(slot: number) {
    this.player.selectedSlot = Math.max(0, Math.min(8, Math.floor(slot)));
    this.emitSnapshot();
  }

  public swapSlots(first: number, second: number) {
    if (first < 0 || second < 0 || first >= 36 || second >= 36 || first === second) return;
    const inventory = this.player.inventory.map((slot) => ({ ...slot }));
    [inventory[first], inventory[second]] = [inventory[second], inventory[first]];
    this.player.inventory = inventory;
    this.emitSnapshot();
  }

  public transferInventoryToChest(index: number) {
    if (!this.activeChestKey || index < 0 || index >= 36) return;
    const source = this.player.inventory[index];
    if (!source?.id) return;
    const container = this.player.containers[this.activeChestKey];
    const added = addItem(container, source.id, source.count, source.durability);
    if (added.remaining === source.count) return this.toast("储物箱已经装满");
    const moved = source.count - added.remaining;
    const inventory = this.player.inventory.map((slot) => ({ ...slot }));
    inventory[index].count -= moved;
    if (inventory[index].count <= 0) inventory[index] = { id: null, count: 0 };
    this.player.inventory = inventory;
    this.player.containers[this.activeChestKey] = added.inventory;
    this.emitSnapshot();
  }

  public transferChestToInventory(index: number) {
    if (!this.activeChestKey) return;
    const container = this.player.containers[this.activeChestKey];
    const source = container?.[index];
    if (!source?.id) return;
    const added = addItem(this.player.inventory, source.id, source.count, source.durability);
    if (added.remaining === source.count) return this.toast("背包已经装满");
    const moved = source.count - added.remaining;
    const next = container.map((slot) => ({ ...slot }));
    next[index].count -= moved;
    if (next[index].count <= 0) next[index] = { id: null, count: 0 };
    this.player.inventory = added.inventory;
    this.player.containers[this.activeChestKey] = next;
    this.emitSnapshot();
  }

  public craftRecipe(recipeId: string, station = this.currentStation) {
    const result = craft(recipeId, this.player.inventory, station, this.player.level);
    if (!result.ok || !result.recipe) {
      this.toast("材料、等级或制作设施不足");
      return false;
    }
    this.player.inventory = result.inventory;
    this.player.xp += result.recipe.station === "furnace" ? 5 : 2;
    this.player.level = xpLevel(this.player.xp);
    if (recipeId === "workbench") this.progress("workbench_crafted");
    if (recipeId === "stone_pickaxe") this.progress("pickaxe_crafted");
    if (recipeId === "iron_ingot") this.progress("iron_smelted");
    if (recipeId === "core_key") this.progress("key_crafted");
    if (recipeId === "iron_armor") this.unlockAchievement("blacksmith", "山火锻造师");
    this.toast(`制作完成：${result.recipe.name}`);
    this.tone(520, 0.08, 0.035);
    this.emitSnapshot();
    return true;
  }

  public availableRecipes(station: Recipe["station"]) {
    return RECIPES.map((recipe) => ({ ...recipe, available: canCraft(recipe, this.player.inventory, station, this.player.level) }));
  }

  public setQuality(quality: Exclude<GraphicsQuality, "auto">, automatic = false) {
    if (!automatic) this.requestedQuality = quality;
    if (this.quality === quality) return;
    this.quality = quality;
    this.configureQuality();
    this.refreshDesiredChunks(true);
    this.emitSnapshot();
  }

  public setGraphicsPreference(quality: GraphicsQuality) {
    this.requestedQuality = quality;
    if (quality === "auto") {
      this.setQuality("medium", true);
      this.lowFpsDuration = 0;
    } else this.setQuality(quality);
  }

  public setReducedEffects(reduced: boolean) {
    this.reducedEffects = reduced;
  }

  public setSound(enabled: boolean) {
    this.soundEnabled = enabled;
    if (this.masterGain && this.audio) this.masterGain.gain.setTargetAtTime(enabled ? this.deviceSettings.masterVolume : 0, this.audio.currentTime, 0.08);
  }

  public setDeviceSettings(settings: DeviceSettings) {
    this.deviceSettings = structuredClone(settings);
    this.reducedEffects = settings.reducedEffects;
    this.controls.pointerSpeed = settings.mouseSensitivity;
    this.camera.fov = settings.fov;
    this.camera.updateProjectionMatrix();
    if (this.audio) {
      this.masterGain?.gain.setTargetAtTime(this.soundEnabled ? settings.masterVolume : 0, this.audio.currentTime, 0.08);
      this.musicGain?.gain.setTargetAtTime(0.05 * settings.musicVolume, this.audio.currentTime, 0.08);
      this.effectsGain?.gain.setTargetAtTime(settings.effectsVolume, this.audio.currentTime, 0.08);
    }
  }

  public sendInput(frame: PlayerInputFrame) {
    void frame;
  }

  public sendCommand(command: GameCommand) {
    if (command.type === "select_slot") this.selectHotbar(command.slot);
    if (command.type === "craft") this.craftRecipe(command.recipeId);
    if (command.type === "interact") this.interact();
    if (command.type === "place_block") this.setBlock(command.position.x, command.position.y, command.position.z, command.block);
    if (command.type === "break_block") {
      const block = this.getBlock(command.position.x, command.position.y, command.position.z);
      if (isBreakable(block)) this.breakBlock(command.position, block);
    }
  }

  public subscribe(listener: (event: GameEvent) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public getSnapshot() {
    return clonePlayer(this.player);
  }

  public getPatches(all = false): ChunkPatch[] {
    const keys = all ? [...this.patchMaps.keys()] : this.patchSaveTracker.dirtyKeys();
    const patches = keys.map((key) => ({
      worldId: this.manifest.id,
      key,
      edits: [...(this.patchMaps.get(key)?.entries() ?? [])],
      updatedAt: Date.now(),
    }));
    return this.patchSaveTracker.capture(patches);
  }

  public markSaved(patches: readonly ChunkPatch[] = []) {
    this.patchSaveTracker.acknowledge(patches);
  }

  public getManifest() {
    return { ...this.manifest, settings: { ...this.manifest.settings } };
  }

  public destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.animation);
    this.renderer.setAnimationLoop(null);
    this.controls.unlock();
    this.worker.terminate();
    this.resizeObserver.disconnect();
    this.canvas.removeEventListener("mousedown", this.handleMouseDown);
    this.canvas.removeEventListener("mouseup", this.handleMouseUp);
    this.canvas.removeEventListener("contextmenu", this.handleContextMenu);
    window.removeEventListener("keydown", this.handleKeyDown);
    window.removeEventListener("keyup", this.handleKeyUp);
    this.controls.removeEventListener("lock", this.handleLock);
    this.controls.removeEventListener("unlock", this.handleUnlock);
    this.controls.dispose();
    for (const chunk of this.chunks.values()) this.disposeChunk(chunk);
    for (const mob of [...this.mobs.values()]) this.removeMob(mob);
    for (const burst of this.effects) {
      this.scene.remove(burst.points);
      burst.points.geometry.dispose();
      (burst.points.material as THREE.Material).dispose();
    }
    this.effects = [];
    this.scene.remove(this.rain);
    this.rain.geometry.dispose();
    (this.rain.material as THREE.Material).dispose();
    this.camera.remove(this.toolView);
    this.toolView.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.geometry.dispose();
      if (Array.isArray(child.material)) child.material.forEach((material) => material.dispose());
      else child.material.dispose();
    });
    this.opaqueMaterial.dispose();
    this.cutoutMaterial.dispose();
    this.waterMaterial.dispose();
    this.atlasTexture.dispose();
    this.renderer.dispose();
    if (this.musicOsc) this.musicOsc.stop();
    if (this.audio && this.audio.state !== "closed") void this.audio.close();
  }
}
