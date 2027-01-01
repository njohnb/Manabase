import type { ExportEntry } from "../collection/export.ts";
import type { StoredCard, StoredCards, StoredFace } from "../collection/store.ts";
import { PER_SHEET } from "./pixels.ts";

/** One card on the page. Short keys: the file holds thousands. Read by the skill's `page.html`. */
export interface PageCard {
  /** Name, mana cost, mana value, type line, color identity, rules text. */
  n: string;
  m: string;
  v: number;
  t: string;
  c: string;
  x: string;
  /** False only when Scryfall says it is not legal in Commander. */
  l: boolean;
  /** Power/toughness. */
  s?: string;
  /** Set, collector number, rarity, finish, quantity, and ManaBox's price for one copy when it has one. */
  p: Array<[string, string, string, string, number, number?]>;
  /** Each face's place on the sheets; -1 where there is no picture. */
  i: number[];
}

/** A picture's permanent place. Kept after its card is gone, so no other picture ever moves. */
export interface Slot {
  /** `<scryfall id>-<face>` */
  key: string;
  uri: string;
  /** The address answered "no such picture", or with something unreadable. */
  missing?: true;
}

interface Group {
  card: Omit<PageCard, "i">;
  printings: Array<{ id: string; quantity: number; images: string[] }>;
}

const key = (id: string, face: number) => `${id}-${face}`;

function describe(entry: ExportEntry, d: StoredCard | undefined): Group["card"] {
  const faces: StoredFace[] = d?.faces ?? (d !== undefined ? [d] : []);
  const stats = faces.filter((f) => f.power !== undefined).map((f) => `${f.power}/${f.toughness}`).join(" // ");
  return {
    n: d?.name ?? entry.name,
    m: faces.map((f) => f.mana_cost).filter(Boolean).join(" // ") || (d?.mana_cost ?? ""),
    v: d?.mana_value ?? 0,
    t: d?.type_line ?? "",
    c: [..."WUBRG"].filter((color) => d?.color_identity?.includes(color)).join(""),
    x: faces.map((f) => f.oracle_text).filter(Boolean).join("\n//\n"),
    l: d?.commander === undefined || d.commander === "legal",
    ...(stats !== "" ? { s: stats } : {}),
    p: [],
  };
}

/** The currency most prices are in. The page shows one, so its totals mean something. */
function mainCurrency(entries: ExportEntry[]): string | undefined {
  const counts = new Map<string, number>();
  for (const { currency } of entries) if (currency !== undefined) counts.set(currency, (counts.get(currency) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** Owned printings gathered by card, sorted by name. */
function groupCards(entries: ExportEntry[], cards: StoredCards, currency: string | undefined): Group[] {
  const groups = new Map<string, Group>();
  for (const entry of entries) {
    const d = cards[entry.scryfall_id];
    const groupKey = d?.oracle_id ?? `name:${entry.name}`;
    let group = groups.get(groupKey);
    if (group === undefined) groups.set(groupKey, (group = { card: describe(entry, d), printings: [] }));
    const printing: PageCard["p"][number] = [d?.set ?? entry.set?.toLowerCase() ?? "", d?.collector_number ?? "", d?.rarity ?? "", entry.finish, entry.quantity];
    // Two decimals: an average over repeated rows can have many.
    if (entry.price !== undefined && entry.currency === currency) printing.push(Math.round(entry.price * 100) / 100);
    group.card.p.push(printing);
    const pictured = group.printings.find((p) => p.id === entry.scryfall_id);
    if (pictured !== undefined) pictured.quantity += entry.quantity;
    else group.printings.push({ id: entry.scryfall_id, quantity: entry.quantity, images: d?.images ?? [] });
  }
  return [...groups.values()].sort((a, b) => a.card.n.localeCompare(b.card.n, "en"));
}

/** The page's own starting order, so pictures first seen together load together. */
function browseOrder(a: Group, b: Group): number {
  const color = ({ card: { c, t } }: Group) =>
    t.split(" // ")[0]!.split("—")[0]!.includes("Land") ? 7 : c.length > 1 ? 5 : c === "" ? 6 : "WUBRG".indexOf(c);
  return color(a) - color(b) || a.card.v - b.card.v || a.card.n.localeCompare(b.card.n, "en");
}

/**
 * Give every picture a place and describe every card. Places already given never change: a new
 * picture goes after the last one, so a refresh rewrites only the last sheets. When fewer than
 * half the places are still in use, all are given out again.
 */
export function layOut(entries: ExportEntry[], cards: StoredCards, previous: Slot[]): { slots: Slot[]; groups: Group[]; pictures: Map<Group, string[]>; currency: string | undefined } {
  const currency = mainCurrency(entries);
  const groups = groupCards(entries, cards, currency);
  const placed = new Set(previous.map((s) => s.key));
  const pictures = new Map<Group, string[]>();
  const wanted = new Map<string, string>();
  for (const group of [...groups].sort(browseOrder)) {
    // The printing already pictured stays pictured; otherwise the one owned most.
    const best = [...group.printings].sort((a, b) =>
      Number(b.images.length > 0) - Number(a.images.length > 0) ||
      Number(placed.has(key(b.id, 0))) - Number(placed.has(key(a.id, 0))) ||
      b.quantity - a.quantity)[0]!;
    pictures.set(group, best.images.map((_, face) => key(best.id, face)));
    best.images.forEach((uri, face) => wanted.set(key(best.id, face), uri));
  }

  const inUse = previous.filter((s) => wanted.has(s.key)).length;
  const kept = inUse * 2 < previous.length ? [] : previous;
  const slots = kept.map((slot): Slot => {
    const uri = wanted.get(slot.key);
    return uri === undefined || uri === slot.uri ? slot : { key: slot.key, uri };
  });
  const have = new Set(slots.map((s) => s.key));
  for (const [slotKey, uri] of wanted) if (!have.has(slotKey)) slots.push({ key: slotKey, uri });
  return { slots, groups, pictures, currency };
}

/** The page's `data.json`, one card per line. */
export function pageData(
  layout: ReturnType<typeof layOut>,
  cards: StoredCards,
  generated: string,
): { text: string; withoutPicture: number } {
  const place = new Map(layout.slots.map((slot, i) => [slot.key, slot.missing ? -1 : i]));
  const sets: Record<string, string> = {};
  for (const d of Object.values(cards)) if (d.set !== undefined && d.set_name !== undefined) sets[d.set] = d.set_name;
  const list = layout.groups.map((group): PageCard => ({
    ...group.card,
    i: layout.pictures.get(group)!.map((k) => place.get(k) ?? -1),
  }));
  const head = JSON.stringify({ schema: 1, kind: "inventory", title: "Card inventory", generated, sets, ...(layout.currency !== undefined ? { currency: layout.currency } : {}) });
  return {
    text: `${head.slice(0, -1)},"cards":[\n${list.map((c) => JSON.stringify(c)).join(",\n")}\n]}\n`,
    withoutPicture: list.filter((c) => c.i.length === 0 || c.i.includes(-1)).length,
  };
}

export const sheetCount = (slots: Slot[]): number => Math.ceil(slots.length / PER_SHEET);
