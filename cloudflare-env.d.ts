declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    DSH_ORIGIN_TEMPLATE?: string;
    DSH_LOCAL_BROKER?: string;
    DSH_PROJECT_SECRET?: string;
    DSH_MODEL_GATEWAY?: string;
    DEEPSEEK_API_KEY?: string;
  }
}
