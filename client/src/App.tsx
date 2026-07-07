import { useState, useEffect } from 'react';
import { Toolbar } from './ui/Toolbar';
import { InfoPanel } from './ui/InfoPanel';
import { QuestTracker } from './ui/QuestTracker';
import { QuestJournal } from './ui/QuestJournal';
import { QuestDialog } from './ui/QuestDialog';
import { TopHud } from './ui/TopHud';
import { ScavengePopup } from './ui/ScavengePopup';
import { CollectButtons } from './ui/CollectButtons';
import { Store } from './ui/Store';
import { CommandPanel } from './ui/CommandPanel';
import { GuideArrow } from './ui/GuideArrow';
import { WarnDialog } from './ui/WarnDialog';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { MarkPanel } from './ui/MarkPanel';
import { BottomHud } from './ui/BottomHud';
import type { BottomPanel } from './ui/BottomHud';
import { ComingSoon } from './ui/ComingSoon';
import { InventoryPanel } from './ui/InventoryPanel';
import { RegionMap } from './ui/RegionMap';
import { StageProvider, useStage } from './ui/StageProvider';
import { CombatShell, useCombat } from './ui/CombatShell';
import { CompletionPanel } from './ui/CompletionPanel';
import { ChapterComplete } from './ui/ChapterComplete';
import { LevelUp } from './ui/LevelUp';
import { AuthScreen } from './ui/AuthScreen';
import { ProfilePanel } from './ui/ProfilePanel';
import { getMe, type Me } from './api/auth';
import type { SelectedInfo, ScavengeView, ReadyView, WarnView, CompletionView } from './engine/IsoStage';

/** Root: shared stage/stats/quest substrate → combat (owns the battle screen) → the town feature UI. */
export function App() {
  return (
    <StageProvider>
      <CombatShell>
        <AppContent />
      </CombatShell>
    </StageProvider>
  );
}

/** The town/feature overlays. Reads the shared substrate via useStage() and combat via useCombat(); owns
 *  its own domain state (selection, jobs, store, panels, warnings, marks) — to be peeled into shells next. */
function AppContent() {
  const { stage, stats, quest } = useStage();
  const { startRaid, isBattleOpen } = useCombat();
  const [selected, setSelected] = useState<SelectedInfo | null>(null);
  const [scavenge, setScavenge] = useState<ScavengeView | null>(null);
  const [ready, setReady] = useState<ReadyView[]>([]);
  const [journalOpen, setJournalOpen] = useState(false);
  const [admin, setAdmin] = useState(false);
  const [storeOpen, setStoreOpen] = useState(false);
  const [panel, setPanel] = useState<BottomPanel | null>(null);
  const [warn, setWarn] = useState<WarnView | null>(null);
  const [confirmRecycle, setConfirmRecycle] = useState(false); // RECYCLE asks "Are you sure?" first (owner, 2026-07-03)
  const [marks, setMarks] = useState<{ gx: number; gy: number }[] | null>(null);
  const [completion, setCompletion] = useState<CompletionView | null>(null); // the "needs these parts to finish" panel
  const [me, setMe] = useState<Me | null>(null); // the authenticated user (ADR-0004); null until /api/auth/me resolves
  const [showProfile, setShowProfile] = useState(false);
  const [showAuth, setShowAuth] = useState(false);

  // Resolve the session on boot (mints a guest server-side if there's none). Static-hosting/offline → stays null.
  useEffect(() => { getMe().then(setMe).catch(() => { /* no server — guest name falls back on the HUD */ }); }, []);

  // Wire this component's own (domain) engine streams once the stage exists. stats/quest are handled by
  // StageProvider; these stay here until they move to their per-feature shells.
  useEffect(() => {
    if (!stage) return;
    stage.onSelect = setSelected;
    stage.onScavenge = setScavenge;
    stage.onReadyJobs = setReady;
    stage.onWarn = setWarn;
    stage.onMarks = setMarks;
    stage.onCompletion = setCompletion;
    stage.emitReadyJobs(); // init ran before these were wired — push any ready jobs now
  }, [stage]);
  // the selection changed (or cleared) → any pending recycle confirmation is stale; never let an
  // "Are you sure?" opened for one building fire against another. Keyed on the selection's CELL
  // identity, not the object reference: a selected producer (mill/mine/forge) re-emits its info
  // every second for the live harvest readout — that must NOT dismiss a pending recycle confirm
  // (owner, 2026-07-04: "the recycle infobox keeps autoclosing" on the mine).
  const selKey = selected ? `${selected.kind}:${selected.gx},${selected.gy}` : null;
  useEffect(() => setConfirmRecycle(false), [selKey]);

  return (
    <>
      <Toolbar stage={stage} admin={admin} />
      {storeOpen && stage && (
        <Store
          stage={stage}
          stats={stats}
          buildHint={quest.buildPhase === 'menu' ? quest.buildHint : null}
          onBuild={(t) => { stage.setTool(t); setStoreOpen(false); }}
          onClose={() => { stage.setTool('select'); setStoreOpen(false); }}
        />
      )}
      {selected && stage && (
        <InfoPanel
          info={selected}
          onUpgrade={() => stage.upgradeSelected()}
          onRepair={() => stage.repairSelected()}
          onDelete={() => setConfirmRecycle(true)}
          onHarvest={() => stage.harvestSelected()}
          onClose={() => stage.deselect()}
        />
      )}
      {confirmRecycle && selected && stage && (
        <ConfirmDialog
          title="RECYCLE"
          message={`Are you sure you want to recycle ${selected.label}?`}
          confirmLabel="RECYCLE"
          onConfirm={() => { setConfirmRecycle(false); stage.deleteSelected(); }}
          onCancel={() => setConfirmRecycle(false)}
        />
      )}
      <QuestTracker chapterTitle={quest.chapterTitle} objective={quest.objective} onOpenJournal={() => setJournalOpen(true)} />
      {journalOpen && quest.journal && <QuestJournal journal={quest.journal} onClose={() => setJournalOpen(false)} />}
      {stage && quest.dialog && !quest.chapterEnd && quest.levelUp === null && <QuestDialog dialog={quest.dialog} onOk={() => stage.acknowledgeQuestDialog()} />}
      {stage && quest.chapterEnd && <ChapterComplete view={quest.chapterEnd} onContinue={() => stage.acknowledgeChapterEnd()} />}
      {/* the LEVEL UP screen: queued behind CHAPTER COMPLETE when both fire off one reward, and
          held while a battle is up (the XP that caused it banks on the battle's close) */}
      {stage && quest.levelUp && !quest.chapterEnd && !isBattleOpen && <LevelUp level={quest.levelUp.level} gold={quest.levelUp.gold} onContinue={() => stage.acknowledgeLevelUp()} />}
      {stage && scavenge && <ScavengePopup view={scavenge} onScavenge={() => stage.scavengeSelected()} onCancel={() => stage.cancelScavenge()} onClose={() => stage.deselect()} />}
      {stage && ready.length > 0 && <CollectButtons views={ready} onCollect={(gx, gy) => stage.collectJob(gx, gy)} />}
      <TopHud stats={stats} playerName={me?.username ?? 'Commander'} onProfileClick={() => setShowProfile(true)} onToggleAdmin={() => setAdmin((a) => !a)} />
      {showProfile && me && <ProfilePanel me={me} onClose={() => setShowProfile(false)} onAuth={() => setShowAuth(true)} />}
      {showAuth && <AuthScreen onClose={() => setShowAuth(false)} />}
      <BottomHud onOpen={setPanel} />
      {stage && <CommandPanel stage={stage} stats={stats} onBuild={() => setStoreOpen(true)} onCombat={startRaid} />}
      {/* tutorial guide: Build tab (menu phase, store closed) → then the finished job's ✓ (collect phase).
          Hidden during a raid AND while any bottom panel (map/inventory/research) overlays the town. */}
      {stage && !isBattleOpen && !panel && quest.buildPhase === 'menu' && !storeOpen && <GuideArrow selector='[data-guide="build-tab"]' />}
      {stage && !isBattleOpen && !panel && quest.buildPhase === 'collect' && quest.buildHint && <GuideArrow selector={`[data-collect-type="${quest.buildHint}"]`} />}
      {/* quest uiArrow steps (data-guide hooks) — stays up over the region map (it points INTO it) */}
      {stage && !isBattleOpen && quest.uiArrow && <GuideArrow selector={quest.uiArrow} />}
      {warn && <WarnDialog view={warn} onClose={() => setWarn(null)} />}
      {completion && stage && (
        <CompletionPanel
          view={completion}
          parts={stats.parts}
          onFinish={() => stage.confirmCompletion(completion.gx, completion.gy)}
          onClose={() => setCompletion(null)}
        />
      )}
      {marks && stage && <MarkPanel marks={marks} stage={stage} />}
      {panel === 'map' && <RegionMap playerName="Commander" sites={stage?.getMapSites() ?? []} onClose={() => setPanel(null)} onAttack={(t) => { setPanel(null); startRaid(t.siteId); }} />}
      {panel === 'inventory' && stage && <InventoryPanel parts={stats.parts} needed={stats.needed} onToggleNeeded={(id) => stage.toggleNeededPart(id)} onClose={() => setPanel(null)} />}
      {panel && panel !== 'map' && panel !== 'inventory' && <ComingSoon panel={panel} onClose={() => setPanel(null)} />}
    </>
  );
}
