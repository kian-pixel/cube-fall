export const WORLD_SIZE = 42;
export const WORLD_SEED = 7319;
export const SAVE_KEY_V2 = "cubefall-world-v2";
export const SAVE_KEY_V3 = "cubefall-world-v3";
export const SAVE_KEY_V4 = "cubefall-world-v4";
export const SAVE_KEY_V5 = "cubefall-world-v5";
export const PICKAXE_MAX_DURABILITY = 64;
export const SWORD_MAX_DURABILITY = 48;
export const IRON_PICKAXE_MAX_DURABILITY = 128;
export const IRON_SWORD_MAX_DURABILITY = 96;

export const BLOCK_IDS = ["grass", "dirt", "stone", "sand", "wood", "leaves", "coal", "plank"] as const;
export const TERRAIN_IDS = [...BLOCK_IDS, "water", "snow"] as const;
export const ITEM_IDS = [
  ...BLOCK_IDS,
  "torch",
  "stone_pickaxe",
  "stone_sword",
  "campfire",
  "bed",
  "raw_meat",
  "cooked_meat",
  "slime_gel",
  "apple",
  "iron_ore",
  "iron_ingot",
  "iron_pickaxe",
  "iron_sword",
  "furnace",
  "chest",
  "wheat_seeds",
  "wheat",
  "bread",
] as const;
export const WORLD_OBJECTS = ["torch", "campfire", "bed", "furnace", "chest", "crop"] as const;

export type BlockId = (typeof BLOCK_IDS)[number];
export type Terrain = (typeof TERRAIN_IDS)[number];
export type ItemId = (typeof ITEM_IDS)[number];
export type WorldObject = (typeof WORLD_OBJECTS)[number];
export type MobKind = "slime" | "boar";
export type WeatherKind = "clear" | "rain" | "storm";
export type OreKind = "coal" | "iron";

export type Tile = {
  height: number;
  terrain: Terrain;
  tree?: boolean;
  ore?: boolean;
  oreType?: OreKind;
  object?: WorldObject;
  cropPlantedAt?: number;
  chestLooted?: boolean;
  ruinChest?: boolean;
};
export type Inventory = Record<ItemId, number>;
export type Position = { x: number; y: number };
export type PlayerState = Position & { bob: number };
export type GameStats = { mined: number; placed: number; distance: number; kills: number; cooked: number; smelted: number; harvested: number; chests: number };
export type ToolState = { stonePickaxeDurability: number; stoneSwordDurability: number; ironPickaxeDurability: number; ironSwordDurability: number };
export type ProgressionState = { xp: number; level: number };
export type MobState = {
  id: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  kind: MobKind;
  health: number;
  maxHealth: number;
  hostile: boolean;
  attackCooldown: number;
  hitFlash: number;
};
export type WorldDrop = { id: number; x: number; y: number; item: ItemId; amount: number; bob: number };
export type WeatherState = { kind: WeatherKind; nextChangeAt: number; lightning: number };

export type SaveGameV4 = {
  version: 4;
  world: Tile[][];
  player: PlayerState;
  spawn: Position;
  inventory: Inventory;
  tool: ToolState;
  stats: GameStats;
  health: number;
  hunger: number;
  elapsed: number;
  mobs: MobState[];
  drops: WorldDrop[];
  weather: WeatherState;
};

export type SaveGameV5 = Omit<SaveGameV4, "version" | "stats" | "tool"> & {
  version: 5;
  stats: GameStats;
  tool: ToolState;
  progression: ProgressionState;
};

export type CraftKind = "plank" | "torch" | "pick" | "sword" | "campfire" | "bed" | "furnace" | "chest" | "iron_pick" | "iron_sword" | "bread";

export const DEFAULT_SPAWN: Position = { x: 20, y: 20 };
export const DEFAULT_WEATHER: WeatherState = { kind: "clear", nextChangeAt: 72, lightning: 0 };
export const DEFAULT_INVENTORY: Inventory = {
  grass: 12, dirt: 18, stone: 8, sand: 8, wood: 4, leaves: 4, coal: 0, plank: 0,
  torch: 0, stone_pickaxe: 0, stone_sword: 0, campfire: 0, bed: 0,
  raw_meat: 0, cooked_meat: 0, slime_gel: 0, apple: 3,
  iron_ore: 0, iron_ingot: 0, iron_pickaxe: 0, iron_sword: 0,
  furnace: 0, chest: 0, wheat_seeds: 2, wheat: 0, bread: 0,
};

const terrainSet = new Set<string>(TERRAIN_IDS);
const itemSet = new Set<string>(ITEM_IDS);
const objectSet = new Set<string>(WORLD_OBJECTS);

function clamp(value: unknown, min: number, max: number, fallback: number) {
  const numeric = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.max(min, Math.min(max, numeric));
}

function count(value: unknown, fallback = 0) {
  return Math.max(0, Math.floor(clamp(value, 0, 9999, fallback)));
}

function uniqueEntityId(value: unknown, fallback: number, usedIds: Set<number>) {
  const requested = Math.floor(clamp(value, 1, Number.MAX_SAFE_INTEGER, fallback));
  let id = requested;
  if (usedIds.has(id)) {
    id = Math.max(1, Math.floor(fallback));
    while (usedIds.has(id)) id += 1;
  }
  usedIds.add(id);
  return id;
}

export function seededNoise(x: number, y: number, seed: number) {
  const n = Math.sin(x * 12.9898 + y * 78.233 + seed * 0.1337) * 43758.5453;
  return n - Math.floor(n);
}

export function generateWorld(seed = WORLD_SEED): Tile[][] {
  return Array.from({ length: WORLD_SIZE }, (_, x) =>
    Array.from({ length: WORLD_SIZE }, (_, y) => {
      const waves = Math.sin(x * 0.31) + Math.cos(y * 0.27) + Math.sin((x + y) * 0.16);
      const detail = seededNoise(x, y, seed) * 1.7;
      const h = Math.max(1, Math.min(6, Math.round(2.1 + waves * 0.7 + detail)));
      const edge = Math.min(x, y, WORLD_SIZE - 1 - x, WORLD_SIZE - 1 - y);
      const lake = waves + detail < -0.56 || edge < 2;
      const mountain = h >= 5;
      let terrain: Terrain = lake ? "water" : mountain ? "stone" : h <= 2 ? "sand" : "grass";
      if (mountain && seededNoise(x + 9, y + 4, seed) > 0.72) terrain = "snow";
      const oreRoll = terrain === "stone" ? seededNoise(x + 19, y + 31, seed) : 0;
      const oreType: OreKind | undefined = oreRoll > 0.89 ? "iron" : oreRoll > 0.76 ? "coal" : undefined;
      return {
        height: lake ? 1 : h,
        terrain,
        tree: terrain === "grass" && seededNoise(x * 2, y * 3, seed) > 0.86,
        ore: Boolean(oreType),
        oreType,
      };
    }),
  );
}

export function addWorldFeatures(world: Tile[][], preserveEdits = false): Tile[][] {
  const next = world.map((column) => column.map((tile) => ({ ...tile })));
  if (next.flat().some((tile) => tile.ruinChest)) return next;
  const original = preserveEdits ? generateWorld() : null;
  const preferred = [{ x: 7, y: 32 }, { x: 33, y: 9 }, { x: 34, y: 34 }];
  for (const origin of preferred) {
    let placed = false;
    for (let radius = 0; radius < 8 && !placed; radius++) {
      for (let dx = -radius; dx <= radius && !placed; dx++) {
        for (let dy = -radius; dy <= radius; dy++) {
          const tile = next[origin.x + dx]?.[origin.y + dy];
          if (!tile || tile.terrain === "water" || tile.tree || tile.object) continue;
          const natural = original?.[origin.x + dx]?.[origin.y + dy];
          if (natural && (natural.terrain !== tile.terrain || natural.height !== tile.height || Boolean(natural.ore) !== Boolean(tile.ore))) continue;
          tile.object = "chest";
          tile.ruinChest = true;
          tile.chestLooted = false;
          placed = true;
          break;
        }
      }
    }
  }
  return next;
}

export function createDefaultMobs(): MobState[] {
  return [
    { id: 1, x: 17, y: 18, dx: 0.25, dy: 0.15, kind: "slime", health: 4, maxHealth: 4, hostile: false, attackCooldown: 0, hitFlash: 0 },
    { id: 2, x: 24, y: 22, dx: -0.18, dy: 0.23, kind: "boar", health: 5, maxHealth: 5, hostile: false, attackCooldown: 0, hitFlash: 0 },
    { id: 3, x: 27, y: 16, dx: -0.2, dy: -0.16, kind: "slime", health: 4, maxHealth: 4, hostile: false, attackCooldown: 0, hitFlash: 0 },
    { id: 4, x: 14, y: 25, dx: 0.16, dy: -0.2, kind: "boar", health: 5, maxHealth: 5, hostile: false, attackCooldown: 0, hitFlash: 0 },
  ];
}

export function normalizeInventory(input: unknown): Inventory {
  const source = input && typeof input === "object" ? input as Record<string, unknown> : {};
  return Object.fromEntries(ITEM_IDS.map((id) => [id, count(source[id], DEFAULT_INVENTORY[id])])) as Inventory;
}

function sanitizeTile(input: unknown): Tile | null {
  if (!input || typeof input !== "object") return null;
  const source = input as Record<string, unknown>;
  if (!terrainSet.has(String(source.terrain))) return null;
  const tile: Tile = { height: Math.round(clamp(source.height, 1, 7, 1)), terrain: source.terrain as Terrain };
  if (source.tree === true) tile.tree = true;
  if (source.ore === true || source.oreType === "coal" || source.oreType === "iron") {
    tile.ore = true;
    tile.oreType = source.oreType === "iron" ? "iron" : "coal";
  }
  if (objectSet.has(String(source.object))) tile.object = source.object as WorldObject;
  if (tile.object === "crop") tile.cropPlantedAt = clamp(source.cropPlantedAt, 0, Number.MAX_SAFE_INTEGER, 0);
  if (tile.object === "chest") {
    tile.chestLooted = source.chestLooted === true;
    tile.ruinChest = source.ruinChest === true;
  }
  return tile;
}

export function sanitizeWorld(input: unknown): Tile[][] | null {
  if (!Array.isArray(input) || input.length !== WORLD_SIZE) return null;
  const world: Tile[][] = [];
  for (const column of input) {
    if (!Array.isArray(column) || column.length !== WORLD_SIZE) return null;
    const safeColumn: Tile[] = [];
    for (const tile of column) {
      const safeTile = sanitizeTile(tile);
      if (!safeTile) return null;
      safeColumn.push(safeTile);
    }
    world.push(safeColumn);
  }
  return world;
}

export function findSafeSpawn(world: Tile[][], preferred: Position = DEFAULT_SPAWN): Position {
  const px = Math.round(clamp(preferred.x, 2, WORLD_SIZE - 3, DEFAULT_SPAWN.x));
  const py = Math.round(clamp(preferred.y, 2, WORLD_SIZE - 3, DEFAULT_SPAWN.y));
  for (let radius = 0; radius < WORLD_SIZE; radius++) {
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dy = -radius; dy <= radius; dy++) {
        if (Math.abs(dx) !== radius && Math.abs(dy) !== radius) continue;
        const x = px + dx;
        const y = py + dy;
        const tile = world[x]?.[y];
        if (tile && tile.terrain !== "water" && !tile.tree) return { x, y };
      }
    }
  }
  return { ...DEFAULT_SPAWN };
}

function normalizePosition(input: unknown, fallback: Position): PlayerState {
  const source = input && typeof input === "object" ? input as Record<string, unknown> : {};
  return { x: clamp(source.x, 1.5, WORLD_SIZE - 2.5, fallback.x), y: clamp(source.y, 1.5, WORLD_SIZE - 2.5, fallback.y), bob: 0 };
}

function normalizeStats(input: unknown): GameStats {
  const source = input && typeof input === "object" ? input as Record<string, unknown> : {};
  return {
    mined: count(source.mined), placed: count(source.placed),
    distance: clamp(source.distance, 0, Number.MAX_SAFE_INTEGER, 0),
    kills: count(source.kills), cooked: count(source.cooked), smelted: count(source.smelted),
    harvested: count(source.harvested), chests: count(source.chests),
  };
}

function normalizeProgression(input: unknown): ProgressionState {
  const source = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const xp = count(source.xp);
  return { xp, level: levelFromXp(xp) };
}

function sanitizeMobs(input: unknown): MobState[] {
  if (!Array.isArray(input)) return createDefaultMobs();
  const mobs: MobState[] = [];
  const usedIds = new Set<number>();
  for (const entry of input.slice(0, 12)) {
    if (!entry || typeof entry !== "object") continue;
    const source = entry as Record<string, unknown>;
    const kind: MobKind = source.kind === "boar" ? "boar" : "slime";
    const maxHealth = kind === "boar" ? 5 : 4;
    const health = Math.round(clamp(source.health, 1, maxHealth, maxHealth));
    mobs.push({
      id: uniqueEntityId(source.id, mobs.length + 1, usedIds),
      x: clamp(source.x, 2, WORLD_SIZE - 3, 10 + mobs.length),
      y: clamp(source.y, 2, WORLD_SIZE - 3, 10 + mobs.length),
      dx: clamp(source.dx, -1, 1, 0.15), dy: clamp(source.dy, -1, 1, 0.12),
      kind, health, maxHealth, hostile: source.hostile === true,
      attackCooldown: 0, hitFlash: 0,
    });
  }
  return mobs.length ? mobs : createDefaultMobs();
}

function sanitizeDrops(input: unknown): WorldDrop[] {
  if (!Array.isArray(input)) return [];
  const usedIds = new Set<number>();
  return input.slice(0, 30).flatMap((entry, index) => {
    if (!entry || typeof entry !== "object") return [];
    const source = entry as Record<string, unknown>;
    if (!itemSet.has(String(source.item))) return [];
    return [{
      id: uniqueEntityId(source.id, index + 1, usedIds), x: clamp(source.x, 1, WORLD_SIZE - 2, 20), y: clamp(source.y, 1, WORLD_SIZE - 2, 20),
      item: source.item as ItemId, amount: Math.max(1, count(source.amount, 1)), bob: 0,
    }];
  });
}

function sanitizeWeather(input: unknown, elapsed: number): WeatherState {
  const source = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const kind: WeatherKind = source.kind === "rain" || source.kind === "storm" ? source.kind : "clear";
  return { kind, nextChangeAt: clamp(source.nextChangeAt, elapsed + 5, elapsed + 300, elapsed + 60), lightning: 0 };
}

export function createNewSave(world = generateWorld()): SaveGameV5 {
  const featuredWorld = addWorldFeatures(world);
  const spawn = findSafeSpawn(featuredWorld);
  return {
    version: 5, world: featuredWorld, player: { ...spawn, bob: 0 }, spawn,
    inventory: { ...DEFAULT_INVENTORY },
    tool: { stonePickaxeDurability: 0, stoneSwordDurability: 0, ironPickaxeDurability: 0, ironSwordDurability: 0 },
    stats: { mined: 0, placed: 0, distance: 0, kills: 0, cooked: 0, smelted: 0, harvested: 0, chests: 0 },
    progression: { xp: 0, level: 1 },
    health: 10, hunger: 9, elapsed: 42,
    mobs: createDefaultMobs(), drops: [], weather: { ...DEFAULT_WEATHER },
  };
}

export function decodeSave(input: unknown): { save: SaveGameV5; migrated: boolean } | null {
  if (!input || typeof input !== "object") return null;
  const source = input as Record<string, unknown>;
  const world = sanitizeWorld(source.world);
  if (!world) return null;
  const isV5 = source.version === 5;
  const isV4 = source.version === 4;
  const hasModernSpawn = (source.version === 3 || isV4 || isV5) && source.spawn && typeof source.spawn === "object";
  const spawn = findSafeSpawn(world, hasModernSpawn ? source.spawn as Position : DEFAULT_SPAWN);
  const inventory = normalizeInventory(source.inventory);
  const toolSource = source.tool && typeof source.tool === "object" ? source.tool as Record<string, unknown> : {};
  const pickDurability = Math.round(clamp(toolSource.stonePickaxeDurability, 0, PICKAXE_MAX_DURABILITY, 0));
  const swordDurability = Math.round(clamp(toolSource.stoneSwordDurability, 0, SWORD_MAX_DURABILITY, 0));
  const ironPickDurability = Math.round(clamp(toolSource.ironPickaxeDurability, 0, IRON_PICKAXE_MAX_DURABILITY, 0));
  const ironSwordDurability = Math.round(clamp(toolSource.ironSwordDurability, 0, IRON_SWORD_MAX_DURABILITY, 0));
  inventory.stone_pickaxe = inventory.stone_pickaxe > 0 && pickDurability > 0 ? 1 : 0;
  inventory.stone_sword = inventory.stone_sword > 0 && swordDurability > 0 ? 1 : 0;
  inventory.iron_pickaxe = inventory.iron_pickaxe > 0 && ironPickDurability > 0 ? 1 : 0;
  inventory.iron_sword = inventory.iron_sword > 0 && ironSwordDurability > 0 ? 1 : 0;
  const elapsed = clamp(source.elapsed, 0, Number.MAX_SAFE_INTEGER, 42);
  return {
    migrated: !isV5,
    save: {
      version: 5, world: isV5 ? world : addWorldFeatures(world, true), player: normalizePosition(source.player, spawn), spawn, inventory,
      tool: {
        stonePickaxeDurability: inventory.stone_pickaxe ? pickDurability : 0,
        stoneSwordDurability: inventory.stone_sword ? swordDurability : 0,
        ironPickaxeDurability: inventory.iron_pickaxe ? ironPickDurability : 0,
        ironSwordDurability: inventory.iron_sword ? ironSwordDurability : 0,
      },
      stats: normalizeStats(source.stats),
      progression: normalizeProgression(source.progression),
      health: Math.round(clamp(source.health, 0, 10, 10)), hunger: Math.round(clamp(source.hunger, 0, 10, 9)), elapsed,
      mobs: isV4 || isV5 ? sanitizeMobs(source.mobs) : createDefaultMobs(),
      drops: isV4 || isV5 ? sanitizeDrops(source.drops) : [],
      weather: isV4 || isV5 ? sanitizeWeather(source.weather, elapsed) : { ...DEFAULT_WEATHER },
    },
  };
}

export function craftItem(kind: CraftKind, inventory: Inventory, tool: ToolState) {
  const nextInventory = { ...inventory };
  const nextTool = { ...tool };
  if (kind === "plank" && inventory.wood >= 1) {
    nextInventory.wood -= 1; nextInventory.plank += 4;
    return { ok: true, inventory: nextInventory, tool: nextTool, message: "合成成功：木板 ×4" };
  }
  if (kind === "torch" && inventory.coal >= 1 && inventory.wood >= 1) {
    nextInventory.coal -= 1; nextInventory.wood -= 1; nextInventory.torch += 4;
    return { ok: true, inventory: nextInventory, tool: nextTool, message: "合成成功：火把 ×4" };
  }
  if (kind === "pick" && inventory.stone >= 3 && inventory.wood >= 2 && inventory.stone_pickaxe === 0) {
    nextInventory.stone -= 3; nextInventory.wood -= 2; nextInventory.stone_pickaxe = 1;
    nextTool.stonePickaxeDurability = PICKAXE_MAX_DURABILITY;
    return { ok: true, inventory: nextInventory, tool: nextTool, message: "合成成功：石镐" };
  }
  if (kind === "sword" && inventory.stone >= 2 && inventory.wood >= 1 && inventory.stone_sword === 0) {
    nextInventory.stone -= 2; nextInventory.wood -= 1; nextInventory.stone_sword = 1;
    nextTool.stoneSwordDurability = SWORD_MAX_DURABILITY;
    return { ok: true, inventory: nextInventory, tool: nextTool, message: "合成成功：石剑" };
  }
  if (kind === "campfire" && inventory.wood >= 2 && inventory.coal >= 1) {
    nextInventory.wood -= 2; nextInventory.coal -= 1; nextInventory.campfire += 1;
    return { ok: true, inventory: nextInventory, tool: nextTool, message: "合成成功：营火" };
  }
  if (kind === "bed" && inventory.plank >= 3 && inventory.leaves >= 3) {
    nextInventory.plank -= 3; nextInventory.leaves -= 3; nextInventory.bed += 1;
    return { ok: true, inventory: nextInventory, tool: nextTool, message: "合成成功：旅行床" };
  }
  if (kind === "furnace" && inventory.stone >= 8) {
    nextInventory.stone -= 8; nextInventory.furnace += 1;
    return { ok: true, inventory: nextInventory, tool: nextTool, message: "合成成功：熔炉" };
  }
  if (kind === "chest" && inventory.plank >= 8) {
    nextInventory.plank -= 8; nextInventory.chest += 1;
    return { ok: true, inventory: nextInventory, tool: nextTool, message: "合成成功：储物箱" };
  }
  if (kind === "iron_pick" && inventory.iron_ingot >= 3 && inventory.wood >= 2 && inventory.iron_pickaxe === 0) {
    nextInventory.iron_ingot -= 3; nextInventory.wood -= 2; nextInventory.iron_pickaxe = 1;
    nextTool.ironPickaxeDurability = IRON_PICKAXE_MAX_DURABILITY;
    return { ok: true, inventory: nextInventory, tool: nextTool, message: "锻造成功：铁镐" };
  }
  if (kind === "iron_sword" && inventory.iron_ingot >= 2 && inventory.wood >= 1 && inventory.iron_sword === 0) {
    nextInventory.iron_ingot -= 2; nextInventory.wood -= 1; nextInventory.iron_sword = 1;
    nextTool.ironSwordDurability = IRON_SWORD_MAX_DURABILITY;
    return { ok: true, inventory: nextInventory, tool: nextTool, message: "锻造成功：铁剑" };
  }
  if (kind === "bread" && inventory.wheat >= 3) {
    nextInventory.wheat -= 3; nextInventory.bread += 1;
    return { ok: true, inventory: nextInventory, tool: nextTool, message: "烘焙完成：面包" };
  }
  if (kind === "pick" && inventory.stone_pickaxe > 0) return { ok: false, inventory, tool, message: "背包中已有石镐" };
  if (kind === "sword" && inventory.stone_sword > 0) return { ok: false, inventory, tool, message: "背包中已有石剑" };
  if (kind === "iron_pick" && inventory.iron_pickaxe > 0) return { ok: false, inventory, tool, message: "背包中已有铁镐" };
  if (kind === "iron_sword" && inventory.iron_sword > 0) return { ok: false, inventory, tool, message: "背包中已有铁剑" };
  return { ok: false, inventory, tool, message: "材料不足，先去采集吧" };
}

const objectToItem: Record<WorldObject, ItemId> = { torch: "torch", campfire: "campfire", bed: "bed", furnace: "furnace", chest: "chest", crop: "wheat_seeds" };

export function mineTile(tile: Tile, selected: ItemId, inventory: Inventory, tool: ToolState) {
  const nextInventory = { ...inventory };
  const nextTool = { ...tool };
  if (tile.object) {
    if (tile.object === "chest" && tile.ruinChest && !tile.chestLooted) {
      return { ok: false, tile, inventory, tool, mined: null, message: "先按 R 搜索遗迹宝箱" };
    }
    const item = objectToItem[tile.object];
    nextInventory[item] += 1;
    const ground = { ...tile }; delete ground.object;
    return { ok: true, tile: ground, inventory: nextInventory, tool: nextTool, mined: item, message: `收回 ${item}` };
  }
  if (tile.terrain === "water" || tile.height <= 1) return { ok: false, tile, inventory, tool, mined: null, message: "这里不能继续采集" };
  const needsPickaxe = tile.ore || tile.terrain === "stone" || tile.terrain === "snow";
  const stonePick = selected === "stone_pickaxe" && inventory.stone_pickaxe > 0 && tool.stonePickaxeDurability > 0;
  const ironPick = selected === "iron_pickaxe" && inventory.iron_pickaxe > 0 && tool.ironPickaxeDurability > 0;
  if (needsPickaxe && !stonePick && !ironPick) {
    return { ok: false, tile, inventory, tool, mined: null, message: "需要装备石镐才能采集" };
  }
  const mined: ItemId = tile.tree ? "wood" : tile.ore ? tile.oreType === "iron" ? "iron_ore" : "coal" : tile.terrain === "snow" ? "stone" : tile.terrain as BlockId;
  const nextTile: Tile = { ...tile, tree: false, ore: false, oreType: undefined, height: tile.height - 1 };
  if (nextTile.height <= 2 && nextTile.terrain === "stone") nextTile.terrain = "dirt";
  nextInventory[mined] += 1;
  let toolBroke = false;
  if (needsPickaxe && ironPick) {
    nextTool.ironPickaxeDurability = Math.max(0, nextTool.ironPickaxeDurability - 1);
    if (nextTool.ironPickaxeDurability === 0) { nextInventory.iron_pickaxe = 0; toolBroke = true; }
  } else if (needsPickaxe) {
    nextTool.stonePickaxeDurability = Math.max(0, nextTool.stonePickaxeDurability - 1);
    if (nextTool.stonePickaxeDurability === 0) { nextInventory.stone_pickaxe = 0; toolBroke = true; }
  }
  return { ok: true, tile: nextTile, inventory: nextInventory, tool: nextTool, mined, message: toolBroke ? `获得 ${mined} · 工具损坏` : `获得 ${mined}` };
}

export function placeItem(tile: Tile, selected: ItemId, inventory: Inventory) {
  if (selected === "wheat_seeds") return { ok: false, tile, inventory, message: "使用 R 在草地或泥土上播种" };
  if (selected === "torch" || selected === "campfire" || selected === "bed" || selected === "furnace" || selected === "chest") {
    if (inventory[selected] <= 0) return { ok: false, tile, inventory, message: "物品数量不足" };
    if (tile.object) return { ok: false, tile, inventory, message: "这里已有物件" };
    if (tile.terrain === "water") return { ok: false, tile, inventory, message: "这个物件不能放在水面" };
    return { ok: true, tile: { ...tile, object: selected, chestLooted: selected === "chest" ? true : undefined, ruinChest: false }, inventory: { ...inventory, [selected]: inventory[selected] - 1 }, message: `放置了 ${selected}` };
  }
  if (!BLOCK_IDS.includes(selected as BlockId)) return { ok: false, tile, inventory, message: "当前物品不能放置" };
  if (inventory[selected] <= 0) return { ok: false, tile, inventory, message: "方块数量不足" };
  if (tile.height >= 7) return { ok: false, tile, inventory, message: "这里已经达到高度上限" };
  return { ok: true, tile: { ...tile, height: tile.height + 1, terrain: selected as BlockId, tree: false, ore: false, oreType: undefined }, inventory: { ...inventory, [selected]: inventory[selected] - 1 }, message: "放置了方块" };
}

export function attackMob(mob: MobState, selected: ItemId, inventory: Inventory, tool: ToolState) {
  const nextTool = { ...tool };
  const nextInventory = { ...inventory };
  const ironSword = selected === "iron_sword" && inventory.iron_sword > 0 && tool.ironSwordDurability > 0;
  const stoneSword = selected === "stone_sword" && inventory.stone_sword > 0 && tool.stoneSwordDurability > 0;
  const damage = ironSword ? 3 : stoneSword ? 2 : 1;
  const nextMob = { ...mob, health: Math.max(0, mob.health - damage), hostile: true, hitFlash: 0.18 };
  let toolBroke = false;
  if (ironSword) {
    nextTool.ironSwordDurability = Math.max(0, nextTool.ironSwordDurability - 1);
    if (nextTool.ironSwordDurability === 0) { nextInventory.iron_sword = 0; toolBroke = true; }
  } else if (stoneSword) {
    nextTool.stoneSwordDurability = Math.max(0, nextTool.stoneSwordDurability - 1);
    if (nextTool.stoneSwordDurability === 0) { nextInventory.stone_sword = 0; toolBroke = true; }
  }
  return { mob: nextMob, inventory: nextInventory, tool: nextTool, damage, killed: nextMob.health === 0, toolBroke };
}

export function getMobDrop(kind: MobKind, roll = 0.5): { item: ItemId; amount: number } {
  return kind === "boar"
    ? { item: "raw_meat", amount: roll > 0.68 ? 2 : 1 }
    : { item: "slime_gel", amount: roll > 0.68 ? 2 : 1 };
}

export function isNight(elapsed: number) {
  const cycle = (elapsed % 180) / 180;
  const totalMinutes = Math.floor(cycle * 24 * 60 + 360) % (24 * 60);
  return totalMinutes < 360 || totalMinutes >= 1200;
}

export function nextWeather(current: WeatherState, elapsed: number, roll: number): WeatherState {
  if (elapsed < current.nextChangeAt) return current;
  const kind: WeatherKind = roll < 0.52 ? "clear" : roll < 0.84 ? "rain" : "storm";
  return { kind, nextChangeAt: elapsed + 55 + Math.round(roll * 35), lightning: 0 };
}

export function levelFromXp(xp: number) {
  return Math.max(1, Math.min(20, Math.floor(Math.sqrt(Math.max(0, xp) / 18)) + 1));
}

export function addExperience(current: ProgressionState, amount: number): ProgressionState {
  const xp = Math.max(0, current.xp + Math.max(0, Math.floor(amount)));
  return { xp, level: levelFromXp(xp) };
}

export function smeltIron(inventory: Inventory) {
  if (inventory.iron_ore < 1 || inventory.coal < 1) return { ok: false, inventory, message: "熔炼需要铁矿石 ×1 和煤矿 ×1" };
  return {
    ok: true,
    inventory: { ...inventory, iron_ore: inventory.iron_ore - 1, coal: inventory.coal - 1, iron_ingot: inventory.iron_ingot + 1 },
    message: "熔炼完成：铁锭 ×1",
  };
}

export function plantCrop(tile: Tile, inventory: Inventory, elapsed: number) {
  if (inventory.wheat_seeds < 1) return { ok: false, tile, inventory, message: "背包里没有小麦种子" };
  if (tile.object) return { ok: false, tile, inventory, message: "这里已有物件" };
  if (tile.terrain !== "grass" && tile.terrain !== "dirt") return { ok: false, tile, inventory, message: "小麦只能种在草地或泥土上" };
  return {
    ok: true,
    tile: { ...tile, object: "crop" as const, cropPlantedAt: elapsed },
    inventory: { ...inventory, wheat_seeds: inventory.wheat_seeds - 1 },
    message: "播下了小麦种子",
  };
}

export function cropStage(tile: Tile, elapsed: number) {
  if (tile.object !== "crop") return 0;
  return Math.max(0, Math.min(3, Math.floor((elapsed - (tile.cropPlantedAt ?? elapsed)) / 24)));
}

export function harvestCrop(tile: Tile, inventory: Inventory, elapsed: number) {
  if (tile.object !== "crop") return { ok: false, tile, inventory, message: "这里没有作物" };
  const stage = cropStage(tile, elapsed);
  if (stage < 3) return { ok: false, tile, inventory, message: `小麦还在生长（${stage}/3）` };
  const nextTile = { ...tile }; delete nextTile.object; delete nextTile.cropPlantedAt;
  return {
    ok: true,
    tile: nextTile,
    inventory: { ...inventory, wheat: inventory.wheat + 2, wheat_seeds: inventory.wheat_seeds + 2 },
    message: "收获小麦 ×2 · 种子 ×2",
  };
}

export function openRuinChest(tile: Tile, inventory: Inventory, roll = 0.5) {
  if (tile.object !== "chest" || !tile.ruinChest) return { ok: false, tile, inventory, message: "这是你放置的空储物箱" };
  if (tile.chestLooted) return { ok: false, tile, inventory, message: "遗迹宝箱已经被搜刮过" };
  const iron = roll > 0.72 ? 3 : roll > 0.35 ? 2 : 1;
  const apples = roll > 0.55 ? 2 : 1;
  return {
    ok: true,
    tile: { ...tile, chestLooted: true },
    inventory: { ...inventory, iron_ingot: inventory.iron_ingot + iron, apple: inventory.apple + apples, wheat_seeds: inventory.wheat_seeds + 2 },
    message: `发现遗迹补给：铁锭 ×${iron} · 苹果 ×${apples} · 种子 ×2`,
  };
}

export function applyDeathPenalty(inventory: Inventory) {
  const next = { ...inventory }; let lost = 0;
  for (const id of BLOCK_IDS) { const amount = Math.floor(next[id] * 0.25); next[id] -= amount; lost += amount; }
  return { inventory: next, lost };
}
