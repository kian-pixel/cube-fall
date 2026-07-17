import { BlockId, WORLD_HEIGHT, type BossState, type Vec3 } from "./types.ts";

type BossAltarSite = {
  id: string;
  kind: "ruin" | "temple";
  x: number;
  z: number;
};

export function findBossRestorePoint(
  boss: BossState,
  sites: readonly BossAltarSite[],
  hasBossEntity: boolean,
  readLoadedBlock: (x: number, y: number, z: number) => BlockId | undefined,
): Vec3 | null {
  if (!boss.active || boss.defeated || hasBossEntity) return null;
  const siteId = boss.altarSite ?? "core-temple";
  const site = sites.find((candidate) => candidate.kind === "temple" && candidate.id === siteId);
  if (!site) return null;
  for (let y = 1; y < WORLD_HEIGHT; y++) {
    if (readLoadedBlock(site.x, y, site.z) === BlockId.Altar) return { x: site.x, y, z: site.z };
  }
  return null;
}
