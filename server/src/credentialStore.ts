/**
 * AWS credential resolution for local development.
 *
 * In production, no server-side credentials are configured — users supply
 * their own credentials via the Settings panel in the UI, and they are passed
 * per-session over the WebSocket (never stored server-side).
 *
 * For local development, set AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, and
 * optionally AWS_REGION in your .env file — the server uses them as a fallback
 * when the client sends empty credentials.
 */

export function resolveAwsCredentials(): {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
} {
  return {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? "",
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? "",
    region: process.env.AWS_REGION ?? "us-east-1",
  };
}

export function validateAwsCredentials(
  accessKeyId: string,
  secretAccessKey: string,
  _region: string,
): boolean {
  if (!accessKeyId || typeof accessKeyId !== "string") return false;
  if (!secretAccessKey || typeof secretAccessKey !== "string") return false;
  // AWS access key IDs are 16-128 chars, alphanumeric
  if (accessKeyId.trim().length < 16 || accessKeyId.trim().length > 128) return false;
  if (secretAccessKey.trim().length < 16 || secretAccessKey.trim().length > 128) return false;
  return true;
}

export function hasAwsCredentials(): boolean {
  const creds = resolveAwsCredentials();
  return !!creds.accessKeyId && !!creds.secretAccessKey;
}
