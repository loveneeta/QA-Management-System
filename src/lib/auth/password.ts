import { hash, verify } from "@node-rs/argon2";

// Argon2id parameters recommended by OWASP (Algorithm 2 = Argon2id)
const ARGON2_OPTIONS = {
  memoryCost: 65536, // 64 MB
  timeCost: 3,       // 3 iterations
  parallelism: 4,    // 4 threads
  algorithm: 2,      // 2 corresponds to Argon2id
};

const COMMON = /^(password|passw0rd|qwerty|welcome|letmein|admin|iloveyou|noble|jodhpur|furniture|india)[\W\d_]*$/i;
/** Why a new password is not acceptable, or null. Long is what matters; there are no symbol puzzles. */
export function passwordProblem(password: string, email = ""): string | null {
  if (password.length < 10) return "Use at least 10 characters. A few words together work well.";
  if (password.length > 200) return "Use at most 200 characters.";
  if (COMMON.test(password) || /^(.)\1+$/.test(password) || /^(0123456789|1234567890|abcdefghij)/i.test(password)) return "That password is too easy to guess. Choose another.";
  const name = email.split("@")[0].toLowerCase();
  if (name.length > 3 && password.toLowerCase().includes(name)) return "Do not use your email name in the password.";
  return null;
}

let decoy: Promise<string> | null = null;
/** Does the work of one password check without a real account. */
export async function spendPasswordTime(password: string): Promise<void> {
  decoy ??= hash("no such account", ARGON2_OPTIONS);
  await verifyPassword(password, await decoy);
}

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
