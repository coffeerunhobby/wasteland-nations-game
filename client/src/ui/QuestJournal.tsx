import { useState } from 'react';
import type { QuestView } from '../engine/IsoStage';
import { rewardText } from './QuestTracker';
import { CloseButton } from './CloseButton';

/** The Quest Journal book: chapter quest list (done/active/locked) + selected quest detail. */
export function QuestJournal({ journal, onClose }: { journal: NonNullable<QuestView['journal']>; onClose: () => void }) {
  const [sel, setSel] = useState(journal.activeIndex);
  const selectable = (i: number) => i <= journal.activeIndex; // can't peek locked quests
  const selected = journal.quests[Math.min(sel, journal.quests.length - 1)];
  const icon = (s: string) => (s === 'done' ? '✓' : s === 'active' ? '▸' : '🔒');

  return (
    <div className="journal-overlay" onClick={onClose}>
      <div className="journal" onClick={(e) => e.stopPropagation()}>
        <CloseButton onClose={onClose} />
        <div className="journal-left">
          <div className="journal-h">Quest Journal</div>
          <div className="journal-chapter">{journal.chapterTitle}</div>
          <div className="journal-bar">
            <div className="journal-fill" style={{ width: `${journal.percent}%` }} />
          </div>
          <div className="journal-pct">{journal.percent}% complete</div>
          <ul className="journal-quests">
            {journal.quests.map((q, i) => (
              <li
                key={i}
                className={`jq jq-${q.status} ${i === sel ? 'jq-sel' : ''}`}
                onClick={() => selectable(i) && setSel(i)}
              >
                <span className="jq-icon">{icon(q.status)}</span>
                <span className="jq-title">{q.status === 'locked' ? '???' : q.title}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="journal-right">
          {selected && selected.status !== 'locked' ? (
            <>
              <div className="journal-qtitle">{selected.title}</div>
              <p className="journal-desc">{selected.description}</p>
              <div className="journal-reward-label">Reward</div>
              <div className="journal-reward">{rewardText(selected.reward) || '—'}</div>
            </>
          ) : (
            <p className="journal-desc journal-locked">This quest is still locked. Complete the active quest to continue.</p>
          )}
        </div>
      </div>
    </div>
  );
}
