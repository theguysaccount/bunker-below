export type ResourceKey = 'food' | 'water' | 'power' | 'scrap';

export interface Resources {
  food: number;
  water: number;
  power: number;
  scrap: number;
}

export type StationRole =
  | 'food'
  | 'water'
  | 'power'
  | 'defense'
  | 'living'
  | 'storage';

export type StationEffectType =
  | 'steam'
  | 'bubbles'
  | 'hydroponic'
  | 'lamp'
  | 'radar'
  | 'armory'
  | 'plasma'
  | 'fan'
  | 'solar'
  | 'medbay';

export interface MaskRegion {
  /** Normalized 0..1 coordinates on the 9:16 artwork */
  x: number;
  y: number;
  w: number;
  h: number;
  radius?: number;
}

export interface StationConfig {
  id: string;
  name: string;
  subtitle: string;
  role: StationRole;
  icon: string;
  /** Initial level when bunker is first entered (0 = unbuilt blueprint, 1 = pre-built) */
  initialLevel: number;
  maxLevel: number;
  /** Normalized hotspot anchor (0..1) on the 9:16 canvas */
  anchor: { x: number; y: number };
  /** Regions illuminated in full vibrant art once level >= 1 */
  revealZones: MaskRegion[];
  /** Live canvas VFX type anchored near this station */
  fx: StationEffectType;
  fxAnchor?: { x: number; y: number };
  /** Base build cost (level 0 -> 1) */
  baseCost: Partial<Resources>;
  /** Cost multiplier per level */
  costScale: number;
  /** Yield per harvest cycle (at level 1) */
  yieldResource?: ResourceKey;
  yieldPerSec?: number;
  /** Max orb buffer before needing tap/collect (in seconds of yield) */
  bufferSec?: number;
  /** Defense rating added per level (helps crisis survival + target damage) */
  defensePerLevel?: number;
  /** Storage capacity bonus or survivor stamina regen bonus */
  moraleBonus?: number;
}

export type WeatherKind = 'urban_dust' | 'flood_rain' | 'autumn_leaves' | 'solar_breeze' | 'plasma_storm';

export type CrisisKind = 'manhole_raid' | 'flood_breach' | 'forest_stalkers' | 'drone_convoy' | 'plasma_overload';

export interface CrisisConfig {
  kind: CrisisKind;
  title: string;
  subtitle: string;
  actionVerb: string;
  sfx: 'shot' | 'weld' | 'zap';
  durationSec: number;
  targetsToClear: number;
  spawnZones: Array<{ x: number; y: number; w: number; h: number }>;
  targetIcon: string;
  targetColor: string;
  reward: Resources;
}

export interface BunkerConfig {
  id: string;
  tier: number;
  name: string;
  codename: string;
  tagline: string;
  artPath: string;
  weather: WeatherKind;
  /** Always-lit surface area (top Y fraction 0..surfaceY) */
  surfaceY: number;
  /** Accent color for HUD glow */
  accent: string;
  /** Ambient color tint for unlit shadow zones */
  shadowTint: string;
  /** Requirement to excavate this bunker from the previous one */
  unlockReq?: {
    prevBunkerId: string;
    minBuiltStations: number;
    minCrisisWins: number;
    scrapCost: number;
    powerCost: number;
  };
  /** Passive convoy reward per 30s when this bunker is unlocked but not active */
  passiveConvoy: Partial<Resources>;
  stations: StationConfig[];
  crisis: CrisisConfig;
  /** Survivor who joins your crew when you unlock this bunker */
  joinsSurvivorId: string;
}

export interface Survivor {
  id: string;
  name: string;
  roleTitle: string;
  specialty: StationRole;
  avatarEmoji: string;
  accent: string;
  bio: string;
  unlockedAtTier: number;
  energy: number; // 0..100
  morale: number; // 0..100
  assignedBunkerId: string | null;
  assignedStationId: string | null;
  onExpeditionId: string | null;
}

export interface ExpeditionChoice {
  label: string;
  riskTag: string;
  /** Outcome applied when chosen */
  rewardMult: number;
  energyLoss: number;
  bonusScrap: number;
  bonusFood: number;
  bonusWater: number;
  outcomeText: string;
}

export interface ExpeditionTemplate {
  id: string;
  name: string;
  location: string;
  minTier: number;
  durationSec: number;
  energyCost: number;
  baseReward: Partial<Resources>;
  dilemma: {
    prompt: string;
    choices: [ExpeditionChoice, ExpeditionChoice];
  };
}

export interface ActiveExpedition {
  id: string;
  templateId: string;
  survivorId: string;
  startedAt: number;
  endsAt: number;
  dilemmaTriggered: boolean;
  dilemmaResolved: boolean;
  chosenIndex: number | null;
  completed: boolean;
  outcomeSummary?: string;
  pendingReward?: Resources;
}

export interface CrisisTarget {
  id: string;
  x: number; // 0..1
  y: number; // 0..1
  hp: number;
  maxHp: number;
  bornAt: number;
  ttlMs: number;
  hitFlash: number;
}

export interface ActiveCrisis {
  bunkerId: string;
  config: CrisisConfig;
  startedAt: number;
  timeLeftSec: number;
  hull: number; // 0..100
  cleared: number;
  targets: CrisisTarget[];
  nextSpawnAt: number;
}

export interface FloatingText {
  id: string;
  x: number; // 0..1
  y: number; // 0..1
  text: string;
  color: string;
  createdAt: number;
}

export interface BunkerProgress {
  unlocked: boolean;
  stationLevels: Record<string, number>;
  /** Uncollected harvest buffer per station */
  buffers: Record<string, number>;
  crisisWins: number;
  /** Recently revealed timestamps for smooth illumination animation */
  revealedAt: Record<string, number>;
}

export interface LogEntry {
  id: string;
  timeLabel: string;
  text: string;
  tone: 'info' | 'good' | 'warn';
}

export interface GameState {
  version: number;
  startedAt: number;
  lastTickAt: number;
  day: number;
  dayProgress: number; // 0..1 (1 day = 90s)
  activeBunkerId: string;
  resources: Resources;
  totalCollected: Resources;
  threatMeter: number; // 0..100; at 100 crisis triggers (or player can trigger Defense Drill)
  bunkers: Record<string, BunkerProgress>;
  survivors: Survivor[];
  activeExpedition: ActiveExpedition | null;
  logs: LogEntry[];
  tutorialDismissed: boolean;
}
