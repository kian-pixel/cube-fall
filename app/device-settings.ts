import {
  DEFAULT_DEVICE_SETTINGS,
  type DeviceSettings,
} from "./voxel/types.ts";

export const DEVICE_SETTINGS_KEY = "cubefall-device-settings-v1";
export const REDUCED_EFFECTS_KEY = "cubefall-reduced-effects";

export type StorageAccess = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

function cloneDefaultDeviceSettings(): DeviceSettings {
  return {
    ...DEFAULT_DEVICE_SETTINGS,
    bindings: { ...DEFAULT_DEVICE_SETTINGS.bindings },
  };
}

export function normalizeDeviceSettings(input: Partial<DeviceSettings> | null): DeviceSettings {
  const value = input ?? {};
  const clamp = (number: unknown, min: number, max: number, fallback: number) =>
    typeof number === "number" && Number.isFinite(number)
      ? Math.max(min, Math.min(max, number))
      : fallback;

  return {
    fov: clamp(value.fov, 60, 100, DEFAULT_DEVICE_SETTINGS.fov),
    mouseSensitivity: clamp(value.mouseSensitivity, 0.3, 1.8, DEFAULT_DEVICE_SETTINGS.mouseSensitivity),
    masterVolume: clamp(value.masterVolume, 0, 1, DEFAULT_DEVICE_SETTINGS.masterVolume),
    musicVolume: clamp(value.musicVolume, 0, 1, DEFAULT_DEVICE_SETTINGS.musicVolume),
    effectsVolume: clamp(value.effectsVolume, 0, 1, DEFAULT_DEVICE_SETTINGS.effectsVolume),
    subtitles: value.subtitles !== false,
    highContrast: value.highContrast === true,
    reducedEffects: value.reducedEffects === true,
    bindings: { ...DEFAULT_DEVICE_SETTINGS.bindings, ...(value.bindings ?? {}) },
  };
}

export function getBrowserStorage(): StorageAccess | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readStorage(storage: StorageAccess | null, key: string): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStorage(storage: StorageAccess | null, key: string, value: string): boolean {
  if (!storage) return false;
  try {
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function loadDeviceSettings(storage: StorageAccess | null, prefersReducedMotion = false): DeviceSettings {
  let parsed: Partial<DeviceSettings> | null = null;
  const saved = readStorage(storage, DEVICE_SETTINGS_KEY);
  if (saved) {
    try {
      parsed = JSON.parse(saved) as Partial<DeviceSettings>;
    } catch {
      parsed = null;
    }
  }

  const settings = parsed ? normalizeDeviceSettings(parsed) : cloneDefaultDeviceSettings();
  if (readStorage(storage, REDUCED_EFFECTS_KEY) === "on" || prefersReducedMotion) {
    settings.reducedEffects = true;
  }
  return settings;
}

export function persistDeviceSettings(
  storage: StorageAccess | null,
  settings: DeviceSettings,
  initialized: boolean,
): boolean {
  if (!initialized) return false;
  const settingsWritten = writeStorage(storage, DEVICE_SETTINGS_KEY, JSON.stringify(settings));
  const reducedEffectsWritten = writeStorage(
    storage,
    REDUCED_EFFECTS_KEY,
    settings.reducedEffects ? "on" : "off",
  );
  return settingsWritten && reducedEffectsWritten;
}
