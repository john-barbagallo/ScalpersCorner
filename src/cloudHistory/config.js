// CLOUD HISTORY — every tunable of the cloud copy in one place (P0 prototype limits + P1 usage guardrails).
export const CLOUD = Object.freeze({
  SCHEMA: 1,
  CHUNK_CHARS: 200_000, // one evidence part (Firestore document limit 1 MiB; 200k chars leaves room for multi-byte text)
  MAX_CHUNKS: 250,
  MAX_IMPORTS: 5_000,
  RECORD_JSON_MAX: 60_000,
  MAX_RECORDS: 20_000,
  OUTBOX_MAX: 500,
  // P1 usage guardrails, per device per UTC day — far below the free tier (50,000 reads / 20,000 writes per day per project)
  DAILY_READS: 15_000,
  DAILY_WRITES: 6_000,
  RETRY_DELAYS_MS: Object.freeze([1_000, 4_000, 10_000]), // 3 retries of a transient error, then stop (resumable)
})
