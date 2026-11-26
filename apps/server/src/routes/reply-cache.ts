/**
 * Each board's last element reply (its JSON), with the board's `editedAt` it was read at. Every
 * element write goes through applyOps (elements.ts), which moves `editedAt` in the same
 * transaction, so a reply is reused only while the board's `editedAt` still matches. That holds
 * across server processes too; this process also drops a board's reply as soon as it writes. A
 * big board takes ~0.5 s to read from the database (2 MB of rows), and about nothing from here.
 */
const replies = new Map<string, { editedAt: number; body: string }>();
/** Characters of JSON in `replies`. Every change to `replies` goes through the functions below. */
let repliesSize = 0;
/** Characters of JSON kept in all; the boards opened longest ago go first. */
export const REPLIES_MAX_SIZE = 64 * 1024 * 1024;

/** Drops the board's remembered reply, if any. */
export function forgetReply(boardId: string) {
  const reply = replies.get(boardId);
  if (!reply) return;
  replies.delete(boardId);
  repliesSize -= reply.body.length;
}

/** Remembers the board's reply, as the newest; the oldest go while the cache is over its size. */
export function rememberReply(boardId: string, editedAt: number, body: string) {
  forgetReply(boardId);
  // One board this big would push out most of the others.
  if (body.length > REPLIES_MAX_SIZE / 4) return;
  replies.set(boardId, { editedAt, body });
  repliesSize += body.length;
  for (const id of replies.keys()) {
    if (repliesSize <= REPLIES_MAX_SIZE) break;
    forgetReply(id);
  }
}

/** The board's remembered reply if it's still current, moved to the newest place. */
export function currentReply(boardId: string, editedAt: number) {
  const reply = replies.get(boardId);
  if (!reply) return null;
  if (reply.editedAt !== editedAt) {
    forgetReply(boardId);
    return null;
  }
  replies.delete(boardId);
  replies.set(boardId, reply);
  return reply.body;
}

/** What the cache holds: boards and characters of JSON. */
export const replyCacheSize = () => ({ boards: replies.size, chars: repliesSize });
