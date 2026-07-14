/// <reference lib="webworker" />

import { generateChunk } from "./generation.ts";
import { meshChunk, type ChunkMeshData } from "./mesher.ts";
import type { ChunkPatch, WorldSettings } from "./types.ts";

type GenerateMessage = {
  type: "generate";
  requestId: number;
  cx: number;
  cz: number;
  settings: WorldSettings;
  patch?: ChunkPatch;
};

type RemeshMessage = {
  type: "remesh";
  requestId: number;
  cx: number;
  cz: number;
  blocks: Uint8Array;
};

type WorkerMessage = GenerateMessage | RemeshMessage;

function transferables(mesh: ChunkMeshData) {
  return [
    mesh.opaque.positions.buffer, mesh.opaque.normals.buffer, mesh.opaque.uvs.buffer, mesh.opaque.indices.buffer,
    mesh.cutout.positions.buffer, mesh.cutout.normals.buffer, mesh.cutout.uvs.buffer, mesh.cutout.indices.buffer,
    mesh.water.positions.buffer, mesh.water.normals.buffer, mesh.water.uvs.buffer, mesh.water.indices.buffer,
  ];
}

self.onmessage = (event: MessageEvent<WorkerMessage>) => {
  const message = event.data;
  if (message.type === "generate") {
    const blocks = generateChunk(message.cx, message.cz, message.settings, message.patch);
    const mesh = meshChunk(blocks);
    self.postMessage(
      { type: "generated", requestId: message.requestId, cx: message.cx, cz: message.cz, blocks, mesh },
      [blocks.buffer, ...transferables(mesh)],
    );
    return;
  }
  const blocks = new Uint8Array(message.blocks);
  const mesh = meshChunk(blocks);
  self.postMessage(
    { type: "remeshed", requestId: message.requestId, cx: message.cx, cz: message.cz, mesh },
    transferables(mesh),
  );
};

export {};
