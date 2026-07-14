import {
  BlockId,
  CHUNK_SIZE,
  WORLD_HEIGHT,
  blockIndex,
  type ChunkPatch,
  type WorldSettings,
} from "./types.ts";

export type StructureSite = {
  id: string;
  kind: "ruin" | "temple";
  x: number;
  z: number;
  radius: number;
  variant?: "watchtower" | "grove" | "quarry";
};

function fract(value: number) {
  return value - Math.floor(value);
}

export function hash2(x: number, z: number, seed: number) {
  let value = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967295;
}

function fade(value: number) {
  return value * value * (3 - 2 * value);
}

function valueNoise2(x: number, z: number, seed: number) {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const tx = fade(x - x0);
  const tz = fade(z - z0);
  const a = hash2(x0, z0, seed);
  const b = hash2(x0 + 1, z0, seed);
  const c = hash2(x0, z0 + 1, seed);
  const d = hash2(x0 + 1, z0 + 1, seed);
  const top = a + (b - a) * tx;
  const bottom = c + (d - c) * tx;
  return top + (bottom - top) * tz;
}

function valueNoise3(x: number, y: number, z: number, seed: number) {
  const y0 = Math.floor(y);
  const ty = fade(y - y0);
  const low = valueNoise2(x + y0 * 7.13, z - y0 * 3.71, seed + y0 * 31);
  const high = valueNoise2(x + (y0 + 1) * 7.13, z - (y0 + 1) * 3.71, seed + (y0 + 1) * 31);
  return low + (high - low) * ty;
}

export function fbm2(x: number, z: number, seed: number, octaves = 4) {
  let amplitude = 0.55;
  let frequency = 1;
  let sum = 0;
  let total = 0;
  for (let octave = 0; octave < octaves; octave++) {
    sum += valueNoise2(x * frequency, z * frequency, seed + octave * 1013) * amplitude;
    total += amplitude;
    amplitude *= 0.5;
    frequency *= 2;
  }
  return sum / total;
}

export function getStructureSites(settings: WorldSettings): StructureSite[] {
  if (!settings.structures) return [];
  const seedAngle = fract(Math.abs(settings.seed) * 0.000091) * Math.PI * 2;
  const radii = [92, 146, 206];
  const ruins: StructureSite[] = radii.map((radius, index) => {
    const angle = seedAngle + index * (Math.PI * 2 / 3) + (hash2(index, 9, settings.seed) - 0.5) * 0.38;
    return {
      id: `ruin-${index + 1}`,
      kind: "ruin" as const,
      x: Math.round(Math.cos(angle) * radius),
      z: Math.round(Math.sin(angle) * radius),
      radius: 6,
      variant: (["watchtower", "grove", "quarry"] as const)[index],
    };
  });
  const templeAngle = seedAngle + Math.PI * 0.72;
  ruins.push({
    id: "core-temple",
    kind: "temple",
    x: Math.round(Math.cos(templeAngle) * 276),
    z: Math.round(Math.sin(templeAngle) * 276),
    radius: 12,
  });
  return ruins;
}

export function terrainHeightAt(wx: number, wz: number, settings: WorldSettings) {
  const scale = 0.008 / settings.biomeScale;
  const broad = fbm2(wx * scale, wz * scale, settings.seed, 5) * 2 - 1;
  const detail = fbm2(wx * scale * 3.2, wz * scale * 3.2, settings.seed + 714, 3) * 2 - 1;
  const ridgeSource = fbm2(wx * scale * 0.65, wz * scale * 0.65, settings.seed + 2203, 4) * 2 - 1;
  const ridges = 1 - Math.abs(ridgeSource);
  let presetOffset = 0;
  let amplitude = 10 * settings.mountainStrength;
  if (settings.terrainPreset === "islands") {
    presetOffset = -4;
    amplitude *= 0.82;
  } else if (settings.terrainPreset === "highlands") {
    presetOffset = 5;
    amplitude *= 1.32;
  }
  const coastBias = settings.terrainPreset === "islands" ? broad * 4.5 : broad * 2;
  const height = settings.seaLevel + presetOffset + coastBias + broad * amplitude * 0.72 + ridges * amplitude * Math.max(0, broad + 0.15) + detail * 2.5;
  return Math.max(4, Math.min(WORLD_HEIGHT - 8, Math.round(height)));
}

export function biomeAt(wx: number, wz: number, settings: WorldSettings) {
  const height = terrainHeightAt(wx, wz, settings);
  if (height <= settings.seaLevel + 1) return "海岸";
  if (height >= settings.seaLevel + 20) return "雪峰";
  if (height >= settings.seaLevel + 12) return "高地";
  const moisture = fbm2(wx * 0.012 / settings.biomeScale, wz * 0.012 / settings.biomeScale, settings.seed + 9001, 3);
  return moisture > 0.53 ? "森林" : "草原";
}

function baseBlockAt(wx: number, y: number, wz: number, settings: WorldSettings) {
  if (y <= 0) return BlockId.Bedrock;
  const height = terrainHeightAt(wx, wz, settings);
  if (y > height) return y <= settings.seaLevel ? BlockId.Water : BlockId.Air;
  const biome = biomeAt(wx, wz, settings);
  if (y < height - 3 && y > 2 && settings.caveDensity > 0) {
    const cave = valueNoise3(wx * 0.055, y * 0.075, wz * 0.055, settings.seed + 4801);
    const tunnel = valueNoise3(wx * 0.027, y * 0.045, wz * 0.027, settings.seed + 9127);
    const threshold = 0.79 - settings.caveDensity * 0.075;
    if (cave * 0.68 + tunnel * 0.32 > threshold) return BlockId.Air;
  }
  if (y === height) {
    if (biome === "海岸") return BlockId.Sand;
    if (biome === "雪峰") return BlockId.Snow;
    return BlockId.Grass;
  }
  if (y >= height - 3) return biome === "海岸" ? BlockId.Sand : BlockId.Dirt;
  const oreRoll = hash2(wx * 37 + y * 11, wz * 41 - y * 17, settings.seed + y);
  if (y < settings.seaLevel + 6 && oreRoll > 1 - 0.012 * settings.resourceAbundance) return BlockId.IronOre;
  if (y < settings.seaLevel + 15 && oreRoll > 1 - 0.027 * settings.resourceAbundance) return BlockId.CoalOre;
  return BlockId.Stone;
}

function setWorldBlock(blocks: Uint8Array, cx: number, cz: number, wx: number, y: number, wz: number, block: BlockId) {
  const lx = wx - cx * CHUNK_SIZE;
  const lz = wz - cz * CHUNK_SIZE;
  if (lx < 0 || lx >= CHUNK_SIZE || lz < 0 || lz >= CHUNK_SIZE || y < 0 || y >= WORLD_HEIGHT) return;
  blocks[blockIndex(lx, y, lz)] = block;
}

function addTrees(blocks: Uint8Array, cx: number, cz: number, settings: WorldSettings) {
  const minX = cx * CHUNK_SIZE - 3;
  const maxX = (cx + 1) * CHUNK_SIZE + 3;
  const minZ = cz * CHUNK_SIZE - 3;
  const maxZ = (cz + 1) * CHUNK_SIZE + 3;
  for (let wx = minX; wx <= maxX; wx++) {
    for (let wz = minZ; wz <= maxZ; wz++) {
      const biome = biomeAt(wx, wz, settings);
      if (biome !== "森林" && biome !== "草原") continue;
      const chance = biome === "森林" ? 0.965 : 0.988;
      if (hash2(wx, wz, settings.seed + 551) < chance) continue;
      const height = terrainHeightAt(wx, wz, settings);
      if (height <= settings.seaLevel + 1 || height + 7 >= WORLD_HEIGHT) continue;
      const trunk = 4 + Math.floor(hash2(wx, wz, settings.seed + 991) * 3);
      for (let y = 1; y <= trunk; y++) setWorldBlock(blocks, cx, cz, wx, height + y, wz, BlockId.Wood);
      const crownY = height + trunk;
      for (let dx = -2; dx <= 2; dx++) {
        for (let dz = -2; dz <= 2; dz++) {
          for (let dy = -2; dy <= 2; dy++) {
            if (Math.abs(dx) + Math.abs(dz) + Math.abs(dy) > 4) continue;
            if (dx === 0 && dz === 0 && dy <= 0) continue;
            setWorldBlock(blocks, cx, cz, wx + dx, crownY + dy, wz + dz, BlockId.Leaves);
          }
        }
      }
    }
  }
}

function addRuin(blocks: Uint8Array, cx: number, cz: number, site: StructureSite, settings: WorldSettings) {
  const ground = terrainHeightAt(site.x, site.z, settings);
  for (let dx = -5; dx <= 5; dx++) {
    for (let dz = -5; dz <= 5; dz++) {
      const wx = site.x + dx;
      const wz = site.z + dz;
      if (Math.abs(dx) === 5 || Math.abs(dz) === 5 || (Math.abs(dx) <= 3 && Math.abs(dz) <= 3)) {
        setWorldBlock(blocks, cx, cz, wx, ground, wz, BlockId.Stone);
      }
      for (let y = ground + 1; y <= ground + 5; y++) setWorldBlock(blocks, cx, cz, wx, y, wz, BlockId.Air);
    }
  }
  const pillars = site.variant === "watchtower"
    ? [[-3, -3], [3, -3], [-3, 3], [3, 3]] as const
    : [[-4, -4], [4, -4], [-4, 4], [4, 4]] as const;
  for (const [dx, dz] of pillars) {
    const pillarHeight = site.variant === "watchtower" ? 6 : 2 + Math.floor(hash2(site.x + dx, site.z + dz, settings.seed) * 4);
    for (let y = 1; y <= pillarHeight; y++) setWorldBlock(blocks, cx, cz, site.x + dx, ground + y, site.z + dz, BlockId.Stone);
  }
  if (site.variant === "watchtower") {
    for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) {
      if (Math.abs(dx) === 3 || Math.abs(dz) === 3) setWorldBlock(blocks, cx, cz, site.x + dx, ground + 6, site.z + dz, BlockId.Plank);
    }
  } else if (site.variant === "grove") {
    for (const [dx, dz] of [[-3, 0], [3, 0], [0, -3], [0, 3]] as const) {
      for (let y = 1; y <= 3; y++) setWorldBlock(blocks, cx, cz, site.x + dx, ground + y, site.z + dz, BlockId.Wood);
      setWorldBlock(blocks, cx, cz, site.x + dx, ground + 4, site.z + dz, BlockId.Leaves);
    }
  } else if (site.variant === "quarry") {
    for (let depth = 1; depth <= 3; depth++) {
      for (let dx = -3 + depth; dx <= 3 - depth; dx++) for (let dz = -3 + depth; dz <= 3 - depth; dz++) {
        setWorldBlock(blocks, cx, cz, site.x + dx, ground - depth, site.z + dz, BlockId.Air);
      }
    }
  }
  setWorldBlock(blocks, cx, cz, site.x, ground + 1, site.z, BlockId.Chest);
  setWorldBlock(blocks, cx, cz, site.x + 2, ground + 1, site.z - 2, BlockId.Torch);
}

function addTemple(blocks: Uint8Array, cx: number, cz: number, site: StructureSite, settings: WorldSettings) {
  const surface = terrainHeightAt(site.x, site.z, settings);
  const floorY = Math.max(6, surface - 7);
  for (let dx = -11; dx <= 11; dx++) {
    for (let dz = -11; dz <= 11; dz++) {
      const radial = Math.max(Math.abs(dx), Math.abs(dz));
      const wx = site.x + dx;
      const wz = site.z + dz;
      if (radial <= 10) {
        for (let y = floorY + 1; y <= floorY + 7; y++) setWorldBlock(blocks, cx, cz, wx, y, wz, BlockId.Air);
        setWorldBlock(blocks, cx, cz, wx, floorY, wz, radial >= 8 ? BlockId.Stone : BlockId.Plank);
        if (radial === 10) {
          for (let y = floorY + 1; y <= floorY + 5; y++) setWorldBlock(blocks, cx, cz, wx, y, wz, BlockId.Stone);
        }
      }
    }
  }
  for (let step = 0; step <= 12; step++) {
    const wz = site.z - 10 - step;
    const y = floorY + Math.floor(step * 0.62);
    for (let dx = -2; dx <= 2; dx++) {
      setWorldBlock(blocks, cx, cz, site.x + dx, y, wz, BlockId.Plank);
      for (let clear = 1; clear <= 4; clear++) setWorldBlock(blocks, cx, cz, site.x + dx, y + clear, wz, BlockId.Air);
    }
  }
  setWorldBlock(blocks, cx, cz, site.x, floorY + 1, site.z, BlockId.Altar);
  for (const [dx, dz] of [[-7, -7], [7, -7], [-7, 7], [7, 7]] as const) {
    setWorldBlock(blocks, cx, cz, site.x + dx, floorY + 1, site.z + dz, BlockId.Torch);
  }
}

function addStructures(blocks: Uint8Array, cx: number, cz: number, settings: WorldSettings) {
  const minX = cx * CHUNK_SIZE;
  const maxX = minX + CHUNK_SIZE - 1;
  const minZ = cz * CHUNK_SIZE;
  const maxZ = minZ + CHUNK_SIZE - 1;
  for (const site of getStructureSites(settings)) {
    if (site.x + site.radius + 13 < minX || site.x - site.radius - 13 > maxX || site.z + site.radius + 13 < minZ || site.z - site.radius - 13 > maxZ) continue;
    if (site.kind === "ruin") addRuin(blocks, cx, cz, site, settings);
    else addTemple(blocks, cx, cz, site, settings);
  }
}

export function generateChunk(cx: number, cz: number, settings: WorldSettings, patch?: ChunkPatch) {
  const blocks = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE * WORLD_HEIGHT);
  for (let lx = 0; lx < CHUNK_SIZE; lx++) {
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      const wx = cx * CHUNK_SIZE + lx;
      const wz = cz * CHUNK_SIZE + lz;
      for (let y = 0; y < WORLD_HEIGHT; y++) blocks[blockIndex(lx, y, lz)] = baseBlockAt(wx, y, wz, settings);
    }
  }
  addTrees(blocks, cx, cz, settings);
  addStructures(blocks, cx, cz, settings);
  if (patch) {
    for (const [index, block] of patch.edits) {
      if (index >= 0 && index < blocks.length && Number.isInteger(block)) blocks[index] = block;
    }
  }
  return blocks;
}

export function blockAtGenerated(wx: number, y: number, wz: number, settings: WorldSettings) {
  if (y < 0 || y >= WORLD_HEIGHT) return y < 0 ? BlockId.Bedrock : BlockId.Air;
  return baseBlockAt(wx, y, wz, settings);
}

export function isTransparent(block: BlockId) {
  return block === BlockId.Air || block === BlockId.Water || block === BlockId.Leaves || block === BlockId.Crop || block === BlockId.Torch || block === BlockId.Campfire;
}

export function isCollidable(block: BlockId) {
  return block !== BlockId.Air && block !== BlockId.Water && block !== BlockId.Torch && block !== BlockId.Crop && block !== BlockId.Campfire;
}

export function isBreakable(block: BlockId) {
  return block !== BlockId.Air && block !== BlockId.Water && block !== BlockId.Bedrock && block !== BlockId.Altar;
}
