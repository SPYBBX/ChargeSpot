// Password hashing (S25): PBKDF2 with SHA-256 and a random salt for every password.
// The number of rounds is stored with each hash, so it can be changed later without breaking old accounts.
import { Buffer } from "node:buffer";
import { pbkdf2Sync, randomBytes, timingSafeEqual } from "node:crypto";

const ROUNDS = 100_000; // the highest number Cloudflare allows
const derive = (password, salt, rounds) => pbkdf2Sync(password, salt, rounds, 32, "sha256");

export function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  return `pbkdf2:sha256:${ROUNDS}$${salt}$${derive(password, salt, ROUNDS).toString("hex")}`;
}

// Compared when there is no such account, so the answer takes the same time and does not give away who has one.
const NOBODY = `pbkdf2:sha256:${ROUNDS}$${"0".repeat(32)}$${"0".repeat(64)}`;

/** An empty stored hash is a locked account: no password fits. */
export function checkPassword(stored, password) {
  const [method, salt, hash] = (stored || NOBODY).split("$");
  const actual = derive(String(password ?? ""), salt, Number(method.split(":")[2]));
  return timingSafeEqual(actual, Buffer.from(hash, "hex"));
}
