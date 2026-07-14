import {
  DEFAULT_WORLD_SETTINGS,
  SAVE_DB_NAME,
  SAVE_SCHEMA_VERSION,
  type ChunkPatch,
  type PlayerSnapshot,
  type WorldManifest,
  type WorldRepository,
  type WorldBackup,
  type WorldSession,
  type WorldSettings,
} from "./types.ts";
import { createPlayer } from "./game-rules.ts";

const WORLD_STORE = "worlds";
const PLAYER_STORE = "players";
const PATCH_STORE = "chunkPatches";

function requestResult<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("本地存档读取失败"));
  });
}

function transactionDone(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("本地存档写入失败"));
    transaction.onabort = () => reject(transaction.error ?? new Error("本地存档写入已取消"));
  });
}

function clamp(value: unknown, min: number, max: number, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

export function normalizeWorldSettings(input: Partial<WorldSettings>): WorldSettings {
  const defaults = DEFAULT_WORLD_SETTINGS;
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 24) : defaults.name;
  const seed = typeof input.seed === "number" && Number.isFinite(input.seed) ? Math.trunc(input.seed) : defaults.seed;
  return {
    name: name || defaults.name,
    seed,
    difficulty: ["peaceful", "normal", "hard"].includes(String(input.difficulty)) ? input.difficulty! : defaults.difficulty,
    terrainPreset: ["balanced", "islands", "highlands"].includes(String(input.terrainPreset)) ? input.terrainPreset! : defaults.terrainPreset,
    biomeScale: clamp(input.biomeScale, 0.5, 2, defaults.biomeScale),
    seaLevel: Math.round(clamp(input.seaLevel, 12, 24, defaults.seaLevel)),
    mountainStrength: clamp(input.mountainStrength, 0.5, 1.5, defaults.mountainStrength),
    caveDensity: clamp(input.caveDensity, 0, 2, defaults.caveDensity),
    resourceAbundance: clamp(input.resourceAbundance, 0.5, 2, defaults.resourceAbundance),
    structures: input.structures !== false,
    mobDensity: clamp(input.mobDensity, 0, 2, defaults.mobDensity),
    weatherFrequency: clamp(input.weatherFrequency, 0, 2, defaults.weatherFrequency),
    dayLengthMinutes: Math.round(clamp(input.dayLengthMinutes, 10, 60, defaults.dayLengthMinutes)),
  };
}

function validManifest(input: unknown): input is WorldManifest {
  if (!input || typeof input !== "object") return false;
  const value = input as Partial<WorldManifest>;
  return (value.version === 1 || value.version === 2) && typeof value.id === "string" && typeof value.name === "string" &&
    typeof value.seed === "number" && Boolean(value.settings) && typeof value.createdAt === "number" && typeof value.lastPlayedAt === "number";
}

function validPlayer(input: unknown): input is PlayerSnapshot {
  if (!input || typeof input !== "object") return false;
  const value = input as Partial<PlayerSnapshot>;
  return Boolean(value.position && value.spawn && Array.isArray(value.inventory) && value.inventory.length === 36 && value.quest && value.boss);
}

function migratedAchievements(player: PlayerSnapshot) {
  const result = new Set(Array.isArray(player.achievements) ? player.achievements.filter((item): item is string => typeof item === "string") : []);
  if ((player.kills ?? 0) > 0) result.add("first_blood");
  if ((player.discoveredChunks?.length ?? 0) >= 12) result.add("pathfinder");
  if ((player.armorDurability ?? 0) > 0) result.add("armored");
  if (player.boss?.defeated) result.add("guardian");
  if (player.quest?.step === "complete") result.add("worldheart");
  return [...result].slice(0, 64);
}

export class IndexedDbWorldRepository implements WorldRepository {
  private dbPromise: Promise<IDBDatabase> | null = null;

  private open() {
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(SAVE_DB_NAME, SAVE_SCHEMA_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(WORLD_STORE)) db.createObjectStore(WORLD_STORE, { keyPath: "id" });
        if (!db.objectStoreNames.contains(PLAYER_STORE)) db.createObjectStore(PLAYER_STORE, { keyPath: "worldId" });
        if (!db.objectStoreNames.contains(PATCH_STORE)) {
          const store = db.createObjectStore(PATCH_STORE, { keyPath: ["worldId", "key"] });
          store.createIndex("worldId", "worldId", { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("无法打开本地世界存档"));
      request.onblocked = () => reject(new Error("另一个页面正在升级世界存档，请关闭后重试"));
    });
    return this.dbPromise;
  }

  async listWorlds() {
    const db = await this.open();
    const tx = db.transaction(WORLD_STORE, "readonly");
    const values = await requestResult(tx.objectStore(WORLD_STORE).getAll());
    return (values as unknown[]).filter(validManifest).sort((a, b) => b.lastPlayedAt - a.lastPlayedAt);
  }

  async createWorld(rawSettings: WorldSettings): Promise<WorldSession> {
    const settings = normalizeWorldSettings(rawSettings);
    const now = Date.now();
    const id = typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `world-${now}-${Math.abs(settings.seed)}`;
    const manifest: WorldManifest = {
      version: 2,
      id,
      name: settings.name,
      seed: settings.seed,
      settings,
      createdAt: now,
      lastPlayedAt: now,
    };
    const player = createPlayer(settings);
    await this.saveWorld(manifest, player, []);
    return { manifest, player, patches: [] };
  }

  async loadWorld(id: string): Promise<WorldSession | null> {
    const db = await this.open();
    const tx = db.transaction([WORLD_STORE, PLAYER_STORE, PATCH_STORE], "readonly");
    const manifestPromise = requestResult(tx.objectStore(WORLD_STORE).get(id));
    const playerPromise = requestResult(tx.objectStore(PLAYER_STORE).get(id));
    const patchStore = tx.objectStore(PATCH_STORE);
    const patchesPromise = patchStore.indexNames.contains("worldId")
      ? requestResult(patchStore.index("worldId").getAll(id))
      : requestResult(patchStore.getAll());
    const [rawManifest, rawPlayer, rawPatches] = await Promise.all([manifestPromise, playerPromise, patchesPromise]);
    if (!validManifest(rawManifest) || !rawPlayer || !validPlayer((rawPlayer as { player?: unknown }).player)) return null;
    const manifest: WorldManifest = { ...rawManifest, version: 2, settings: normalizeWorldSettings(rawManifest.settings) };
    const storedPlayer = (rawPlayer as { player: PlayerSnapshot }).player;
    const player: PlayerSnapshot = {
      ...storedPlayer,
      containers: storedPlayer.containers && typeof storedPlayer.containers === "object" ? storedPlayer.containers : {},
      cropTimes: storedPlayer.cropTimes && typeof storedPlayer.cropTimes === "object" ? storedPlayer.cropTimes : {},
      armorDurability: clamp(storedPlayer.armorDurability, 0, 180, 0),
      achievements: migratedAchievements(storedPlayer),
      tutorialStep: Math.round(clamp(storedPlayer.tutorialStep, 0, 12, 0)),
    };
    const patches = (rawPatches as ChunkPatch[]).filter((patch) => patch.worldId === id && typeof patch.key === "string" && Array.isArray(patch.edits));
    return { manifest, player, patches };
  }

  async saveWorld(manifest: WorldManifest, player: PlayerSnapshot, patches: ChunkPatch[]) {
    const db = await this.open();
    const tx = db.transaction([WORLD_STORE, PLAYER_STORE, PATCH_STORE], "readwrite");
    const nextManifest = { ...manifest, version: 2 as const, name: manifest.settings.name, lastPlayedAt: Date.now() };
    tx.objectStore(WORLD_STORE).put(nextManifest);
    tx.objectStore(PLAYER_STORE).put({ worldId: manifest.id, player });
    const patchStore = tx.objectStore(PATCH_STORE);
    for (const patch of patches) patchStore.put({ ...patch, worldId: manifest.id, updatedAt: Date.now() });
    await transactionDone(tx);
  }

  async deleteWorld(id: string) {
    const db = await this.open();
    const readTx = db.transaction(PATCH_STORE, "readonly");
    const keys = await requestResult(readTx.objectStore(PATCH_STORE).getAllKeys());
    const tx = db.transaction([WORLD_STORE, PLAYER_STORE, PATCH_STORE], "readwrite");
    tx.objectStore(WORLD_STORE).delete(id);
    tx.objectStore(PLAYER_STORE).delete(id);
    for (const key of keys) {
      if (Array.isArray(key) && key[0] === id) tx.objectStore(PATCH_STORE).delete(key);
    }
    await transactionDone(tx);
  }

  async exportWorld(id: string): Promise<WorldBackup> {
    const session = await this.loadWorld(id);
    if (!session) throw new Error("这个世界无法导出，存档可能已损坏");
    return {
      format: "cubefall-world-backup",
      version: 2,
      exportedAt: Date.now(),
      manifest: { ...session.manifest, settings: { ...session.manifest.settings } },
      player: structuredClone(session.player),
      patches: session.patches.map((patch) => ({ ...patch, edits: patch.edits.map(([index, block]) => [index, block]) })),
    };
  }

  async importWorld(input: unknown): Promise<WorldSession> {
    if (!input || typeof input !== "object") throw new Error("备份文件格式无效");
    const backup = input as Partial<WorldBackup>;
    if (backup.format !== "cubefall-world-backup" || backup.version !== 2 || !validManifest(backup.manifest) || !validPlayer(backup.player) || !Array.isArray(backup.patches)) {
      throw new Error("这不是受支持的《方界纪元》世界备份");
    }
    const now = Date.now();
    const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `world-import-${now}`;
    const settings = normalizeWorldSettings(backup.manifest.settings);
    settings.name = `${settings.name}（导入）`.slice(0, 24);
    const manifest: WorldManifest = { ...backup.manifest, version: 2, id, name: settings.name, settings, createdAt: now, lastPlayedAt: now };
    const rawPlayer = backup.player;
    const player: PlayerSnapshot = {
      ...structuredClone(rawPlayer),
      armorDurability: clamp(rawPlayer.armorDurability, 0, 180, 0),
      achievements: migratedAchievements(rawPlayer),
      tutorialStep: Math.round(clamp(rawPlayer.tutorialStep, 0, 12, 0)),
      containers: rawPlayer.containers && typeof rawPlayer.containers === "object" ? structuredClone(rawPlayer.containers) : {},
      cropTimes: rawPlayer.cropTimes && typeof rawPlayer.cropTimes === "object" ? { ...rawPlayer.cropTimes } : {},
    };
    const patches: ChunkPatch[] = backup.patches
      .filter((patch): patch is ChunkPatch => Boolean(patch && typeof patch.key === "string" && Array.isArray(patch.edits)))
      .slice(0, 20_000)
      .map((patch) => ({ worldId: id, key: patch.key.slice(0, 48), updatedAt: now, edits: patch.edits.slice(0, 32_768) }));
    await this.saveWorld(manifest, player, patches);
    return { manifest, player, patches };
  }
}

export const worldRepository = new IndexedDbWorldRepository();
