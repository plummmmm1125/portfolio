declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    ASSETS?: Fetcher;
    BARK_URL?: string;
    BUCKET?: R2Bucket;
  }
}
