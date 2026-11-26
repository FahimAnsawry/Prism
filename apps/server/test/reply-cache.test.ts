// The board reply cache (routes/reply-cache.ts): its size has to follow every removal, or the
// cache fills with nothing and stops caching.

import { describe, expect, it } from "vitest";
import {
  currentReply,
  forgetReply,
  REPLIES_MAX_SIZE,
  rememberReply,
  replyCacheSize,
} from "../src/routes/reply-cache.js";

const TWO_MB = "x".repeat(2 * 1024 * 1024);

describe("board reply cache", () => {
  it("keeps caching a 2 MB board opened and edited 60 times", () => {
    const boardId = "8b0c2f9e-0000-4000-8000-000000000001";
    for (let open = 1; open <= 60; open++) {
      // Opened: read from the database and remembered at this `editedAt`.
      expect(currentReply(boardId, open)).toBeNull();
      rememberReply(boardId, open, TWO_MB);
      expect(currentReply(boardId, open)).toBe(TWO_MB);
      // Edited: the save forgets the reply.
      forgetReply(boardId);
    }
    rememberReply(boardId, 61, TWO_MB);
    expect(currentReply(boardId, 61)).toBe(TWO_MB);
    expect(replyCacheSize()).toEqual({ boards: 1, chars: TWO_MB.length });
    forgetReply(boardId);
  });

  it("drops a reply that's no longer current and counts it out", () => {
    rememberReply("board-a", 1, "abc");
    expect(currentReply("board-a", 2)).toBeNull();
    expect(replyCacheSize()).toEqual({ boards: 0, chars: 0 });
  });

  it("lets the boards opened longest ago go first when it's full", () => {
    const quarter = "y".repeat(REPLIES_MAX_SIZE / 4);
    for (let i = 0; i < 5; i++) rememberReply(`board-${i}`, 1, quarter);
    // Five quarters don't fit: the first one opened went.
    expect(currentReply("board-0", 1)).toBeNull();
    expect(currentReply("board-4", 1)).toBe(quarter);
    expect(replyCacheSize().chars).toBeLessThanOrEqual(REPLIES_MAX_SIZE);
    for (let i = 0; i < 5; i++) forgetReply(`board-${i}`);
    expect(replyCacheSize()).toEqual({ boards: 0, chars: 0 });
  });

  it("doesn't keep a board over a quarter of the cache", () => {
    rememberReply("huge", 1, "z".repeat(REPLIES_MAX_SIZE / 4 + 1));
    expect(currentReply("huge", 1)).toBeNull();
    expect(replyCacheSize()).toEqual({ boards: 0, chars: 0 });
  });
});
