import assert from "node:assert/strict";
import test from "node:test";
import {
  DEVICE_SETTINGS_KEY,
  loadDeviceSettings,
  normalizeDeviceSettings,
  persistDeviceSettings,
  readStorage,
  REDUCED_EFFECTS_KEY,
  writeStorage,
} from "../app/device-settings.ts";
import { DEFAULT_DEVICE_SETTINGS } from "../app/voxel/types.ts";

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  const writes = [];
  return {
    values,
    writes,
    storage: {
      getItem(key) {
        return values.get(key) ?? null;
      },
      setItem(key, value) {
        writes.push([key, value]);
        values.set(key, value);
      },
    },
  };
}

test("normalizes persisted device settings and preserves default bindings", () => {
  const normalized = normalizeDeviceSettings({
    fov: 150,
    mouseSensitivity: 0.1,
    masterVolume: 0.45,
    subtitles: false,
    bindings: { jump: "KeyJ" },
  });

  assert.equal(normalized.fov, 100);
  assert.equal(normalized.mouseSensitivity, 0.3);
  assert.equal(normalized.masterVolume, 0.45);
  assert.equal(normalized.subtitles, false);
  assert.equal(normalized.bindings.jump, "KeyJ");
  assert.equal(normalized.bindings.forward, DEFAULT_DEVICE_SETTINGS.bindings.forward);
});

test("loads saved settings without writing defaults during initialization", () => {
  const saved = { ...DEFAULT_DEVICE_SETTINGS, fov: 91, highContrast: true };
  const memory = memoryStorage({ [DEVICE_SETTINGS_KEY]: JSON.stringify(saved) });

  const loaded = loadDeviceSettings(memory.storage);
  const persistedBeforeInitialization = persistDeviceSettings(memory.storage, DEFAULT_DEVICE_SETTINGS, false);

  assert.equal(loaded.fov, 91);
  assert.equal(loaded.highContrast, true);
  assert.equal(persistedBeforeInitialization, false);
  assert.deepEqual(memory.writes, []);

  assert.equal(persistDeviceSettings(memory.storage, loaded, true), true);
  assert.equal(memory.writes.length, 2);
  assert.equal(memory.writes[0][0], DEVICE_SETTINGS_KEY);
  assert.deepEqual(memory.writes[1], [REDUCED_EFFECTS_KEY, "off"]);
});

test("persisting the full settings panel also updates the legacy reduced-effects key", () => {
  const memory = memoryStorage({ [REDUCED_EFFECTS_KEY]: "on" });
  const settings = { ...DEFAULT_DEVICE_SETTINGS, reducedEffects: false };

  assert.equal(persistDeviceSettings(memory.storage, settings, true), true);
  assert.equal(memory.values.get(REDUCED_EFFECTS_KEY), "off");
  assert.equal(loadDeviceSettings(memory.storage).reducedEffects, false);
});

test("storage security and quota failures do not escape settings helpers", () => {
  const blockedStorage = {
    getItem() {
      throw new DOMException("blocked", "SecurityError");
    },
    setItem() {
      throw new DOMException("full", "QuotaExceededError");
    },
  };

  assert.doesNotThrow(() => loadDeviceSettings(blockedStorage, true));
  assert.equal(loadDeviceSettings(blockedStorage, true).reducedEffects, true);
  assert.equal(readStorage(blockedStorage, "anything"), null);
  assert.equal(writeStorage(blockedStorage, "anything", "value"), false);
  assert.equal(persistDeviceSettings(blockedStorage, DEFAULT_DEVICE_SETTINGS, true), false);
});

test("malformed settings fall back safely and retain the legacy reduced-effects preference", () => {
  const memory = memoryStorage({
    [DEVICE_SETTINGS_KEY]: "{not-json",
    "cubefall-reduced-effects": "on",
  });
  const loaded = loadDeviceSettings(memory.storage);

  assert.equal(loaded.fov, DEFAULT_DEVICE_SETTINGS.fov);
  assert.equal(loaded.reducedEffects, true);
  assert.notEqual(loaded.bindings, DEFAULT_DEVICE_SETTINGS.bindings);
});
