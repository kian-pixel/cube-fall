import { BlockId, type Vec3 } from "./types.ts";

export type BlockSampler = (x: number, y: number, z: number) => BlockId;

export type VoxelRaycastHit = {
  breakPosition: Vec3;
  placePosition: Vec3;
  block: BlockId;
  distance: number;
};

function nextBoundary(origin: number, cell: number, step: number, direction: number) {
  if (step === 0) return Number.POSITIVE_INFINITY;
  const boundary = step > 0 ? cell + 1 : cell;
  return (boundary - origin) / direction;
}

export function voxelRaycast(origin: Vec3, direction: Vec3, maxDistance: number, sample: BlockSampler): VoxelRaycastHit | null {
  const length = Math.hypot(direction.x, direction.y, direction.z);
  if (!Number.isFinite(length) || length < 1e-8 || maxDistance <= 0) return null;
  const ray = { x: direction.x / length, y: direction.y / length, z: direction.z / length };
  let x = Math.floor(origin.x);
  let y = Math.floor(origin.y);
  let z = Math.floor(origin.z);
  const stepX = Math.sign(ray.x);
  const stepY = Math.sign(ray.y);
  const stepZ = Math.sign(ray.z);
  const deltaX = stepX ? Math.abs(1 / ray.x) : Number.POSITIVE_INFINITY;
  const deltaY = stepY ? Math.abs(1 / ray.y) : Number.POSITIVE_INFINITY;
  const deltaZ = stepZ ? Math.abs(1 / ray.z) : Number.POSITIVE_INFINITY;
  let maxX = nextBoundary(origin.x, x, stepX, ray.x);
  let maxY = nextBoundary(origin.y, y, stepY, ray.y);
  let maxZ = nextBoundary(origin.z, z, stepZ, ray.z);
  let distance = 0;
  let previous = { x, y, z };

  while (distance <= maxDistance) {
    const block = sample(x, y, z);
    if (block !== BlockId.Air && block !== BlockId.Water) {
      return { breakPosition: { x, y, z }, placePosition: previous, block, distance };
    }
    previous = { x, y, z };
    if (maxX <= maxY && maxX <= maxZ) {
      distance = maxX;
      maxX += deltaX;
      x += stepX;
    } else if (maxY <= maxZ) {
      distance = maxY;
      maxY += deltaY;
      y += stepY;
    } else {
      distance = maxZ;
      maxZ += deltaZ;
      z += stepZ;
    }
  }
  return null;
}

export function playerAabbCollides(position: Vec3, radius: number, height: number, sample: BlockSampler, solid: (block: BlockId) => boolean) {
  const minX = Math.floor(position.x - radius);
  const maxX = Math.floor(position.x + radius);
  const minY = Math.floor(position.y);
  const maxY = Math.floor(position.y + height - 0.01);
  const minZ = Math.floor(position.z - radius);
  const maxZ = Math.floor(position.z + radius);
  for (let x = minX; x <= maxX; x++) {
    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        if (solid(sample(x, y, z))) return true;
      }
    }
  }
  return false;
}
