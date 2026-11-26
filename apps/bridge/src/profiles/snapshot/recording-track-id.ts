// The session's track as the recording itself gives it (B16FIX; C62b): the track id of its first Session packet. Reads
// a growing compressed prefix synchronously (the first Session packet comes within the session's first second), so a
// whole recording is never inflated for it. Reads only.
import { closeSync, openSync, readSync } from 'node:fs';
import { constants, gunzipSync } from 'node:zlib';
import { decode, PacketId, peekHeader } from '@pitwall/protocol';
import { PwrecParser } from '../../pwrec/parser.ts';

/** The first compressed prefix read, and the largest one before giving up. */
const FIRST_BYTES = 64 * 1024;
const MAX_BYTES = 16 * 1024 * 1024;

/** The track id of the recording's first Session packet; `undefined` without a readable recording, a Session packet or a known track (-1). */
export function recordingTrackId(recordingPath: string): number | undefined {
  let fd: number;
  try {
    fd = openSync(recordingPath, 'r');
  } catch {
    return undefined;
  }
  try {
    for (let size = FIRST_BYTES; ; size *= 4) {
      const head = Buffer.alloc(Math.min(size, MAX_BYTES));
      const length = readSync(fd, head, 0, head.length, 0);
      const found = sessionTrackIn(head.subarray(0, length));
      if (found !== 'more') return found;
      if (length < head.length || head.length >= MAX_BYTES) return undefined;
    }
  } catch {
    return undefined;
  } finally {
    closeSync(fd);
  }
}

/** The first Session packet's track in the compressed prefix `head`; `'more'` when the prefix holds none yet. */
function sessionTrackIn(head: Uint8Array): number | undefined | 'more' {
  if (head.length === 0) return undefined;
  const parser = new PwrecParser();
  for (const record of parser.push(gunzipSync(head, { finishFlush: constants.Z_SYNC_FLUSH }))) {
    if (peekHeader(record.payload)?.packetId !== PacketId.session) continue;
    const result = decode(record.payload);
    if (!result.ok || result.packet.packetId !== PacketId.session) continue;
    const { trackId } = result.packet;
    return trackId >= 0 ? trackId : undefined;
  }
  return parser.error === undefined ? 'more' : undefined;
}
