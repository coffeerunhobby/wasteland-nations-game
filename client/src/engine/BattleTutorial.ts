import type { BattleStage } from './BattleStage';
import { ADVISORS } from './quests';

/**
 * THE BATTLE TUTORIAL DIRECTOR — owns the entire in-raid guidance sequence for the campaign's
 * "Attack Axle's Raiders" quest, following the canonical script:
 *
 *   Ethan: "Click the + Max button…" → arrow at + MAX → player stages
 *   Ethan: "Now deploy the units by clicking where the arrow is pointing." → blue chevron on a
 *   field cell → player deploys → the chevron JUMPS to the first enemy tower (the order click —
 *   our command-driven squads make the canonical beat literal) → after the first kill,
 *   Ethan: "See how your reputation just increased?"
 *
 * ARCHITECTURE (owner, 2026-07-04): sequencing lives HERE and only here. The main classes carry
 * thin, reusable parametrization: BattleStage reports moments (`onTutorial`) and points at cells
 * (`guideAt`/`hideGuide`); BattleScreen renders whatever bubble/DOM-arrow this director exposes.
 * Nothing tutorial-specific is buried in engine code — delete this file and the game is untouched.
 */

export type BattleTutorialEvent = 'staged' | 'deployed' | 'ordered' | 'kill';

/** What the battle screen should render right now (QuestDialog-compatible bubble + DOM arrow). */
export interface BattleTutorialView {
  bubble: { name: string; portrait: string | null; video: string | null; lift: number; text: string } | null;
  uiArrow: string | null;
}

type TutStep =
  | { kind: 'bubble'; text: string }                                        // blocks on OK
  | { kind: 'uiArrow'; selector: string; until: BattleTutorialEvent }       // DOM arrow until the event
  | { kind: 'fieldArrow'; at: 'deploy' | 'target'; until: BattleTutorialEvent } // canvas chevron until the event
  | { kind: 'bubbleOn'; on: BattleTutorialEvent; text: string };            // silent until the event, then a bubble

const SCRIPT: TutStep[] = [
  { kind: 'bubble', text: 'Click the + Max button to add your Scouts to a deployment.' },
  { kind: 'uiArrow', selector: '[data-guide="deploy-max"]', until: 'staged' },
  { kind: 'bubble', text: 'Now deploy the units by clicking where the arrow is pointing.' },
  { kind: 'fieldArrow', at: 'deploy', until: 'deployed' },
  { kind: 'fieldArrow', at: 'target', until: 'ordered' },
  { kind: 'bubbleOn', on: 'kill', text: 'See how your reputation just increased?' },
];

export class BattleTutorial {
  /** Set by the battle screen — receives every view change (bubble/arrow to render). */
  onView: ((v: BattleTutorialView) => void) | null = null;
  private idx = 0;
  private waitingOk = false;
  private deployCell: { gx: number; gy: number } | null = null;

  constructor(private readonly stage: BattleStage) {
    stage.onTutorial = (ev) => this.onEvent(ev);
  }

  /** Begin (call once the screen has wired onView). */
  start(): void {
    this.enter();
  }

  /** OK on the current bubble. */
  ok(): void {
    if (!this.waitingOk) return;
    this.waitingOk = false;
    this.idx++;
    this.enter();
  }

  dispose(): void {
    this.stage.onTutorial = null;
    this.stage.hideGuide();
    this.onView = null;
  }

  private step(): TutStep | undefined {
    return SCRIPT[this.idx];
  }

  /** Enter the current step: put up its bubble/arrow and wait for its OK or event. */
  private enter(): void {
    const s = this.step();
    if (!s) { this.emit(null, null); return; } // script done — the raid is the player's now
    if (s.kind === 'bubble') {
      this.waitingOk = true;
      this.emit(s.text, null);
      return;
    }
    if (s.kind === 'uiArrow') {
      this.emit(null, s.selector);
      return;
    }
    if (s.kind === 'fieldArrow') {
      const cell = s.at === 'deploy'
        ? (this.deployCell = this.stage.suggestDeploy())
        : this.stage.suggestTarget(this.deployCell ?? { gx: 0, gy: 0 });
      if (!cell) { this.idx++; this.enter(); return; } // nowhere to point — skip the beat
      this.stage.guideAt(cell.gx, cell.gy);
      this.emit(null, null);
      return;
    }
    // bubbleOn: silent until its event fires (onEvent turns it into a bubble)
    this.emit(null, null);
  }

  private onEvent(ev: BattleTutorialEvent): void {
    const s = this.step();
    if (!s) return;
    if ((s.kind === 'uiArrow' || s.kind === 'fieldArrow') && s.until === ev) {
      if (s.kind === 'fieldArrow') this.stage.hideGuide();
      this.idx++;
      this.enter();
      return;
    }
    if (s.kind === 'bubbleOn' && s.on === ev) {
      this.waitingOk = true;
      this.emit(s.text, null);
    }
  }

  private emit(bubbleText: string | null, uiArrow: string | null): void {
    this.onView?.({
      bubble: bubbleText ? { ...ADVISORS.ethan, text: bubbleText } : null,
      uiArrow,
    });
  }
}
