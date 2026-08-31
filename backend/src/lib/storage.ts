/**
 * Résumé file storage.
 *
 * A narrow interface with a local-disk implementation for development and an
 * S3-compatible one for production. Nothing else in the backend knows which is
 * in use, so moving to object storage is a config change, not a refactor.
 */
import { createWriteStream } from "node:fs";
import { mkdir, readFile, unlink } from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { notFound } from "./errors.js";

export interface BlobStorage {
  put(key: string, data: Buffer, contentType: string): Promise<string>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
}

class LocalStorage implements BlobStorage {
  constructor(private readonly root: string) {}

  private resolve(key: string): string {
    // Refuse traversal: a crafted key must not escape the storage root.
    const resolved = path.resolve(this.root, key);
    if (!resolved.startsWith(path.resolve(this.root))) throw notFound("Invalid storage key");
    return resolved;
  }

  async put(key: string, data: Buffer): Promise<string> {
    const target = this.resolve(key);
    await mkdir(path.dirname(target), { recursive: true });
    await new Promise<void>((resolve, reject) => {
      const stream = createWriteStream(target);
      stream.on("error", reject);
      stream.on("finish", resolve);
      stream.end(data);
    });
    return key;
  }

  async get(key: string): Promise<Buffer> {
    try {
      return await readFile(this.resolve(key));
    } catch {
      throw notFound("Resume file not found");
    }
  }

  async delete(key: string): Promise<void> {
    await unlink(this.resolve(key)).catch(() => undefined);
  }
}

/**
 * S3-compatible storage. Implemented against the documented S3 REST API with
 * SigV4, so it works with AWS S3, MinIO, Cloudflare R2 and Backblaze B2.
 */
class S3Storage implements BlobStorage {
  constructor(
    private readonly bucket: string,
    private readonly region: string,
    private readonly accessKey: string,
    private readonly secretKey: string,
    private readonly endpoint?: string
  ) {}

  private get host(): string {
    if (this.endpoint) return new URL(this.endpoint).host;
    return `${this.bucket}.s3.${this.region}.amazonaws.com`;
  }

  private url(key: string): string {
    if (this.endpoint) return `${this.endpoint.replace(/\/$/, "")}/${this.bucket}/${key}`;
    return `https://${this.host}/${key}`;
  }

  private async sign(method: string, key: string, headers: Record<string, string>): Promise<Record<string, string>> {
    const { createHmac, createHash } = await import("node:crypto");
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const dateStamp = amzDate.slice(0, 8);
    const scope = `${dateStamp}/${this.region}/s3/aws4_request`;
    const canonicalUri = this.endpoint ? `/${this.bucket}/${key}` : `/${key}`;
    const signedHeaders = Object.keys({ host: this.host, ...headers })
      .sort()
      .join(";");
    const canonicalHeaders = [`host:${this.host}`, ...Object.entries(headers).map(([k, v]) => `${k}:${v}`)]
      .sort()
      .join("\n") + "\n";
    const payloadHash = createHash("sha256").update(Buffer.alloc(0)).digest("hex");
    const canonicalRequest = [
      method, canonicalUri, "", canonicalHeaders, signedHeaders, payloadHash,
    ].join("\n");
    const stringToSign = [
      "AWS4-HMAC-SHA256", amzDate, scope,
      createHash("sha256").update(canonicalRequest).digest("hex"),
    ].join("\n");
    const hmac = (key: Buffer | string, data: string) =>
      createHmac("sha256", key).update(data).digest();
    const kDate = hmac(`AWS4${this.secretKey}`, dateStamp);
    const kRegion = hmac(kDate, this.region);
    const kService = hmac(kRegion, "s3");
    const kSigning = hmac(kService, "aws4_request");
    const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");
    return {
      ...headers,
      host: this.host,
      "x-amz-date": amzDate,
      "x-amz-content-sha256": payloadHash,
      Authorization:
        `AWS4-HMAC-SHA256 Credential=${this.accessKey}/${scope}, ` +
        `SignedHeaders=${signedHeaders}, Signature=${signature}`,
    };
  }

  async put(key: string, data: Buffer, contentType: string): Promise<string> {
    const headers = await this.sign("PUT", key, { "content-type": contentType });
    const response = await fetch(this.url(key), { method: "PUT", headers, body: data });
    if (!response.ok) throw new Error(`S3 put failed: ${response.status}`);
    return key;
  }

  async get(key: string): Promise<Buffer> {
    const headers = await this.sign("GET", key, {});
    const response = await fetch(this.url(key), { headers });
    if (response.status === 404) throw notFound("Resume file not found");
    if (!response.ok) throw new Error(`S3 get failed: ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  }

  async delete(key: string): Promise<void> {
    const headers = await this.sign("DELETE", key, {});
    await fetch(this.url(key), { method: "DELETE", headers });
  }
}

export function buildStorage(): BlobStorage {
  const cfg = config().storage;
  if (cfg.driver === "s3") {
    const { s3Region, s3AccessKey, s3SecretKey, s3Endpoint } = config();
    if (!s3AccessKey || !s3SecretKey) {
      throw new Error("STORAGE_DRIVER=s3 requires S3_ACCESS_KEY and S3_SECRET_KEY");
    }
    return new S3Storage(cfg.bucket, s3Region, s3AccessKey, s3SecretKey, s3Endpoint);
  }
  return new LocalStorage(cfg.localDir);
}

let instance: BlobStorage | null = null;
export function storage(): BlobStorage {
  if (!instance) instance = buildStorage();
  return instance;
}
export function setStorage(next: BlobStorage | null): void {
  instance = next;
}
