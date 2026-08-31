import { randomBytes } from "node:crypto";

const BASE36 = "0123456789abcdefghijklmnopqrstuvwxyz";

/** cuid-shaped id, matching what Prisma generates on the other side. */
export function newId(prefix = "c"): string {
  let millis = Date.now();
  let stamp = "";
  while (millis > 0) {
    stamp = BASE36[millis % 36] + stamp;
    millis = Math.floor(millis / 36);
  }
  const bytes = randomBytes(12);
  let tail = "";
  for (const byte of bytes) tail += BASE36[byte % 36];
  return `${prefix}${stamp}${tail}`;
}
