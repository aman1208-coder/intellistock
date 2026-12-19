/// <reference types="vite/client" />
interface ImportMetaEnv {
	readonly VITE_API_BASE_URL?: string;
	readonly VITE_MEMBER_LOGIN_URL?: string;
	readonly VITE_FIREBASE_API_KEY?: string;
	readonly VITE_FIREBASE_AUTH_DOMAIN?: string;
	readonly VITE_FIREBASE_PROJECT_ID?: string;
	readonly VITE_FIREBASE_APP_ID?: string;
	readonly VITE_FIREBASE_MESSAGING_SENDER_ID?: string;
	readonly VITE_APPCHECK_SITE_KEY?: string;
	readonly VITE_APPCHECK_DEBUG?: string;
	readonly DEV: boolean;
}

interface ImportMeta {
	readonly env: ImportMetaEnv;
}

declare const process: { env: Record<string, string | undefined> };

interface Window {
	FIREBASE_APPCHECK_DEBUG_TOKEN?: boolean | string;
}
