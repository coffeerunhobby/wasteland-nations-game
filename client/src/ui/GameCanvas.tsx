import { useEffect, useRef } from 'react';
import { IsoStage } from '../engine/IsoStage';

/**
 * The single React<->Pixi boundary. The Pixi canvas lives in ONE component that mounts on
 * effect and tears down on cleanup; React never re-renders per game tick (ADR-0001 footgun).
 * `onReady` hands the live stage to the app so UI (the toolbar) can drive it.
 */
export function GameCanvas({ onReady }: { onReady?: (stage: IsoStage) => void }) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let stage: IsoStage | null = null;
    let disposed = false;

    void (async () => {
      const s = new IsoStage();
      await s.init(host);
      if (disposed) {
        s.destroy();
        return;
      }
      stage = s;
      onReady?.(s);
    })();

    return () => {
      disposed = true;
      stage?.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div ref={hostRef} style={{ position: 'fixed', inset: 0 }} />;
}
