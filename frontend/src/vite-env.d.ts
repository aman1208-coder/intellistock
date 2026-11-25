/// <reference types="vite/client" />
interface ImportMetaEnv {
	readonly VITE_API_BASE_URL?: string;
	readonly VITE_MEMBER_LOGIN_URL?: string;
}

interface ImportMeta {
	readonly env: ImportMetaEnv;
}

declare const process: { env: Record<string, string | undefined> };
