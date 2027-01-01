/** One printing in one finish, as owned. Repeated rows of the same key are already added up. */
export interface ExportEntry {
  /** Lower-cased. */
  scryfall_id: string;
  /** ManaBox's `Foil` value, verbatim: `normal` and `foil` observed (MCP-PRD §4.9). */
  finish: string;
  /** The export's own spelling; double-faced cards use `Front // Back`. */
  name: string;
  quantity: number;
  /** The export's `Set code`, when it has that column. Only for telling printings apart in a report. */
  set?: string;
  /** ManaBox's `Purchase price` for one copy, averaged over repeated rows. Present with `currency` or not at all. */
  price?: number;
  currency?: string;
}

/** A row left out of the import. Never carries the row's content (MCP-PRD CAP-06). */
export interface BadRow {
  /** 1-based line in the file where the row starts. */
  line: number;
  reason: string;
}

export type ParsedExport =
  | { ok: true; entries: ExportEntry[]; badRows: BadRow[] }
  | { ok: false; message: string };

const REQUIRED = ["Name", "Foil", "Quantity", "Scryfall ID"] as const;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const QUANTITY = /^[1-9]\d{0,5}$/;
const PRICE = /^\d{1,7}(\.\d{1,6})?$/;
const CURRENCY = /^[A-Z]{3}$/;
/** Far past any real card name; a longer field means this is not a card row. */
const MAX_NAME = 300;

/** Identity of an entry across two exports. */
export function entryKey(entry: Pick<ExportEntry, "scryfall_id" | "finish">): string {
  return `${entry.scryfall_id}|${entry.finish}`;
}

/** A blank or zero price means ManaBox had none; it is never read as free. */
function readPrice(price: string, currency: string): { price?: number; currency?: string } {
  return PRICE.test(price) && Number(price) > 0 && CURRENCY.test(currency) ? { price: Number(price), currency } : {};
}

interface CsvRow {
  line: number;
  fields: string[];
}

/** RFC 4180 reading: quoted fields may hold commas, line breaks and doubled quotes. */
function readCsv(text: string): { rows: CsvRow[]; unclosedAt?: number } {
  const rows: CsvRow[] = [];
  let fields: string[] = [];
  let field = "";
  let quoted = false;
  let line = 1;
  let start = 1;

  const endRow = () => {
    fields.push(field);
    // A blank line is one empty field, not a row.
    if (fields.length > 1 || fields[0] !== "") rows.push({ line: start, fields });
    fields = [];
    field = "";
  };

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\n") line++;
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === ",") {
      fields.push(field);
      field = "";
    } else if (c === "\n") {
      endRow();
      start = line;
    } else if (c !== "\r") field += c;
  }
  if (quoted) return { rows, unclosedAt: start };
  endRow();
  return { rows };
}

/**
 * Read a ManaBox CSV export (MCP-PRD §4.9, CAP-06). Pure and never throws.
 *
 * Columns are found by header name, so a reordered or extended export still reads. A row that
 * cannot be trusted is reported by line, never dropped silently and never quoted: the path came
 * from a caller and could point at anything.
 */
export function parseExport(text: string): ParsedExport {
  const { rows, unclosedAt } = readCsv(text.replace(/^\uFEFF/, ""));
  if (unclosedAt !== undefined) {
    return {
      ok: false,
      message: `The row starting on line ${unclosedAt} opens a quote that never closes, so the rows after it cannot be read. Export the file from ManaBox again.`,
    };
  }

  const header = (rows[0]?.fields ?? []).map((h) => h.trim());
  const missing = REQUIRED.filter((column) => !header.includes(column));
  if (missing.length > 0) {
    return {
      ok: false,
      message: `This is not a ManaBox CSV export: it has no ${missing.join(", ")} column. Export the collection from ManaBox as CSV.`,
    };
  }

  const at = (row: CsvRow, column: string) => (row.fields[header.indexOf(column)] ?? "").trim();
  const entries = new Map<string, ExportEntry>();
  const badRows: BadRow[] = [];
  for (const row of rows.slice(1)) {
    const scryfall_id = at(row, "Scryfall ID").toLowerCase();
    const quantity = at(row, "Quantity");
    const name = at(row, "Name");
    const finish = at(row, "Foil");
    const reason = !UUID.test(scryfall_id)
      ? "no valid Scryfall ID"
      : !QUANTITY.test(quantity)
        ? "quantity is not a positive whole number"
        : name === "" || name.length > MAX_NAME
          ? "no usable name"
          : finish === ""
            ? "no Foil value"
            : undefined;
    if (reason !== undefined) {
      badRows.push({ line: row.line, reason });
      continue;
    }
    const key = entryKey({ scryfall_id, finish });
    const price = readPrice(at(row, "Purchase price"), at(row, "Purchase price currency"));
    const existing = entries.get(key);
    if (existing !== undefined) {
      if (existing.price === undefined) Object.assign(existing, price);
      else if (price.price !== undefined && price.currency === existing.currency) {
        const copies = Number(quantity);
        existing.price = (existing.price * existing.quantity + price.price * copies) / (existing.quantity + copies);
      }
      existing.quantity += Number(quantity);
      continue;
    }
    const set = header.includes("Set code") ? at(row, "Set code") : "";
    entries.set(key, { scryfall_id, finish, name, quantity: Number(quantity), ...(set !== "" ? { set } : {}), ...price });
  }

  if (entries.size === 0) {
    return { ok: false, message: "The file has the right columns but no readable card rows, so nothing was imported." };
  }
  return { ok: true, entries: [...entries.values()], badRows };
}
