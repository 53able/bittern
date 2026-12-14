// Session tokens are stored in plain text; only their HMAC signature makes a leaked
// database unusable. Keep the signing secret outside .data/ by reading it from the
// environment only, and refuse weak or missing values instead of falling back.
export const MIN_SECRET_LENGTH = 32

export class AuthSecretError extends Error {}

export function requireAuthSecret(env: NodeJS.ProcessEnv): string {
  return checkedAuthSecret(env.BETTER_AUTH_SECRET)
}

export function checkedAuthSecret(secret: string | undefined): string {
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    throw new AuthSecretError([
      `BETTER_AUTH_SECRET must be set to at least ${MIN_SECRET_LENGTH} characters.`,
      'Generate one with: node -e "console.log(require(\'node:crypto\').randomBytes(32).toString(\'base64url\'))"',
      'Keep it outside .data/ and use the same value on every start; changing it signs everyone out.',
    ].join('\n'))
  }
  return secret
}
