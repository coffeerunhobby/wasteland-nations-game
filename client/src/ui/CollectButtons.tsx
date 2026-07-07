import type { ReadyView } from '../engine/IsoStage';

/**
 * The blue "collect" tags that hover over finished scaffolds. A job's timer elapsing doesn't complete
 * it — the player clicks the tag to finalize (build/repair/scavenge), award salvage, and send the
 * workers home. One tag per ready job, anchored over its scaffold (re-positioned on camera move).
 */
export function CollectButtons({ views, onCollect }: { views: ReadyView[]; onCollect: (gx: number, gy: number) => void }) {
  return (
    <>
      {views.map((v) => (
        <button
          key={`${v.gx},${v.gy}`}
          className="collect-btn"
          data-collect-type={v.type}
          style={{ left: v.x, top: v.y }}
          title={`Collect — ${v.label} complete`}
          onClick={() => onCollect(v.gx, v.gy)}
        >
          ✓
        </button>
      ))}
    </>
  );
}
