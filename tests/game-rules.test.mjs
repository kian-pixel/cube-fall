import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_INVENTORY,
  PICKAXE_MAX_DURABILITY,
  SWORD_MAX_DURABILITY,
  WORLD_SIZE,
  applyDeathPenalty,
  attackMob,
  craftItem,
  createDefaultMobs,
  createNewSave,
  decodeSave,
  generateWorld,
  getMobDrop,
  isNight,
  mineTile,
  nextWeather,
  placeItem,
} from "../app/game-rules.ts";

const inventory = () => ({ ...DEFAULT_INVENTORY });
const tools = () => ({ stonePickaxeDurability: 0, stoneSwordDurability: 0 });

test("generates a complete deterministic world", () => {
  const first = generateWorld(7319);
  assert.equal(first.length, WORLD_SIZE);
  assert.equal(first[0].length, WORLD_SIZE);
  assert.deepEqual(first, generateWorld(7319));
});

test("migrates V3 saves to V4 without losing the built world", () => {
  const world = generateWorld();
  world[10][11] = { ...world[10][11], height: 6, object: "torch" };
  const oldSave = {
    version: 3,
    world,
    player: { x: 10, y: 11, bob: 2 },
    spawn: { x: 20, y: 20 },
    inventory: { ...DEFAULT_INVENTORY, wood: 17, stone_pickaxe: 1 },
    tool: { stonePickaxeDurability: 33 },
    stats: { mined: 8, placed: 3, distance: 24.5 },
    health: 7,
    hunger: 4,
    elapsed: 88,
  };
  const decoded = decodeSave(oldSave);
  assert.ok(decoded);
  assert.equal(decoded.migrated, true);
  assert.equal(decoded.save.version, 4);
  assert.equal(decoded.save.world[10][11].object, "torch");
  assert.equal(decoded.save.inventory.wood, 17);
  assert.equal(decoded.save.inventory.stone_pickaxe, 1);
  assert.equal(decoded.save.tool.stonePickaxeDurability, 33);
  assert.equal(decoded.save.inventory.stone_sword, 0);
  assert.equal(decoded.save.mobs.length, 4);
  assert.equal(decoded.save.weather.kind, "clear");
});

test("rejects malformed worlds instead of loading partial data", () => {
  assert.equal(decodeSave({ world: [[{ height: 1, terrain: "grass" }]] }), null);
  assert.equal(decodeSave({ world: "broken" }), null);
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
