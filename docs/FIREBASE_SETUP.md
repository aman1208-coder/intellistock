# Firebase AI Logic hybrid chatbot setup

This guide covers the Firebase-backed hybrid inference added during the
#BuildHybridAI hackathon submission period. The inventory dashboard, FastAPI
backend, live inventory APIs, and existing classifier-based chatbot are
pre-existing IntelliStock features.

## Architecture and data boundaries

The authenticated backend continues to answer known chatbot intents from live
data. When that classifier reports a low-confidence out-of-scope answer, or the
user selects **Ask AI**, the frontend builds a small context from product rows
already loaded for the signed-in account and calls Firebase AI Logic.

In **Prefer on-device** mode, Firebase uses Chrome's Gemini Nano Prompt API when
available and falls back to the cloud-hosted model otherwise. **Only on-device**
does not fall back, while **Only cloud** uses the cloud model. The UI displays
the SDK-reported inference source; it does not guess. AI prompts include only
product name, SKU, stock quantity, reorder threshold, and (for stock questions)
a low-stock count. They do not include passwords, tokens, user records, or
observability/security-event data. Cloud fallback sends this minimal product
context to Firebase.

## Firebase Console setup

1. Create a Firebase project at [Firebase Console](https://console.firebase.google.com/).
2. Register a **Web app** in Project settings and copy its web configuration
   values into the local frontend environment (see below).
3. In **AI Services > AI Logic**, complete **Get started** and enable the
   **Gemini Developer API** provider. Ensure App Check enforcement is enabled
   for Firebase AI Logic before releasing the feature.
4. In **Security > App Check**, register the Web app with the **reCAPTCHA
   Enterprise** provider. Add the exact local/deployed frontend hostnames to
   the provider's allowed domains and use its site key as
   `VITE_APPCHECK_SITE_KEY`.
5. For local debugging only, start the frontend with `VITE_APPCHECK_DEBUG=true`
   (or use Vite's development mode). The documented App Check debug provider
   logs a debug token in the browser developer console; register that token
   under **Security > App Check > Apps > Manage debug tokens**. Treat it as a
   secret: never commit or share it, and do not use debug mode in production.
6. When deploying the frontend, add its exact hostname to the App Check
   reCAPTCHA allowed domains. Firebase web configuration and the App Check site
   key are build-time values, so rebuild the frontend after changing them.

## Frontend environment

Create `frontend/.env` (ignored by Git) from `frontend/.env.example`, then fill
in the values from the registered Firebase Web app and App Check:

```dotenv
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_APP_ID=
VITE_FIREBASE_MESSAGING_SENDER_ID=
VITE_APPCHECK_SITE_KEY=
VITE_APPCHECK_DEBUG=false
```

`VITE_APPCHECK_DEBUG` is an explicit opt-in for local debugging. Do not set it
for production. Run `npm ci`, `npm run test:hybrid`, and `npm run build` from
`frontend/`; use `npm run dev` for local development. `VITE_*` values are
embedded in the generated bundle and require a rebuild after edits.

## Gemini Nano in Chrome

Firebase's current hybrid Web guide requires desktop Chrome 139 or newer.
Enable `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input` and restart
Chrome. The first request may trigger a multi-minute model download. Firebase
may use cloud fallback while the on-device model is being prepared in
**Prefer on-device** mode.

Chrome's Prompt API requirements are platform-specific: Windows 10/11, macOS
13+, Linux, or ChromeOS on Chromebook Plus with platform version 16389.0.0 or
later. Chrome for Android/iOS and non-Chromebook Plus ChromeOS are not
currently supported for this API. The device needs at least 22 GB free on the
Chrome profile volume and either a GPU with more than 4 GB VRAM or a CPU with
at least 16 GB RAM and 4 cores. An unmetered connection is required for the
initial model download. Chrome can remove the model if free space later falls
below 10 GB. These requirements can change; consult the current
[Chrome Prompt API requirements](https://developer.chrome.com/docs/ai/prompt-api)
and [Firebase hybrid Web guide](https://firebase.google.com/docs/ai-logic/hybrid/web/get-started)
before recording a demo.

## Verification

1. Configure Firebase and App Check, then set the frontend environment above.
2. Start the backend and frontend using the normal IntelliStock development
   instructions in the [README](../README.md).
3. Sign in, ask a known inventory question, and confirm the existing
   classifier-backed answer still works.
4. Select **Prefer on-device**, click **Ask AI**, and check that the answer
   carries the SDK-reported **On-device** or **Cloud** badge. A missing model
   or unsupported browser may legitimately use cloud fallback in this mode.
5. Select **Only on-device** on a supported Chrome machine to verify the local
   path; select **Only cloud** to verify the cloud path. Confirm App Check is
   enforced and only development has an App Check debug token registered.

The hybrid flow and its mode selection are also covered by the lightweight
mocked-model checks: `npm run test:hybrid`.

## References

- [Firebase AI Logic hybrid Web setup](https://firebase.google.com/docs/ai-logic/hybrid/web/get-started)
- [Hybrid inference modes and source detection](https://firebase.google.com/docs/ai-logic/hybrid/web/configuration-options)
- [App Check reCAPTCHA Enterprise provider](https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider)
- [App Check debug provider](https://firebase.google.com/docs/app-check/web/debug-provider)
- [Chrome Prompt API](https://developer.chrome.com/docs/ai/prompt-api)
