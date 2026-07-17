import assert from "node:assert/strict";
import test from "node:test";
import {
  ITEM_DEFINITIONS,
  addItem,
  advanceQuest,
  applyDeathPenalty,
  bossPhase,
  canCraft,
  countItem,
  craft,
  createInventory,
  createPlayer,
  damageSelectedTool,
  grantBossReward,
  grantRuinReward,
  recordRuin,
} from "../app/voxel/game-rules.ts";
import { findBossRestorePoint } from "../app/voxel/boss-restoration.ts";
import { PatchSaveTracker } from "../app/voxel/patch-save-tracker.ts";
import {
  generateChunk,
  getStructureSites,
  terrainHeightAt,
  isCollidable,
} from "../app/voxel/generation.ts";
import { meshChunk } from "../app/voxel/mesher.ts";
import { playerAabbCollides, voxelRaycast } from "../app/voxel/physics.ts";
import { normalizeWorldSettings } from "../app/voxel/storage.ts";
import {
  BlockId,
  CHUNK_SIZE,
  DEFAULT_WORLD_SETTINGS,
  DEFAULT_DEVICE_SETTINGS,
  SAVE_SCHEMA_VERSION,
  WORLD_HEIGHT,
  blockIndex,
} from "../app/voxel/types.ts";

test("generates deterministic 16×16×64 voxel chunks", () => {
  const first = generateChunk(2, -3, DEFAULT_WORLD_SETTINGS);
  const second = generateChunk(2, -3, DEFAULT_WORLD_SETTINGS);
  assert.equal(first.length, CHUNK_SIZE * CHUNK_SIZE * WORLD_HEIGHT);
  assert.deepEqual(first, second);
  assert.ok(first.some((block) => block === BlockId.Stone));
  assert.ok(first.some((block) => block === BlockId.Air));
});

test("terrain remains deterministic across chunk boundaries", () => {
  const leftX = CHUNK_SIZE - 1;
  const rightX = CHUNK_SIZE;
  const left = terrainHeightAt(leftX, 7, DEFAULT_WORLD_SETTINGS);
  const right = terrainHeightAt(rightX, 7, DEFAULT_WORLD_SETTINGS);
  assert.ok(Math.abs(left - right) <= 4);
  assert.equal(left, terrainHeightAt(leftX, 7, DEFAULT_WORLD_SETTINGS));
});

test("advanced settings are clamped and structure sites are stable", () => {
  const settings = normalizeWorldSettings({
    ...DEFAULT_WORLD_SETTINGS,
    name: "  我的超长方界世界名字需要被安全截断到合理长度  ",
    seaLevel: 99,
    caveDensity: -2,
    mountainStrength: 5,
  });
  assert.equal(settings.name.length <= 24, true);
  assert.equal(settings.seaLevel, 24);
  assert.equal(settings.caveDensity, 0);
  assert.equal(settings.mountainStrength, 1.5);
  const sites = getStructureSites(settings);
  assert.equal(sites.length, 4);
  assert.equal(sites.filter((site) => site.kind === "ruin").length, 3);
  assert.deepEqual(sites.filter((site) => site.kind === "ruin").map((site) => site.variant), ["watchtower", "grove", "quarry"]);
  assert.deepEqual(sites, getStructureSites(settings));
  assert.deepEqual(getStructureSites({ ...settings, structures: false }), []);
});

test("cave and resource settings materially change deterministic generation", () => {
  const calm = { ...DEFAULT_WORLD_SETTINGS, structures: false, caveDensity: 0, resourceAbundance: 0.5 };
  const rich = { ...calm, caveDensity: 2, resourceAbundance: 2 };
  const calmChunk = generateChunk(3, -2, calm);
  const caveChunk = generateChunk(3, -2, rich);
  const undergroundAir = (blocks) => blocks.reduce((count, block, index) => {
    const y = Math.floor(index / (CHUNK_SIZE * CHUNK_SIZE));
    return count + (y > 1 && y < calm.seaLevel && block === BlockId.Air ? 1 : 0);
  }, 0);
  const ores = (blocks) => blocks.reduce((count, block) => count + (block === BlockId.CoalOre || block === BlockId.IronOre ? 1 : 0), 0);
  assert.ok(undergroundAir(caveChunk) > undergroundAir(calmChunk));
  assert.ok(ores(caveChunk) >= ores(calmChunk));
});

test("chunk patches override generated blocks without mutating the base world", () => {
  const base = generateChunk(1, 1, { ...DEFAULT_WORLD_SETTINGS, structures: false });
  const index = blockIndex(4, 8, 6);
  const replacement = base[index] === BlockId.Air ? BlockId.Stone : BlockId.Air;
  const patched = generateChunk(1, 1, { ...DEFAULT_WORLD_SETTINGS, structures: false }, {
    worldId: "test-world", key: "1,1", edits: [[index, replacement]], updatedAt: 1,
  });
  assert.equal(patched[index], replacement);
  assert.notEqual(patched[index], base[index]);
});

test("mesher emits only exposed faces and keeps water separate", () => {
  const blocks = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE * WORLD_HEIGHT);
  blocks[blockIndex(2, 2, 2)] = BlockId.Stone;
  let mesh = meshChunk(blocks);
  assert.equal(mesh.opaque.indices.length, 36);
  blocks[blockIndex(3, 2, 2)] = BlockId.Stone;
  mesh = meshChunk(blocks);
  assert.equal(mesh.opaque.indices.length, 60);
  blocks[blockIndex(4, 2, 2)] = BlockId.Water;
  mesh = meshChunk(blocks);
  assert.ok(mesh.water.indices.length > 0);
});

test("inventory stacks ordinary items and isolates durable tools", () => {
  let inventory = createInventory();
  inventory = addItem(inventory, "stone", 70).inventory;
  assert.equal(countItem(inventory, "stone"), 70);
  assert.equal(inventory.filter((slot) => slot.id === "stone").length, 2);
  inventory = addItem(inventory, "iron_pickaxe", 1).inventory;
  const pick = inventory.find((slot) => slot.id === "iron_pickaxe");
  assert.equal(pick?.durability, ITEM_DEFINITIONS.iron_pickaxe.maxDurability);
  const toolIndex = inventory.findIndex((slot) => slot.id === "iron_pickaxe");
  const damaged = damageSelectedTool(inventory, toolIndex, 3);
  assert.equal(damaged.inventory[toolIndex].durability, ITEM_DEFINITIONS.iron_pickaxe.maxDurability - 3);
});

test("AABB collision and five-block voxel raycasts agree with solid blocks", () => {
  const sample = (x, y, z) => x === 3 && y === 1 && z === 0 ? BlockId.Stone : BlockId.Air;
  assert.equal(playerAabbCollides({ x: 2.5, y: 1, z: 0.5 }, 0.32, 1.75, sample, isCollidable), false);
  assert.equal(playerAabbCollides({ x: 2.8, y: 1, z: 0.5 }, 0.32, 1.75, sample, isCollidable), true);
  const hit = voxelRaycast({ x: 0.5, y: 1.5, z: 0.5 }, { x: 1, y: 0, z: 0 }, 5, sample);
  assert.deepEqual(hit?.breakPosition, { x: 3, y: 1, z: 0 });
  assert.deepEqual(hit?.placePosition, { x: 2, y: 1, z: 0 });
  assert.equal(voxelRaycast({ x: 0.5, y: 1.5, z: 0.5 }, { x: -1, y: 0, z: 0 }, 5, sample), null);
});

test("crafting respects station, materials and level", () => {
  let inventory = createInventory();
  inventory = addItem(inventory, "wood", 2).inventory;
  const planks = craft("planks", inventory, "hand", 1);
  assert.equal(planks.ok, true);
  assert.equal(countItem(planks.inventory, "plank"), 4);
  assert.equal(canCraft({ id: "test", name: "test", icon: "", station: "workbench", inputs: {}, output: { id: "stone", count: 1 } }, planks.inventory, "hand", 1), false);
});

test("early-access recipes add healing, rations and a durable armor branch", () => {
  let inventory = createInventory().map(() => ({ id: null, count: 0 }));
  inventory = addItem(inventory, "leaves", 4).inventory;
  inventory = addItem(inventory, "wheat", 2).inventory;
  inventory = addItem(inventory, "iron_ingot", 8).inventory;
  const bandages = craft("bandage", inventory, "hand", 2);
  assert.equal(bandages.ok, true);
  assert.equal(countItem(bandages.inventory, "bandage"), 2);
  const armor = craft("iron_armor", bandages.inventory, "workbench", 2);
  assert.equal(armor.ok, true);
  assert.equal(armor.inventory.find((slot) => slot.id === "iron_armor")?.durability, 180);
  assert.equal(ITEM_DEFINITIONS.travel_ration.food, 10);
});

test("save schema migrates forward without changing the database name", () => {
  const player = createPlayer(DEFAULT_WORLD_SETTINGS);
  assert.equal(SAVE_SCHEMA_VERSION, 2);
  assert.equal(player.armorDurability, 0);
  assert.deepEqual(player.achievements, []);
  assert.equal(DEFAULT_DEVICE_SETTINGS.bindings.dodge, "ControlLeft");
});

test("quest progresses through ruins and into the guardian finale", () => {
  let quest = { step: "gather_wood", ruinsFound: [], fragments: 0 };
  quest = advanceQuest(quest, "wood_gathered");
  assert.equal(quest.step, "craft_workbench");
  quest = { ...quest, step: "find_ruins" };
  quest = recordRuin(recordRuin(recordRuin(quest, "ruin-1"), "ruin-2"), "ruin-3");
  assert.equal(quest.fragments, 3);
  assert.equal(quest.step, "craft_key");
  quest = advanceQuest(quest, "key_crafted");
  assert.equal(quest.step, "find_temple");
});

test("boss phases and death penalty preserve quest equipment", () => {
  assert.equal(bossPhase(120, 120), 1);
  assert.equal(bossPhase(70, 120), 2);
  assert.equal(bossPhase(30, 120), 3);
  assert.equal(bossPhase(0, 120), 0);
  const player = createPlayer(DEFAULT_WORLD_SETTINGS);
  player.inventory = addItem(addItem(player.inventory, "stone", 20).inventory, "core_key", 1).inventory;
  player.health = 0;
  const respawned = applyDeathPenalty(player);
  assert.equal(respawned.health, 20);
  assert.equal(countItem(respawned.inventory, "stone"), 15);
  assert.equal(countItem(respawned.inventory, "core_key"), 1);
});

test("an active guardian encounter survives death and can restore from an already-loaded altar", () => {
  const player = createPlayer(DEFAULT_WORLD_SETTINGS);
  player.boss = { active: true, defeated: false, health: 27, maxHealth: 120, phase: 3, altarSite: "core-temple" };
  const respawned = applyDeathPenalty(player);
  assert.deepEqual(respawned.boss, {
    active: true,
    defeated: false,
    health: 120,
    maxHealth: 120,
    phase: 1,
    altarSite: "core-temple",
  });

  const sites = [{ id: "core-temple", kind: "temple", x: 32, z: -16, radius: 12 }];
  let altarChunkLoaded = false;
  const readLoadedBlock = (x, y, z) => altarChunkLoaded && x === 32 && y === 19 && z === -16
    ? BlockId.Altar
    : undefined;
  assert.equal(findBossRestorePoint(respawned.boss, sites, false, readLoadedBlock), null);
  altarChunkLoaded = true;
  assert.deepEqual(findBossRestorePoint(respawned.boss, sites, false, readLoadedBlock), { x: 32, y: 19, z: -16 });
  assert.equal(findBossRestorePoint(respawned.boss, sites, true, readLoadedBlock), null);
});

test("one-time quest rewards do not commit while their required item cannot fit", () => {
  const ruinPlayer = createPlayer(DEFAULT_WORLD_SETTINGS);
  ruinPlayer.quest = { step: "find_ruins", ruinsFound: [], fragments: 0 };
  ruinPlayer.inventory = Array.from({ length: 36 }, () => ({ id: "stone", count: 64 }));
  const blockedRuin = grantRuinReward(ruinPlayer, "ruin-1");
  assert.equal(blockedRuin.ok, false);
  assert.deepEqual(blockedRuin.player.quest.ruinsFound, []);
  assert.equal(countItem(blockedRuin.player.inventory, "rune_fragment"), 0);

  ruinPlayer.inventory[0] = { id: "rune_fragment", count: 2 };
  const claimedRuin = grantRuinReward(ruinPlayer, "ruin-1");
  assert.equal(claimedRuin.ok, true);
  assert.equal(countItem(claimedRuin.player.inventory, "rune_fragment"), 3);
  assert.deepEqual(claimedRuin.player.quest.ruinsFound, ["ruin-1"]);

  const bossPlayer = createPlayer(DEFAULT_WORLD_SETTINGS);
  bossPlayer.quest = { step: "defeat_guardian", ruinsFound: ["ruin-1", "ruin-2", "ruin-3"], fragments: 3 };
  bossPlayer.boss = { active: true, defeated: false, health: 1, maxHealth: 120, phase: 3, altarSite: "core-temple" };
  bossPlayer.inventory = Array.from({ length: 36 }, () => ({ id: "stone", count: 64 }));
  const blockedBoss = grantBossReward(bossPlayer);
  assert.equal(blockedBoss.ok, false);
  assert.equal(blockedBoss.player.boss.defeated, false);
  assert.equal(blockedBoss.player.quest.step, "defeat_guardian");
  assert.equal(countItem(blockedBoss.player.inventory, "ancient_core"), 0);

  bossPlayer.inventory[35] = { id: null, count: 0 };
  const defeatedBoss = grantBossReward(bossPlayer);
  assert.equal(defeatedBoss.ok, true);
  assert.equal(defeatedBoss.player.boss.defeated, true);
  assert.equal(defeatedBoss.player.quest.step, "craft_beacon");
  assert.equal(countItem(defeatedBoss.player.inventory, "ancient_core"), 1);
});

test("saving an older patch revision never clears edits made while persistence is pending", () => {
  const tracker = new PatchSaveTracker();
  tracker.markDirty("0,0");
  tracker.markDirty("1,0");
  const firstSave = tracker.capture([
    { worldId: "world", key: "0,0", edits: [[1, BlockId.Stone]], updatedAt: 1 },
  ]);

  tracker.markDirty("0,0");
  tracker.acknowledge(firstSave);
  assert.deepEqual(new Set(tracker.dirtyKeys()), new Set(["0,0", "1,0"]));

  const secondSave = tracker.capture([
    { worldId: "world", key: "0,0", edits: [[1, BlockId.Dirt]], updatedAt: 2 },
    { worldId: "world", key: "1,0", edits: [[2, BlockId.Grass]], updatedAt: 2 },
  ]);
  tracker.acknowledge(secondSave);
  assert.deepEqual(tracker.dirtyKeys(), []);
});
