import { BlockId, CHUNK_SIZE, WORLD_HEIGHT, blockIndex } from "./types.ts";

export const ATLAS_COLUMNS = 8;
export const ATLAS_ROWS = 4;

export type MeshLayer = {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
};

export type ChunkMeshData = {
  opaque: MeshLayer;
  cutout: MeshLayer;
  water: MeshLayer;
};

type MutableLayer = { positions: number[]; normals: number[]; uvs: number[]; indices: number[] };

const FACES = [
  { dir: [-1, 0, 0], corners: [[0, 1, 0], [0, 0, 0], [0, 1, 1], [0, 0, 1]] },
  { dir: [1, 0, 0], corners: [[1, 1, 1], [1, 0, 1], [1, 1, 0], [1, 0, 0]] },
  { dir: [0, -1, 0], corners: [[1, 0, 1], [0, 0, 1], [1, 0, 0], [0, 0, 0]] },
  { dir: [0, 1, 0], corners: [[0, 1, 1], [1, 1, 1], [0, 1, 0], [1, 1, 0]] },
  { dir: [0, 0, -1], corners: [[1, 0, 0], [0, 0, 0], [1, 1, 0], [0, 1, 0]] },
  { dir: [0, 0, 1], corners: [[0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]] },
] as const;

function tileFor(block: BlockId, face: number) {
  switch (block) {
    case BlockId.Bedrock: return 23;
    case BlockId.Grass: return face === 3 ? 0 : face === 2 ? 2 : 1;
    case BlockId.Dirt: return 2;
    case BlockId.Stone: return 3;
    case BlockId.Sand: return 4;
    case BlockId.Water: return 5;
    case BlockId.Snow: return face === 3 ? 6 : 3;
    case BlockId.Wood: return face === 2 || face === 3 ? 8 : 7;
    case BlockId.Leaves: return 9;
    case BlockId.CoalOre: return 10;
    case BlockId.IronOre: return 11;
    case BlockId.Plank: return 12;
    case BlockId.Torch: return 13;
    case BlockId.Workbench: return face === 3 ? 15 : 14;
    case BlockId.Furnace: return 16;
    case BlockId.Chest: return 17;
    case BlockId.Campfire: return 18;
    case BlockId.Bed: return 19;
    case BlockId.Crop: return 20;
    case BlockId.Altar: return 21;
    case BlockId.Beacon: return 22;
    default: return 3;
  }
}

function layerFor(block: BlockId): "opaque" | "cutout" | "water" {
  if (block === BlockId.Water) return "water";
  if (block === BlockId.Leaves || block === BlockId.Crop || block === BlockId.Torch || block === BlockId.Campfire) return "cutout";
  return "opaque";
}

function visibleAgainst(block: BlockId, neighbor: BlockId) {
  if (block === BlockId.Water) return neighbor !== BlockId.Water && neighbor !== BlockId.Stone && neighbor !== BlockId.Dirt && neighbor !== BlockId.Sand && neighbor !== BlockId.Bedrock;
  if (block === BlockId.Leaves) return neighbor === BlockId.Air || neighbor === BlockId.Water || neighbor !== BlockId.Leaves && layerFor(neighbor) !== "opaque";
  return neighbor === BlockId.Air || neighbor === BlockId.Water || neighbor === BlockId.Leaves || neighbor === BlockId.Crop || neighbor === BlockId.Torch || neighbor === BlockId.Campfire;
}

function addFace(layer: MutableLayer, block: BlockId, faceIndex: number, x: number, y: number, z: number) {
  const face = FACES[faceIndex];
  const offset = layer.positions.length / 3;
  for (const corner of face.corners) {
    layer.positions.push(x + corner[0], y + corner[1], z + corner[2]);
    layer.normals.push(face.dir[0], face.dir[1], face.dir[2]);
  }
  const tile = tileFor(block, faceIndex);
  const tx = tile % ATLAS_COLUMNS;
  const ty = Math.floor(tile / ATLAS_COLUMNS);
  const insetU = 0.0015;
  const insetV = 0.0015;
  const u0 = tx / ATLAS_COLUMNS + insetU;
  const u1 = (tx + 1) / ATLAS_COLUMNS - insetU;
  const v0 = 1 - (ty + 1) / ATLAS_ROWS + insetV;
  const v1 = 1 - ty / ATLAS_ROWS - insetV;
  layer.uvs.push(u0, v1, u0, v0, u1, v1, u1, v0);
  layer.indices.push(offset, offset + 1, offset + 2, offset + 2, offset + 1, offset + 3);
}

function finish(layer: MutableLayer): MeshLayer {
  return {
    positions: new Float32Array(layer.positions),
    normals: new Float32Array(layer.normals),
    uvs: new Float32Array(layer.uvs),
    indices: new Uint32Array(layer.indices),
  };
}

export function meshChunk(blocks: Uint8Array): ChunkMeshData {
  const layers: Record<"opaque" | "cutout" | "water", MutableLayer> = {
    opaque: { positions: [], normals: [], uvs: [], indices: [] },
    cutout: { positions: [], normals: [], uvs: [], indices: [] },
    water: { positions: [], normals: [], uvs: [], indices: [] },
  };
  const get = (x: number, y: number, z: number) => {
    if (x < 0 || x >= CHUNK_SIZE || z < 0 || z >= CHUNK_SIZE || y < 0 || y >= WORLD_HEIGHT) return BlockId.Air;
    return blocks[blockIndex(x, y, z)] as BlockId;
  };
  for (let y = 0; y < WORLD_HEIGHT; y++) {
    for (let z = 0; z < CHUNK_SIZE; z++) {
      for (let x = 0; x < CHUNK_SIZE; x++) {
        const block = get(x, y, z);
        if (block === BlockId.Air) continue;
        const layer = layers[layerFor(block)];
        for (let faceIndex = 0; faceIndex < FACES.length; faceIndex++) {
          const dir = FACES[faceIndex].dir;
          const neighbor = get(x + dir[0], y + dir[1], z + dir[2]);
          if (visibleAgainst(block, neighbor)) addFace(layer, block, faceIndex, x, y, z);
        }
      }
    }
  }
  return { opaque: finish(layers.opaque), cutout: finish(layers.cutout), water: finish(layers.water) };
}
