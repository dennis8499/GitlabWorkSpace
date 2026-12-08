export interface ActionAvailability {
  status: 'allowed' | 'denied' | 'unknown';
  reason?: string;
  /** Sanitized diagnostic text; the short reason remains visible without expanding it. */
  details?: string;
}
