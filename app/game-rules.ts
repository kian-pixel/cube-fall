export const WORLD_SIZE = 42;
export const WORLD_SEED = 7319;
export const SAVE_KEY_V2 = "cubefall-world-v2";
export const SAVE_KEY_V3 = "cubefall-world-v3";
export const TOOL_MAX_DURABILITY = 64;

export const BLOCK_IDS = [
  "grass",
  "dirt",
  "stone",
  "sand",
  "wood",
  "leaves",
  "coal",
  "plank",
] as const;

export const TERRAIN_IDS = [...BLOCK_IDS, "water", "snow"] as const;
export const ITEM_IDS = [...BLOCK_IDS, "torch", "stone_pickaxe", "apple"] as const;

export type BlockId = (typeof BLOCK_IDS)[number];
export type Terrain = (typeof TERRAIN_IDS)[number];
export type ItemId = (typeof ITEM_IDS)[number];
export type WorldObject = "torch";

export type Tile = {
  height: number;
  terrain: Terrain;
  tree?: boolean;
  ore?: boolean;
  object?: WorldObject;
};

export type Inventory = Record<ItemId, number>;
export type Position = { x: number; y: number };
export type PlayerState = Position & { bob: number };
export type GameStats = { mined: number; placed: number; distance: number };
export type ToolState = { stonePickaxeDurability: number };

export type SaveGameV3 = {
  version: 3;
  world: Tile[][];
  player: PlayerState;
  spawn: Position;
  inventory: Inventory;
  tool: ToolState;
  stats: GameStats;
  health: number;
  hunger: number;
  elapsed: number;
};

export type CraftKind = "plank" | "torch" | "pick";

export const DEFAULT_SPAWN: Position = { x: 20, y: 20 };

export const DEFAULT_INVENTORY: Inventory = {
  grass: 12,
  dirt: 18,
  stone: 8,
  sand: 8,
  wood: 4,
  leaves: 4,
  coal: 0,
  plank: 0,
  torch: 0,
  stone_pickaxe: 0,
  apple: 3,
};

const terrainSet = new Set<string>(TERRAIN_IDS);

function clamp(value: unknown, min: number, max: number, fallback: number) {
  const numeric = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.max(min, Math.min(max, numeric));
}

function count(value: unknown, fallback = 0) {
  return Math.max(0, Math.floor(clamp(value, 0, 9999, fallback)));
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
      const tree = terrain === "grass" && seededNoise(x * 2, y * 3, seed) > 0.86;
      const ore = terrain === "stone" && seededNoise(x + 19, y + 31, seed) > 0.78;
      return { height: lake ? 1 : h, terrain, tree, ore };
    }),
  );
}

export function normalizeInventory(input: unknown): Inventory {
  const source = input && typeof input === "object" ? input as Record<string, unknown> : {};
  return Object.fromEntries(
    ITEM_IDS.map((id) => [id, count(source[id], DEFAULT_INVENTORY[id])]),
  ) as Inventory;
}

function sanitizeTile(input: unknown): Tile | null {
  if (!input || typeof input !== "object") return null;
  const source = input as Record<string, unknown>;
  if (!terrainSet.has(String(source.terrain))) return null;
  const tile: Tile = {
    height: Math.round(clamp(source.height, 1, 7, 1)),
    terrain: source.terrain as Terrain,
  };
  if (source.tree === true) tile.tree = true;
  if (source.ore === true) tile.ore = true;
  if (source.object === "torch") tile.object = "torch";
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
  return {
    x: clamp(source.x, 1.5, WORLD_SIZE - 2.5, fallback.x),
    y: clamp(source.y, 1.5, WORLD_SIZE - 2.5, fallback.y),
    bob: 0,
  };
}

function normalizeStats(input: unknown): GameStats {
  const source = input && typeof input === "object" ? input as Record<string, unknown> : {};
  return {
    mined: count(source.mined),
    placed: count(source.placed),
    distance: clamp(source.distance, 0, Number.MAX_SAFE_INTEGER, 0),
  };
}

export function createNewSave(world = generateWorld()): SaveGameV3 {
  const spawn = findSafeSpawn(world);
  return {
    version: 3,
    world,
    player: { ...spawn, bob: 0 },
    spawn,
    inventory: { ...DEFAULT_INVENTORY },
    tool: { stonePickaxeDurability: 0 },
    stats: { mined: 0, placed: 0, distance: 0 },
    health: 10,
    hunger: 9,
    elapsed: 42,
  };
}

export function decodeSave(input: unknown): { save: SaveGameV3; migrated: boolean } | null {
  if (!input || typeof input !== "object") return null;
  const source = input as Record<string, unknown>;
  const world = sanitizeWorld(source.world);
  if (!world) return null;

  const isV3 = source.version === 3;
  const preferredSpawn = isV3 && source.spawn && typeof source.spawn === "object"
    ? source.spawn as Position
    : DEFAULT_SPAWN;
  const spawn = findSafeSpawn(world, preferredSpawn);
  const inventory = normalizeInventory(source.inventory);
  const toolSource = isV3 && source.tool && typeof source.tool === "object"
    ? source.tool as Record<string, unknown>
    : {};
  const durability = Math.round(clamp(toolSource.stonePickaxeDurability, 0, TOOL_MAX_DURABILITY, 0));
  if (durability <= 0) inventory.stone_pickaxe = 0;
  if (inventory.stone_pickaxe > 0 && durability <= 0) inventory.stone_pickaxe = 0;
  if (inventory.stone_pickaxe > 1) inventory.stone_pickaxe = 1;

  return {
    migrated: !isV3,
    save: {
      version: 3,
      world,
      player: normalizePosition(source.player, spawn),
      spawn,
      inventory,
      tool: { stonePickaxeDurability: inventory.stone_pickaxe > 0 ? durability : 0 },
      stats: normalizeStats(source.stats),
      health: Math.round(clamp(source.health, 0, 10, 10)),
      hunger: Math.round(clamp(source.hunger, 0, 10, 9)),
      elapsed: clamp(source.elapsed, 0, Number.MAX_SAFE_INTEGER, 42),
    },
  };
}

export function craftItem(kind: CraftKind, inventory: Inventory, tool: ToolState) {
  const nextInventory = { ...inventory };
  const nextTool = { ...tool };
  if (kind === "plank" && inventory.wood >= 1) {
    nextInventory.wood -= 1;
    nextInventory.plank += 4;
    return { ok: true, inventory: nextInventory, tool: nextTool, message: "合成成功：木板 ×4" };
  }
  if (kind === "torch" && inventory.coal >= 1 && inventory.wood >= 1) {
    nextInventory.coal -= 1;
    nextInventory.wood -= 1;
    nextInventory.torch += 4;
    return { ok: true, inventory: nextInventory, tool: nextTool, message: "合成成功：火把 ×4" };
  }
  if (kind === "pick" && inventory.stone >= 3 && inventory.wood >= 2 && inventory.stone_pickaxe === 0) {
    nextInventory.stone -= 3;
    nextInventory.wood -= 2;
    nextInventory.stone_pickaxe = 1;
    nextTool.stonePickaxeDurability = TOOL_MAX_DURABILITY;
    return { ok: true, inventory: nextInventory, tool: nextTool, message: "合成成功：石镐" };
  }
  if (kind === "pick" && inventory.stone_pickaxe > 0) {
    return { ok: false, inventory, tool, message: "背包中已有石镐" };
  }
  return { ok: false, inventory, tool, message: "材料不足，先去采集吧" };
}

export function mineTile(tile: Tile, selected: ItemId, inventory: Inventory, tool: ToolState) {
  const nextInventory = { ...inventory };
  const nextTool = { ...tool };
  if (tile.object === "torch") {
    nextInventory.torch += 1;
    const ground = { ...tile };
    delete ground.object;
    return { ok: true, tile: ground, inventory: nextInventory, tool: nextTool, mined: "torch" as ItemId, message: "收回火把" };
  }
  if (tile.terrain === "water" || tile.height <= 1) {
    return { ok: false, tile, inventory, tool, mined: null, message: "这里不能继续采集" };
  }
  const needsPickaxe = tile.ore || tile.terrain === "stone" || tile.terrain === "snow";
  if (needsPickaxe && (selected !== "stone_pickaxe" || inventory.stone_pickaxe <= 0 || tool.stonePickaxeDurability <= 0)) {
    return { ok: false, tile, inventory, tool, mined: null, message: "需要装备石镐才能采集" };
  }

  const mined: ItemId = tile.tree ? "wood" : tile.ore ? "coal" : tile.terrain === "snow" ? "stone" : tile.terrain as BlockId;
  const nextTile: Tile = { ...tile, tree: false, ore: false, height: tile.height - 1 };
  if (nextTile.height <= 2 && nextTile.terrain === "stone") nextTile.terrain = "dirt";
  nextInventory[mined] += 1;

  let toolBroke = false;
  if (needsPickaxe) {
    nextTool.stonePickaxeDurability = Math.max(0, nextTool.stonePickaxeDurability - 1);
    if (nextTool.stonePickaxeDurability === 0) {
      nextInventory.stone_pickaxe = 0;
      toolBroke = true;
    }
  }
  return {
    ok: true,
    tile: nextTile,
    inventory: nextInventory,
    tool: nextTool,
    mined,
    message: toolBroke ? `获得 ${mined} · 石镐损坏` : `获得 ${mined}`,
  };
}

export function placeItem(tile: Tile, selected: ItemId, inventory: Inventory) {
  if (selected === "torch") {
    if (inventory.torch <= 0) return { ok: false, tile, inventory, message: "火把数量不足" };
    if (tile.object) return { ok: false, tile, inventory, message: "这里已有物件" };
    if (tile.terrain === "water") return { ok: false, tile, inventory, message: "火把不能放在水面" };
    return {
      ok: true,
      tile: { ...tile, object: "torch" as const },
      inventory: { ...inventory, torch: inventory.torch - 1 },
      message: "放置了火把",
    };
  }
  if (!BLOCK_IDS.includes(selected as BlockId)) {
    return { ok: false, tile, inventory, message: "当前物品不能放置" };
  }
  if (inventory[selected] <= 0) return { ok: false, tile, inventory, message: "方块数量不足" };
  if (tile.height >= 7) return { ok: false, tile, inventory, message: "这里已经达到高度上限" };
  return {
    ok: true,
    tile: { ...tile, height: tile.height + 1, terrain: selected as BlockId, tree: false, ore: false },
    inventory: { ...inventory, [selected]: inventory[selected] - 1 },
    message: "放置了方块",
  };
}

export function applyDeathPenalty(inventory: Inventory) {
  const next = { ...inventory };
  let lost = 0;
  for (const id of BLOCK_IDS) {
    const amount = Math.floor(next[id] * 0.25);
    next[id] -= amount;
    lost += amount;
  }
  return { inventory: next, lost };
}
