import type { ChunkPatch } from "./types.ts";

/**
 * Tracks which exact revision of a chunk patch was handed to persistence.
 * A later edit to the same chunk must survive acknowledgement of an older save.
 */
export class PatchSaveTracker {
  private revision = 0;
  private dirtyRevisions = new Map<string, number>();
  private capturedRevisions = new WeakMap<ChunkPatch, number>();

  public markDirty(key: string) {
    this.dirtyRevisions.set(key, ++this.revision);
  }

  public dirtyKeys() {
    return [...this.dirtyRevisions.keys()];
  }

  public capture<T extends ChunkPatch>(patches: T[]) {
    for (const patch of patches) {
      const revision = this.dirtyRevisions.get(patch.key);
      if (revision !== undefined) this.capturedRevisions.set(patch, revision);
    }
    return patches;
  }

  public acknowledge(patches: readonly ChunkPatch[]) {
    for (const patch of patches) {
      const capturedRevision = this.capturedRevisions.get(patch);
      if (capturedRevision !== undefined && this.dirtyRevisions.get(patch.key) === capturedRevision) {
        this.dirtyRevisions.delete(patch.key);
      }
      this.capturedRevisions.delete(patch);
    }
  }
}
