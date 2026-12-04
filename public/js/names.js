// Friendly room codes like "quiet-fox-42", and parsing of what people type or paste.

const ADJECTIVES = [
  'quiet', 'calm', 'cozy', 'sunny', 'gentle', 'bright', 'misty', 'steady', 'mellow', 'brave',
  'clever', 'curious', 'golden', 'silver', 'little', 'happy', 'lucky', 'swift', 'wise', 'kind',
];

const NOUNS = [
  'fox', 'owl', 'panda', 'otter', 'koala', 'maple', 'cedar', 'river', 'comet', 'cloud',
  'lake', 'meadow', 'robin', 'tiger', 'whale', 'lotus', 'pine', 'moon', 'star', 'finch',
];

const pick = (list) => list[Math.floor(Math.random() * list.length)];

export function randomRoomCode() {
  return `${pick(ADJECTIVES)}-${pick(NOUNS)}-${10 + Math.floor(Math.random() * 90)}`;
}

const ROOM_ID_RE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

export function isValidRoomCode(code) {
  return ROOM_ID_RE.test(code);
}

/**
 * Turn what someone typed into a room code. Accepts a bare code
 * ("Quiet Fox 42") or a full invite link (".../r/quiet-fox-42").
 * Returns null if nothing usable is left.
 */
export function parseRoomInput(input) {
  let text = String(input || '').trim();
  const fromLink = text.match(/\/r\/([^/?#\s]+)/i);
  if (fromLink) text = decodeURIComponent(fromLink[1]);
  const code = text
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return isValidRoomCode(code) ? code : null;
}
