import { useLayoutEffect, useRef } from 'react';
import { KichenBridge } from './KichenBridge';
import { initTouchIndicator } from './touchIndicator';
import { useKitchenGame } from './useKitchenGame';
import './logic.css';

export default function App() {
  const game = useKitchenGame();
  const bridge = useRef<KichenBridge | null>(null);

  useLayoutEffect(() => {
    bridge.current = new KichenBridge();
    const destroyTouchIndicator = initTouchIndicator();
    return () => { destroyTouchIndicator(); bridge.current?.destroy(); bridge.current = null; };
  }, []);

  useLayoutEffect(() => { bridge.current?.update(game); });
  return null;
}
