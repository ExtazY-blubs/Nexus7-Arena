/** Bindings of the API Worker (wrangler.api.toml). Secrets are set with `wrangler secret put`, never in code. */
export interface ApiEnv {
  NEXUS_DB: DurableObjectNamespace;
  FILES: R2Bucket;
  SESSION_SECRET: string;
  ENVIRONMENT?: string;
  PUBLIC_BASE_URL?: string;
  CRON_TOKEN?: string;
  SMS_WEBHOOK_TOKEN?: string;
}
