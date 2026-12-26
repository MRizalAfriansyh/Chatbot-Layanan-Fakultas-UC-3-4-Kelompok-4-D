// Role pengguna dan hak akses dokumen: publik < staf < admin. Kunci dibandingkan dengan timing-safe.
import { timingSafeEqual, createHash } from 'node:crypto';

export const roles = Object.freeze(['publik', 'staf', 'admin']);
const rank = Object.fromEntries(roles.map((role, index) => [role, index]));

export function isValidRole(value) {
  return roles.includes(value);
}

export function canAccess(role, documentAccess) {
  return rank[role] >= rank[documentAccess];
}

export function allowedAccessLevels(role) {
  return roles.filter((level) => canAccess(role, level));
}

function keysMatch(provided, expected) {
  if (!expected || typeof provided !== 'string' || !provided) return false;
  const first = createHash('sha256').update(provided).digest();
  const second = createHash('sha256').update(expected).digest();
  return timingSafeEqual(first, second);
}

// Menentukan role dari header x-access-key (admin/staf) atau x-admin-key (lama, admin). Tanpa kunci valid = publik.
export function resolveRole(headers, { adminKey = '', staffKey = '' } = {}) {
  const provided = [headers['x-access-key'], headers['x-admin-key']].find((value) => typeof value === 'string' && value);
  if (keysMatch(provided, adminKey)) return 'admin';
  if (keysMatch(provided, staffKey)) return 'staf';
  return 'publik';
}
