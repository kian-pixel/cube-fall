"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_INVENTORY,
  DEFAULT_SPAWN,
  IRON_PICKAXE_MAX_DURABILITY,
  IRON_SWORD_MAX_DURABILITY,
  PICKAXE_MAX_DURABILITY,
  SAVE_KEY_V2,
  SAVE_KEY_V3,
  SAVE_KEY_V4,
  SAVE_KEY_V5,
  SWORD_MAX_DURABILITY,
  WORLD_SIZE,
  applyDeathPenalty,
  addExperience,
  addWorldFeatures,
  attackMob,
  craftItem,
  cropStage,
  createDefaultMobs,
  decodeSave,
  findSafeSpawn,
  generateWorld,
  getMobDrop,
  harvestCrop,
  isNight,
  mineTile,
  nextWeather,
  openRuinChest,
  placeItem,
  plantCrop,
  seededNoise,
  smeltIron,
  type BlockId,
  type CraftKind,
  type GameStats,
  type Inventory,
  type ItemId,
  type MobState,
  type ProgressionState,
  type SaveGameV5,
  type Terrain,
  type Tile,
  type ToolState,
  type WeatherState,
  type WorldDrop,
} from "../game-rules";

type PolygonHit = { x: number; y: number; points: [number, number][] };
type TouchMode = "mine" | "place" | "attack";
type MusicScene = "dawn" | "day" | "night" | "coast" | "highland" | "rain" | "storm";

const TILE_W = 54;
const TILE_H = 28;
const BLOCK_H = 18;

const BLOCKS: { id: BlockId; name: string; color: string; side: string; glyph: string }[] = [
  { id: "grass", name: "草方块", color: "#79b83c", side: "#4f7f30", glyph: "▦" },
  { id: "dirt", name: "泥土", color: "#9d6a3d", side: "#69462f", glyph: "▤" },
  { id: "stone", name: "圆石", color: "#858a88", side: "#575d5b", glyph: "◆" },
  { id: "sand", name: "沙砾", color: "#ddc37a", side: "#a4884d", glyph: "░" },
  { id: "wood", name: "原木", color: "#9a683b", side: "#5c3e27", glyph: "◎" },
  { id: "leaves", name: "树叶", color: "#4d963f", side: "#326b34", glyph: "♣" },
  { id: "coal", name: "煤矿", color: "#4c5151", side: "#292d2d", glyph: "✦" },
  { id: "plank", name: "木板", color: "#bc8446", side: "#75502d", glyph: "≡" },
];

const BLOCK_ICONS: Record<BlockId, string> = {
  grass: "🌱", dirt: "🟫", stone: "🪨", sand: "🏖️", wood: "🪵", leaves: "🍃", coal: "⚫", plank: "▤",
};

const HOTBAR_ITEMS: { id: ItemId; name: string; icon: string; key: string; badge?: string }[] = [
  ...BLOCKS.map((block, index) => ({ id: block.id, name: block.name, icon: BLOCK_ICONS[block.id], key: String(index + 1) })),
  { id: "torch", name: "火把", icon: "🔥", key: "9" },
  { id: "stone_pickaxe", name: "石镐", icon: "⛏️", key: "0", badge: "石" },
  { id: "stone_sword", name: "石剑", icon: "⚔️", key: "Q", badge: "石" },
  { id: "campfire", name: "营火", icon: "🏕️", key: "" },
  { id: "bed", name: "旅行床", icon: "🛏️", key: "" },
  { id: "furnace", name: "熔炉", icon: "♨️", key: "" },
  { id: "chest", name: "储物箱", icon: "📦", key: "" },
  { id: "wheat_seeds", name: "小麦种子", icon: "🌱", key: "G" },
  { id: "iron_pickaxe", name: "铁镐", icon: "⛏️", key: "", badge: "铁" },
  { id: "iron_sword", name: "铁剑", icon: "🗡️", key: "", badge: "铁" },
  { id: "cooked_meat", name: "烤肉", icon: "🍖", key: "E" },
  { id: "bread", name: "面包", icon: "🍞", key: "E" },
];

const MUSIC_LABELS: Record<MusicScene, string> = {
  dawn: "晨雾序曲", day: "方野漫步", night: "星岩低语", coast: "潮汐木笛", highland: "霜峰回声", rain: "雨落苔原", storm: "雷云脉动",
};

const ITEM_NAMES: Partial<Record<ItemId, string>> = Object.fromEntries([
  ...HOTBAR_ITEMS.map((item) => [item.id, item.name]),
  ["raw_meat", "生肉"], ["slime_gel", "史莱姆凝胶"], ["apple", "苹果"],
  ["iron_ore", "铁矿石"], ["iron_ingot", "铁锭"], ["wheat", "小麦"],
]);

const COLORS: Record<Terrain, { top: string; left: string; right: string }> = {
  grass: { top: "#78b83e", left: "#527d32", right: "#416a2c" },
  dirt: { top: "#9f6c40", left: "#73492f", right: "#5d3b28" },
  stone: { top: "#8b918f", left: "#626866", right: "#505654" },
  sand: { top: "#dfc779", left: "#b09758", right: "#927b4a" },
  wood: { top: "#a87543", left: "#754d2d", right: "#603d26" },
  leaves: { top: "#4d9b44", left: "#397d39", right: "#2e6934" },
  coal: { top: "#505655", left: "#383e3d", right: "#292d2d" },
  plank: { top: "#c38b4c", left: "#966336", right: "#754a2b" },
  water: { top: "#4ca5c9", left: "#307da3", right: "#286c91" },
  snow: { top: "#e7f1ee", left: "#b8cbca", right: "#97b1b4" },
};
const IRON_ORE_COLORS = { top: "#9b958d", left: "#6f6963", right: "#5b5651" };

function pointInPoly(px: number, py: number, poly: [number, number][]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function shade(hex: string, factor: number) {
  const v = hex.replace("#", "");
  const r = Math.min(255, Math.round(parseInt(v.slice(0, 2), 16) * factor));
  const g = Math.min(255, Math.round(parseInt(v.slice(2, 4), 16) * factor));
  const b = Math.min(255, Math.round(parseInt(v.slice(4, 6), 16) * factor));
  return `rgb(${r},${g},${b})`;
}

function musicSceneFor(elapsed: number, weather: WeatherState["kind"], biome: string): MusicScene {
  if (weather === "storm") return "storm";
  if (weather === "rain") return "rain";
  if (isNight(elapsed)) return "night";
  const minutes = Math.floor(((elapsed % 180) / 180) * 24 * 60 + 360) % (24 * 60);
  if (minutes < 540) return "dawn";
  if (biome.includes("海岸") || biome.includes("浅海")) return "coast";
  if (biome.includes("高地")) return "highland";
  return "day";
}

export default function Home() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const minimapRef = useRef<HTMLCanvasElement>(null);
  const worldRef = useRef<Tile[][]>(addWorldFeatures(generateWorld()));
  const playerRef = useRef({ x: 20, y: 20, bob: 0 });
  const spawnRef = useRef({ ...DEFAULT_SPAWN });
  const keysRef = useRef(new Set<string>());
  const hitRef = useRef<PolygonHit[]>([]);
  const targetRef = useRef<{ x: number; y: number; inRange: boolean } | null>(null);
  const selectedRef = useRef<ItemId>("grass");
  const inventoryRef = useRef<Inventory>({ ...DEFAULT_INVENTORY });
  const toolRef = useRef<ToolState>({ stonePickaxeDurability: 0, stoneSwordDurability: 0, ironPickaxeDurability: 0, ironSwordDurability: 0 });
  const healthRef = useRef(10);
  const hungerRef = useRef(9);
  const statsRef = useRef<GameStats>({ mined: 0, placed: 0, distance: 0, kills: 0, cooked: 0, smelted: 0, harvested: 0, chests: 0 });
  const progressionRef = useRef<ProgressionState>({ xp: 0, level: 1 });
  const mobsRef = useRef<MobState[]>(createDefaultMobs());
  const dropsRef = useRef<WorldDrop[]>([]);
  const weatherRef = useRef<WeatherState>({ kind: "clear", nextChangeAt: 72, lightning: 0 });
  const audioRef = useRef<AudioContext | null>(null);
  const musicGainRef = useRef<GainNode | null>(null);
  const musicSceneRef = useRef<MusicScene>("dawn");
  const musicPhraseRef = useRef(0);
  const musicNextAtRef = useRef(0);
  const lastRef = useRef(0);
  const elapsedRef = useRef(42);
  const pendingDistanceRef = useRef(0);
  const lastStatsUiRef = useRef(0);
  const survivalTickRef = useRef(0);
  const lastMobSpawnRef = useRef(0);
  const lastLightningRef = useRef(0);
  const lastPlayerAttackRef = useRef(0);
  const [started, setStarted] = useState(false);
  const [hasSave, setHasSave] = useState(false);
  const [paused, setPaused] = useState(false);
  const [crafting, setCrafting] = useState(false);
  const [guide, setGuide] = useState(true);
  const [dead, setDead] = useState(false);
  const [touchMode, setTouchMode] = useState<TouchMode>("mine");
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [musicLabel, setMusicLabel] = useState(MUSIC_LABELS.dawn);
  const [selected, setSelected] = useState<ItemId>("grass");
  const [inventory, setInventory] = useState<Inventory>({ ...DEFAULT_INVENTORY });
  const [tool, setTool] = useState<ToolState>({ stonePickaxeDurability: 0, stoneSwordDurability: 0, ironPickaxeDurability: 0, ironSwordDurability: 0 });
  const [health, setHealth] = useState(10);
  const [hunger, setHunger] = useState(9);
  const [timeLabel, setTimeLabel] = useState("清晨 06:42");
  const [biome, setBiome] = useState("草甸群系");
  const [weather, setWeather] = useState<WeatherState>({ kind: "clear", nextChangeAt: 72, lightning: 0 });
  const [positionLabel, setPositionLabel] = useState({ x: 20, y: 20, z: 4 });
  const [toast, setToast] = useState("世界种子 #7319 · 已生成");
  const [stats, setStats] = useState<GameStats>({ mined: 0, placed: 0, distance: 0, kills: 0, cooked: 0, smelted: 0, harvested: 0, chests: 0 });
  const [progression, setProgression] = useState<ProgressionState>({ xp: 0, level: 1 });
  const gameplayBlocked = paused || crafting || guide || dead;

  const selectedItem = useMemo(() => HOTBAR_ITEMS.find((item) => item.id === selected)!, [selected]);

  const syncInventory = useCallback((next: Inventory) => {
    inventoryRef.current = next;
    setInventory({ ...next });
  }, []);

  const syncTool = useCallback((next: ToolState) => {
    toolRef.current = next;
    setTool({ ...next });
  }, []);

  const syncHealth = useCallback((next: number) => {
    const safe = Math.max(0, Math.min(10, Math.round(next)));
    healthRef.current = safe;
    setHealth(safe);
    if (safe <= 0) {
      keysRef.current.clear();
      setDead(true);
    }
  }, []);

  const syncHunger = useCallback((next: number) => {
    const safe = Math.max(0, Math.min(10, Math.round(next)));
    hungerRef.current = safe;
    setHunger(safe);
  }, []);

  const syncStats = useCallback((updater: (current: GameStats) => GameStats) => {
    const next = updater(statsRef.current);
    statsRef.current = next;
    setStats(next);
  }, []);

  const gainXp = useCallback((amount: number) => {
    const previous = progressionRef.current;
    const next = addExperience(previous, amount);
    progressionRef.current = next;
    setProgression(next);
    return next.level > previous.level;
  }, []);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast((current) => (current === message ? "" : current)), 2100);
  }, []);

  const syncWeather = useCallback((next: WeatherState) => {
    weatherRef.current = next;
    setWeather({ ...next });
  }, []);

  const ensureAudio = useCallback(() => {
    try {
      let context = audioRef.current;
      if (!context || context.state === "closed") {
        context = new AudioContext();
        audioRef.current = context;
        const musicGain = context.createGain();
        musicGain.gain.value = 0;
        musicGain.connect(context.destination);
        musicGainRef.current = musicGain;
      }
      void context.resume();
      return context;
    } catch {
      return null;
    }
  }, []);

  const playSound = useCallback((kind: "mine" | "place" | "attack" | "hurt" | "pickup" | "cook" | "thunder") => {
    if (!soundEnabled) return;
    try {
      const context = ensureAudio();
      if (!context) return;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const settings = {
        mine: [135, 0.055, "square"], place: [210, 0.06, "square"], attack: [92, 0.08, "sawtooth"],
        hurt: [65, 0.13, "sawtooth"], pickup: [520, 0.08, "square"], cook: [330, 0.12, "triangle"],
        thunder: [42, 0.42, "sawtooth"],
      }[kind] as [number, number, OscillatorType];
      oscillator.type = settings[2];
      oscillator.frequency.setValueAtTime(settings[0], context.currentTime);
      oscillator.frequency.exponentialRampToValueAtTime(Math.max(30, settings[0] * 0.72), context.currentTime + settings[1]);
      gain.gain.setValueAtTime(kind === "thunder" ? 0.12 : 0.055, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + settings[1]);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + settings[1]);
    } catch { /* Audio is optional and can be blocked by the browser. */ }
  }, [ensureAudio, soundEnabled]);

  const scheduleMusicPhrase = useCallback((scene: MusicScene, context: AudioContext) => {
    const bus = musicGainRef.current;
    if (!bus) return;
    const score: Record<MusicScene, { notes: number[]; step: number; duration: number; count: number; wave: OscillatorType }> = {
      dawn: { notes: [293.66, 369.99, 440, 554.37, 659.25], step: 1.55, duration: 2.7, count: 4, wave: "triangle" },
      day: { notes: [261.63, 329.63, 392, 493.88, 587.33], step: 1.25, duration: 2.15, count: 5, wave: "triangle" },
      night: { notes: [220, 277.18, 329.63, 415.3, 493.88], step: 1.9, duration: 3.5, count: 4, wave: "sine" },
      coast: { notes: [293.66, 349.23, 440, 523.25, 698.46], step: 1.4, duration: 2.5, count: 5, wave: "sine" },
      highland: { notes: [196, 246.94, 293.66, 392, 493.88], step: 1.6, duration: 2.8, count: 4, wave: "triangle" },
      rain: { notes: [174.61, 220, 261.63, 329.63, 392], step: 1.75, duration: 3.2, count: 4, wave: "sine" },
      storm: { notes: [55, 65.41, 82.41, 98], step: 2.1, duration: 3.8, count: 3, wave: "sawtooth" },
    };
    const arrangement = score[scene];
    const phrase = musicPhraseRef.current++;
    const start = context.currentTime + 0.06;
    for (let index = 0; index < arrangement.count; index++) {
      const roll = seededNoise(phrase, index, scene.length * 37);
      const frequency = arrangement.notes[Math.floor(roll * arrangement.notes.length) % arrangement.notes.length];
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      const filter = context.createBiquadFilter();
      const at = start + index * arrangement.step;
      oscillator.type = arrangement.wave;
      oscillator.frequency.setValueAtTime(frequency, at);
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(scene === "storm" ? 420 : 1450, at);
      envelope.gain.setValueAtTime(0.0001, at);
      envelope.gain.exponentialRampToValueAtTime(scene === "storm" ? 0.09 : 0.16, at + 0.18);
      envelope.gain.exponentialRampToValueAtTime(0.0001, at + arrangement.duration);
      oscillator.connect(filter).connect(envelope).connect(bus);
      oscillator.start(at);
      oscillator.stop(at + arrangement.duration + 0.05);
    }
  }, []);

  const toggleSound = useCallback(() => {
    setSoundEnabled((current) => {
      const next = !current;
      const context = next ? ensureAudio() : audioRef.current;
      if (context && musicGainRef.current) {
        musicGainRef.current.gain.setTargetAtTime(next ? 0.045 : 0.0001, context.currentTime, 0.12);
      }
      return next;
    });
  }, [ensureAudio]);

  const persistGame = useCallback((notify = false) => {
    try {
      const payload: SaveGameV5 = {
        version: 5,
        world: worldRef.current,
        player: playerRef.current,
        spawn: spawnRef.current,
        inventory: inventoryRef.current,
        tool: toolRef.current,
        stats: statsRef.current,
        health: healthRef.current,
        hunger: hungerRef.current,
        elapsed: elapsedRef.current,
        mobs: mobsRef.current,
        drops: dropsRef.current,
        weather: weatherRef.current,
        progression: progressionRef.current,
      };
      localStorage.setItem(SAVE_KEY_V5, JSON.stringify(payload));
      if (notify) showToast("世界已保存到本机");
      return true;
    } catch {
      if (notify) showToast("存档失败：浏览器存储不可用");
      return false;
    }
  }, [showToast]);

  const saveGame = useCallback(() => persistGame(true), [persistGame]);

  const applySave = useCallback((save: SaveGameV5) => {
    worldRef.current = save.world;
    playerRef.current = { ...save.player, bob: 0 };
    spawnRef.current = { ...save.spawn };
    elapsedRef.current = save.elapsed;
    syncInventory(save.inventory);
    syncTool(save.tool);
    syncStats(() => save.stats);
    syncHealth(save.health);
    syncHunger(save.hunger);
    mobsRef.current = save.mobs;
    dropsRef.current = save.drops;
    syncWeather(save.weather);
    progressionRef.current = save.progression;
    setProgression(save.progression);
    setDead(save.health <= 0);
  }, [syncHealth, syncHunger, syncInventory, syncStats, syncTool, syncWeather]);

  const loadGame = useCallback(() => {
    let corruptFound = false;
    try {
      const candidates = [
        { key: SAVE_KEY_V5, version: 5 },
        { key: SAVE_KEY_V4, version: 4 },
        { key: SAVE_KEY_V3, migrated: false },
        { key: SAVE_KEY_V2, migrated: true },
      ];
      for (const candidate of candidates) {
        const raw = localStorage.getItem(candidate.key);
        if (!raw) continue;
        try {
          const decoded = decodeSave(JSON.parse(raw));
          if (!decoded) {
            corruptFound = true;
            continue;
          }
          applySave(decoded.save);
          if (decoded.migrated || candidate.key !== SAVE_KEY_V5) {
            localStorage.setItem(SAVE_KEY_V5, JSON.stringify(decoded.save));
            showToast(corruptFound ? "新存档损坏，已从旧版备份恢复" : "旧存档已安全升级到 V5");
          } else {
            showToast("已继续上次的世界");
          }
          setHasSave(true);
          return true;
        } catch {
          corruptFound = true;
        }
      }
    } catch {
      corruptFound = true;
    }
    if (corruptFound) showToast("存档损坏，已回到安全的新世界");
    return false;
  }, [applySave, showToast]);

  const selectItem = useCallback((id: ItemId) => {
    selectedRef.current = id;
    setSelected(id);
  }, []);

  const eatFood = useCallback(() => {
    const inv = inventoryRef.current;
    if (hungerRef.current >= 10) return showToast("你现在并不饿");
    if (inv.cooked_meat > 0) {
      syncInventory({ ...inv, cooked_meat: inv.cooked_meat - 1 });
      syncHunger(hungerRef.current + 5);
      syncHealth(healthRef.current + 2);
      playSound("pickup");
      return showToast("吃下烤肉 · 生命与饱食度恢复");
    }
    if (inv.bread > 0) {
      syncInventory({ ...inv, bread: inv.bread - 1 });
      syncHunger(hungerRef.current + 4);
      playSound("pickup");
      return showToast("吃下面包 · 饱食度恢复");
    }
    if (inv.apple <= 0) return showToast("背包里没有可食用的食物");
    syncInventory({ ...inv, apple: inv.apple - 1 });
    syncHunger(hungerRef.current + 3);
    syncHealth(healthRef.current + 1);
    playSound("pickup");
    showToast("吃下苹果 · 饱食度恢复");
  }, [playSound, showToast, syncHealth, syncHunger, syncInventory]);

  const craft = useCallback((kind: CraftKind) => {
    if ((kind === "iron_pick" || kind === "iron_sword") && progressionRef.current.level < 2) {
      return showToast("铁器锻造将在等级 2 解锁");
    }
    const result = craftItem(kind, inventoryRef.current, toolRef.current);
    if (result.ok) {
      syncInventory(result.inventory);
      syncTool(result.tool);
      if (kind === "torch") selectItem("torch");
      if (kind === "pick") selectItem("stone_pickaxe");
      if (kind === "sword") selectItem("stone_sword");
      if (kind === "campfire") selectItem("campfire");
      if (kind === "bed") selectItem("bed");
      if (kind === "furnace") selectItem("furnace");
      if (kind === "chest") selectItem("chest");
      if (kind === "iron_pick") selectItem("iron_pickaxe");
      if (kind === "iron_sword") selectItem("iron_sword");
      if (kind === "bread") selectItem("bread");
      playSound("pickup");
    }
    showToast(result.message);
  }, [playSound, selectItem, showToast, syncInventory, syncTool]);

  const findHitAt = useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * canvas.width;
    const y = ((clientY - rect.top) / rect.height) * canvas.height;
    return [...hitRef.current].reverse().find((tile) => pointInPoly(x, y, tile.points)) ?? null;
  }, []);

  const updateTargetAt = useCallback((clientX: number, clientY: number) => {
    const hit = findHitAt(clientX, clientY);
    if (!hit) {
      targetRef.current = null;
      return null;
    }
    const distance = Math.hypot(hit.x - playerRef.current.x, hit.y - playerRef.current.y);
    targetRef.current = { x: hit.x, y: hit.y, inRange: distance <= 4.6 };
    return hit;
  }, [findHitAt]);

  const resolveAttack = useCallback((target: MobState) => {
    const now = performance.now();
    if (now - lastPlayerAttackRef.current < 360) return false;
    lastPlayerAttackRef.current = now;
    const result = attackMob(target, selectedRef.current, inventoryRef.current, toolRef.current);
    syncInventory(result.inventory);
    syncTool(result.tool);
    playSound("attack");
    if (result.killed) {
      const drop = getMobDrop(target.kind, seededNoise(target.id, elapsedRef.current, 41));
      mobsRef.current = mobsRef.current.filter((mob) => mob.id !== target.id);
      dropsRef.current.push({ id: Date.now() + target.id, x: target.x, y: target.y, item: drop.item, amount: drop.amount, bob: 0 });
      syncStats((current) => ({ ...current, kills: current.kills + 1 }));
      const leveled = gainXp(target.kind === "slime" ? 8 : 10);
      showToast(`${target.kind === "slime" ? "史莱姆" : "野猪"}被击败 · 掉落${ITEM_NAMES[drop.item]} ×${drop.amount}${leveled ? " · 等级提升" : ""}`);
    } else {
      mobsRef.current = mobsRef.current.map((mob) => mob.id === target.id ? result.mob : mob);
      showToast(`造成 ${result.damage} 点伤害${result.toolBroke ? " · 武器损坏" : ""}`);
    }
    return true;
  }, [gainXp, playSound, showToast, syncInventory, syncStats, syncTool]);

  const attackNear = useCallback((worldX?: number, worldY?: number) => {
    const originX = worldX ?? playerRef.current.x;
    const originY = worldY ?? playerRef.current.y;
    const target = mobsRef.current
      .map((mob) => ({ mob, aimDistance: Math.hypot(mob.x - originX, mob.y - originY), playerDistance: Math.hypot(mob.x - playerRef.current.x, mob.y - playerRef.current.y) }))
      .filter((entry) => entry.aimDistance <= (worldX === undefined ? 2.4 : 1.25) && entry.playerDistance <= 3.1)
      .sort((a, b) => a.aimDistance - b.aimDistance)[0]?.mob;
    if (!target) {
      showToast("攻击范围内没有目标");
      return false;
    }
    return resolveAttack(target);
  }, [resolveAttack, showToast]);

  const interactNearby = useCallback(() => {
    let nearest: { x: number; y: number; tile: Tile; distance: number } | null = null;
    for (let x = Math.max(0, Math.floor(playerRef.current.x - 2)); x <= Math.min(WORLD_SIZE - 1, Math.ceil(playerRef.current.x + 2)); x++) {
      for (let y = Math.max(0, Math.floor(playerRef.current.y - 2)); y <= Math.min(WORLD_SIZE - 1, Math.ceil(playerRef.current.y + 2)); y++) {
        const tile = worldRef.current[x][y];
        const distance = Math.hypot(x - playerRef.current.x, y - playerRef.current.y);
        if (tile.object && tile.object !== "torch" && distance <= 1.8 && (!nearest || distance < nearest.distance)) nearest = { x, y, tile, distance };
      }
    }
    if (!nearest && selectedRef.current === "wheat_seeds") {
      const x = Math.round(playerRef.current.x);
      const y = Math.round(playerRef.current.y);
      const result = plantCrop(worldRef.current[x][y], inventoryRef.current, elapsedRef.current);
      if (!result.ok) return showToast(result.message);
      worldRef.current[x][y] = result.tile;
      syncInventory(result.inventory);
      playSound("place");
      return showToast(result.message);
    }
    if (!nearest) return showToast("附近没有可以使用的物件");
    if (nearest.tile.object === "crop") {
      const result = harvestCrop(nearest.tile, inventoryRef.current, elapsedRef.current);
      if (!result.ok) return showToast(result.message);
      worldRef.current[nearest.x][nearest.y] = result.tile;
      syncInventory(result.inventory);
      syncStats((current) => ({ ...current, harvested: current.harvested + 1 }));
      const leveled = gainXp(12);
      playSound("pickup");
      return showToast(`${result.message}${leveled ? " · 等级提升" : ""}`);
    }
    if (nearest.tile.object === "furnace") {
      const result = smeltIron(inventoryRef.current);
      if (!result.ok) return showToast(result.message);
      syncInventory(result.inventory);
      syncStats((current) => ({ ...current, smelted: current.smelted + 1 }));
      const leveled = gainXp(10);
      playSound("cook");
      return showToast(`${result.message}${leveled ? " · 等级提升" : ""}`);
    }
    if (nearest.tile.object === "chest") {
      const result = openRuinChest(nearest.tile, inventoryRef.current, seededNoise(nearest.x, nearest.y, 215));
      if (!result.ok) return showToast(result.message);
      worldRef.current[nearest.x][nearest.y] = result.tile;
      syncInventory(result.inventory);
      syncStats((current) => ({ ...current, chests: current.chests + 1 }));
      const leveled = gainXp(24);
      playSound("pickup");
      return showToast(`${result.message}${leveled ? " · 等级提升" : ""}`);
    }
    if (nearest.tile.object === "campfire") {
      if (inventoryRef.current.raw_meat <= 0) return showToast("需要生肉才能在营火上烹饪");
      syncInventory({ ...inventoryRef.current, raw_meat: inventoryRef.current.raw_meat - 1, cooked_meat: inventoryRef.current.cooked_meat + 1 });
      syncStats((current) => ({ ...current, cooked: current.cooked + 1 }));
      playSound("cook");
      return showToast("营火烹饪完成：烤肉 ×1");
    }
    spawnRef.current = { x: nearest.x, y: nearest.y };
    if (isNight(elapsedRef.current)) {
      elapsedRef.current = Math.ceil((elapsedRef.current + 0.001) / 180) * 180;
      syncHunger(hungerRef.current - 1);
      syncWeather({ kind: "clear", nextChangeAt: elapsedRef.current + 65, lightning: 0 });
      playSound("pickup");
      showToast("安睡至清晨 · 出生点已更新");
    } else {
      showToast("出生点已设置在旅行床旁");
    }
  }, [gainXp, playSound, showToast, syncHunger, syncInventory, syncStats, syncWeather]);

  const performActionAt = useCallback((clientX: number, clientY: number, place: boolean) => {
    if (gameplayBlocked || !started) return;
    const hit = updateTargetAt(clientX, clientY);
    if (!hit) return;
    const tile = worldRef.current[hit.x]?.[hit.y];
    if (!tile) return;
    const distance = Math.hypot(hit.x - playerRef.current.x, hit.y - playerRef.current.y);
    if (distance > 4.6) return showToast("太远了，靠近一点");

    if (place) {
      if (distance < 0.8 && selectedRef.current !== "torch") return showToast("不能在自己脚下放置方块");
      const result = placeItem(tile, selectedRef.current, inventoryRef.current);
      if (!result.ok) return showToast(result.message);
      worldRef.current[hit.x][hit.y] = result.tile;
      syncInventory(result.inventory);
      syncStats((current) => ({ ...current, placed: current.placed + 1 }));
      playSound("place");
      showToast(result.message.replace(String(selectedRef.current), ITEM_NAMES[selectedRef.current] || "物件"));
    } else {
      const targetMob = mobsRef.current.find((mob) => Math.hypot(mob.x - hit.x, mob.y - hit.y) <= 1.1 && Math.hypot(mob.x - playerRef.current.x, mob.y - playerRef.current.y) <= 3.1);
      if (targetMob) return resolveAttack(targetMob);
      const result = mineTile(tile, selectedRef.current, inventoryRef.current, toolRef.current);
      if (!result.ok) return showToast(result.message);
      worldRef.current[hit.x][hit.y] = result.tile;
      syncInventory(result.inventory);
      syncTool(result.tool);
      syncStats((current) => ({ ...current, mined: current.mined + 1 }));
      const leveled = result.mined === "iron_ore" ? gainXp(9) : result.mined === "coal" ? gainXp(4) : false;
      const name = result.mined ? ITEM_NAMES[result.mined] : "资源";
      playSound("mine");
      showToast(`${result.message.replace(String(result.mined), name || "资源")}${leveled ? " · 等级提升" : ""}`);
    }
  }, [gainXp, gameplayBlocked, playSound, resolveAttack, showToast, started, syncInventory, syncStats, syncTool, updateTargetAt]);

  useEffect(() => {
    const saved = localStorage.getItem(SAVE_KEY_V5) || localStorage.getItem(SAVE_KEY_V4) || localStorage.getItem(SAVE_KEY_V3) || localStorage.getItem(SAVE_KEY_V2);
    if (!saved) return;
    const timer = window.setTimeout(() => {
      setHasSave(true);
      setToast("检测到本机存档 · 可选择继续");
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(event.key)) event.preventDefault();
      if (event.key === "Escape" && started && !dead) {
        keysRef.current.clear();
        if (crafting) setCrafting(false);
        else if (guide) setGuide(false);
        else setPaused((value) => {
          const next = !value;
          if (next) persistGame(false);
          return next;
        });
        return;
      }
      if (!started || gameplayBlocked) return;
      keysRef.current.add(event.key.toLowerCase());
      if (event.key >= "1" && event.key <= "9") selectItem(HOTBAR_ITEMS[Number(event.key) - 1].id);
      if (event.key === "0") selectItem(inventoryRef.current.iron_pickaxe > 0 ? "iron_pickaxe" : "stone_pickaxe");
      if (event.key.toLowerCase() === "q") selectItem(inventoryRef.current.iron_sword > 0 ? "iron_sword" : "stone_sword");
      if (event.key.toLowerCase() === "g") selectItem("wheat_seeds");
      if (event.key.toLowerCase() === "c") { keysRef.current.clear(); setCrafting(true); }
      if (event.key.toLowerCase() === "e") eatFood();
      if (event.key.toLowerCase() === "f") attackNear();
      if (event.key.toLowerCase() === "r") interactNearby();
    };
    const up = (event: KeyboardEvent) => keysRef.current.delete(event.key.toLowerCase());
    const clearKeys = () => keysRef.current.clear();
    window.addEventListener("keydown", down, { passive: false });
    window.addEventListener("keyup", up);
    window.addEventListener("blur", clearKeys);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", clearKeys);
    };
  }, [attackNear, crafting, dead, eatFood, gameplayBlocked, guide, interactNearby, persistGame, selectItem, started]);

  useEffect(() => {
    if (!started) return;
    const tick = () => {
      const context = audioRef.current;
      const scene = musicSceneFor(elapsedRef.current, weatherRef.current.kind, biome);
      if (scene !== musicSceneRef.current) {
        musicSceneRef.current = scene;
        musicNextAtRef.current = 0;
        setMusicLabel(MUSIC_LABELS[scene]);
      }
      if (!context || context.state === "closed" || !musicGainRef.current) return;
      const volume = soundEnabled ? scene === "storm" ? 0.024 : scene === "night" ? 0.036 : 0.045 : 0.0001;
      musicGainRef.current.gain.setTargetAtTime(volume, context.currentTime, 0.35);
      if (!soundEnabled || context.state !== "running" || context.currentTime < musicNextAtRef.current) return;
      scheduleMusicPhrase(scene, context);
      const phraseLength = scene === "storm" ? 7.6 : scene === "night" || scene === "rain" ? 8.2 : 7.1;
      musicNextAtRef.current = context.currentTime + phraseLength;
    };
    tick();
    const timer = window.setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [biome, scheduleMusicPhrase, soundEnabled, started]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.imageSmoothingEnabled = false;

    const drawDiamond = (ctx: CanvasRenderingContext2D, points: [number, number][], fill: string, stroke = "rgba(20,26,24,.35)") => {
      ctx.beginPath();
      ctx.moveTo(...points[0]);
      points.slice(1).forEach((p) => ctx.lineTo(...p));
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    };

    const resize = () => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.floor(canvas.clientWidth * ratio);
      canvas.height = Math.floor(canvas.clientHeight * ratio);
    };
    resize();
    window.addEventListener("resize", resize);
    let animation = 0;

    const frame = (now: number) => {
      const dt = Math.min(0.04, (now - (lastRef.current || now)) / 1000);
      lastRef.current = now;
      if (started && !gameplayBlocked) elapsedRef.current += dt;

      const p = playerRef.current;
      if (started && !gameplayBlocked) {
        let vx = 0;
        let vy = 0;
        const keys = keysRef.current;
        if (keys.has("w") || keys.has("arrowup")) { vx -= 1; vy -= 1; }
        if (keys.has("s") || keys.has("arrowdown")) { vx += 1; vy += 1; }
        if (keys.has("a") || keys.has("arrowleft")) { vx -= 1; vy += 1; }
        if (keys.has("d") || keys.has("arrowright")) { vx += 1; vy -= 1; }
        const length = Math.hypot(vx, vy) || 1;
        const currentTile = worldRef.current[Math.round(p.x)]?.[Math.round(p.y)];
        const speed = (keys.has("shift") ? 5.2 : 3.25) * (currentTile?.terrain === "water" ? 0.48 : 1);
        const nextX = Math.max(1.5, Math.min(WORLD_SIZE - 2.5, p.x + (vx / length) * speed * dt));
        const nextY = Math.max(1.5, Math.min(WORLD_SIZE - 2.5, p.y + (vy / length) * speed * dt));
        const nextTile = worldRef.current[Math.round(nextX)]?.[Math.round(nextY)];
        const heightDelta = Math.abs((nextTile?.height || 1) - (currentTile?.height || 1));
        if (heightDelta <= 2) {
          if (vx || vy) pendingDistanceRef.current += speed * dt;
          p.x = nextX;
          p.y = nextY;
        }
        if (now - lastStatsUiRef.current > 500 && pendingDistanceRef.current > 0) {
          const travelled = pendingDistanceRef.current;
          pendingDistanceRef.current = 0;
          lastStatsUiRef.current = now;
          syncStats((current) => ({ ...current, distance: current.distance + travelled }));
        }
        p.bob = (vx || vy) ? Math.sin(now * 0.012) * 2 : 0;

        const changedWeather = nextWeather(weatherRef.current, elapsedRef.current, seededNoise(Math.floor(elapsedRef.current / 12), 7, 93));
        if (changedWeather !== weatherRef.current) {
          syncWeather(changedWeather);
          showToast(changedWeather.kind === "clear" ? "天空放晴了" : changedWeather.kind === "rain" ? "细雨开始落下" : "暴风雨正在逼近");
        }
        const dangerTime = isNight(elapsedRef.current) || weatherRef.current.kind === "storm";

        mobsRef.current.forEach((mob) => {
          mob.attackCooldown = Math.max(0, mob.attackCooldown - dt);
          mob.hitFlash = Math.max(0, mob.hitFlash - dt);
          const distanceToPlayer = Math.hypot(p.x - mob.x, p.y - mob.y);
          if (mob.kind === "slime" && (dangerTime || mob.hostile) && distanceToPlayer < 9) {
            mob.hostile = true;
            mob.dx = ((p.x - mob.x) / Math.max(0.1, distanceToPlayer)) * 0.78;
            mob.dy = ((p.y - mob.y) / Math.max(0.1, distanceToPlayer)) * 0.78;
            if (distanceToPlayer < 0.9 && mob.attackCooldown <= 0) {
              mob.attackCooldown = 1.45;
              syncHealth(healthRef.current - 1);
              playSound("hurt");
              showToast("史莱姆对你造成了 1 点伤害");
            }
          } else if (mob.kind === "boar" && mob.hostile && distanceToPlayer < 6) {
            mob.dx = ((mob.x - p.x) / Math.max(0.1, distanceToPlayer)) * 0.72;
            mob.dy = ((mob.y - p.y) / Math.max(0.1, distanceToPlayer)) * 0.72;
          } else if (seededNoise(Math.floor(now / 1600), mob.id, 99) > 0.91) {
            mob.dx = (seededNoise(mob.id, Math.floor(now / 900), 3) - 0.5) * 0.5;
            mob.dy = (seededNoise(Math.floor(now / 900), mob.id, 5) - 0.5) * 0.5;
          }
          const nextMobX = Math.max(2, Math.min(WORLD_SIZE - 3, mob.x + mob.dx * dt));
          const nextMobY = Math.max(2, Math.min(WORLD_SIZE - 3, mob.y + mob.dy * dt));
          const currentMobTile = worldRef.current[Math.round(mob.x)]?.[Math.round(mob.y)];
          const nextMobTile = worldRef.current[Math.round(nextMobX)]?.[Math.round(nextMobY)];
          if (nextMobTile && nextMobTile.terrain !== "water" && Math.abs(nextMobTile.height - (currentMobTile?.height || nextMobTile.height)) <= 2) {
            mob.x = nextMobX; mob.y = nextMobY;
          } else { mob.dx *= -1; mob.dy *= -1; }
        });

        const slimeCount = mobsRef.current.filter((mob) => mob.kind === "slime").length;
        if (dangerTime && slimeCount < 6 && now - lastMobSpawnRef.current > 15000) {
          lastMobSpawnRef.current = now;
          const angle = seededNoise(Math.floor(now / 1000), slimeCount, 13) * Math.PI * 2;
          const sx = Math.round(Math.max(3, Math.min(WORLD_SIZE - 4, p.x + Math.cos(angle) * 7)));
          const sy = Math.round(Math.max(3, Math.min(WORLD_SIZE - 4, p.y + Math.sin(angle) * 7)));
          const spawnTile = worldRef.current[sx]?.[sy];
          if (spawnTile && spawnTile.terrain !== "water") {
            mobsRef.current.push({ id: Date.now(), x: sx, y: sy, dx: 0, dy: 0, kind: "slime", health: 4, maxHealth: 4, hostile: true, attackCooldown: 1, hitFlash: 0 });
            showToast("黑暗中出现了一只史莱姆");
          }
        }

        const collected = dropsRef.current.filter((drop) => Math.hypot(drop.x - p.x, drop.y - p.y) < 0.9);
        if (collected.length) {
          const nextInventory = { ...inventoryRef.current };
          collected.forEach((drop) => { nextInventory[drop.item] += drop.amount; });
          dropsRef.current = dropsRef.current.filter((drop) => !collected.some((picked) => picked.id === drop.id));
          syncInventory(nextInventory);
          playSound("pickup");
          showToast(`拾取 ${ITEM_NAMES[collected[0].item]} ×${collected.reduce((sum, drop) => sum + drop.amount, 0)}`);
        }

        if (weatherRef.current.kind === "storm" && now - lastLightningRef.current > 6500 + seededNoise(Math.floor(now / 1000), 4, 22) * 5000) {
          lastLightningRef.current = now;
          weatherRef.current.lightning = 1;
          playSound("thunder");
        }
        weatherRef.current.lightning = Math.max(0, weatherRef.current.lightning - dt * 3.8);
      }

      const cycle = (elapsedRef.current % 180) / 180;
      const sun = Math.max(0.18, Math.sin(cycle * Math.PI * 2 - Math.PI / 2) * 0.5 + 0.55);
      const weatherShade = weatherRef.current.kind === "clear" ? 1 : weatherRef.current.kind === "rain" ? 0.82 : 0.68;
      const light = (0.42 + sun * 0.58) * weatherShade;
      const skyTop = weatherRef.current.kind === "storm" ? "#303b46" : weatherRef.current.kind === "rain" ? "#5f7880" : sun > 0.42 ? "#67a8b9" : "#182343";
      const skyBottom = weatherRef.current.kind === "storm" ? "#606a69" : weatherRef.current.kind === "rain" ? "#87958e" : sun > 0.42 ? "#d7c990" : "#3b3959";
      const gradient = context.createLinearGradient(0, 0, 0, canvas.height);
      gradient.addColorStop(0, skyTop);
      gradient.addColorStop(1, skyBottom);
      context.fillStyle = gradient;
      context.fillRect(0, 0, canvas.width, canvas.height);

      const scale = canvas.width < 900 ? 0.78 : 1;
      const tw = TILE_W * scale;
      const th = TILE_H * scale;
      const bh = BLOCK_H * scale;
      const centerX = canvas.width * 0.5;
      const centerY = canvas.height * (canvas.width < 700 ? 0.39 : 0.43);
      const project = (x: number, y: number, z: number) => ({
        x: centerX + ((x - p.x) - (y - p.y)) * tw / 2,
        y: centerY + ((x - p.x) + (y - p.y)) * th / 2 - z * bh,
      });

      hitRef.current = [];
      const radius = canvas.width < 700 ? 10 : 14;
      const minX = Math.max(0, Math.floor(p.x - radius));
      const maxX = Math.min(WORLD_SIZE - 1, Math.ceil(p.x + radius));
      const minY = Math.max(0, Math.floor(p.y - radius));
      const maxY = Math.min(WORLD_SIZE - 1, Math.ceil(p.y + radius));
      const visibleLights: { x: number; y: number; power: number }[] = [];
      for (let tx = minX; tx <= maxX; tx++) {
        for (let ty = minY; ty <= maxY; ty++) {
          const object = worldRef.current[tx][ty].object;
          if (object === "torch" || object === "campfire") visibleLights.push({ x: tx, y: ty, power: object === "campfire" ? 1.25 : 1 });
        }
      }
      const lightAt = (x: number, y: number) => {
        let torchLight = 0;
        for (const torchPosition of visibleLights) {
          const glow = Math.max(0, 1 - Math.hypot(x - torchPosition.x, y - torchPosition.y) / (5.5 * torchPosition.power));
          torchLight = Math.max(torchLight, glow);
        }
        return Math.min(1.25, light + (1 - sun) * torchLight * 0.95);
      };

      for (let sum = minX + minY; sum <= maxX + maxY; sum++) {
        for (let x = minX; x <= maxX; x++) {
          const y = sum - x;
          if (y < minY || y > maxY) continue;
          const tile = worldRef.current[x][y];
          const z = tile.height;
          const top = project(x, y, z);
          if (top.x < -tw || top.x > canvas.width + tw || top.y < -120 || top.y > canvas.height + 120) continue;
          const tileLight = lightAt(x, y);
          const colors = tile.oreType === "iron" ? IRON_ORE_COLORS : COLORS[tile.ore ? "coal" : tile.terrain];
          const pts: [number, number][] = [
            [top.x, top.y - th / 2], [top.x + tw / 2, top.y],
            [top.x, top.y + th / 2], [top.x - tw / 2, top.y],
          ];
          const bottom = top.y + Math.max(bh, z * bh * 0.62);
          drawDiamond(context, [[top.x - tw / 2, top.y], [top.x, top.y + th / 2], [top.x, bottom + th / 2], [top.x - tw / 2, bottom]], shade(colors.left, tileLight));
          drawDiamond(context, [[top.x + tw / 2, top.y], [top.x, top.y + th / 2], [top.x, bottom + th / 2], [top.x + tw / 2, bottom]], shade(colors.right, tileLight));
          drawDiamond(context, pts, shade(colors.top, tileLight));

          if (tile.terrain === "grass" && seededNoise(x, y, 4) > 0.52) {
            context.fillStyle = shade("#477a31", tileLight);
            context.fillRect(top.x - 6 * scale, top.y - 1, 3 * scale, 4 * scale);
            context.fillRect(top.x + 5 * scale, top.y + 2, 2 * scale, 3 * scale);
          }
          if (tile.terrain === "water") {
            context.strokeStyle = `rgba(207,240,237,${0.35 + sun * 0.25})`;
            context.beginPath();
            context.moveTo(top.x - tw * 0.24, top.y);
            context.lineTo(top.x, top.y + th * 0.24);
            context.stroke();
          }
          if (tile.tree) {
            const trunk = project(x, y, z + 1.5);
            context.fillStyle = shade("#6e492d", tileLight);
            context.fillRect(trunk.x - 4 * scale, trunk.y, 8 * scale, 24 * scale);
            const crown = project(x, y, z + 3.15);
            drawDiamond(context, [[crown.x, crown.y - 18 * scale], [crown.x + 24 * scale, crown.y], [crown.x, crown.y + 18 * scale], [crown.x - 24 * scale, crown.y]], shade("#4d913b", tileLight));
            context.fillStyle = shade("#397331", tileLight);
            context.fillRect(crown.x - 18 * scale, crown.y, 36 * scale, 24 * scale);
          }
          if (tile.object === "torch") {
            const torchPoint = project(x, y, z + 0.9);
            const glow = context.createRadialGradient(torchPoint.x, torchPoint.y - 8 * scale, 0, torchPoint.x, torchPoint.y - 8 * scale, 26 * scale);
            glow.addColorStop(0, "rgba(255,220,111,.55)");
            glow.addColorStop(1, "rgba(255,174,54,0)");
            context.fillStyle = glow;
            context.fillRect(torchPoint.x - 28 * scale, torchPoint.y - 36 * scale, 56 * scale, 56 * scale);
            context.fillStyle = "#704526";
            context.fillRect(torchPoint.x - 2 * scale, torchPoint.y - 3 * scale, 4 * scale, 15 * scale);
            context.fillStyle = now % 240 < 120 ? "#ffd45b" : "#ff9c39";
            context.fillRect(torchPoint.x - 4 * scale, torchPoint.y - 10 * scale, 8 * scale, 8 * scale);
          } else if (tile.object === "campfire") {
            const fire = project(x, y, z + 0.5);
            const glow = context.createRadialGradient(fire.x, fire.y - 5 * scale, 0, fire.x, fire.y - 5 * scale, 42 * scale);
            glow.addColorStop(0, "rgba(255,195,75,.62)"); glow.addColorStop(1, "rgba(255,120,36,0)");
            context.fillStyle = glow; context.fillRect(fire.x - 44 * scale, fire.y - 46 * scale, 88 * scale, 88 * scale);
            context.fillStyle = "#5f3925";
            context.fillRect(fire.x - 12 * scale, fire.y + 3 * scale, 24 * scale, 5 * scale);
            context.fillRect(fire.x - 3 * scale, fire.y - 3 * scale, 6 * scale, 17 * scale);
            context.fillStyle = now % 220 < 110 ? "#ffd35b" : "#ff7a32";
            context.fillRect(fire.x - 7 * scale, fire.y - 14 * scale, 14 * scale, 16 * scale);
            context.fillStyle = "#fff1a1"; context.fillRect(fire.x - 3 * scale, fire.y - 10 * scale, 6 * scale, 8 * scale);
          } else if (tile.object === "bed") {
            const bedPoint = project(x, y, z + 0.35);
            drawDiamond(context, [[bedPoint.x, bedPoint.y - 8 * scale], [bedPoint.x + 22 * scale, bedPoint.y], [bedPoint.x, bedPoint.y + 8 * scale], [bedPoint.x - 22 * scale, bedPoint.y]], shade("#b95d54", tileLight));
            context.fillStyle = shade("#6c3934", tileLight); context.fillRect(bedPoint.x - 17 * scale, bedPoint.y, 34 * scale, 8 * scale);
            context.fillStyle = "#e9dfc8"; context.fillRect(bedPoint.x - 11 * scale, bedPoint.y - 5 * scale, 10 * scale, 5 * scale);
          } else if (tile.object === "furnace") {
            const fp = project(x, y, z + 0.55);
            context.fillStyle = shade("#68706d", tileLight); context.fillRect(fp.x - 13 * scale, fp.y - 14 * scale, 26 * scale, 22 * scale);
            context.fillStyle = shade("#343a38", tileLight); context.fillRect(fp.x - 8 * scale, fp.y - 6 * scale, 16 * scale, 10 * scale);
            context.fillStyle = "#e57b35"; context.fillRect(fp.x - 4 * scale, fp.y - 3 * scale, 8 * scale, 5 * scale);
          } else if (tile.object === "chest") {
            const cp = project(x, y, z + 0.45);
            context.fillStyle = shade(tile.ruinChest ? "#7d6846" : "#a66b32", tileLight); context.fillRect(cp.x - 14 * scale, cp.y - 10 * scale, 28 * scale, 18 * scale);
            context.fillStyle = shade("#523b27", tileLight); context.fillRect(cp.x - 14 * scale, cp.y - 3 * scale, 28 * scale, 4 * scale);
            context.fillStyle = tile.chestLooted ? "#6c7771" : "#e4be56"; context.fillRect(cp.x - 2 * scale, cp.y - 1 * scale, 4 * scale, 7 * scale);
          } else if (tile.object === "crop") {
            const stage = cropStage(tile, elapsedRef.current);
            const crop = project(x, y, z + 0.2);
            context.fillStyle = stage >= 3 ? "#d8b24f" : stage === 2 ? "#9fb54a" : "#60943e";
            const height = (5 + stage * 4) * scale;
            for (const offset of [-8, 0, 8]) context.fillRect(crop.x + offset * scale - scale, crop.y - height, 3 * scale, height + 4 * scale);
          }
          if (targetRef.current?.x === x && targetRef.current?.y === y) {
            context.beginPath();
            context.moveTo(...pts[0]);
            pts.slice(1).forEach((point) => context.lineTo(...point));
            context.closePath();
            context.strokeStyle = targetRef.current.inRange ? "#f6df70" : "#e45f55";
            context.lineWidth = 3 * scale;
            context.stroke();
          }
          hitRef.current.push({ x, y, points: pts });

          const mobsOnTile = mobsRef.current.filter((mob) => Math.round(mob.x) === x && Math.round(mob.y) === y);
          mobsOnTile.forEach((mob) => {
            const mp = project(mob.x, mob.y, z + 0.45);
            const color = mob.hitFlash > 0 ? "#fff1d1" : mob.kind === "slime" ? mob.hostile ? "#8ada63" : "#74c98a" : "#b96958";
            context.fillStyle = shade(color, tileLight);
            context.fillRect(mp.x - 10 * scale, mp.y - 14 * scale, 20 * scale, 16 * scale);
            context.fillStyle = "#17201f";
            context.fillRect(mp.x - 6 * scale, mp.y - 9 * scale, 3 * scale, 3 * scale);
            context.fillRect(mp.x + 3 * scale, mp.y - 9 * scale, 3 * scale, 3 * scale);
            if (mob.hostile) {
              context.fillStyle = "rgba(20,24,23,.82)"; context.fillRect(mp.x - 11 * scale, mp.y - 21 * scale, 22 * scale, 4 * scale);
              context.fillStyle = "#db6657"; context.fillRect(mp.x - 10 * scale, mp.y - 20 * scale, 20 * scale * (mob.health / mob.maxHealth), 2 * scale);
            }
          });
          const dropsOnTile = dropsRef.current.filter((drop) => Math.round(drop.x) === x && Math.round(drop.y) === y);
          dropsOnTile.forEach((drop) => {
            drop.bob = Math.sin(now * 0.005 + drop.id) * 2;
            const dp = project(drop.x, drop.y, z + 0.48);
            const dropColor = drop.item === "raw_meat" ? "#c96a58" : drop.item === "slime_gel" ? "#72d58b" : drop.item === "iron_ore" ? "#b7aaa0" : "#e0b556";
            context.fillStyle = dropColor; context.fillRect(dp.x - 5 * scale, dp.y - 9 * scale + drop.bob, 10 * scale, 10 * scale);
            context.strokeStyle = "rgba(255,255,255,.55)"; context.strokeRect(dp.x - 5 * scale, dp.y - 9 * scale + drop.bob, 10 * scale, 10 * scale);
          });
        }
      }

      const playerTile = worldRef.current[Math.round(p.x)]?.[Math.round(p.y)];
      const pp = project(p.x, p.y, (playerTile?.height || 2) + 0.72);
      const playerLight = lightAt(p.x, p.y);
      context.fillStyle = "rgba(17,24,23,.28)";
      context.beginPath();
      context.ellipse(pp.x, pp.y + 18 * scale, 13 * scale, 6 * scale, 0, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = shade("#273c3b", playerLight);
      context.fillRect(pp.x - 7 * scale, pp.y - 9 * scale + p.bob, 14 * scale, 20 * scale);
      context.fillStyle = shade("#d79b6b", playerLight);
      context.fillRect(pp.x - 7 * scale, pp.y - 22 * scale + p.bob, 14 * scale, 13 * scale);
      context.fillStyle = "#18201f";
      context.fillRect(pp.x - 4 * scale, pp.y - 18 * scale + p.bob, 3 * scale, 3 * scale);
      context.fillStyle = "#e2a62f";
      context.fillRect(pp.x + 8 * scale, pp.y - 5 * scale + p.bob, 4 * scale, 16 * scale);

      if (weatherRef.current.kind !== "clear") {
        context.save();
        context.strokeStyle = weatherRef.current.kind === "storm" ? "rgba(196,220,224,.38)" : "rgba(214,235,232,.28)";
        context.lineWidth = weatherRef.current.kind === "storm" ? 2 : 1;
        const rainCount = weatherRef.current.kind === "storm" ? 95 : 58;
        for (let i = 0; i < rainCount; i++) {
          const rx = (i * 97 + now * 0.23) % (canvas.width + 120) - 60;
          const ry = (i * 61 + now * 0.48) % canvas.height;
          context.beginPath(); context.moveTo(rx, ry); context.lineTo(rx - 10 * scale, ry + 24 * scale); context.stroke();
        }
        context.restore();
      }
      if (weatherRef.current.lightning > 0) {
        context.fillStyle = `rgba(232,242,255,${weatherRef.current.lightning * 0.58})`;
        context.fillRect(0, 0, canvas.width, canvas.height);
      }

      const px = Math.round(p.x);
      const py = Math.round(p.y);
      const tile = worldRef.current[px]?.[py];
      const nextBiome = tile?.terrain === "water" ? "浅海群系" : tile?.terrain === "sand" ? "金色海岸" : tile?.height >= 5 ? "霜岩高地" : "草甸群系";
      if (now % 700 < 24) {
        setBiome(nextBiome);
        setPositionLabel({ x: px, y: py, z: tile?.height || 0 });
        const totalMinutes = Math.floor(cycle * 24 * 60 + 360) % (24 * 60);
        const hours = Math.floor(totalMinutes / 60);
        const mins = totalMinutes % 60;
        const period = hours < 6 ? "深夜" : hours < 9 ? "清晨" : hours < 17 ? "白昼" : hours < 20 ? "黄昏" : "夜晚";
        setTimeLabel(`${period} ${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`);
      }

      if (minimapRef.current && now % 500 < 24) {
        const mini = minimapRef.current;
        const mc = mini.getContext("2d");
        if (mc) {
          const cell = mini.width / WORLD_SIZE;
          worldRef.current.forEach((column, x) => column.forEach((t, y) => {
            mc.fillStyle = COLORS[t.terrain].top;
            mc.fillRect(x * cell, y * cell, Math.ceil(cell), Math.ceil(cell));
            if (t.ruinChest && !t.chestLooted) {
              mc.fillStyle = "#f0c44f";
              mc.fillRect(x * cell, y * cell, Math.max(2, cell), Math.max(2, cell));
            }
          }));
          mc.fillStyle = "#fff4a8";
          mc.fillRect(p.x * cell - 2, p.y * cell - 2, 5, 5);
        }
      }

      animation = requestAnimationFrame(frame);
    };
    animation = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(animation);
      window.removeEventListener("resize", resize);
    };
  }, [gameplayBlocked, playSound, showToast, started, syncHealth, syncInventory, syncStats, syncWeather]);

  useEffect(() => {
    if (!started || gameplayBlocked) return;
    const timer = window.setInterval(() => {
      survivalTickRef.current += 1;
      if (hungerRef.current <= 0) {
        syncHealth(healthRef.current - 1);
      } else if (survivalTickRef.current % 7 === 0) {
        syncHunger(hungerRef.current - 1);
      }
    }, 6000);
    return () => clearInterval(timer);
  }, [gameplayBlocked, started, syncHealth, syncHunger]);

  useEffect(() => {
    if (!started) return;
    const saveTimer = window.setInterval(() => persistGame(false), 20000);
    const saveBeforeLeaving = () => persistGame(false);
    const saveWhenHidden = () => { if (document.visibilityState === "hidden") persistGame(false); };
    window.addEventListener("pagehide", saveBeforeLeaving);
    window.addEventListener("beforeunload", saveBeforeLeaving);
    document.addEventListener("visibilitychange", saveWhenHidden);
    return () => {
      clearInterval(saveTimer);
      window.removeEventListener("pagehide", saveBeforeLeaving);
      window.removeEventListener("beforeunload", saveBeforeLeaving);
      document.removeEventListener("visibilitychange", saveWhenHidden);
    };
  }, [persistGame, started]);

  const startTouchMove = (key: string, event: React.PointerEvent<HTMLButtonElement>) => {
    if (gameplayBlocked) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    keysRef.current.add(key);
  };

  const stopTouchMove = (key: string) => keysRef.current.delete(key);

  const respawn = () => {
    const penalty = applyDeathPenalty(inventoryRef.current);
    const spawn = findSafeSpawn(worldRef.current, spawnRef.current);
    spawnRef.current = spawn;
    playerRef.current = { ...spawn, bob: 0 };
    syncInventory(penalty.inventory);
    syncHealth(10);
    syncHunger(8);
    setDead(false);
    persistGame(false);
    showToast(penalty.lost > 0 ? `已重生 · 遗失普通材料 ${penalty.lost} 件` : "已在出生点重生");
  };

  return (
    <main className="game-shell">
      <canvas
        ref={canvasRef}
        className="world-canvas"
        data-testid="world-canvas"
        aria-label="方界纪元像素世界游戏画布"
        onPointerMove={(event) => updateTargetAt(event.clientX, event.clientY)}
        onPointerLeave={() => { targetRef.current = null; }}
        onPointerDown={(event) => {
          if (event.pointerType === "touch") {
            event.preventDefault();
            if (touchMode === "attack") {
              const hit = updateTargetAt(event.clientX, event.clientY);
              if (hit) attackNear(hit.x, hit.y);
            } else {
              performActionAt(event.clientX, event.clientY, touchMode === "place");
            }
          } else {
            performActionAt(event.clientX, event.clientY, event.button === 2);
          }
        }}
        onContextMenu={(event) => event.preventDefault()}
      />

      <header className="topbar pixel-panel">
        <div className="brand">
          <span className="brand-cube" aria-hidden="true">◆</span>
          <div><strong>方界纪元</strong><small>CUBEFALL · 生存世界</small></div>
        </div>
        <div className="world-status" aria-live="polite">
          <span><i className="sun-dot" />{timeLabel}</span>
          <span>⌖ {biome}</span>
          <span>{weather.kind === "clear" ? "☀ 晴朗" : weather.kind === "rain" ? "☂ 细雨" : "ϟ 暴风雨"}</span>
          <span className="desktop-only">♫ {soundEnabled ? musicLabel : "音乐已静音"}</span>
          <span className="desktop-only">XYZ {positionLabel.x} / {positionLabel.y} / {positionLabel.z}</span>
        </div>
        <div className="top-actions">
          <button onClick={() => { keysRef.current.clear(); setGuide(true); }} aria-label="打开操作指南">?</button>
          <button onClick={toggleSound} aria-label={soundEnabled ? "关闭音乐与音效" : "开启音乐与音效"} title={soundEnabled ? `正在播放：${musicLabel}` : "音乐与音效已关闭"}>{soundEnabled ? "♫" : "×"}</button>
          <button onClick={saveGame} aria-label="保存世界">▣</button>
          <button onClick={() => { keysRef.current.clear(); setPaused((value) => { const next = !value; if (next) persistGame(false); return next; }); }} aria-label="暂停游戏">Ⅱ</button>
        </div>
      </header>

      <section className="vitals pixel-panel" aria-label="生存状态">
        <div className="vital-row"><span className="vital-label">生命</span><div className="pips hearts">{Array.from({ length: 10 }, (_, i) => <i key={i} className={i < health ? "full" : ""}>♥</i>)}</div></div>
        <div className="vital-row"><span className="vital-label">饱食</span><div className="pips food">{Array.from({ length: 10 }, (_, i) => <i key={i} className={i < hunger ? "full" : ""}>●</i>)}</div></div>
        <div className="level-strip"><span>等级 {progression.level}</span><b>{progression.xp} XP</b></div>
        <button className="eat-button" onClick={eatFood}>进食 <b>烤肉×{inventory.cooked_meat} · 面包×{inventory.bread} · 苹果×{inventory.apple}</b></button>
      </section>

      <aside className="quest-panel pixel-panel desktop-only">
        <div className="panel-title"><span>远行日志</span><small>{Math.min(5, Number(stats.mined >= 5) + Number(stats.kills >= 1) + Number(stats.smelted >= 1) + Number(stats.harvested >= 1) + Number(stats.chests >= 1))}/5</small></div>
        <div className={`quest ${stats.mined >= 5 ? "done" : ""}`}><i>{stats.mined >= 5 ? "✓" : "1"}</i><div><b>立足方界</b><small>采集资源 {Math.min(5, stats.mined)}/5</small></div></div>
        <div className={`quest ${stats.kills >= 1 ? "done" : ""}`}><i>{stats.kills >= 1 ? "✓" : "2"}</i><div><b>守夜人</b><small>击败生物 {Math.min(1, stats.kills)}/1</small></div></div>
        <div className={`quest ${stats.smelted >= 1 ? "done" : ""}`}><i>{stats.smelted >= 1 ? "✓" : "3"}</i><div><b>铁器时代</b><small>熔炼铁锭 {Math.min(1, stats.smelted)}/1</small></div></div>
        <div className={`quest ${stats.harvested >= 1 ? "done" : ""}`}><i>{stats.harvested >= 1 ? "✓" : "4"}</i><div><b>第一穗麦</b><small>收获成熟小麦 {Math.min(1, stats.harvested)}/1</small></div></div>
        <div className={`quest ${stats.chests >= 1 ? "done" : ""}`}><i>{stats.chests >= 1 ? "✓" : "5"}</i><div><b>遗迹寻踪</b><small>开启遗迹宝箱 {Math.min(1, stats.chests)}/1</small></div></div>
        <div className="loot-row"><span>铁锭 {inventory.iron_ingot}</span><span>小麦 {inventory.wheat}</span><span>凝胶 {inventory.slime_gel}</span></div>
        <div className="mini-wrap"><canvas ref={minimapRef} width="126" height="126" aria-label="世界小地图"/><span>地图 · 北 ↑</span></div>
      </aside>

      <div className={`toast ${toast ? "show" : ""}`} role="status">{toast}</div>
      <div className="crosshair" aria-hidden="true"><i/><i/></div>

      <section className="hotbar-wrap">
        <button className="craft-button pixel-panel" aria-label="打开工作台" onClick={() => { keysRef.current.clear(); setCrafting(true); }}><span>⚒</span><b>工作台</b><small>C</small></button>
        <div className="hotbar pixel-panel" aria-label="快捷物品栏">
          {HOTBAR_ITEMS.map((item) => {
            const durability = item.id === "stone_pickaxe" ? tool.stonePickaxeDurability : item.id === "iron_pickaxe" ? tool.ironPickaxeDurability : item.id === "stone_sword" ? tool.stoneSwordDurability : item.id === "iron_sword" ? tool.ironSwordDurability : null;
            const maximum = item.id === "stone_pickaxe" ? PICKAXE_MAX_DURABILITY : item.id === "iron_pickaxe" ? IRON_PICKAXE_MAX_DURABILITY : item.id === "stone_sword" ? SWORD_MAX_DURABILITY : item.id === "iron_sword" ? IRON_SWORD_MAX_DURABILITY : 1;
            const empty = inventory[item.id] <= 0;
            return (
              <button key={item.id} className={`${selected === item.id ? "selected " : ""}${empty ? "empty" : ""}`} onClick={() => selectItem(item.id)} aria-label={`选择${item.name}${empty ? "，当前无库存" : ""}`}>
                <span className="slot-key">{item.key}</span>
                <i className={`item-picture item-${item.id}`} aria-hidden="true">{item.icon}</i>
                {item.badge && <span className="item-grade">{item.badge}</span>}
                <b>{inventory[item.id]}</b>
                {durability !== null && !empty && <span className="durability-meter" aria-hidden="true"><span style={{ width: `${Math.max(0, Math.min(100, durability / maximum * 100))}%` }} /></span>}
              </button>
            );
          })}
        </div>
        <div className="selected-label"><b>{selectedItem.name}</b><span>{selected === "stone_pickaxe" ? `耐久 ${tool.stonePickaxeDurability}/${PICKAXE_MAX_DURABILITY}` : selected === "iron_pickaxe" ? `耐久 ${tool.ironPickaxeDurability}/${IRON_PICKAXE_MAX_DURABILITY}` : selected === "stone_sword" ? `耐久 ${tool.stoneSwordDurability}/${SWORD_MAX_DURABILITY} · F 攻击` : selected === "iron_sword" ? `耐久 ${tool.ironSwordDurability}/${IRON_SWORD_MAX_DURABILITY} · F 攻击` : selected === "wheat_seeds" ? "R 在脚下播种" : selected === "campfire" || selected === "bed" || selected === "furnace" || selected === "chest" ? "右键放置 · R 使用" : "左键采集 · 右键放置"}</span></div>
      </section>

      <div className="touch-controls" aria-label="触屏控制">
        <div className="dpad">
          <button onPointerDown={(event) => startTouchMove("w", event)} onPointerUp={() => stopTouchMove("w")} onPointerCancel={() => stopTouchMove("w")} onLostPointerCapture={() => stopTouchMove("w")}>▲</button>
          <button onPointerDown={(event) => startTouchMove("a", event)} onPointerUp={() => stopTouchMove("a")} onPointerCancel={() => stopTouchMove("a")} onLostPointerCapture={() => stopTouchMove("a")}>◀</button>
          <button onPointerDown={(event) => startTouchMove("s", event)} onPointerUp={() => stopTouchMove("s")} onPointerCancel={() => stopTouchMove("s")} onLostPointerCapture={() => stopTouchMove("s")}>▼</button>
          <button onPointerDown={(event) => startTouchMove("d", event)} onPointerUp={() => stopTouchMove("d")} onPointerCancel={() => stopTouchMove("d")} onLostPointerCapture={() => stopTouchMove("d")}>▶</button>
        </div>
        <div className="touch-actions">
          <div className="touch-mode" aria-label="触屏操作模式">
            <button className={touchMode === "mine" ? "active" : ""} onClick={() => setTouchMode("mine")} aria-pressed={touchMode === "mine"}>采集</button>
            <button className={touchMode === "place" ? "active" : ""} onClick={() => setTouchMode("place")} aria-pressed={touchMode === "place"}>放置</button>
            <button className={touchMode === "attack" ? "active" : ""} onClick={() => setTouchMode("attack")} aria-pressed={touchMode === "attack"}>攻击</button>
          </div>
          <button className="round-action" onClick={interactNearby} aria-label="使用附近物件">R</button>
          <button className="round-action" onClick={eatFood} aria-label="进食">●</button>
        </div>
      </div>

      {!started && (
        <div className="overlay start-overlay">
          <div className="start-card pixel-panel">
            <div className="logo-mark"><span>◆</span><i>◆</i></div>
            <p className="eyebrow">程序生成 · 自由建造 · 本机存档</p>
            <h1>方界纪元</h1>
            <p>一片由方块构成的未知群岛正在等待你。开采铁矿、经营农田、锻造装备，并寻找散落在世界边缘的古老补给箱。</p>
            <div className="start-features"><span>⚒ 铁器锻造</span><span>♠ 农耕成长</span><span>▤ 遗迹探索</span></div>
            <button className="primary-button" onClick={() => { ensureAudio(); setStarted(true); setGuide(false); showToast("欢迎来到方界纪元 · 原创场景音乐已启用"); }}>生成新世界 <kbd>ENTER</kbd></button>
            {hasSave && <button className="secondary-button" onClick={() => { ensureAudio(); loadGame(); setStarted(true); setGuide(false); }}>继续上次存档</button>}
            <small className="legal">原创浏览器像素沙盒原型 · 世界数据仅保存在此设备</small>
          </div>
        </div>
      )}

      {started && guide && (
        <div className="overlay soft-overlay" onMouseDown={() => setGuide(false)}>
          <div className="guide-card pixel-panel" onMouseDown={(e) => e.stopPropagation()}>
            <button className="close" onClick={() => setGuide(false)}>×</button>
            <p className="eyebrow">冒险者手册</p><h2>开始探索</h2>
            <div className="guide-grid"><div><kbd>W A S D</kbd><b>移动</b><small>Shift 可加速奔跑</small></div><div><kbd>左键 / F</kbd><b>采集 / 攻击</b><small>Q 自动装备当前最佳剑</small></div><div><kbd>右键 / R</kbd><b>放置 / 使用</b><small>熔炼、开箱、收获和播种都用 R</small></div><div><kbd>C / E / G</kbd><b>合成 / 进食 / 种子</b><small>种植小麦并制作面包</small></div></div>
            <button className="primary-button" onClick={() => setGuide(false)}>我准备好了</button>
          </div>
        </div>
      )}

      {started && paused && (
        <div className="overlay soft-overlay">
          <div className="pause-card pixel-panel"><p className="eyebrow">世界已暂停</p><h2>篝火旁休息片刻</h2><button className="primary-button" onClick={() => setPaused(false)}>返回世界</button><button className="secondary-button" onClick={saveGame}>保存世界</button><button className="secondary-button" onClick={() => setGuide(true)}>查看操作</button></div>
        </div>
      )}

      {started && dead && (
        <div className="overlay death-overlay">
          <div className="death-card pixel-panel"><p className="eyebrow">旅途尚未结束</p><h2>你倒下了</h2><p>你会回到安全出生点，并遗失四分之一的普通建造材料。装备、食物、铁锭与种子会保留。</p><button className="primary-button" onClick={respawn}>在出生点重生</button></div>
        </div>
      )}

      {started && crafting && (
        <div className="overlay soft-overlay" onMouseDown={() => setCrafting(false)}>
          <div className="craft-card pixel-panel" onMouseDown={(e) => e.stopPropagation()}>
            <button className="close" onClick={() => setCrafting(false)}>×</button><p className="eyebrow">随身工作台</p><h2>制作配方</h2>
            <div className="recipes">
              <button onClick={() => craft("plank")}><i className="recipe-icon wood">◎</i><span><b>橡木木板 ×4</b><small>原木 ×1</small></span><em>{inventory.wood >= 1 ? "可制作" : "材料不足"}</em></button>
              <button onClick={() => craft("torch")}><i className="recipe-icon torch">†</i><span><b>火把 ×4</b><small>煤矿 ×1 · 原木 ×1 · 夜间照明</small></span><em>{inventory.coal >= 1 && inventory.wood >= 1 ? "可制作" : "材料不足"}</em></button>
              <button onClick={() => craft("pick")}><i className="recipe-icon stone">⚒</i><span><b>石镐</b><small>圆石 ×3 · 原木 ×2 · 耐久 {PICKAXE_MAX_DURABILITY}</small></span><em>{inventory.stone_pickaxe > 0 ? `耐久 ${tool.stonePickaxeDurability}` : inventory.stone >= 3 && inventory.wood >= 2 ? "可制作" : "材料不足"}</em></button>
              <button onClick={() => craft("sword")}><i className="recipe-icon sword">†</i><span><b>石剑</b><small>圆石 ×2 · 原木 ×1 · 伤害 2</small></span><em>{inventory.stone_sword > 0 ? `耐久 ${tool.stoneSwordDurability}` : inventory.stone >= 2 && inventory.wood >= 1 ? "可制作" : "材料不足"}</em></button>
              <button onClick={() => craft("campfire")}><i className="recipe-icon campfire">♨</i><span><b>营火</b><small>原木 ×2 · 煤矿 ×1 · 烹饪生肉</small></span><em>{inventory.wood >= 2 && inventory.coal >= 1 ? "可制作" : "材料不足"}</em></button>
              <button onClick={() => craft("bed")}><i className="recipe-icon bed">▰</i><span><b>旅行床</b><small>木板 ×3 · 树叶 ×3 · 安睡至清晨</small></span><em>{inventory.plank >= 3 && inventory.leaves >= 3 ? "可制作" : "材料不足"}</em></button>
              <button onClick={() => craft("furnace")}><i className="recipe-icon furnace">▣</i><span><b>熔炉</b><small>圆石 ×8 · 熔炼铁矿石</small></span><em>{inventory.stone >= 8 ? "可制作" : "材料不足"}</em></button>
              <button onClick={() => craft("chest")}><i className="recipe-icon chest">▤</i><span><b>储物箱</b><small>木板 ×8 · 装饰与营地标记</small></span><em>{inventory.plank >= 8 ? "可制作" : "材料不足"}</em></button>
              <button onClick={() => craft("iron_pick")}><i className="recipe-icon iron">⚒</i><span><b>铁镐</b><small>铁锭 ×3 · 原木 ×2 · 耐久 {IRON_PICKAXE_MAX_DURABILITY}</small></span><em>{progression.level < 2 ? "等级 2 解锁" : inventory.iron_pickaxe > 0 ? `耐久 ${tool.ironPickaxeDurability}` : inventory.iron_ingot >= 3 && inventory.wood >= 2 ? "可制作" : "材料不足"}</em></button>
              <button onClick={() => craft("iron_sword")}><i className="recipe-icon iron">†</i><span><b>铁剑</b><small>铁锭 ×2 · 原木 ×1 · 伤害 3</small></span><em>{progression.level < 2 ? "等级 2 解锁" : inventory.iron_sword > 0 ? `耐久 ${tool.ironSwordDurability}` : inventory.iron_ingot >= 2 && inventory.wood >= 1 ? "可制作" : "材料不足"}</em></button>
              <button onClick={() => craft("bread")}><i className="recipe-icon bread">◒</i><span><b>面包</b><small>小麦 ×3 · 恢复 4 点饱食</small></span><em>{inventory.wheat >= 3 ? "可制作" : "材料不足"}</em></button>
            </div>
            <p className="craft-tip">提示：放置熔炉后按 R 冶炼；装备种子按 R 播种，成熟后再次按 R 收获。</p>
          </div>
        </div>
      )}
    </main>
  );
}
