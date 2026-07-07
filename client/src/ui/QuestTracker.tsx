import type { QuestView } from '../engine/IsoStage';

export function rewardText(r: { xp?: number; gold?: number; biological?: number; mineral?: number; mechanical?: number }): string {
  const parts: string[] = [];
  if (r.xp) parts.push(`${r.xp} XP`);
  if (r.gold) parts.push(`${r.gold} gold`);
  if (r.biological) parts.push(`${r.biological} bio`);
  if (r.mineral) parts.push(`${r.mineral} min`);
  if (r.mechanical) parts.push(`${r.mechanical} mech`);
  return parts.join(' · ');
}

/** Small panel: current chapter + active objective + a button to open the journal. */
export function QuestTracker({
  chapterTitle,
  objective,
  onOpenJournal,
}: {
  chapterTitle: string | null;
  objective: QuestView['objective'];
  onOpenJournal: () => void;
}) {
  if (!objective) return null;
  const reward = rewardText(objective.reward);
  return (
    <div className="questtracker">
      {chapterTitle && <div className="qt-label">{chapterTitle}</div>}
      <div className="qt-title">{objective.text}</div>
      {reward && <div className="qt-reward">Reward: {reward}</div>}
      <button className="qt-journal" onClick={onOpenJournal}>
        Quest Journal ▸
      </button>
    </div>
  );
}
