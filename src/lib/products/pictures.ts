import type { PoolClient } from "pg";
import sharp from "sharp";
import { parseDxf } from "@/lib/cad/dxf";
import { drawingFormat } from "@/lib/cad/files";
import { dxfToSvg, pinOverlay, type SvgPin } from "@/lib/cad/svg";
import { getTenantFile, saveTenantFile } from "@/lib/storage";

/** Product pictures live in file storage under a name made from the product, so no database column is needed. */
const FOLDER = "product-photos";
const SIZES = { full: 1200, thumb: 240 } as const;
export type PictureSize = keyof typeof SIZES;
const nameOf = (productId: string, size: PictureSize) => `${productId}-${size}.webp`;

export async function saveProductPhoto(tenantId: string, productId: string, photo: Buffer): Promise<void> {
  for (const size of ["full", "thumb"] as const) {
    const buffer = await sharp(photo, { limitInputPixels: 40_000_000 }).rotate().resize({ width: SIZES[size], height: SIZES[size], fit: "inside", withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
    await saveTenantFile({ tenantId, subfolder: FOLDER, fileName: nameOf(productId, size), buffer, mimeType: "image/webp" });
  }
}

export async function readProductPhoto(tenantId: string, productId: string, size: PictureSize): Promise<Buffer | null> {
  return (await getTenantFile({ tenantId, subfolder: FOLDER, fileName: nameOf(productId, size) }))?.buffer || null;
}

export type DrawingRow = { file_name: string | null; mime_type: string | null; file_url: string | null; content: string | null };
export const DRAWING_COLUMNS = "d.file_name,d.mime_type,d.file_url,d.metadata->>'fileBase64' AS content";

async function drawingBytes(tenantId: string, drawing: DrawingRow): Promise<Buffer | null> {
  if (drawing.content) return Buffer.from(drawing.content, "base64");
  const fileName = (drawing.file_url || drawing.file_name || "").split("/").pop();
  return fileName ? (await getTenantFile({ tenantId, subfolder: "drawings", fileName }))?.buffer || null : null;
}

/** The drawing as a PNG with defect pins. PDFs and unreadable files give null. */
export async function renderDrawing(tenantId: string, drawing: DrawingRow, width: number, height: number, pins: SvgPin[] = []): Promise<Buffer | null> {
  try {
    const format = drawingFormat(drawing.file_name, drawing.mime_type);
    const bytes = format === "dxf" || format === "image" ? await drawingBytes(tenantId, drawing) : null;
    if (!bytes) return null;
    if (format === "dxf") {
      const svg = dxfToSvg(parseDxf(bytes.toString("utf8")), width, height, pins);
      return svg ? await sharp(Buffer.from(svg)).png().toBuffer() : null;
    }
    const picture = sharp(bytes, { limitInputPixels: 40_000_000 }).rotate().resize({ width, height, fit: "inside", withoutEnlargement: true });
    const { data, info } = await picture.png().toBuffer({ resolveWithObject: true });
    return pins.length ? await sharp(data).composite([{ input: Buffer.from(pinOverlay(info.width, info.height, pins)) }]).png().toBuffer() : data;
  } catch (error) {
    console.error("Drawing could not be rendered:", error instanceof Error ? error.message : error);
    return null;
  }
}

/** The product's photo, or its current drawing when nobody has added one. */
export async function productPicture(client: PoolClient, tenantId: string, productId: string, size: PictureSize): Promise<{ data: Buffer; type: string; source: "photo" | "drawing" } | null> {
  const photo = await readProductPhoto(tenantId, productId, size);
  if (photo) return { data: photo, type: "image/webp", source: "photo" };
  const drawing = (await client.query(`SELECT ${DRAWING_COLUMNS} FROM product_drawings d WHERE d.tenant_id=$1 AND d.product_id=$2 AND d.is_current ORDER BY d.created_at DESC LIMIT 1`, [tenantId, productId])).rows[0];
  const side = size === "thumb" ? 240 : 900, picture = drawing && await renderDrawing(tenantId, drawing, side, Math.round(side * 0.75));
  return picture ? { data: picture, type: "image/png", source: "drawing" } : null;
}
