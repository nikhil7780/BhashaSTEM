export interface ServiceAccountCredentials {
  type?: string;
  project_id: string;
  private_key: string;
  client_email: string;
  // camelCase aliases some Google SDK types expect (unused at runtime)
  projectId?: string;
  clientEmail?: string;
  privateKey?: string;
  [key: string]: unknown;
}

let cached: ServiceAccountCredentials | undefined | null = null;

/**
 * Reads the Google Cloud service account from GOOGLE_SERVICE_ACCOUNT_JSON
 * (the whole key file as one JSON string). Used for Vertex AI, Cloud
 * Text-to-Speech and Firebase Admin. Parsed once per server instance.
 */
export function getGoogleCredentials(): ServiceAccountCredentials | undefined {
  if (cached !== null) return cached;
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) {
    console.warn('[GoogleAuth] GOOGLE_SERVICE_ACCOUNT_JSON is not set; Vertex AI and Text-to-Speech are unavailable.');
    cached = undefined;
    return cached;
  }
  try {
    const creds = JSON.parse(raw) as ServiceAccountCredentials;
    // Keys pasted into dashboards often arrive with literal "\n" instead of newlines.
    if (creds.private_key?.includes('\\n')) creds.private_key = creds.private_key.replace(/\\n/g, '\n');
    if (!creds.project_id || !creds.private_key || !creds.client_email) {
      console.error('[GoogleAuth] GOOGLE_SERVICE_ACCOUNT_JSON is missing project_id, private_key or client_email.');
      cached = undefined;
      return cached;
    }
    cached = creds;
    return cached;
  } catch {
    console.error('[GoogleAuth] GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON. Paste the whole key file as one line.');
    cached = undefined;
    return cached;
  }
}
