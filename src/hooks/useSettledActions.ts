import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MutableRefObject,
} from 'react';

interface QueuedAction<Name> {
  name: Name;
  arg?: string;
  workspace: number;
}

/**
 * Queues work until the pixel pipeline has caught up with the latest edits.
 *
 * Applied strokes only reach `displayFrames` after an async pipeline pass, so
 * saving or exporting straight away would still use the old pixels. Each action
 * is looked up by name when it runs, so it sees the newest frames and not the
 * ones from the click. Actions queued before another character was opened are
 * dropped, so they can never run against the wrong one.
 */
export function useSettledActions<
  Actions extends Record<string, (arg?: string) => unknown>,
>(
  actions: Actions,
  isSettled: boolean,
  workspaceRef: MutableRefObject<number>,
): (name: keyof Actions, arg?: string) => void {
  const [queue, setQueue] = useState<QueuedAction<keyof Actions>[]>([]);
  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  useEffect(() => {
    if (!isSettled || queue.length === 0) return;
    setQueue([]);
    for (const { name, arg, workspace } of queue) {
      if (workspace === workspaceRef.current) {
        void actionsRef.current[name](arg);
      }
    }
  }, [isSettled, queue, workspaceRef]);

  return useCallback(
    (name, arg) => {
      const workspace = workspaceRef.current;
      setQueue((prev) => [...prev, { name, arg, workspace }]);
    },
    [workspaceRef],
  );
}
