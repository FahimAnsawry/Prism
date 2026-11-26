// A board editor's sync in one hook: saving (useBoardSaver), changes saved elsewhere put on the
// board (useRemoteOps, held while a gesture runs), and catching up after a reconnect or a save
// the server refused as stale. BoardEditor uses it, and the sync tests drive it the same way.

import type { BoardElement } from "@prism/shared";
import { type Dispatch, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BoardAction, BoardState } from "./board-model";
import { boardCatchUpSource, type CatchUpSource, useBoardSaver } from "./board-sync";
import { remoteHold, useRemoteOps } from "./remote-ops";

export function useEditorSync({
  boardId,
  initial,
  editedAt,
  state,
  dispatch,
  onReveal,
  source,
}: {
  boardId: string;
  /** The elements the board opened with. */
  initial: BoardElement[];
  /** The board's `editedAt` (ms) when `initial` was read. */
  editedAt: number | null;
  state: BoardState;
  dispatch: Dispatch<BoardAction>;
  /** Gets the elements an AI editor's staged batch is about to draw, to bring them into view. */
  onReveal?: (elements: BoardElement[]) => void;
  /** Where to catch up from (the signed-in board's API by default). */
  source?: CatchUpSource;
}) {
  /** Changes saved elsewhere wait here while a drag, resize or drawing runs (remote-ops.ts). */
  const [hold] = useState(remoteHold);
  const catchUpRef = useRef<(joinedAt?: number | null) => Promise<void>>(async () => {});
  const { status, receive, isNew, catchUp } = useBoardSaver(boardId, initial, state.elements, {
    editedAt,
    removed: state.removed,
    // Part of a save lost to newer versions saved elsewhere: get them, then it saves again.
    onStale: () => catchUpRef.current(),
  });
  const { apply, show } = useRemoteOps({
    receive,
    isNew,
    dispatch,
    hold,
    ...(onReveal && { onReveal }),
  });

  const from = useMemo(() => source ?? boardCatchUpSource(boardId), [source, boardId]);
  useEffect(() => {
    catchUpRef.current = async (joinedAt) => {
      show(await catchUp(from, joinedAt, hold.idle));
    };
  }, [catchUp, from, show, hold]);

  /**
   * Catches up with what changed on the server and shows it. `joinedAt` is the board's
   * `editedAt` a (re)join answered with (see useBoardSaver's `catchUp`).
   */
  const catchUpNow = useCallback((joinedAt?: number | null) => catchUpRef.current(joinedAt), []);

  return { status, hold, applyRemote: apply, catchUp: catchUpNow };
}
