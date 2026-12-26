import { useCallback, useEffect, useRef, useState } from 'react';
import {
  enqueueSettledAction,
  partitionSettledActions,
  type SettledActionItem,
} from '../lib/dataLossGuards.ts';

/**
 * Queues work until the pixel pipeline has caught up with the latest edits.
 *
 * Applied strokes only reach `displayFrames` after an async pipeline pass, so
 * saving or exporting straight away would still use the old pixels. Each
 * action is bound to the workspace identity captured when it was queued
 * (character + sprite generation); if that identity changes before the
 * pipeline settles — character switch, generation, pixelize, input apply —
 * the action is dropped and reported via `onDropped` instead of running
 * against the new sprite or vanishing silently. Identical pending intents
 * dedupe, so a double-click cannot queue duplicate saves.
 */
export function useSettledActions<
  Actions extends Record<string, (arg?: string) => unknown>,
>(
  actions: Actions,
  isSettled: boolean,
  identity: number,
  onDropped: (dropped: SettledActionItem<keyof Actions & string>[]) => void,
): (name: keyof Actions, arg?: string) => void {
  const [queue, setQueue] = useState<
    SettledActionItem<keyof Actions & string>[]
  >([]);
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const onDroppedRef = useRef(onDropped);
  onDroppedRef.current = onDropped;

  useEffect(() => {
    if (queue.length === 0) return;
    const { ready, dropped } = partitionSettledActions(queue, identity);
    if (dropped.length > 0) {
      // Identity moved on: drop now with feedback, don't wait for settle.
      setQueue(ready);
      onDroppedRef.current(dropped);
      return;
    }
    if (!isSettled) return;
    setQueue([]);
    for (const { name, arg } of ready) {
      void actionsRef.current[name](arg);
    }
  }, [identity, isSettled, queue]);

  return useCallback(
    (name, arg) => {
      setQueue((prev) =>
        enqueueSettledAction(prev, {
          name: name as keyof Actions & string,
          arg,
          identity,
        }),
      );
    },
    [identity],
  );
}
