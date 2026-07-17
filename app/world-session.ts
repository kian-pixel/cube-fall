import {
  DEFAULT_WORLD_SETTINGS,
  type ChunkPatch,
  type PlayerSnapshot,
  type WorldManifest,
  type WorldSettings,
} from "./voxel/types.ts";

export interface SavableWorldEngine {
  getManifest(): WorldManifest;
  getSnapshot(): PlayerSnapshot;
  getPatches(all?: boolean): ChunkPatch[];
  markSaved(patches: readonly ChunkPatch[]): void;
}

export type PersistWorld = (
  manifest: WorldManifest,
  player: PlayerSnapshot,
  patches: ChunkPatch[],
) => Promise<void>;

export type WorldSaveResult =
  | { ok: true; skipped: boolean }
  | { ok: false; error: unknown };

export function createWorldFormSettings(
  worldCount: number,
  random: () => number = Math.random,
): WorldSettings {
  return {
    ...DEFAULT_WORLD_SETTINGS,
    name: `方界世界 ${worldCount + 1}`,
    seed: Math.floor(random() * 2_000_000_000),
  };
}

export function getPauseMenuMode(
  engineReady: boolean,
  engineError: string,
): "paused" | "startup_failed" {
  return engineReady && !engineError ? "paused" : "startup_failed";
}

/** Serializes persistence and acknowledges exactly the patch objects that completed. */
export class WorldSaveQueue {
  private tail: Promise<void> = Promise.resolve();

  public enqueue(
    engine: SavableWorldEngine | null,
    persist: PersistWorld,
  ): Promise<WorldSaveResult> {
    if (!engine) return Promise.resolve({ ok: true, skipped: true });

    const save = async (): Promise<WorldSaveResult> => {
      try {
        const patches = engine.getPatches(false);
        await persist(engine.getManifest(), engine.getSnapshot(), patches);
        engine.markSaved(patches);
        return { ok: true, skipped: false };
      } catch (error) {
        return { ok: false, error };
      }
    };

    const result = this.tail.then(save, save);
    this.tail = result.then(() => undefined, () => undefined);
    return result;
  }
}

export async function leaveAfterSuccessfulSave(
  save: () => Promise<boolean>,
  leave: () => void | Promise<void>,
): Promise<boolean> {
  if (!await save()) return false;
  await leave();
  return true;
}
