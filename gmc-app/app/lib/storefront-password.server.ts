// Encrypts the merchant's storefront password before it is stored (AES-256-GCM), so a copy of the database
// alone doesn't reveal it. The key is derived from SHOPKEY_SECRET, which lives only in the server's environment.
// If that secret changes, saved passwords can't be opened and the app asks the merchant to save it again.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { serverSecret } from "./shopkey.server";

const PREFIX = "enc1:";
const IV_BYTES = 12;
const TAG_BYTES = 16;

const key = () => Buffer.from(hkdfSync("sha256", serverSecret(), "", "fixlog/storefront-password/v1", 32));

export const isSealed = (stored: string) => stored.startsWith(PREFIX);

/** The shop is part of the encryption: a sealed value copied into another shop's row doesn't open. */
export function sealPassword(password: string, shop: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key(), iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(shop));
  const body = Buffer.concat([cipher.update(password, "utf8"), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

/** The password, or null when it can't be opened (secret changed, or the value was damaged or moved). */
export function openPassword(stored: string, shop: string): string | null {
  if (!isSealed(stored)) return stored; // saved before 2026-12-22, when passwords weren't encrypted yet
  try {
    const raw = Buffer.from(stored.slice(PREFIX.length), "base64url");
    const decipher = createDecipheriv("aes-256-gcm", key(), raw.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(shop));
    decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    return Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
