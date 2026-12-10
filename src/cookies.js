// The login cookie. It holds the user id, the form token and messages for the next page. It is signed, so
// the visitor can keep it but cannot change it.
import { Buffer } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";

const NAME = "chargespot_session";
const sign = (text, secretKey) => createHmac("sha256", secretKey).update(text).digest();

/** The session stored in the Cookie header, or an empty one when there is none or it was changed. */
export function readSession(header, secretKey) {
  const value = (header ?? "").split(/;\s*/).find((c) => c.startsWith(`${NAME}=`))?.slice(NAME.length + 1);
  const [data, signature] = (value ?? "").split(".");
  if (!data || !signature) return {};
  const given = Buffer.from(signature, "base64url");
  const expected = sign(data, secretKey);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return {};
  return JSON.parse(Buffer.from(data, "base64url").toString());
}

/** The Set-Cookie header. The cookie is deleted by the browser when it is closed. */
export function sessionCookie(session, secretKey, secure) {
  const data = Buffer.from(JSON.stringify(session)).toString("base64url");
  const value = `${data}.${sign(data, secretKey).toString("base64url")}`;
  return `${NAME}=${value}; Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}
