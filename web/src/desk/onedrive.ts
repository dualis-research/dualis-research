import { companyFolder } from "@/collectors/dimensions/onedrive-filings";
import { connectedRoot, tickerNames } from "@/collectors/dimensions/onedrive/shared";
import type { Db } from "@/db/types";
import type { Drive, DriveItem } from "@/onedrive/graph";
import { matchFolder, newFolderName } from "@/onedrive/rules";

/** The subfolders of Thierry's company-folder template, made in a company folder we create. */
export const TEMPLATE_SUBFOLDERS = ["Archive", "Diligence", "Filings", "Model", "Report", "Research", "Substack"] as const;

export const outputNames = (symbol: string, date: string) => ({
  model: `${symbol} Model (Dualis) - ${date}.xlsx`,
  report: `${symbol} IC Report (Dualis) - ${date}.docx`,
});

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

type DriveLike = Pick<Drive, "item" | "children" | "ensureFolder" | "uploadNew">;

/** His company folder: the one tied to the ticker, else one whose name matches it, else a new one with his template. */
async function companyFolderId(db: Db, drive: DriveLike, rootId: string, symbol: string): Promise<string> {
  const known = await companyFolder(db, symbol);
  if (known) return (await drive.item(known.itemId)).id;
  const names = await tickerNames(db);
  const match = (await drive.children(rootId)).find((c) => c.folder && matchFolder(c.name, names)?.symbol === symbol);
  if (match) return match.id;
  const ticker = names.find((t) => t.symbol === symbol) ?? { symbol, name: null, aliases: [] };
  const { item } = await drive.ensureFolder(rootId, newFolderName(ticker));
  for (const sub of TEMPLATE_SUBFOLDERS) await drive.ensureFolder(item.id, sub);
  return item.id;
}

/** A new file, never over an existing one: a taken name gets « (2) », « (3) »... */
async function uploadFresh(drive: DriveLike, parentId: string, name: string, bytes: Uint8Array, type: string): Promise<DriveItem> {
  for (let i = 1; i <= 9; i++) {
    const n = i === 1 ? name : name.replace(/(\.\w+)$/, ` (${i})$1`);
    const { item, created } = await drive.uploadNew(parentId, n, bytes, type);
    if (created) return item;
  }
  throw new Error(`"${name}" and 8 numbered copies already exist in OneDrive; nothing saved`);
}

/**
 * Saves the model into the company folder's « Model » and the IC report into « Report » (each made when missing: older
 * folders use other names), under his research root. Never deletes or overwrites. Returns the web links.
 */
export async function saveBuild(
  db: Db,
  drive: DriveLike,
  o: { symbol: string; date: string; model?: Uint8Array | null; report?: Uint8Array | null },
): Promise<{ modelUrl: string | null; reportUrl: string | null }> {
  const root = await connectedRoot(db);
  if (!root) throw new Error("OneDrive is not connected (Settings > OneDrive: sign in and pick the research folder)");
  const folderId = await companyFolderId(db, drive, root.itemId, o.symbol);
  const names = outputNames(o.symbol, o.date);
  let modelUrl: string | null = null;
  let reportUrl: string | null = null;
  if (o.model) {
    const { item } = await drive.ensureFolder(folderId, "Model");
    modelUrl = (await uploadFresh(drive, item.id, names.model, o.model, XLSX)).webUrl ?? null;
  }
  if (o.report) {
    const { item } = await drive.ensureFolder(folderId, "Report");
    reportUrl = (await uploadFresh(drive, item.id, names.report, o.report, DOCX)).webUrl ?? null;
  }
  return { modelUrl, reportUrl };
}
