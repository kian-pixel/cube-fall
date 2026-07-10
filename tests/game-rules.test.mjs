import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_INVENTORY,
  TOOL_MAX_DURABILITY,
  WORLD_SIZE,
  applyDeathPenalty,
  craftItem,
  createNewSave,
  decodeSave,
  generateWorld,
  mineTile,
  placeItem,
} from "../app/game-rules.ts";

const inventory = () => ({ ...DEFAULT_INVENTORY });

test("generates a complete deterministic world", () => {
  const first = generateWorld(7319);
  const second = generateWorld(7319);
  assert.equal(first.length, WORLD_SIZE);
  assert.equal(first[0].length, WORLD_SIZE);
  assert.deepEqual(first, second);
});

test("migrates a V2 save while preserving the world and inventory", () => {
  const world = generateWorld();
  world[10][11].height = 6;
  const oldSave = {
    world,
    player: { x: 10, y: 11, bob: 2 },
    inventory: { ...DEFAULT_INVENTORY, wood: 17 },
    stats: { mined: 8, placed: 3, distance: 24.5 },
    health: 7,
    hunger: 4,
    elapsed: 88,
  };
  const decoded = decodeSave(oldSave);
  assert.ok(decoded);
  assert.equal(decoded.migrated, true);
  assert.equal(decoded.save.version, 3);
  assert.equal(decoded.save.world[10][11].height, 6);
  assert.equal(decoded.save.inventory.wood, 17);
  assert.equal(decoded.save.inventory.torch, 0);
  assert.equal(decoded.save.inventory.stone_pickaxe, 0);
  assert.equal(decoded.save.player.bob, 0);
});

test("rejects malformed worlds instead of loading partial data", () => {
  assert.equal(decodeSave({ world: [[{ height: 1, terrain: "grass" }]] }), null);
  assert.equal(decodeSave({ world: "broken" }), null);
});

test("crafts a durable stone pickaxe and real torch items", () => {
  const pick = craftItem("pick", inventory(), { stonePickaxeDurability: 0 });
  assert.equal(pick.ok, true);
  assert.equal(pick.inventory.stone_pickaxe, 1);
  assert.equal(pick.tool.stonePickaxeDurability, TOOL_MAX_DURABILITY);
  assert.equal(pick.inventory.stone, DEFAULT_INVENTORY.stone - 3);
  assert.equal(pick.inventory.wood, DEFAULT_INVENTORY.wood - 2);

  const torchInventory = { ...inventory(), coal: 2 };
  const torch = craftItem("torch", torchInventory, { stonePickaxeDurability: 0 });
  assert.equal(torch.ok, true);
  assert.equal(torch.inventory.torch, 4);
  assert.equal(torch.inventory.coal, 1);
  assert.equal(torch.inventory.wood, DEFAULT_INVENTORY.wood - 1);
});

test("requires an equipped pickaxe for stone and consumes durability", () => {
  const stone = { height: 5, terrain: "stone" };
  const withoutPick = mineTile(stone, "grass", inventory(), { stonePickaxeDurability: 0 });
  assert.equal(withoutPick.ok, false);
  assert.match(withoutPick.message, /石镐/);

  const equipped = { ...inventory(), stone_pickaxe: 1 };
  const mined = mineTile(stone, "stone_pickaxe", equipped, { stonePickaxeDurability: 2 });
  assert.equal(mined.ok, true);
  assert.equal(mined.inventory.stone, DEFAULT_INVENTORY.stone + 1);
  assert.equal(mined.tool.stonePickaxeDurability, 1);

  const broken = mineTile(stone, "stone_pickaxe", equipped, { stonePickaxeDurability: 1 });
  assert.equal(broken.ok, true);
  assert.equal(broken.inventory.stone_pickaxe, 0);
  assert.equal(broken.tool.stonePickaxeDurability, 0);
});

test("places, saves and recovers a torch without replacing terrain", () => {
  const ground = { height: 3, terrain: "grass" };
  const stocked = { ...inventory(), torch: 2 };
  const placed = placeItem(ground, "torch", stocked);
  assert.equal(placed.ok, true);
  assert.equal(placed.tile.terrain, "grass");
  assert.equal(placed.tile.object, "torch");
  assert.equal(placed.inventory.torch, 1);

  const recovered = mineTile(placed.tile, "grass", placed.inventory, { stonePickaxeDurability: 0 });
  assert.equal(recovered.ok, true);
  assert.equal(recovered.tile.object, undefined);
  assert.equal(recovered.inventory.torch, 2);

  const world = generateWorld();
  world[8][8] = placed.tile;
  const decoded = decodeSave(createNewSave(world));
  assert.equal(decoded.save.world[8][8].object, "torch");
});

test("death removes 25 percent of blocks while preserving survival items", () => {
  const carried = {
    ...inventory(),
    grass: 12,
    dirt: 0,
    stone: 7,
    sand: 0,
    wood: 0,
    leaves: 0,
    coal: 0,
    plank: 0,
    torch: 5,
    apple: 2,
    stone_pickaxe: 1,
  };
  const penalty = applyDeathPenalty(carried);
  assert.equal(penalty.inventory.grass, 9);
  assert.equal(penalty.inventory.stone, 6);
  assert.equal(penalty.inventory.torch, 5);
  assert.equal(penalty.inventory.apple, 2);
  assert.equal(penalty.inventory.stone_pickaxe, 1);
  assert.equal(penalty.lost, 4);
});
