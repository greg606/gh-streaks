// Small, dependency-free validators for user-supplied settings.

// Deliberately conservative single-address email check: no whitespace, no
// commas, exactly one "@", a dotted domain, and a sane overall length.
const EMAIL_RE = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;

/**
 * Validate and canonicalize a single email address.
 * Returns the canonical address (domain lowercased) or null when invalid.
 * @param {string} input
 * @returns {string|null}
 */
export function canonicalizeEmail(input) {
  if (typeof input !== 'string') return null;
  const email = input.trim();
  if (!email || email.length > 254) return null;
  if (/[\s,]/.test(email)) return null;
  if (!EMAIL_RE.test(email)) return null;
  const at = email.lastIndexOf('@');
  const local = email.slice(0, at);
  const domain = email.slice(at + 1).toLowerCase();
  return `${local}@${domain}`;
}

/**
 * Check that a string is a valid IANA timezone by trying to build a formatter.
 * @param {string} tz
 * @returns {boolean}
 */
export function isValidTimezone(tz) {
  if (typeof tz !== 'string' || !tz.trim()) return false;
  try {
    // Throws a RangeError for unknown zones.
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
