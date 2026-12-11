import { Request, Response, NextFunction } from "express";
import zlib from "zlib";

const MIN_COMPRESS_BYTES = 1024;

/**
 * Lightweight, low-CPU gzip compression for JSON API responses >= 1 KB.
 * Skips small responses (< 1 KB) and non-gzip clients to save server CPU.
 */
export function lightweightJsonCompression(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const acceptEncoding = String(req.headers["accept-encoding"] || "");
  if (!/\bgzip\b/i.test(acceptEncoding)) {
    return next();
  }

  const originalJson = res.json.bind(res);

  res.json = function compressedJson(body: unknown): Response {
    if (res.headersSent || res.getHeader("Content-Encoding")) {
      return originalJson(body);
    }

    const cacheControl = String(res.getHeader("Cache-Control") || "");
    if (/no-transform/i.test(cacheControl)) {
      return originalJson(body);
    }

    let payloadBuffer: Buffer;
    try {
      const jsonStr = JSON.stringify(body);
      if (jsonStr === undefined) {
        return originalJson(body);
      }
      payloadBuffer = Buffer.from(jsonStr, "utf8");
    } catch {
      return originalJson(body);
    }

    if (payloadBuffer.length < MIN_COMPRESS_BYTES) {
      return originalJson(body);
    }

    zlib.gzip(payloadBuffer, { level: 4 }, (err, compressed) => {
      if (err || res.headersSent) {
        if (!res.headersSent) {
          originalJson(body);
        }
        return;
      }

      res.setHeader("Content-Encoding", "gzip");
      res.setHeader("Vary", "Accept-Encoding");
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Content-Length", compressed.length);
      res.end(compressed);
    });

    return res;
  };

  next();
}
