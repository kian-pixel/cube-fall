import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_INVENTORY,
  PICKAXE_MAX_DURABILITY,
  IRON_PICKAXE_MAX_DURABILITY,
  IRON_SWORD_MAX_DURABILITY,
  SWORD_MAX_DURABILITY,
  WORLD_SIZE,
  applyDeathPenalty,
  addExperience,
  addWorldFeatures,
  attackMob,
  craftItem,
  createDefaultMobs,
  createNewSave,
  decodeSave,
  generateWorld,
  getMobDrop,
  harvestCrop,
  isNight,
  mineTile,
  nextWeather,
  openRuinChest,
  placeItem,
  plantCrop,
  smeltIron,
} from "../app/game-rules.ts";

const inventory = () => ({ ...DEFAULT_INVENTORY });
const tools = () => ({ stonePickaxeDurability: 0, stoneSwordDurability: 0, ironPickaxeDurability: 0, ironSwordDurability: 0 });

test("generates a complete deterministic world", () => {
  const first = generateWorld(7319);
  assert.equal(first.length, WORLD_SIZE);
  assert.equal(first[0].length, WORLD_SIZE);
  assert.deepEqual(first, generateWorld(7319));
});

test("migrates V4 saves to V5 without losing the built world", () => {
  const world = generateWorld();
  world[10][11] = { ...world[10][11], height: 6, object: "torch" };
  const oldSave = {
    version: 4,
    world,
    player: { x: 10, y: 11, bob: 2 },
    spawn: { x: 20, y: 20 },
    inventory: { ...DEFAULT_INVENTORY, wood: 17, stone_pickaxe: 1 },
    tool: { stonePickaxeDurability: 33, stoneSwordDurability: 0 },
    stats: { mined: 8, placed: 3, distance: 24.5, kills: 1, cooked: 1 },
    health: 7,
    hunger: 4,
    elapsed: 88,
  };
  const decoded = decodeSave(oldSave);
  assert.ok(decoded);
  assert.equal(decoded.migrated, true);
  assert.equal(decoded.save.version, 5);
  assert.equal(decoded.save.world[10][11].object, "torch");
  assert.equal(decoded.save.inventory.wood, 17);
  assert.equal(decoded.save.inventory.stone_pickaxe, 1);
  assert.equal(decoded.save.tool.stonePickaxeDurability, 33);
  assert.equal(decoded.save.inventory.stone_sword, 0);
  assert.equal(decoded.save.mobs.length, 4);
  assert.equal(decoded.save.weather.kind, "clear");
  assert.equal(decoded.save.progression.level, 1);
  assert.ok(decoded.save.world.flat().some((tile) => tile.ruinChest));
});

test("rejects malformed worlds instead of loading partial data", () => {
  assert.equal(decodeSave({ world: [[{ height: 1, terrain: "grass" }]] }), null);
  assert.equal(decodeSave({ world: "broken" }), null);
});

test("preserves timestamp entity ids and repairs duplicate mob and drop ids", () => {
  const save = createNewSave(generateWorld());
  const timestampA = 1_725_000_000_001;
  const timestampB = 1_725_000_000_002;
  const baseMob = createDefaultMobs()[0];
  save.mobs = [
    { ...baseMob, id: timestampA },
    { ...baseMob, id: timestampB, x: baseMob.x + 1 },
    { ...baseMob, id: timestampA, x: baseMob.x + 2 },
  ];
  save.drops = [
    { id: timestampA, x: 12, y: 12, item: "slime_gel", amount: 1, bob: 0 },
    { id: timestampB, x: 13, y: 13, item: "raw_meat", amount: 1, bob: 0 },
    { id: timestampA, x: 14, y: 14, item: "coal", amount: 1, bob: 0 },
  ];

  const decoded = decodeSave(JSON.parse(JSON.stringify(save)));
  assert.ok(decoded);
  const mobIds = decoded.save.mobs.map((mob) => mob.id);
  const dropIds = decoded.save.drops.map((drop) => drop.id);
  assert.deepEqual(mobIds.slice(0, 2), [timestampA, timestampB]);
  assert.deepEqual(dropIds.slice(0, 2), [timestampA, timestampB]);
  assert.equal(new Set(mobIds).size, mobIds.length);
  assert.equal(new Set(dropIds).size, dropIds.length);

  const mobsAfterKill = decoded.save.mobs.filter((mob) => mob.id !== timestampA);
  const dropsAfterPickup = decoded.save.drops.filter((drop) => drop.id !== timestampA);
  assert.equal(mobsAfterKill.length, decoded.save.mobs.length - 1);
  assert.equal(dropsAfterPickup.length, decoded.save.drops.length - 1);
  assert.ok(mobsAfterKill.some((mob) => mob.id === timestampB));
  assert.ok(dropsAfterPickup.some((drop) => drop.id === timestampB));
});

test("crafts tools, campfires and beds with real inventory costs", () => {
  const pick = craftItem("pick", inventory(), tools());
  assert.equal(pick.ok, true);
  assert.equal(pick.tool.stonePickaxeDurability, PICKAXE_MAX_DURABILITY);

  const sword = craftItem("sword", inventory(), tools());
  assert.equal(sword.ok, true);
  assert.equal(sword.inventory.stone_sword, 1);
  assert.equal(sword.tool.stoneSwordDurability, SWORD_MAX_DURABILITY);

  const stocked = { ...inventory(), coal: 2, plank: 4 };
  const campfire = craftItem("campfire", stocked, tools());
  assert.equal(campfire.ok, true);
  assert.equal(campfire.inventory.campfire, 1);
  const bed = craftItem("bed", stocked, tools());
  assert.equal(bed.ok, true);
  assert.equal(bed.inventory.bed, 1);
});

test("smelts iron and crafts durable iron equipment", () => {
  const ore = { ...inventory(), iron_ore: 2, coal: 2 };
  const smelted = smeltIron(ore);
  assert.equal(smelted.ok, true);
  assert.equal(smelted.inventory.iron_ingot, 1);

  const stocked = { ...inventory(), iron_ingot: 5 };
  const pick = craftItem("iron_pick", stocked, tools());
  assert.equal(pick.ok, true);
  assert.equal(pick.tool.ironPickaxeDurability, IRON_PICKAXE_MAX_DURABILITY);
  const sword = craftItem("iron_sword", stocked, tools());
  assert.equal(sword.ok, true);
  assert.equal(sword.tool.ironSwordDurability, IRON_SWORD_MAX_DURABILITY);
});

test("requires a pickaxe for stone and consumes durability", () => {
  const stone = { height: 5, terrain: "stone" };
  const withoutPick = mineTile(stone, "grass", inventory(), tools());
  assert.equal(withoutPick.ok, false);
  const equipped = { ...inventory(), stone_pickaxe: 1 };
  const mined = mineTile(stone, "stone_pickaxe", equipped, { ...tools(), stonePickaxeDurability: 2 });
  assert.equal(mined.ok, true);
  assert.equal(mined.tool.stonePickaxeDurability, 1);
});

test("places and recovers all functional world objects", () => {
  const ground = { height: 3, terrain: "grass" };
  for (const item of ["torch", "campfire", "bed"]) {
    const stocked = { ...inventory(), [item]: 2 };
    const placed = placeItem(ground, item, stocked);
    assert.equal(placed.ok, true);
    assert.equal(placed.tile.object, item);
    assert.equal(placed.tile.terrain, "grass");
    const recovered = mineTile(placed.tile, "grass", placed.inventory, tools());
    assert.equal(recovered.ok, true);
    assert.equal(recovered.tile.object, undefined);
    assert.equal(recovered.inventory[item], 2);
  }

  const save = createNewSave(generateWorld());
  save.world[8][8].object = "campfire";
  assert.equal(decodeSave(save).save.world[8][8].object, "campfire");
});

test("placing an ordinary block clears ore metadata across save reloads", () => {
  const ore = { height: 5, terrain: "stone", ore: true, oreType: "iron" };
  const placed = placeItem(ore, "dirt", { ...inventory(), dirt: 1 });
  assert.equal(placed.ok, true);
  assert.equal(placed.tile.ore, false);
  assert.equal(placed.tile.oreType, undefined);

  const save = createNewSave(generateWorld());
  save.world[8][8] = placed.tile;
  const decoded = decodeSave(JSON.parse(JSON.stringify(save)));
  assert.ok(decoded);
  assert.equal(decoded.save.world[8][8].ore, undefined);
  assert.equal(decoded.save.world[8][8].oreType, undefined);
  assert.equal(decoded.save.world[8][8].terrain, "dirt");
});

test("stone swords deal extra damage, lose durability and kill mobs", () => {
  const mob = createDefaultMobs()[0];
  const equipped = { ...inventory(), stone_sword: 1 };
  const first = attackMob(mob, "stone_sword", equipped, { ...tools(), stoneSwordDurability: 2 });
  assert.equal(first.damage, 2);
  assert.equal(first.mob.health, 2);
  assert.equal(first.tool.stoneSwordDurability, 1);
  const killed = attackMob(first.mob, "stone_sword", first.inventory, first.tool);
  assert.equal(killed.killed, true);
  assert.equal(killed.inventory.stone_sword, 0);
  assert.equal(getMobDrop("slime", 0.9).item, "slime_gel");
  assert.equal(getMobDrop("boar", 0.2).item, "raw_meat");
});

test("iron swords deal three damage and iron picks mine iron ore", () => {
  const mob = createDefaultMobs()[0];
  const equipped = { ...inventory(), iron_sword: 1, iron_pickaxe: 1 };
  const attack = attackMob(mob, "iron_sword", equipped, { ...tools(), ironSwordDurability: 2, ironPickaxeDurability: 2 });
  assert.equal(attack.damage, 3);
  const mined = mineTile({ height: 5, terrain: "stone", ore: true, oreType: "iron" }, "iron_pickaxe", equipped, { ...tools(), ironPickaxeDurability: 2 });
  assert.equal(mined.ok, true);
  assert.equal(mined.mined, "iron_ore");
  assert.equal(mined.tool.ironPickaxeDurability, 1);
});

test("plants, grows and harvests wheat for a renewable food loop", () => {
  const soil = { height: 3, terrain: "grass" };
  const planted = plantCrop(soil, { ...inventory(), wheat_seeds: 1 }, 10);
  assert.equal(planted.ok, true);
  assert.equal(harvestCrop(planted.tile, planted.inventory, 60).ok, false);
  const harvested = harvestCrop(planted.tile, planted.inventory, 82);
  assert.equal(harvested.ok, true);
  assert.equal(harvested.inventory.wheat, 2);
  assert.equal(harvested.inventory.wheat_seeds, 2);
});

test("adds discoverable one-time ruin chests and experience levels", () => {
  const world = addWorldFeatures(generateWorld());
  const chest = world.flat().find((tile) => tile.ruinChest);
  assert.ok(chest);
  const opened = openRuinChest(chest, inventory(), 0.8);
  assert.equal(opened.ok, true);
  assert.equal(openRuinChest(opened.tile, opened.inventory, 0.8).ok, false);
  assert.equal(addExperience({ xp: 0, level: 1 }, 72).level, 3);
});

test("weather changes deterministically and storms count as dangerous time", () => {
  const clear = { kind: "clear", nextChangeAt: 10, lightning: 0 };
  assert.equal(nextWeather(clear, 5, 0.9), clear);
  assert.equal(nextWeather(clear, 10, 0.6).kind, "rain");
  assert.equal(nextWeather(clear, 10, 0.95).kind, "storm");
  assert.equal(isNight(0), false);
  assert.equal(isNight(120), true);
});

test("death removes only ordinary blocks", () => {
  const carried = { ...inventory(), grass: 12, dirt: 0, stone: 7, sand: 0, wood: 0, leaves: 0, coal: 0, plank: 0, campfire: 2, stone_sword: 1 };
  const penalty = applyDeathPenalty(carried);
  assert.equal(penalty.inventory.grass, 9);
  assert.equal(penalty.inventory.stone, 6);
  assert.equal(penalty.inventory.campfire, 2);
  assert.equal(penalty.inventory.stone_sword, 1);
  assert.equal(penalty.lost, 4);
});
