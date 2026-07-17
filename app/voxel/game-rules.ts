import {
  BlockId,
  type BossState,
  type Difficulty,
  type InventorySlot,
  type ItemId,
  type PlayerSnapshot,
  type QuestState,
  type QuestStep,
  type Vec3,
  type WorldSettings,
  emptySlot,
} from "./types.ts";

export type ItemDefinition = {
  id: ItemId;
  name: string;
  icon: string;
  maxStack: number;
  block?: BlockId;
  tool?: "pickaxe" | "sword";
  tier?: 1 | 2;
  maxDurability?: number;
  food?: number;
  heal?: number;
  armor?: number;
};

export const ITEM_DEFINITIONS: Record<ItemId, ItemDefinition> = {
  grass: { id: "grass", name: "草方块", icon: "▧", maxStack: 64, block: BlockId.Grass },
  dirt: { id: "dirt", name: "泥土", icon: "▦", maxStack: 64, block: BlockId.Dirt },
  stone: { id: "stone", name: "圆石", icon: "⬢", maxStack: 64, block: BlockId.Stone },
  sand: { id: "sand", name: "沙块", icon: "▨", maxStack: 64, block: BlockId.Sand },
  wood: { id: "wood", name: "原木", icon: "▥", maxStack: 64, block: BlockId.Wood },
  leaves: { id: "leaves", name: "树叶", icon: "✤", maxStack: 64, block: BlockId.Leaves },
  coal: { id: "coal", name: "煤矿", icon: "●", maxStack: 64, block: BlockId.CoalOre },
  iron_ore: { id: "iron_ore", name: "铁矿石", icon: "◈", maxStack: 64, block: BlockId.IronOre },
  plank: { id: "plank", name: "木板", icon: "▤", maxStack: 64, block: BlockId.Plank },
  torch: { id: "torch", name: "火把", icon: "†", maxStack: 64, block: BlockId.Torch },
  workbench: { id: "workbench", name: "工作台", icon: "▣", maxStack: 64, block: BlockId.Workbench },
  furnace: { id: "furnace", name: "熔炉", icon: "◫", maxStack: 64, block: BlockId.Furnace },
  chest: { id: "chest", name: "储物箱", icon: "▤", maxStack: 64, block: BlockId.Chest },
  campfire: { id: "campfire", name: "营火", icon: "♨", maxStack: 64, block: BlockId.Campfire },
  bed: { id: "bed", name: "旅行床", icon: "▰", maxStack: 16, block: BlockId.Bed },
  wheat_seeds: { id: "wheat_seeds", name: "小麦种子", icon: "⋮", maxStack: 64, block: BlockId.Crop },
  wheat: { id: "wheat", name: "小麦", icon: "≋", maxStack: 64 },
  bread: { id: "bread", name: "面包", icon: "◒", maxStack: 64, food: 5 },
  apple: { id: "apple", name: "苹果", icon: "●", maxStack: 64, food: 3 },
  raw_meat: { id: "raw_meat", name: "生肉", icon: "◖", maxStack: 64, food: 2 },
  cooked_meat: { id: "cooked_meat", name: "烤肉", icon: "◗", maxStack: 64, food: 6 },
  stone_pickaxe: { id: "stone_pickaxe", name: "石镐", icon: "⌁", maxStack: 1, tool: "pickaxe", tier: 1, maxDurability: 64 },
  stone_sword: { id: "stone_sword", name: "石剑", icon: "╱", maxStack: 1, tool: "sword", tier: 1, maxDurability: 48 },
  iron_ingot: { id: "iron_ingot", name: "铁锭", icon: "▰", maxStack: 64 },
  iron_pickaxe: { id: "iron_pickaxe", name: "铁镐", icon: "⌁", maxStack: 1, tool: "pickaxe", tier: 2, maxDurability: 128 },
  iron_sword: { id: "iron_sword", name: "铁剑", icon: "╱", maxStack: 1, tool: "sword", tier: 2, maxDurability: 96 },
  rune_fragment: { id: "rune_fragment", name: "岩心符文碎片", icon: "◆", maxStack: 3 },
  bandage: { id: "bandage", name: "草药绷带", icon: "✚", maxStack: 16, heal: 6 },
  travel_ration: { id: "travel_ration", name: "远行口粮", icon: "◉", maxStack: 16, food: 10, heal: 2 },
  iron_armor: { id: "iron_armor", name: "锻铁护甲", icon: "♜", maxStack: 1, armor: 7, maxDurability: 180 },
  core_key: { id: "core_key", name: "岩心钥匙", icon: "⚿", maxStack: 1 },
  ancient_core: { id: "ancient_core", name: "远古岩心", icon: "✦", maxStack: 1 },
  core_beacon: { id: "core_beacon", name: "岩心信标", icon: "✹", maxStack: 1, block: BlockId.Beacon },
};

export type Recipe = {
  id: string;
  name: string;
  icon: string;
  station: "hand" | "workbench" | "furnace" | "campfire";
  inputs: Partial<Record<ItemId, number>>;
  output: { id: ItemId; count: number };
  level?: number;
};

export const RECIPES: Recipe[] = [
  { id: "planks", name: "木板 ×4", icon: "▤", station: "hand", inputs: { wood: 1 }, output: { id: "plank", count: 4 } },
  { id: "torch", name: "火把 ×4", icon: "†", station: "hand", inputs: { coal: 1, plank: 1 }, output: { id: "torch", count: 4 } },
  { id: "workbench", name: "工作台", icon: "▣", station: "hand", inputs: { plank: 4 }, output: { id: "workbench", count: 1 } },
  { id: "bandage", name: "草药绷带 ×2", icon: "✚", station: "hand", inputs: { leaves: 2, wheat: 1 }, output: { id: "bandage", count: 2 } },
  { id: "stone_pickaxe", name: "石镐", icon: "⌁", station: "workbench", inputs: { stone: 3, plank: 2 }, output: { id: "stone_pickaxe", count: 1 } },
  { id: "stone_sword", name: "石剑", icon: "╱", station: "workbench", inputs: { stone: 2, plank: 1 }, output: { id: "stone_sword", count: 1 } },
  { id: "furnace", name: "熔炉", icon: "◫", station: "workbench", inputs: { stone: 8 }, output: { id: "furnace", count: 1 } },
  { id: "chest", name: "储物箱", icon: "▤", station: "workbench", inputs: { plank: 8 }, output: { id: "chest", count: 1 } },
  { id: "campfire", name: "营火", icon: "♨", station: "workbench", inputs: { stone: 3, plank: 3, coal: 1 }, output: { id: "campfire", count: 1 } },
  { id: "bed", name: "旅行床", icon: "▰", station: "workbench", inputs: { plank: 3, leaves: 3 }, output: { id: "bed", count: 1 } },
  { id: "iron_ingot", name: "熔炼铁锭", icon: "▰", station: "furnace", inputs: { iron_ore: 1, coal: 1 }, output: { id: "iron_ingot", count: 1 } },
  { id: "iron_pickaxe", name: "铁镐", icon: "⌁", station: "workbench", inputs: { iron_ingot: 3, plank: 2 }, output: { id: "iron_pickaxe", count: 1 }, level: 2 },
  { id: "iron_sword", name: "铁剑", icon: "╱", station: "workbench", inputs: { iron_ingot: 2, plank: 1 }, output: { id: "iron_sword", count: 1 }, level: 2 },
  { id: "iron_armor", name: "锻铁护甲", icon: "♜", station: "workbench", inputs: { iron_ingot: 8, leaves: 2 }, output: { id: "iron_armor", count: 1 }, level: 2 },
  { id: "cooked_meat", name: "烤肉", icon: "◗", station: "campfire", inputs: { raw_meat: 1 }, output: { id: "cooked_meat", count: 1 } },
  { id: "bread", name: "面包", icon: "◒", station: "workbench", inputs: { wheat: 3 }, output: { id: "bread", count: 1 } },
  { id: "travel_ration", name: "远行口粮", icon: "◉", station: "campfire", inputs: { bread: 1, cooked_meat: 1 }, output: { id: "travel_ration", count: 1 }, level: 2 },
  { id: "core_key", name: "岩心钥匙", icon: "⚿", station: "workbench", inputs: { rune_fragment: 3, iron_ingot: 4 }, output: { id: "core_key", count: 1 }, level: 2 },
  { id: "core_beacon", name: "岩心信标", icon: "✹", station: "workbench", inputs: { ancient_core: 1, iron_ingot: 8, stone: 16 }, output: { id: "core_beacon", count: 1 }, level: 3 },
];

export const BLOCK_TO_ITEM: Partial<Record<BlockId, ItemId>> = {
  [BlockId.Grass]: "grass", [BlockId.Dirt]: "dirt", [BlockId.Stone]: "stone",
  [BlockId.Sand]: "sand", [BlockId.Wood]: "wood", [BlockId.Leaves]: "leaves",
  [BlockId.CoalOre]: "coal", [BlockId.IronOre]: "iron_ore", [BlockId.Plank]: "plank",
  [BlockId.Torch]: "torch", [BlockId.Workbench]: "workbench", [BlockId.Furnace]: "furnace",
  [BlockId.Chest]: "chest", [BlockId.Campfire]: "campfire", [BlockId.Bed]: "bed",
  [BlockId.Crop]: "wheat_seeds", [BlockId.Beacon]: "core_beacon",
};

export const BLOCK_HARDNESS: Partial<Record<BlockId, number>> = {
  [BlockId.Grass]: 0.45, [BlockId.Dirt]: 0.4, [BlockId.Stone]: 2.2, [BlockId.Sand]: 0.35,
  [BlockId.Wood]: 1.3, [BlockId.Leaves]: 0.2, [BlockId.CoalOre]: 2.5,
  [BlockId.IronOre]: 3, [BlockId.Plank]: 0.8, [BlockId.Workbench]: 0.9,
  [BlockId.Furnace]: 2.3, [BlockId.Chest]: 0.8, [BlockId.Campfire]: 0.35,
  [BlockId.Bed]: 0.25, [BlockId.Crop]: 0.12, [BlockId.Beacon]: 3.5,
};

export function createInventory(): InventorySlot[] {
  const slots = Array.from({ length: 36 }, emptySlot);
  slots[0] = { id: "apple", count: 3 };
  slots[1] = { id: "wheat_seeds", count: 2 };
  return slots;
}

export function cloneInventory(inventory: InventorySlot[]) {
  return inventory.map((slot) => ({ ...slot }));
}

export function countItem(inventory: InventorySlot[], id: ItemId) {
  return inventory.reduce((total, slot) => total + (slot.id === id ? slot.count : 0), 0);
}

export function addItem(inventory: InventorySlot[], id: ItemId, count = 1, durability?: number) {
  const next = cloneInventory(inventory);
  const definition = ITEM_DEFINITIONS[id];
  let remaining = Math.max(0, Math.floor(count));
  if (definition.maxStack > 1) {
    for (const slot of next) {
      if (slot.id !== id || slot.count >= definition.maxStack) continue;
      const amount = Math.min(remaining, definition.maxStack - slot.count);
      slot.count += amount;
      remaining -= amount;
      if (!remaining) return { inventory: next, remaining: 0 };
    }
  }
  for (let index = 0; index < next.length && remaining > 0; index++) {
    if (next[index].id !== null) continue;
    const amount = Math.min(remaining, definition.maxStack);
    next[index] = { id, count: amount };
    if (definition.maxDurability) next[index].durability = durability ?? definition.maxDurability;
    remaining -= amount;
  }
  return { inventory: next, remaining };
}

export function removeItem(inventory: InventorySlot[], id: ItemId, count = 1) {
  if (countItem(inventory, id) < count) return { ok: false, inventory };
  const next = cloneInventory(inventory);
  let remaining = count;
  for (let index = next.length - 1; index >= 0 && remaining > 0; index--) {
    const slot = next[index];
    if (slot.id !== id) continue;
    const amount = Math.min(slot.count, remaining);
    slot.count -= amount;
    remaining -= amount;
    if (slot.count <= 0) next[index] = emptySlot();
  }
  return { ok: true, inventory: next };
}

export function consumeSelected(inventory: InventorySlot[], index: number, count = 1) {
  const next = cloneInventory(inventory);
  const slot = next[index];
  if (!slot?.id || slot.count < count) return { ok: false, inventory };
  slot.count -= count;
  if (slot.count <= 0) next[index] = emptySlot();
  return { ok: true, inventory: next };
}

export function damageSelectedTool(inventory: InventorySlot[], index: number, amount = 1) {
  const next = cloneInventory(inventory);
  const slot = next[index];
  if (!slot?.id || !ITEM_DEFINITIONS[slot.id].maxDurability) return { inventory: next, broken: false };
  slot.durability = Math.max(0, (slot.durability ?? ITEM_DEFINITIONS[slot.id].maxDurability!) - amount);
  if (slot.durability <= 0) {
    next[index] = emptySlot();
    return { inventory: next, broken: true };
  }
  return { inventory: next, broken: false };
}

export function canCraft(recipe: Recipe, inventory: InventorySlot[], station: Recipe["station"], level: number) {
  if (recipe.station !== "hand" && recipe.station !== station) return false;
  if ((recipe.level ?? 1) > level) return false;
  return Object.entries(recipe.inputs).every(([id, amount]) => countItem(inventory, id as ItemId) >= (amount ?? 0));
}

export function craft(recipeId: string, inventory: InventorySlot[], station: Recipe["station"], level: number) {
  const recipe = RECIPES.find((candidate) => candidate.id === recipeId);
  if (!recipe || !canCraft(recipe, inventory, station, level)) return { ok: false, inventory, recipe };
  let next = inventory;
  for (const [id, amount] of Object.entries(recipe.inputs)) next = removeItem(next, id as ItemId, amount ?? 0).inventory;
  const added = addItem(next, recipe.output.id, recipe.output.count);
  if (added.remaining > 0) return { ok: false, inventory, recipe };
  return { ok: true, inventory: added.inventory, recipe };
}

export function itemForBlock(block: BlockId) {
  return BLOCK_TO_ITEM[block] ?? null;
}

export function miningSeconds(block: BlockId, selected: InventorySlot | undefined) {
  const base = BLOCK_HARDNESS[block] ?? 0.5;
  const tool = selected?.id ? ITEM_DEFINITIONS[selected.id] : undefined;
  const hard = block === BlockId.Stone || block === BlockId.CoalOre || block === BlockId.IronOre || block === BlockId.Furnace || block === BlockId.Beacon;
  if (!hard) return base;
  if (tool?.tool !== "pickaxe") return base * 3.3;
  if (block === BlockId.IronOre && (tool.tier ?? 0) < 1) return Number.POSITIVE_INFINITY;
  return base / (tool.tier === 2 ? 3.2 : 2.1);
}

export function attackDamage(selected: InventorySlot | undefined) {
  const definition = selected?.id ? ITEM_DEFINITIONS[selected.id] : undefined;
  if (definition?.tool === "sword") return definition.tier === 2 ? 9 : 6;
  if (definition?.tool === "pickaxe") return definition.tier === 2 ? 4 : 3;
  return 2;
}

export function xpLevel(xp: number) {
  return Math.max(1, Math.floor(Math.sqrt(Math.max(0, xp) / 25)) + 1);
}

const QUEST_ORDER: QuestStep[] = [
  "gather_wood", "craft_workbench", "craft_pickaxe", "mine_iron", "smelt_iron",
  "find_ruins", "craft_key", "find_temple", "defeat_guardian", "craft_beacon", "complete",
];

export const QUEST_LABELS: Record<QuestStep, string> = {
  gather_wood: "采集第一块原木",
  craft_workbench: "制作并放置工作台",
  craft_pickaxe: "制作一把石镐",
  mine_iron: "深入地下开采铁矿",
  smelt_iron: "在熔炉中炼出铁锭",
  find_ruins: "探索三座远古遗迹",
  craft_key: "用三枚符文与四个铁锭制作岩心钥匙",
  find_temple: "前往岩心神殿并启动祭坛",
  defeat_guardian: "击败远古岩心守卫",
  craft_beacon: "制作并放置岩心信标",
  complete: "岩心已苏醒 · 自由探索",
  sandbox: "自由沙盒世界",
};

export type QuestEvent =
  | "wood_gathered" | "workbench_crafted" | "workbench_placed" | "pickaxe_crafted"
  | "iron_mined" | "iron_smelted" | "key_crafted" | "temple_found"
  | "boss_defeated" | "beacon_placed";

export function advanceQuest(quest: QuestState, event: QuestEvent) {
  if (quest.step === "sandbox" || quest.step === "complete") return quest;
  const expected: Partial<Record<QuestStep, QuestEvent | QuestEvent[]>> = {
    gather_wood: "wood_gathered",
    craft_workbench: ["workbench_crafted", "workbench_placed"],
    craft_pickaxe: "pickaxe_crafted",
    mine_iron: "iron_mined",
    smelt_iron: "iron_smelted",
    craft_key: "key_crafted",
    find_temple: "temple_found",
    defeat_guardian: "boss_defeated",
    craft_beacon: "beacon_placed",
  };
  const needed = expected[quest.step];
  if (!needed || !(Array.isArray(needed) ? needed.includes(event) : needed === event)) return quest;
  const index = QUEST_ORDER.indexOf(quest.step);
  const step = QUEST_ORDER[Math.min(QUEST_ORDER.length - 1, index + 1)];
  return { ...quest, step, completedAt: step === "complete" ? Date.now() : quest.completedAt };
}

export function recordRuin(quest: QuestState, siteId: string) {
  if (quest.ruinsFound.includes(siteId)) return quest;
  const ruinsFound = [...quest.ruinsFound, siteId];
  const fragments = Math.min(3, ruinsFound.length);
  const step = quest.step === "find_ruins" && fragments >= 3 ? "craft_key" : quest.step;
  return { ...quest, ruinsFound, fragments, step };
}

export function grantRuinReward(player: PlayerSnapshot, siteId: string) {
  if (player.quest.ruinsFound.includes(siteId)) return { ok: false as const, reason: "claimed" as const, player };
  const fragment = addItem(player.inventory, "rune_fragment", 1);
  if (fragment.remaining > 0) return { ok: false as const, reason: "inventory_full" as const, player };

  let inventory = fragment.inventory;
  inventory = addItem(inventory, "iron_ingot", 2).inventory;
  inventory = addItem(inventory, "apple", 2).inventory;
  const xp = player.xp + 14;
  return {
    ok: true as const,
    player: {
      ...player,
      inventory,
      quest: recordRuin(player.quest, siteId),
      xp,
      level: xpLevel(xp),
    },
  };
}

export function grantBossReward(player: PlayerSnapshot) {
  const core = addItem(player.inventory, "ancient_core", 1);
  if (core.remaining > 0) return { ok: false as const, reason: "inventory_full" as const, player };

  const xp = player.xp + 120;
  return {
    ok: true as const,
    player: {
      ...player,
      inventory: core.inventory,
      boss: { ...player.boss, active: false, defeated: true, health: 0, phase: 0 as const },
      quest: advanceQuest(player.quest, "boss_defeated"),
      xp,
      level: xpLevel(xp),
    },
  };
}

export function createBossState(difficulty: Difficulty): BossState {
  const maxHealth = difficulty === "hard" ? 150 : difficulty === "peaceful" ? 90 : 120;
  return { active: false, defeated: false, health: maxHealth, maxHealth, phase: 0 };
}

export function bossPhase(health: number, maxHealth: number): 0 | 1 | 2 | 3 {
  if (health <= 0 || maxHealth <= 0) return 0;
  const ratio = health / maxHealth;
  if (ratio <= 0.3) return 3;
  if (ratio <= 0.65) return 2;
  return 1;
}

export function createPlayer(settings: WorldSettings, spawn: Vec3 = { x: 0.5, y: settings.seaLevel + 12, z: 0.5 }): PlayerSnapshot {
  return {
    position: { ...spawn }, spawn: { ...spawn }, velocity: { x: 0, y: 0, z: 0 },
    health: 20, hunger: 20, stamina: 100, xp: 0, level: 1,
    inventory: createInventory(), selectedSlot: 0, elapsed: settings.dayLengthMinutes * 60 * 0.28,
    weather: "clear", quest: { step: settings.structures ? "gather_wood" : "sandbox", ruinsFound: [], fragments: 0 },
    boss: createBossState(settings.difficulty), mined: 0, placed: 0, kills: 0, discoveredChunks: [],
    containers: {}, cropTimes: {}, armorDurability: 0, achievements: [], tutorialStep: 0,
  };
}

export function applyDeathPenalty(player: PlayerSnapshot) {
  const protectedItems = new Set<ItemId>([
    "stone_pickaxe", "stone_sword", "iron_pickaxe", "iron_sword", "rune_fragment",
    "iron_armor", "core_key", "ancient_core", "core_beacon",
  ]);
  const inventory = player.inventory.map((slot) => {
    if (!slot.id || protectedItems.has(slot.id) || slot.count <= 1) return { ...slot };
    return { ...slot, count: Math.max(1, Math.ceil(slot.count * 0.75)) };
  });
  return {
    ...player,
    position: { ...player.spawn }, velocity: { x: 0, y: 0, z: 0 },
    health: 20, hunger: 12, stamina: 100, inventory,
    containers: Object.fromEntries(Object.entries(player.containers).map(([key, slots]) => [key, slots.map((slot) => ({ ...slot }))])),
    cropTimes: { ...player.cropTimes },
    boss: player.boss.defeated
      ? { ...player.boss }
      : { ...player.boss, health: player.boss.maxHealth, phase: player.boss.active ? 1 as const : 0 as const },
  };
}

export function difficultyDamageMultiplier(difficulty: Difficulty) {
  return difficulty === "hard" ? 1.35 : difficulty === "peaceful" ? 0.7 : 1;
}

export function difficultyHungerMultiplier(difficulty: Difficulty) {
  return difficulty === "hard" ? 1.3 : difficulty === "peaceful" ? 0.45 : 1;
}
