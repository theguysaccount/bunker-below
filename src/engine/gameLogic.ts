import { BUNKERS, INITIAL_SURVIVORS, getBunkerById } from '../data/bunkers';
import {
  BunkerConfig,
  BunkerProgress,
  GameState,
  ResourceKey,
  Resources,
  StationConfig,
  Survivor,
} from '../types/game';

export const SAVE_KEY = 'bunker_below_save_v1';
export const DAY_DURATION_SEC = 90;

export function emptyResources(): Resources {
  return { food: 0, water: 0, power: 0, scrap: 0 };
}

export function createInitialState(): GameState {
  const now = Date.now();
  const bunkers: Record<string, BunkerProgress> = {};

  for (const b of BUNKERS) {
    const stationLevels: Record<string, number> = {};
    const buffers: Record<string, number> = {};
    const revealedAt: Record<string, number> = {};
    for (const s of b.stations) {
      stationLevels[s.id] = s.initialLevel;
      buffers[s.id] = s.initialLevel > 0 ? 4 : 0;
      if (s.initialLevel > 0) {
        revealedAt[s.id] = 0; // immediately lit
      }
    }
    bunkers[b.id] = {
      unlocked: b.tier === 1,
      stationLevels,
      buffers,
      crisisWins: 0,
      revealedAt,
    };
  }

  return {
    version: 1,
    startedAt: now,
    lastTickAt: now,
    day: 1,
    dayProgress: 0.15,
    activeBunkerId: 'drain',
    resources: {
      food: 16,
      water: 12,
      power: 10,
      scrap: 20,
    },
    totalCollected: emptyResources(),
    threatMeter: 22,
    bunkers,
    survivors: INITIAL_SURVIVORS.map((s) => ({ ...s })),
    activeExpedition: null,
    logs: [
      {
        id: 'init_1',
        timeLabel: 'DAY 1',
        text: 'Sealed the street manhole. Build the Cyan Water Tanks to start purifying.',
        tone: 'info',
      },
    ],
    tutorialDismissed: false,
  };
}

export function getStationCost(station: StationConfig, currentLevel: number): Resources {
  const mult = currentLevel === 0 ? 1 : Math.pow(station.costScale, currentLevel);
  return {
    food: Math.round((station.baseCost.food || 0) * mult),
    water: Math.round((station.baseCost.water || 0) * mult),
    power: Math.round((station.baseCost.power || 0) * mult),
    scrap: Math.round((station.baseCost.scrap || 0) * mult),
  };
}

export function canAfford(resources: Resources, cost: Partial<Resources>): boolean {
  return (
    resources.food >= (cost.food || 0) &&
    resources.water >= (cost.water || 0) &&
    resources.power >= (cost.power || 0) &&
    resources.scrap >= (cost.scrap || 0)
  );
}

export function spendResources(resources: Resources, cost: Partial<Resources>): Resources {
  return {
    food: Math.max(0, resources.food - (cost.food || 0)),
    water: Math.max(0, resources.water - (cost.water || 0)),
    power: Math.max(0, resources.power - (cost.power || 0)),
    scrap: Math.max(0, resources.scrap - (cost.scrap || 0)),
  };
}

export function addResources(resources: Resources, delta: Partial<Resources>): Resources {
  return {
    food: resources.food + (delta.food || 0),
    water: resources.water + (delta.water || 0),
    power: resources.power + (delta.power || 0),
    scrap: resources.scrap + (delta.scrap || 0),
  };
}

export function getHighestUnlockedTier(state: GameState): number {
  let maxTier = 1;
  for (const b of BUNKERS) {
    if (state.bunkers[b.id]?.unlocked && b.tier > maxTier) {
      maxTier = b.tier;
    }
  }
  return maxTier;
}

export function getUnlockedSurvivors(state: GameState): Survivor[] {
  const maxTier = getHighestUnlockedTier(state);
  return state.survivors.filter((s) => s.unlockedAtTier <= maxTier);
}

export function getAssignedSurvivor(
  state: GameState,
  bunkerId: string,
  stationId: string
): Survivor | undefined {
  return state.survivors.find(
    (s) =>
      s.assignedBunkerId === bunkerId &&
      s.assignedStationId === stationId &&
      !s.onExpeditionId
  );
}

export function getStationYieldPerSec(
  state: GameState,
  bunkerId: string,
  station: StationConfig
): number {
  const bp = state.bunkers[bunkerId];
  if (!bp) return 0;
  const lv = bp.stationLevels[station.id] || 0;
  if (lv <= 0 || !station.yieldPerSec) return 0;

  // Level multiplier: Lv1 = 1x, Lv2 = 1.65x, Lv3 = 2.4x, Lv4 = 3.3x, Lv5 = 4.4x
  const lvMult = 1 + (lv - 1) * 0.65 + Math.max(0, lv - 2) * 0.15;
  const worker = getAssignedSurvivor(state, bunkerId, station.id);
  let workerMult = 1;
  if (worker) {
    const energyFactor = worker.energy > 15 ? 1 : 0.4;
    const specialtyBonus = worker.specialty === station.role ? 1.05 : 0.6;
    workerMult = 1 + specialtyBonus * energyFactor;
  }

  return station.yieldPerSec * lvMult * workerMult;
}

export function getStationMaxBuffer(station: StationConfig, level: number): number {
  if (level <= 0 || !station.yieldPerSec) return 0;
  const baseSec = station.bufferSec || 20;
  const lvMult = 1 + (level - 1) * 0.65;
  return Math.max(6, Math.round(station.yieldPerSec * lvMult * baseSec));
}

export function getBunkerDefense(state: GameState, bunkerId: string): number {
  const bunker = getBunkerById(bunkerId);
  const bp = state.bunkers[bunkerId];
  if (!bp) return 10;
  let def = 12 + bunker.tier * 8;
  for (const s of bunker.stations) {
    const lv = bp.stationLevels[s.id] || 0;
    if (lv > 0 && s.defensePerLevel) {
      def += lv * s.defensePerLevel;
      const worker = getAssignedSurvivor(state, bunkerId, s.id);
      if (worker && worker.specialty === 'defense') {
        def += Math.round(lv * s.defensePerLevel * 0.45);
      }
    }
  }
  return def;
}

export function getBunkerBuiltCount(state: GameState, bunkerId: string): number {
  const bunker = getBunkerById(bunkerId);
  const bp = state.bunkers[bunkerId];
  if (!bp) return 0;
  return bunker.stations.filter((s) => (bp.stationLevels[s.id] || 0) > 0).length;
}

export function getTotalRatesPerSec(state: GameState): Resources {
  const rates = emptyResources();
  const active = getBunkerById(state.activeBunkerId);
  const bp = state.bunkers[active.id];
  if (bp) {
    for (const s of active.stations) {
      if (s.yieldResource) {
        rates[s.yieldResource] += getStationYieldPerSec(state, active.id, s);
      }
    }
  }
  // Passive convoy from other unlocked bunkers (per 30s -> /30 per sec)
  for (const b of BUNKERS) {
    if (b.id !== active.id && state.bunkers[b.id]?.unlocked) {
      for (const k of ['food', 'water', 'power', 'scrap'] as ResourceKey[]) {
        rates[k] += (b.passiveConvoy[k] || 0) / 30;
      }
    }
  }
  return rates;
}

export interface UnlockCheck {
  ready: boolean;
  canPay: boolean;
  builtCount: number;
  builtNeeded: number;
  crisisWins: number;
  crisisNeeded: number;
  scrapCost: number;
  powerCost: number;
}

export function checkBunkerUnlock(state: GameState, bunker: BunkerConfig): UnlockCheck {
  if (!bunker.unlockReq) {
    return {
      ready: true,
      canPay: true,
      builtCount: 0,
      builtNeeded: 0,
      crisisWins: 0,
      crisisNeeded: 0,
      scrapCost: 0,
      powerCost: 0,
    };
  }
  const req = bunker.unlockReq;
  const prevBp = state.bunkers[req.prevBunkerId];
  const builtCount = getBunkerBuiltCount(state, req.prevBunkerId);
  const crisisWins = prevBp?.crisisWins || 0;
  const meetsMilestones =
    Boolean(prevBp?.unlocked) &&
    builtCount >= req.minBuiltStations &&
    crisisWins >= req.minCrisisWins;
  const canPay = canAfford(state.resources, {
    scrap: req.scrapCost,
    power: req.powerCost,
  });

  return {
    ready: meetsMilestones,
    canPay,
    builtCount,
    builtNeeded: req.minBuiltStations,
    crisisWins,
    crisisNeeded: req.minCrisisWins,
    scrapCost: req.scrapCost,
    powerCost: req.powerCost,
  };
}

export function getNextMissionHint(state: GameState): {
  title: string;
  actionLabel?: string;
  actionType?: 'build' | 'crisis' | 'bunkers' | 'expedition';
} {
  const active = getBunkerById(state.activeBunkerId);
  const bp = state.bunkers[active.id];
  const nextBunker = BUNKERS.find((b) => b.tier === active.tier + 1);

  if (nextBunker && !state.bunkers[nextBunker.id]?.unlocked && nextBunker.unlockReq) {
    const chk = checkBunkerUnlock(state, nextBunker);
    if (chk.builtCount < chk.builtNeeded) {
      return {
        title: `Build ${chk.builtNeeded - chk.builtCount} more station${chk.builtNeeded - chk.builtCount > 1 ? 's' : ''} in ${active.name} (${chk.builtCount}/${chk.builtNeeded})`,
        actionLabel: 'Build',
        actionType: 'build',
      };
    }
    if (chk.crisisWins < chk.crisisNeeded) {
      return {
        title: `Defend against ${active.crisis.title} to unlock ${nextBunker.name}`,
        actionLabel: 'Defend Now',
        actionType: 'crisis',
      };
    }
    if (chk.canPay) {
      return {
        title: `Ready! Excavate Tier ${nextBunker.tier}: ${nextBunker.name}`,
        actionLabel: 'Excavate',
        actionType: 'bunkers',
      };
    }
    return {
      title: `Gather ${nextBunker.unlockReq.scrapCost} Scrap & ${nextBunker.unlockReq.powerCost} Power for ${nextBunker.name}`,
      actionLabel: 'Bunkers',
      actionType: 'bunkers',
    };
  }

  // Final bunker goal
  const builtAll = getBunkerBuiltCount(state, active.id);
  if (builtAll < active.stations.length) {
    return {
      title: `Complete ${active.name} stations (${builtAll}/${active.stations.length})`,
      actionLabel: 'Build',
      actionType: 'build',
    };
  }
  if ((bp?.crisisWins || 0) < 1) {
    return {
      title: `Survive ${active.crisis.title} in ${active.name}`,
      actionLabel: 'Defend Now',
      actionType: 'crisis',
    };
  }
  return {
    title: `All 5 Shelters Operational · Day ${state.day} · Keep upgrading & defending!`,
    actionLabel: 'Raid',
    actionType: 'expedition',
  };
}

export function getTimeOfDayLabel(dayProgress: number): { label: string; icon: string; nightAlpha: number } {
  if (dayProgress < 0.22) return { label: 'DAWN', icon: '🌅', nightAlpha: 0.14 };
  if (dayProgress < 0.62) return { label: 'DAY', icon: '☀️', nightAlpha: 0.0 };
  if (dayProgress < 0.78) return { label: 'DUSK', icon: '🌆', nightAlpha: 0.22 };
  return { label: 'NIGHT', icon: '🌙', nightAlpha: 0.42 };
}

export function formatNum(n: number): string {
  if (n >= 10000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.floor(n));
}

export function loadSavedState(): { state: GameState; offlineGain?: Resources } {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return { state: createInitialState() };
    const parsed = JSON.parse(raw) as GameState;
    if (!parsed || parsed.version !== 1 || !parsed.bunkers || !parsed.resources) {
      return { state: createInitialState() };
    }

    // Merge any missing bunkers/survivors safely
    const fresh = createInitialState();
    for (const b of BUNKERS) {
      if (!parsed.bunkers[b.id]) {
        parsed.bunkers[b.id] = fresh.bunkers[b.id];
      }
    }
    for (const s of fresh.survivors) {
      if (!parsed.survivors.find((x) => x.id === s.id)) {
        parsed.survivors.push(s);
      }
    }

    // Calculate honest offline catch-up (capped at 15 minutes so returning feels awesome without breaking balance)
    const elapsedSec = Math.min(900, Math.max(0, (Date.now() - (parsed.lastTickAt || Date.now())) / 1000));
    let offlineGain: Resources | undefined;
    if (elapsedSec > 15) {
      const rates = getTotalRatesPerSec(parsed);
      offlineGain = {
        food: Math.floor(rates.food * elapsedSec * 0.45),
        water: Math.floor(rates.water * elapsedSec * 0.45),
        power: Math.floor(rates.power * elapsedSec * 0.45),
        scrap: Math.floor(rates.scrap * elapsedSec * 0.45),
      };
      if (offlineGain.food + offlineGain.water + offlineGain.power + offlineGain.scrap > 0) {
        parsed.resources = addResources(parsed.resources, offlineGain);
      } else {
        offlineGain = undefined;
      }
    }

    parsed.lastTickAt = Date.now();
    return { state: parsed, offlineGain };
  } catch {
    return { state: createInitialState() };
  }
}

export function saveGameState(state: GameState): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
}
