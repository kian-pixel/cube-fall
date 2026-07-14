export const CHUNK_SIZE = 16;
export const WORLD_HEIGHT = 64;
export const SAVE_DB_NAME = "cubefall-3d-v1";
export const SAVE_SCHEMA_VERSION = 2;

export const BlockId = {
  Air: 0,
  Bedrock: 1,
  Grass: 2,
  Dirt: 3,
  Stone: 4,
  Sand: 5,
  Water: 6,
  Snow: 7,
  Wood: 8,
  Leaves: 9,
  CoalOre: 10,
  IronOre: 11,
  Plank: 12,
  Torch: 13,
  Workbench: 14,
  Furnace: 15,
  Chest: 16,
  Campfire: 17,
  Bed: 18,
  Crop: 19,
  Altar: 20,
  Beacon: 21,
} as const;

export type BlockId = (typeof BlockId)[keyof typeof BlockId];

export type Difficulty = "peaceful" | "normal" | "hard";
export type TerrainPreset = "balanced" | "islands" | "highlands";
export type GraphicsQuality = "auto" | "low" | "medium" | "high";
export type WeatherKind = "clear" | "rain" | "storm" | "snow";
export type MobKind = "slime" | "boar" | "stonebeetle" | "frostfang" | "shardling" | "boss";

export type WorldSettings = {
  name: string;
  seed: number;
  difficulty: Difficulty;
  terrainPreset: TerrainPreset;
  biomeScale: number;
  seaLevel: number;
  mountainStrength: number;
  caveDensity: number;
  resourceAbundance: number;
  structures: boolean;
  mobDensity: number;
  weatherFrequency: number;
  dayLengthMinutes: number;
};

export type ChunkCoord = { x: number; z: number };
export type Vec3 = { x: number; y: number; z: number };

export type ChunkPatch = {
  worldId: string;
  key: string;
  edits: Array<[number, BlockId]>;
  updatedAt: number;
};

export type ItemId =
  | "grass" | "dirt" | "stone" | "sand" | "wood" | "leaves" | "coal"
  | "iron_ore" | "plank" | "torch" | "workbench" | "furnace" | "chest"
  | "campfire" | "bed" | "wheat_seeds" | "wheat" | "bread" | "apple"
  | "raw_meat" | "cooked_meat" | "stone_pickaxe" | "stone_sword"
  | "iron_ingot" | "iron_pickaxe" | "iron_sword" | "rune_fragment"
  | "bandage" | "travel_ration" | "iron_armor" | "core_key" | "ancient_core"
  | "core_beacon";

export type InventorySlot = {
  id: ItemId | null;
  count: number;
  durability?: number;
};

export type QuestStep =
  | "gather_wood" | "craft_workbench" | "craft_pickaxe" | "mine_iron"
  | "smelt_iron" | "find_ruins" | "craft_key" | "find_temple"
  | "defeat_guardian" | "craft_beacon" | "complete" | "sandbox";

export type QuestState = {
  step: QuestStep;
  ruinsFound: string[];
  fragments: number;
  completedAt?: number;
};

export type BossState = {
  active: boolean;
  defeated: boolean;
  health: number;
  maxHealth: number;
  phase: 0 | 1 | 2 | 3;
  altarSite?: string;
};

export type PlayerSnapshot = {
  position: Vec3;
  spawn: Vec3;
  velocity: Vec3;
  health: number;
  hunger: number;
  stamina: number;
  xp: number;
  level: number;
  inventory: InventorySlot[];
  selectedSlot: number;
  elapsed: number;
  weather: WeatherKind;
  quest: QuestState;
  boss: BossState;
  mined: number;
  placed: number;
  kills: number;
  discoveredChunks: string[];
  containers: Record<string, InventorySlot[]>;
  cropTimes: Record<string, number>;
  armorDurability: number;
  achievements: string[];
  tutorialStep: number;
};

export type WorldManifest = {
  version: 1 | 2;
  id: string;
  name: string;
  seed: number;
  settings: WorldSettings;
  createdAt: number;
  lastPlayedAt: number;
};

export type WorldSession = {
  manifest: WorldManifest;
  player: PlayerSnapshot;
  patches: ChunkPatch[];
};

export type ControlAction = "forward" | "backward" | "left" | "right" | "jump" | "sprint" | "dodge" | "interact" | "craft" | "inventory";

export type ControlBindings = Record<ControlAction, string>;

export type DeviceSettings = {
  fov: number;
  mouseSensitivity: number;
  masterVolume: number;
  musicVolume: number;
  effectsVolume: number;
  subtitles: boolean;
  highContrast: boolean;
  reducedEffects: boolean;
  bindings: ControlBindings;
};

export const DEFAULT_CONTROL_BINDINGS: ControlBindings = {
  forward: "KeyW",
  backward: "KeyS",
  left: "KeyA",
  right: "KeyD",
  jump: "Space",
  sprint: "ShiftLeft",
  dodge: "ControlLeft",
  interact: "KeyE",
  craft: "KeyC",
  inventory: "KeyI",
};

export const DEFAULT_DEVICE_SETTINGS: DeviceSettings = {
  fov: 75,
  mouseSensitivity: 0.9,
  masterVolume: 0.8,
  musicVolume: 0.35,
  effectsVolume: 0.8,
  subtitles: true,
  highContrast: false,
  reducedEffects: false,
  bindings: { ...DEFAULT_CONTROL_BINDINGS },
};

export type WorldBackup = {
  format: "cubefall-world-backup";
  version: 2;
  exportedAt: number;
  manifest: WorldManifest;
  player: PlayerSnapshot;
  patches: ChunkPatch[];
};

export type PlayerInputFrame = {
  sequence: number;
  dt: number;
  moveX: number;
  moveZ: number;
  yaw: number;
  pitch: number;
  jump: boolean;
  sprint: boolean;
  dodge: boolean;
};

export type GameCommand =
  | { type: "break_block"; position: Vec3 }
  | { type: "place_block"; position: Vec3; block: BlockId }
  | { type: "craft"; recipeId: string }
  | { type: "interact"; position?: Vec3 }
  | { type: "attack"; targetId: string }
  | { type: "select_slot"; slot: number };

export type GameEvent =
  | { type: "block_changed"; position: Vec3; block: BlockId }
  | { type: "inventory_changed"; inventory: InventorySlot[] }
  | { type: "quest_changed"; quest: QuestState }
  | { type: "boss_changed"; boss: BossState }
  | { type: "toast"; message: string };

export interface SimulationTransport {
  sendInput(frame: PlayerInputFrame): void;
  sendCommand(command: GameCommand): void;
  subscribe(listener: (event: GameEvent) => void): () => void;
  getSnapshot(): PlayerSnapshot;
}

export interface WorldRepository {
  listWorlds(): Promise<WorldManifest[]>;
  createWorld(settings: WorldSettings): Promise<WorldSession>;
  loadWorld(id: string): Promise<WorldSession | null>;
  saveWorld(manifest: WorldManifest, player: PlayerSnapshot, patches: ChunkPatch[]): Promise<void>;
  deleteWorld(id: string): Promise<void>;
  exportWorld(id: string): Promise<WorldBackup>;
  importWorld(input: unknown): Promise<WorldSession>;
}

export type UiSnapshot = PlayerSnapshot & {
  fps: number;
  biome: string;
  coordinates: Vec3;
  miningProgress: number;
  selectedName: string;
  selectedCount: number;
  locked: boolean;
  loadingChunks: number;
  quality: Exclude<GraphicsQuality, "auto">;
  activeContainerKey?: string;
  activeContainer?: InventorySlot[];
  loadedChunks: number;
  activeMobs: number;
};

export const DEFAULT_WORLD_SETTINGS: WorldSettings = {
  name: "方界世界",
  seed: 7319,
  difficulty: "normal",
  terrainPreset: "balanced",
  biomeScale: 1,
  seaLevel: 18,
  mountainStrength: 1,
  caveDensity: 1,
  resourceAbundance: 1,
  structures: true,
  mobDensity: 1,
  weatherFrequency: 1,
  dayLengthMinutes: 20,
};

export function chunkKey(x: number, z: number) {
  return `${x},${z}`;
}

export function blockIndex(x: number, y: number, z: number) {
  return x + z * CHUNK_SIZE + y * CHUNK_SIZE * CHUNK_SIZE;
}

export function emptySlot(): InventorySlot {
  return { id: null, count: 0 };
}
