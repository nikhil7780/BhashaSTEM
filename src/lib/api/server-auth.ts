import * as admin from 'firebase-admin';
import { firebaseConfig } from '@/firebase/config';

const APP_NAME = 'id-token-verifier';

/**
 * A dedicated Admin app used only to verify Firebase ID tokens. Verifying a
 * token needs just the project id (Google's public keys check the signature),
 * so this works without a service account for the Firebase project.
 */
function verifierApp(): admin.app.App {
  const existing = admin.apps.find(a => a?.name === APP_NAME);
  if (existing) return existing;
  return admin.initializeApp(
    { projectId: process.env.FIREBASE_PROJECT_ID || firebaseConfig.projectId },
    APP_NAME
  );
}

export interface RequestUser {
  uid: string;
  name?: string;
}

/** Returns the signed-in user from an "Authorization: Bearer <Firebase ID token>" header, or null. */
export async function getRequestUser(req: Request): Promise<RequestUser | null> {
  const header = req.headers.get('authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  try {
    const decoded = await verifierApp().auth().verifyIdToken(match[1]);
    return { uid: decoded.uid, name: decoded.name };
  } catch (e) {
    console.warn('[api] Invalid ID token:', (e as Error).message);
    return null;
  }
}
