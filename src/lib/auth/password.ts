import { hash, verify } from "@node-rs/argon2";

// Argon2id parameters recommended by OWASP (Algorithm 2 = Argon2id)
const ARGON2_OPTIONS = {
  memoryCost: 65536, // 64 MB
  timeCost: 3,       // 3 iterations
  parallelism: 4,    // 4 threads
  algorithm: 2,      // 2 corresponds to Argon2id
};

/**
 * Hash a plaintext password using Argon2id
 */
export async function hashPassword(password: string): Promise<string> {
  if (!password || password.length < 8) {
    throw new Error("Password must be at least 8 characters long.");
  }
  return await hash(password, ARGON2_OPTIONS);
}

/**
 * Verify a plaintext password against an Argon2id hash
 */
export async function verifyPassword(password: string, hashStr: string): Promise<boolean> {
  if (!password || !hashStr) return false;
  try {
    return await verify(hashStr, password);
  } catch {
    return false;
  }
}
