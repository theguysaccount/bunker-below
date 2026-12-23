import React, { useState } from 'react';
import { X, Compass, Lock, CheckCircle2, Radio, RotateCcw } from 'lucide-react';
import { BUNKERS, EXPEDITIONS, getBunkerById, getExpeditionById } from '../data/bunkers';
import {
  ActiveExpedition,
  BunkerConfig,
  GameState,
  ResourceKey,
  Resources,
  StationConfig,
  Survivor,
} from '../types/game';
import {
  canAfford,
  checkBunkerUnlock,
  formatNum,
  getAssignedSurvivor,
  getBunkerBuiltCount,
  getBunkerDefense,
  getStationCost,
  getStationYieldPerSec,
  getUnlockedSurvivors,
} from '../engine/gameLogic';

export type ActiveTab = 'none' | 'station' | 'build' | 'crew' | 'raid' | 'bunkers';

interface DrawerProps {
  tab: ActiveTab;
  state: GameState;
  activeBunker: BunkerConfig;
  selectedStation: StationConfig | null;
  onClose: () => void;
  onBuildOrUpgrade: (stationId: string) => void;
  onAssignSurvivor: (survivorId: string, bunkerId: string | null, stationId: string | null) => void;
  onFeedSurvivor: (survivorId: string) => void;
  onStartExpedition: (templateId: string, survivorId: string) => void;
  onResolveDilemma: (choiceIndex: 0 | 1) => void;
  onClaimExpedition: () => void;
  onSwitchBunker: (bunkerId: string) => void;
  onExcavateBunker: (bunkerId: string) => void;
  onTriggerCrisis: () => void;
  onResetSave: () => void;
}

const RES_INFO: Record<ResourceKey, { label: string; emoji: string; color: string }> = {
  food: { label: 'Food', emoji: '🥫', color: '#fbbf24' },
  water: { label: 'Water', emoji: '💧', color: '#38bdf8' },
  power: { label: 'Power', emoji: '⚡', color: '#fde047' },
  scrap: { label: 'Scrap', emoji: '🔩', color: '#fb923c' },
};

const CostChips: React.FC<{ cost: Partial<Resources>; resources: Resources }> = ({
  cost,
  resources,
}) => {
  const keys = (['scrap', 'food', 'water', 'power'] as ResourceKey[]).filter(
    (k) => (cost[k] || 0) > 0
  );
  return (
    <div className="cost-chips">
      {keys.map((k) => {
        const amt = cost[k] || 0;
        const ok = resources[k] >= amt;
        return (
          <span key={k} className={`cost-chip ${ok ? 'ok' : 'short'}`}>
            {RES_INFO[k].emoji} {amt}
          </span>
        );
      })}
    </div>
  );
};

export const GameDrawer: React.FC<DrawerProps> = ({
  tab,
  state,
  activeBunker,
  selectedStation,
  onClose,
  onBuildOrUpgrade,
  onAssignSurvivor,
  onFeedSurvivor,
  onStartExpedition,
  onResolveDilemma,
  onClaimExpedition,
  onSwitchBunker,
  onExcavateBunker,
  onTriggerCrisis,
  onResetSave,
}) => {
  const [confirmReset, setConfirmReset] = useState(false);

  if (tab === 'none') return null;

  const bp = state.bunkers[activeBunker.id];
  const unlockedSurvivors = getUnlockedSurvivors(state);

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <div className="drawer-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-handle" />

        {/* 1) STATION INSPECTOR */}
        {tab === 'station' && selectedStation && (() => {
          const lv = bp.stationLevels[selectedStation.id] || 0;
          const isMax = lv >= selectedStation.maxLevel;
          const cost = getStationCost(selectedStation, lv);
          const affordable = !isMax && canAfford(state.resources, cost);
          const yieldSec = getStationYieldPerSec(state, activeBunker.id, selectedStation);
          const assigned = getAssignedSurvivor(state, activeBunker.id, selectedStation.id);

          return (
            <>
              <div className="drawer-header">
                <div className="drawer-title-row">
                  <span className="drawer-big-icon">{selectedStation.icon}</span>
                  <div>
                    <h3>{selectedStation.name}</h3>
                    <p className="drawer-sub">{selectedStation.subtitle}</p>
                  </div>
                </div>
                <button type="button" className="icon-close" onClick={onClose} aria-label="Close">
                  <X size={18} />
                </button>
              </div>

              <div className="drawer-body">
                <div className="stat-pills-grid">
                  <div className="stat-card">
                    <span className="stat-label">Level</span>
                    <span className="stat-val">
                      {lv === 0 ? 'Unbuilt' : `Lv.${lv} / ${selectedStation.maxLevel}`}
                    </span>
                  </div>
                  {selectedStation.yieldResource && (
                    <div className="stat-card">
                      <span className="stat-label">Output</span>
                      <span className="stat-val">
                        {RES_INFO[selectedStation.yieldResource].emoji}{' '}
                        {lv === 0
                          ? `+${selectedStation.yieldPerSec?.toFixed(1)}/s`
                          : `+${yieldSec.toFixed(1)}/s`}
                      </span>
                    </div>
                  )}
                  {selectedStation.defensePerLevel && (
                    <div className="stat-card">
                      <span className="stat-label">Defense</span>
                      <span className="stat-val">
                        🛡️ +{lv === 0 ? selectedStation.defensePerLevel : lv * selectedStation.defensePerLevel}
                      </span>
                    </div>
                  )}
                </div>

                {/* Assign Crew Member when built */}
                {lv > 0 && (
                  <div className="section-block">
                    <div className="section-label">
                      Station Crew {assigned ? `· ${assigned.name} (+Boost)` : '· Tap to Assign (2x Output)'}
                    </div>
                    <div className="crew-mini-strip">
                      {unlockedSurvivors.map((s) => {
                        const isHere =
                          s.assignedBunkerId === activeBunker.id &&
                          s.assignedStationId === selectedStation.id;
                        const busyElsewhere = Boolean(s.onExpeditionId);
                        const match = s.specialty === selectedStation.role;
                        return (
                          <button
                            key={s.id}
                            type="button"
                            disabled={busyElsewhere}
                            className={`crew-mini-btn ${isHere ? 'active' : ''} ${match ? 'match' : ''}`}
                            onClick={() =>
                              onAssignSurvivor(
                                s.id,
                                isHere ? null : activeBunker.id,
                                isHere ? null : selectedStation.id
                              )
                            }
                          >
                            <span className="crew-mini-emoji">{s.avatarEmoji}</span>
                            <span className="crew-mini-name">{s.name.split(' ')[0]}</span>
                            <span className="crew-mini-tag">
                              {busyElsewhere ? 'On Raid' : isHere ? 'Active' : match ? '2x Match' : '+60%'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Action Button */}
                {!isMax ? (
                  <div className="upgrade-cta-wrap">
                    <CostChips cost={cost} resources={state.resources} />
                    <button
                      type="button"
                      disabled={!affordable}
                      className={`primary-cta ${affordable ? 'ready' : ''}`}
                      onClick={() => onBuildOrUpgrade(selectedStation.id)}
                    >
                      {lv === 0 ? `🔨 Build ${selectedStation.name}` : `⬆️ Upgrade to Lv.${lv + 1}`}
                    </button>
                  </div>
                ) : (
                  <div className="max-banner">
                    <CheckCircle2 size={18} /> Fully Upgraded (Max Lv.{selectedStation.maxLevel})
                  </div>
                )}
              </div>
            </>
          );
        })()}

        {/* 2) BUILD ALL DRAWER */}
        {tab === 'build' && (
          <>
            <div className="drawer-header">
              <div>
                <h3>{activeBunker.name} Stations</h3>
                <p className="drawer-sub">
                  Built {getBunkerBuiltCount(state, activeBunker.id)}/{activeBunker.stations.length} ·
                  Shelter Defense 🛡️ {getBunkerDefense(state, activeBunker.id)}
                </p>
              </div>
              <button type="button" className="icon-close" onClick={onClose} aria-label="Close">
                <X size={18} />
              </button>
            </div>

            <div className="drawer-body scroll-list">
              {activeBunker.stations.map((st) => {
                const lv = bp.stationLevels[st.id] || 0;
                const isMax = lv >= st.maxLevel;
                const cost = getStationCost(st, lv);
                const affordable = !isMax && canAfford(state.resources, cost);
                const yieldSec = getStationYieldPerSec(state, activeBunker.id, st);

                return (
                  <div key={st.id} className={`list-card ${lv === 0 ? 'unbuilt' : ''}`}>
                    <div className="list-card-left">
                      <span className="list-icon">{st.icon}</span>
                      <div>
                        <div className="list-title">
                          {st.name}{' '}
                          <span className="lv-tag">{lv === 0 ? 'Blueprint' : `Lv.${lv}`}</span>
                        </div>
                        <div className="list-meta">
                          {st.yieldResource && (
                            <span>
                              {RES_INFO[st.yieldResource].emoji}{' '}
                              {lv === 0
                                ? `+${st.yieldPerSec?.toFixed(1)}/s`
                                : `+${yieldSec.toFixed(1)}/s`}
                            </span>
                          )}
                          {st.defensePerLevel && (
                            <span>🛡️ +{Math.max(1, lv) * st.defensePerLevel}</span>
                          )}
                        </div>
                        {!isMax && <CostChips cost={cost} resources={state.resources} />}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={isMax || !affordable}
                      className={`compact-btn ${affordable ? 'ready' : ''}`}
                      onClick={() => onBuildOrUpgrade(st.id)}
                    >
                      {isMax ? 'MAX' : lv === 0 ? 'Build' : 'Upgrade'}
                    </button>
                  </div>
                );
              })}

              <div className="drill-box">
                <div>
                  <div className="drill-title">⚠️ {activeBunker.crisis.title}</div>
                  <div className="drill-sub">
                    Survived: {bp.crisisWins}× · Win to earn +{activeBunker.crisis.reward.scrap} Scrap &
                    unlock next sector
                  </div>
                </div>
                <button
                  type="button"
                  className="danger-btn"
                  onClick={() => {
                    onClose();
                    onTriggerCrisis();
                  }}
                >
                  Defend
                </button>
              </div>
            </div>
          </>
        )}

        {/* 3) CREW DRAWER */}
        {tab === 'crew' && (
          <>
            <div className="drawer-header">
              <div>
                <h3>Shelter Survivors ({unlockedSurvivors.length}/{state.survivors.length})</h3>
                <p className="drawer-sub">
                  Assign survivors to rooms for up to 2x yield. Unlock new crew in deeper bunkers.
                </p>
              </div>
              <button type="button" className="icon-close" onClick={onClose} aria-label="Close">
                <X size={18} />
              </button>
            </div>

            <div className="drawer-body scroll-list">
              {unlockedSurvivors.map((s) => {
                const canFeed = canAfford(state.resources, { food: 6, water: 4 }) && s.energy < 96;
                const assignedBunker = s.assignedBunkerId ? getBunkerById(s.assignedBunkerId) : null;
                const assignedSt = assignedBunker?.stations.find((x) => x.id === s.assignedStationId);

                return (
                  <div key={s.id} className="survivor-card">
                    <div className="survivor-top">
                      <div className="survivor-id">
                        <span className="survivor-avatar" style={{ borderColor: s.accent }}>
                          {s.avatarEmoji}
                        </span>
                        <div>
                          <div className="list-title">
                            {s.name} <span className="spec-tag">{s.specialty.toUpperCase()}</span>
                          </div>
                          <div className="list-meta">{s.roleTitle}</div>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={!canFeed}
                        className={`feed-btn ${canFeed ? 'ready' : ''}`}
                        onClick={() => onFeedSurvivor(s.id)}
                      >
                        🍲 Feed (6🥫 4💧)
                      </button>
                    </div>

                    <div className="bars-row">
                      <div className="mini-bar-wrap">
                        <span>Energy {Math.round(s.energy)}%</span>
                        <div className="mini-bar">
                          <div
                            className="mini-bar-fill energy"
                            style={{ width: `${Math.max(4, s.energy)}%` }}
                          />
                        </div>
                      </div>
                      <div className="mini-bar-wrap">
                        <span>Morale {Math.round(s.morale)}%</span>
                        <div className="mini-bar">
                          <div
                            className="mini-bar-fill morale"
                            style={{ width: `${Math.max(4, s.morale)}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="survivor-assign-row">
                      <span className="assign-status">
                        {s.onExpeditionId
                          ? '🧭 Scavenging surface…'
                          : assignedSt
                            ? `Working: ${assignedSt.icon} ${assignedSt.name}`
                            : 'Resting in bunker'}
                      </span>
                      {!s.onExpeditionId && (
                        <select
                          className="station-select"
                          value={
                            s.assignedBunkerId === activeBunker.id && s.assignedStationId
                              ? s.assignedStationId
                              : ''
                          }
                          onChange={(e) => {
                            const val = e.target.value;
                            onAssignSurvivor(s.id, val ? activeBunker.id : null, val || null);
                          }}
                        >
                          <option value="">Rest / Idle</option>
                          {activeBunker.stations
                            .filter((st) => (bp.stationLevels[st.id] || 0) > 0)
                            .map((st) => (
                              <option key={st.id} value={st.id}>
                                {st.icon} {st.name}
                                {st.role === s.specialty ? ' ★2x' : ''}
                              </option>
                            ))}
                        </select>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* Locked upcoming crew preview */}
              {state.survivors
                .filter((s) => !unlockedSurvivors.some((u) => u.id === s.id))
                .map((s) => (
                  <div key={s.id} className="survivor-card locked">
                    <div className="survivor-id">
                      <span className="survivor-avatar">
                        <Lock size={16} />
                      </span>
                      <div>
                        <div className="list-title">{s.name}</div>
                        <div className="list-meta">
                          Joins when you excavate Tier {s.unlockedAtTier} Shelter
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
            </div>
          </>
        )}

        {/* 4) SURFACE EXPEDITION / RAID DRAWER */}
        {tab === 'raid' && (() => {
          const exp = state.activeExpedition;
          const idleCrew = unlockedSurvivors.filter((s) => !s.onExpeditionId && s.energy >= 20);
          const highestTier = Math.max(
            ...BUNKERS.filter((b) => state.bunkers[b.id]?.unlocked).map((b) => b.tier)
          );

          return (
            <>
              <div className="drawer-header">
                <div>
                  <h3>Surface Scavenge Runs</h3>
                  <p className="drawer-sub">
                    Climb out through the hatch for Scrap, Power Cells, and Radio Choices.
                  </p>
                </div>
                <button type="button" className="icon-close" onClick={onClose} aria-label="Close">
                  <X size={18} />
                </button>
              </div>

              <div className="drawer-body scroll-list">
                {exp ? (
                  <ActiveExpeditionCard
                    exp={exp}
                    survivors={state.survivors}
                    onResolveDilemma={onResolveDilemma}
                    onClaim={onClaimExpedition}
                  />
                ) : (
                  <>
                    {idleCrew.length === 0 && (
                      <div className="warn-banner">
                        All survivors are low on energy — feed them in Crew tab first!
                      </div>
                    )}
                    {EXPEDITIONS.map((tpl) => {
                      const unlocked = tpl.minTier <= highestTier;
                      const scout = idleCrew[0];
                      return (
                        <div key={tpl.id} className={`list-card ${!unlocked ? 'locked-card' : ''}`}>
                          <div className="list-card-left">
                            <span className="list-icon">
                              {unlocked ? <Compass size={22} /> : <Lock size={18} />}
                            </span>
                            <div>
                              <div className="list-title">{tpl.name}</div>
                              <div className="list-meta">{tpl.location}</div>
                              <div className="reward-preview">
                                {Object.entries(tpl.baseReward).map(([k, v]) => (
                                  <span key={k}>
                                    {RES_INFO[k as ResourceKey].emoji}+{v}
                                  </span>
                                ))}
                              </div>
                            </div>
                          </div>
                          {unlocked ? (
                            <button
                              type="button"
                              disabled={!scout}
                              className={`compact-btn ${scout ? 'ready' : ''}`}
                              onClick={() => scout && onStartExpedition(tpl.id, scout.id)}
                            >
                              {scout ? `Send ${scout.name.split(' ')[0]}` : 'Tired'}
                            </button>
                          ) : (
                            <span className="tier-lock-tag">Tier {tpl.minTier}</span>
                          )}
                        </div>
                      );
                    })}
                  </>
                )}
              </div>
            </>
          );
        })()}

        {/* 5) 5-BUNKER WORLD MAP & PROGRESSION */}
        {tab === 'bunkers' && (
          <>
            <div className="drawer-header">
              <div>
                <h3>5 Underground Shelters</h3>
                <p className="drawer-sub">
                  Excavate all 5 cutaway bunkers. Inactive shelters send automatic Supply Convoys!
                </p>
              </div>
              <button type="button" className="icon-close" onClick={onClose} aria-label="Close">
                <X size={18} />
              </button>
            </div>

            <div className="drawer-body scroll-list">
              {BUNKERS.map((b) => {
                const prog = state.bunkers[b.id];
                const isActive = b.id === activeBunker.id;
                const built = getBunkerBuiltCount(state, b.id);
                const chk = checkBunkerUnlock(state, b);

                return (
                  <div
                    key={b.id}
                    className={`bunker-map-card ${isActive ? 'current' : ''} ${prog.unlocked ? 'unlocked' : 'locked'}`}
                  >
                    <img
                      src={b.artPath}
                      alt={b.name}
                      className="bunker-thumb"
                      loading="lazy"
                    />
                    <div className="bunker-map-info">
                      <div className="bunker-codename" style={{ color: b.accent }}>
                        TIER {b.tier} · {b.codename}
                      </div>
                      <div className="list-title">{b.name}</div>
                      <div className="bunker-tagline">{b.tagline}</div>

                      {prog.unlocked ? (
                        <div className="bunker-map-footer">
                          <span className="meta-pill">
                            🔨 {built}/{b.stations.length} · 🛡️ {prog.crisisWins} wins
                          </span>
                          {isActive ? (
                            <span className="active-tag">ACTIVE</span>
                          ) : (
                            <button
                              type="button"
                              className="compact-btn ready"
                              onClick={() => {
                                onSwitchBunker(b.id);
                                onClose();
                              }}
                            >
                              Enter
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="unlock-reqs">
                          <div className="req-line">
                            <span className={chk.builtCount >= chk.builtNeeded ? 'req-ok' : ''}>
                              {chk.builtCount >= chk.builtNeeded ? '✓' : '○'} Prev Stations{' '}
                              {chk.builtCount}/{chk.builtNeeded}
                            </span>
                            <span className={chk.crisisWins >= chk.crisisNeeded ? 'req-ok' : ''}>
                              {chk.crisisWins >= chk.crisisNeeded ? '✓' : '○'} Crisis Win{' '}
                              {chk.crisisWins}/{chk.crisisNeeded}
                            </span>
                          </div>
                          <div className="bunker-map-footer">
                            <CostChips
                              cost={{ scrap: chk.scrapCost, power: chk.powerCost }}
                              resources={state.resources}
                            />
                            <button
                              type="button"
                              disabled={!chk.ready || !chk.canPay}
                              className={`compact-btn ${chk.ready && chk.canPay ? 'ready excavate' : ''}`}
                              onClick={() => {
                                onExcavateBunker(b.id);
                                onClose();
                              }}
                            >
                              ⛏️ Excavate
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* Clean Save Reset Footer */}
              <div className="settings-footer">
                {!confirmReset ? (
                  <button
                    type="button"
                    className="ghost-reset-btn"
                    onClick={() => setConfirmReset(true)}
                  >
                    <RotateCcw size={14} /> Reset Progress
                  </button>
                ) : (
                  <div className="reset-confirm-row">
                    <span>Restart from Day 1?</span>
                    <button
                      type="button"
                      className="danger-btn"
                      onClick={() => {
                        setConfirmReset(false);
                        onResetSave();
                        onClose();
                      }}
                    >
                      Yes, Reset
                    </button>
                    <button
                      type="button"
                      className="compact-btn"
                      onClick={() => setConfirmReset(false)}
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

const ActiveExpeditionCard: React.FC<{
  exp: ActiveExpedition;
  survivors: Survivor[];
  onResolveDilemma: (idx: 0 | 1) => void;
  onClaim: () => void;
}> = ({ exp, survivors, onResolveDilemma, onClaim }) => {
  const tpl = getExpeditionById(exp.templateId);
  const scout = survivors.find((s) => s.id === exp.survivorId);
  const now = Date.now();
  const totalMs = Math.max(1000, exp.endsAt - exp.startedAt);
  const pct = exp.completed ? 100 : Math.min(100, Math.max(0, ((now - exp.startedAt) / totalMs) * 100));
  const remSec = Math.max(0, Math.ceil((exp.endsAt - now) / 1000));

  return (
    <div className="expedition-live-card">
      <div className="exp-header">
        <span className="exp-avatar">{scout?.avatarEmoji || '🧭'}</span>
        <div>
          <div className="list-title">{tpl.name}</div>
          <div className="list-meta">
            Scout: {scout?.name} · {exp.completed ? 'Returned to Hatch!' : `${remSec}s remaining`}
          </div>
        </div>
      </div>

      <div className="exp-progress-track">
        <div className="exp-progress-fill" style={{ width: `${pct}%` }} />
      </div>

      {exp.dilemmaTriggered && !exp.dilemmaResolved && (
        <div className="radio-dilemma">
          <div className="radio-badge">
            <Radio size={14} /> INCOMING RADIO TRANSMISSION
          </div>
          <p className="radio-prompt">{tpl.dilemma.prompt}</p>
          <div className="radio-choices">
            {tpl.dilemma.choices.map((ch, idx) => (
              <button
                key={ch.label}
                type="button"
                className="radio-choice-btn"
                onClick={() => onResolveDilemma(idx as 0 | 1)}
              >
                <span className="choice-main">{ch.label}</span>
                <span className="choice-tag">{ch.riskTag}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {exp.outcomeSummary && <div className="exp-outcome">{exp.outcomeSummary}</div>}

      {exp.completed && exp.pendingReward && (
        <div className="claim-wrap">
          <div className="reward-preview big">
            {(['scrap', 'food', 'water', 'power'] as ResourceKey[])
              .filter((k) => exp.pendingReward![k] > 0)
              .map((k) => (
                <span key={k}>
                  {RES_INFO[k].emoji} +{formatNum(exp.pendingReward![k])}
                </span>
              ))}
          </div>
          <button type="button" className="primary-cta ready" onClick={onClaim}>
            📦 Unload Supplies
          </button>
        </div>
      )}
    </div>
  );
};
