'use client';

import { useEffect, useState } from 'react';
import { ClearwaySyncState, clearwaySync } from './sync';

export function useClearwaySync(): ClearwaySyncState & { ready: boolean } {
  const [state, setState] = useState<ClearwaySyncState>(() =>
    clearwaySync.getState()
  );
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setReady(true);
    return clearwaySync.subscribe((next) => {
      setState(next);
    });
  }, []);

  return { ...state, ready };
}
