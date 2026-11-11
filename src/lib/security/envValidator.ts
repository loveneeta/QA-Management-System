/**
 * Environment & Secret Security Validator
 * Enforces production cryptographic secret hygiene and prevents insecure defaults.
 */

export interface SecretValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateProductionSecrets(): SecretValidationResult {
  const isProd =
    process.env.NODE_ENV === "production" || process.env.APP_ENV === "production";
  const errors: string[] = [];

  const signingKey = process.env.SESSION_SIGNING_KEY || process.env.RELEASE_SIGNING_KEY;
  const sessionSecret = process.env.SESSION_SECRET;

  const forbiddenDefaults = [
    "qa_management_production_secret_key_2026",
    "secret",
    "changeme",
    "12345678",
    "password",
    "admin",
  ];

  if (!signingKey) {
    if (isProd) {
      errors.push("SESSION_SIGNING_KEY is strictly required in production.");
    }
  } else {
    if (forbiddenDefaults.includes(signingKey.trim())) {
      errors.push("SESSION_SIGNING_KEY cannot be a known insecure default.");
    }
    if (signingKey.length < 32) {
      errors.push("SESSION_SIGNING_KEY must be at least 32 characters in length for cryptographic security.");
    }
  }

  if (!sessionSecret) {
    if (isProd) {
      errors.push("SESSION_SECRET is strictly required in production.");
    }
  } else {
    if (forbiddenDefaults.includes(sessionSecret.trim())) {
      errors.push("SESSION_SECRET cannot be a known insecure default.");
    }
    if (sessionSecret.length < 32) {
      errors.push("SESSION_SECRET must be at least 32 characters in length.");
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

export function getProductionSigningKey(): string {
  const key = process.env.SESSION_SIGNING_KEY || process.env.RELEASE_SIGNING_KEY;
  if (!key) {
    throw new Error(
      "SECURITY_VIOLATION: SESSION_SIGNING_KEY is not configured in the environment. Hardcoded fallbacks are strictly prohibited."
    );
  }

  if (key === "qa_management_production_secret_key_2026") {
    throw new Error(
      "SECURITY_VIOLATION: Insecure default signing key detected. A dedicated, strong random secret is required."
    );
  }

  if (key.length < 32) {
    throw new Error(
      "SECURITY_VIOLATION: Signing key must be at least 32 characters in length for HMAC-SHA256 integrity."
    );
  }

  return key;
}
