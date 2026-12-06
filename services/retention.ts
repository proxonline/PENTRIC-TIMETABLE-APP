/**
 * Multi-Year Retention & Firestore 1 MiB Payload Budget Guard
 * Shared across client storage, server routes, and Firestore admin/client sync.
 */

export const FIRESTORE_SAFE_DOC_BYTES = 720_000; // Safely below Firestore's 1,048,576-byte hard limit
export const MAX_PROFILE_PICTURE_CHARS = 140_000; // ~105 KB base64 ceiling per teacher avatar

export const COLLECTION_RETENTION_CAPS: Record<string, { maxItems: number; order: 'newest-first' | 'oldest-first' }> = {
  ota_history_v2: { maxItems: 6, order: 'oldest-first' },
  ota_notifications_v2: { maxItems: 250, order: 'newest-first' },
  ota_audit_logs_v1: { maxItems: 350, order: 'newest-first' },
  ota_chat_messages: { maxItems: 300, order: 'oldest-first' },
  ota_requests_v2: { maxItems: 200, order: 'newest-first' },
  ota_absences_v1: { maxItems: 200, order: 'newest-first' },
  ota_exams: { maxItems: 120, order: 'oldest-first' },
  ota_pending_verifications_v1: { maxItems: 100, order: 'newest-first' },
  ota_pending_password_resets_v1: { maxItems: 100, order: 'newest-first' },
};

const utf8Encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

export function getUtf8ByteLength(value: any): number {
  const json = typeof value === 'string' ? value : JSON.stringify(value ?? null);
  if (!json) return 0;
  if (utf8Encoder) {
    return utf8Encoder.encode(json).length;
  }
  return json.length * 2;
}

function extractItemTimestamp(item: any): number {
  if (!item || typeof item !== 'object') return 0;
  const candidates = [item.timestamp, item.createdAt, item.updatedAt, item.registeredAt, item.lastSentAt];
  for (const val of candidates) {
    if (typeof val === 'number' && Number.isFinite(val)) return val;
  }
  return 0;
}

/**
 * Applies deterministic count retention and Firestore document size ceiling
 * so no list collection can grow past Firestore's 1 MiB document cap over multi-year usage.
 */
export function enforceListRetentionAndBudget<T = any>(key: string, rawList: T[]): T[] {
  const clean = (Array.isArray(rawList) ? rawList : []).filter((item: any) => item !== null && item !== undefined);
  const now = Date.now();

  // Filter expired transient OTP records automatically
  if (key === 'ota_pending_verifications_v1' || key === 'ota_pending_password_resets_v1') {
    const active = clean.filter((item: any) => typeof item?.expiresAt !== 'number' || item.expiresAt > now);
    const cap = COLLECTION_RETENTION_CAPS[key].maxItems;
    const trimmed = active.length > cap ? active.slice(-cap) : active;
    return fitArrayToFirestoreBudget(trimmed, 'newest-first');
  }

  // Teachers must never be evicted by count; only cap oversized inline base64 avatars
  if (key === 'ota_teachers_v3') {
    return clean.map((t: any) => {
      if (t && typeof t === 'object' && typeof t.profilePicture === 'string' && t.profilePicture.length > MAX_PROFILE_PICTURE_CHARS) {
        const { profilePicture: _dropped, ...rest } = t;
        return rest;
      }
      return t;
    });
  }

  // Requests: prioritize all PENDING items first, then newest processed items up to cap
  if (key === 'ota_requests_v2') {
    const pending = clean.filter((r: any) => r?.status === 'PENDING');
    const resolved = clean
      .filter((r: any) => r?.status !== 'PENDING')
      .sort((a: any, b: any) => extractItemTimestamp(b) - extractItemTimestamp(a));
    const maxItems = COLLECTION_RETENTION_CAPS.ota_requests_v2.maxItems;
    const remainingSlots = Math.max(0, maxItems - pending.length);
    const combined = [...pending, ...resolved.slice(0, remainingSlots)];
    return fitArrayToFirestoreBudget(combined, 'newest-first');
  }

  const rule = COLLECTION_RETENTION_CAPS[key];
  if (!rule) {
    return fitArrayToFirestoreBudget(clean, 'newest-first');
  }

  let ordered = [...clean];
  if (rule.order === 'newest-first') {
    // Keep newest first when timestamps exist; preserve relative order on ties
    ordered.sort((a, b) => extractItemTimestamp(b) - extractItemTimestamp(a));
    if (ordered.length > rule.maxItems) {
      ordered = ordered.slice(0, rule.maxItems);
    }
    return fitArrayToFirestoreBudget(ordered, 'newest-first');
  }

  // 'oldest-first' (chronological arrays like history & chat): sort ascending if timestamps exist, keep newest tail
  ordered.sort((a, b) => extractItemTimestamp(a) - extractItemTimestamp(b));
  if (ordered.length > rule.maxItems) {
    ordered = ordered.slice(ordered.length - rule.maxItems);
  }
  return fitArrayToFirestoreBudget(ordered, 'oldest-first');
}

function fitArrayToFirestoreBudget<T>(items: T[], order: 'newest-first' | 'oldest-first'): T[] {
  const result = [...items];
  while (result.length > 1 && getUtf8ByteLength({ payload: result, updatedAt: Date.now() }) > FIRESTORE_SAFE_DOC_BYTES) {
    if (order === 'newest-first') {
      result.pop(); // Drop oldest from tail
    } else {
      result.shift(); // Drop oldest from head
    }
  }
  return result;
}
