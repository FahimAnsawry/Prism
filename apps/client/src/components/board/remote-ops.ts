// Ops saved elsewhere (another tab, an AI editor) put on this tab's board.
//
// A gesture (a drag, resize or drawing; gestures.ts) works from the board as it was when it
// started and shows each step as a whole new board. A change put on the board meanwhile would be
// dropped by its next step, and the next save would then take it back on the server: delete the
// shapes, move the shape back. So changes that arrive during a gesture wait in a RemoteHold until
// it ends, and only then are they recorded as saved and shown, as their own undo step.
//
// They're also shown with flushSync, so the board a gesture starts from (the canvas's props at
// pointerdown) always has every change this tab has recorded as saved.

import type { BoardElement, ElementOp, Peer } from "@prism/shared";
import { useCallback, useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import type { BoardAction } from "./board-model";
import { loadFont } from "./fonts";
import { revealOps } from "./remote-reveal";

export interface RemoteHold {
  /** Whether a gesture is running. */
  readonly holding: boolean;
  /** A gesture started: hold changes from now on. */
  start: () => void;
  /** The gesture ended (or was called off): what waited runs now, in order. */
  end: () => void;
  /** Runs `fn` now, or once the gesture ends. */
  run: (fn: () => void) => void;
  /** Resolves once no gesture is running. */
  idle: () => Promise<void>;
}

export function remoteHold(): RemoteHold {
  let holding = false;
  let waiting: (() => void)[] = [];
  return {
    get holding() {
      return holding;
    },
    start() {
      holding = true;
    },
    end() {
      if (!holding) return;
      holding = false;
      const queue = waiting;
      waiting = [];
      for (const fn of queue) fn();
    },
    run(fn) {
      if (holding) waiting.push(fn);
      else fn();
    },
    idle() {
      return holding ? new Promise((resolve) => waiting.push(resolve)) : Promise.resolve();
    },
  };
}

/** Loads the fonts that text in `ops` uses (an AI editor's may be new to this tab). */
function loadOpFonts(ops: ElementOp[]) {
  for (const op of ops) {
    const el = op.op === "create" ? op.element : op.op === "update" ? op.changes : null;
    if (el?.font) void loadFont(el.font, typeof el.fontWeight === "number" ? el.fontWeight : 400);
  }
}

/**
 * Puts ops saved elsewhere on the board. `receive` records ops as saved and returns the ones new
 * to this tab, `isNew` tells without recording. `hold` (an editor's) keeps them back while a
 * gesture runs. `onReveal` gets the elements an AI editor's staged batch is about to draw, to
 * bring them into view. Returns `apply` for ops as they arrive (`staged`: a big batch to reveal
 * step by step) and `show` for ops already recorded (a catch-up's).
 */
export function useRemoteOps({
  receive,
  isNew,
  dispatch,
  hold,
  onReveal,
}: {
  receive: (ops: ElementOp[]) => ElementOp[];
  isNew: (op: ElementOp) => boolean;
  dispatch: (action: BoardAction) => void;
  hold?: RemoteHold;
  onReveal?: (elements: BoardElement[]) => void;
}) {
  const reveal = useRef(onReveal);
  useEffect(() => {
    reveal.current = onReveal;
  });

  // Reveals in progress, stopped when the board closes.
  const reveals = useRef(new Set<() => void>());
  useEffect(() => {
    const running = reveals.current;
    return () => {
      for (const stop of running) stop();
      running.clear();
    };
  }, []);

  /** Shows ops already recorded as saved: one undo step, or part of `batch`'s. */
  const show = useCallback(
    (ops: ElementOp[], batch?: string) => {
      if (ops.length === 0) return;
      flushSync(() => dispatch({ type: "remote", ops, ...(batch !== undefined && { batch }) }));
      loadOpFonts(ops);
    },
    [dispatch],
  );

  const apply = useCallback(
    (ops: ElementOp[], staged?: Peer) => {
      const run = () => {
        if (!staged) {
          show(receive(ops));
          return;
        }
        // A whole screen an AI editor drew: shown being built, each part recorded as it shows.
        if (!ops.some(isNew)) return;
        const stop = revealOps({
          ops,
          peer: staged,
          receive,
          show,
          ...(hold && { hold }),
          onStart: (created) => reveal.current?.(created),
          // Called from a later step's timer, never while revealOps is still running.
          onEnd: () => {
            if (stop) reveals.current.delete(stop);
          },
        });
        if (stop) reveals.current.add(stop);
      };
      if (hold) hold.run(run);
      else run();
    },
    [receive, isNew, show, hold],
  );

  return { apply, show };
}
