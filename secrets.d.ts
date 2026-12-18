// Secrets set via `wrangler secret put` are not visible to `wrangler types`,
// so declare their Env shape here to keep `env.AUTH_SECRET` etc. typed
// after the placeholder vars were removed from wrangler.jsonc.
interface Env {
	AUTH_SECRET: string;
	GOOGLE_CLIENT_ID: string;
	GOOGLE_CLIENT_SECRET: string;
}

declare namespace Cloudflare {
	interface Env {
		AUTH_SECRET: string;
		GOOGLE_CLIENT_ID: string;
		GOOGLE_CLIENT_SECRET: string;
	}
}
