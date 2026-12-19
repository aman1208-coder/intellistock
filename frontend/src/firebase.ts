import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode, type AI, type GenerativeModel } from 'firebase/ai';
import { SYSTEM_INSTRUCTION, selectFirebaseInferenceMode, type HybridMode } from './hybridCore';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
};

let app: FirebaseApp | undefined;
let appCheckInitialized = false;
let aiInstance: AI | undefined;
const modelCache = new Map<HybridMode, GenerativeModel>();

export function isFirebaseConfigured(): boolean {
  return Object.values(firebaseConfig).every((value) => Boolean(value?.trim()))
    && Boolean(import.meta.env.VITE_APPCHECK_SITE_KEY?.trim());
}

function getConfiguredApp(): FirebaseApp {
  const missing = Object.entries(firebaseConfig)
    .filter(([, value]) => !value?.trim())
    .map(([key]) => key);
  if (missing.length > 0) {
    throw new Error(`Firebase configuration is missing: ${missing.join(', ')}.`);
  }
  if (!import.meta.env.VITE_APPCHECK_SITE_KEY?.trim()) {
    throw new Error('Firebase App Check site key is not configured.');
  }

  if (!app) {
    app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  }
  if (!appCheckInitialized) {
    if (import.meta.env.DEV || import.meta.env.VITE_APPCHECK_DEBUG === 'true') {
      self.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
    }
    initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(import.meta.env.VITE_APPCHECK_SITE_KEY),
      isTokenAutoRefreshEnabled: true,
    });
    appCheckInitialized = true;
  }
  return app;
}

export function createFirebaseModel(mode: HybridMode): GenerativeModel {
  const cached = modelCache.get(mode);
  if (cached) {
    return cached;
  }
  aiInstance = aiInstance ?? getAI(getConfiguredApp(), { backend: new GoogleAIBackend() });
  const inferenceModeName = selectFirebaseInferenceMode(mode);
  const inferenceMode = InferenceMode[inferenceModeName];
  const model = getGenerativeModel(aiInstance, {
    mode: inferenceMode,
    inCloudParams: {
      model: 'gemini-3.5-flash-lite',
      systemInstruction: SYSTEM_INSTRUCTION,
    },
    onDeviceParams: {
      createOptions: {
        expectedInputs: [{ type: 'text', languages: ['en'] }],
        expectedOutputs: [{ type: 'text', languages: ['en'] }],
        initialPrompts: [{
          role: 'system',
          content: [{ type: 'text', value: SYSTEM_INSTRUCTION }],
        }],
      },
    },
  });
  modelCache.set(mode, model);
  return model;
}
