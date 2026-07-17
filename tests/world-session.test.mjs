import assert from "node:assert/strict";
import test from "node:test";
import {
  createWorldFormSettings,
  getPauseMenuMode,
  leaveAfterSuccessfulSave,
  WorldSaveQueue,
} from "../app/world-session.ts";
import { DEFAULT_WORLD_SETTINGS, BlockId } from "../app/voxel/types.ts";

function fakeEngine() {
  let capture = 0;
  const acknowledged = [];
  return {
    acknowledged,
    get captureCount() {
      return capture;
    },
    getManifest() {
      return { id: "world", settings: DEFAULT_WORLD_SETTINGS };
    },
    getSnapshot() {
      return { position: { x: 0, y: 0, z: 0 } };
    },
    getPatches() {
      capture += 1;
      return [{
        worldId: "world",
        key: "0,0",
        edits: [[capture, capture === 1 ? BlockId.Stone : BlockId.Dirt]],
        updatedAt: capture,
      }];
    },
    markSaved(patches) {
      acknowledged.push(patches);
    },
  };
}

test("world saves are serialized and acknowledge the exact persisted patch array", async () => {
  const queue = new WorldSaveQueue();
  const engine = fakeEngine();
  const persisted = [];
  let releaseFirst;
  const firstGate = new Promise((resolve) => { releaseFirst = resolve; });
  const persist = async (_manifest, _player, patches) => {
    persisted.push(patches);
    if (persisted.length === 1) await firstGate;
  };

  const first = queue.enqueue(engine, persist);
  const second = queue.enqueue(engine, persist);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(engine.captureCount, 1);
  assert.equal(persisted.length, 1);

  releaseFirst();
  assert.deepEqual(await first, { ok: true, skipped: false });
  assert.deepEqual(await second, { ok: true, skipped: false });
  assert.equal(engine.captureCount, 2);
  assert.equal(engine.acknowledged.length, 2);
  assert.equal(engine.acknowledged[0], persisted[0]);
  assert.equal(engine.acknowledged[1], persisted[1]);
});

test("a failed save is not acknowledged and prevents leaving the active session", async () => {
  const queue = new WorldSaveQueue();
  const engine = fakeEngine();
  const failure = new Error("quota full");
  const result = await queue.enqueue(engine, async () => { throw failure; });
  assert.equal(result.ok, false);
  assert.equal(result.error, failure);
  assert.deepEqual(engine.acknowledged, []);

  let left = false;
  const didLeave = await leaveAfterSuccessfulSave(
    async () => result.ok,
    () => { left = true; },
  );
  assert.equal(didLeave, false);
  assert.equal(left, false);

  const retry = await queue.enqueue(engine, async () => undefined);
  assert.deepEqual(retry, { ok: true, skipped: false });
  assert.equal(engine.acknowledged.length, 1);
});

test("an unavailable engine is a safe no-op so startup failures can return to the menu", async () => {
  const queue = new WorldSaveQueue();
  let persisted = false;
  const result = await queue.enqueue(null, async () => { persisted = true; });
  assert.deepEqual(result, { ok: true, skipped: true });
  assert.equal(persisted, false);

  let left = false;
  assert.equal(await leaveAfterSuccessfulSave(async () => result.ok, () => { left = true; }), true);
  assert.equal(left, true);
  assert.equal(getPauseMenuMode(false, "WebGL failed"), "startup_failed");
  assert.equal(getPauseMenuMode(false, ""), "startup_failed");
  assert.equal(getPauseMenuMode(true, ""), "paused");
});

test("opening the new-world form always creates fresh defaults, name and seed", () => {
  const first = createWorldFormSettings(2, () => 0.1);
  first.name = "edited name";
  first.difficulty = "hard";
  first.structures = false;

  const second = createWorldFormSettings(3, () => 0.9);
  assert.equal(second.name, "方界世界 4");
  assert.equal(second.seed, 1_800_000_000);
  assert.equal(second.difficulty, DEFAULT_WORLD_SETTINGS.difficulty);
  assert.equal(second.structures, DEFAULT_WORLD_SETTINGS.structures);
});
