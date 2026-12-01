import { isCivilDateString } from "@/lib/factual-datetime";
import { feedingSearchExtrasFromDisplay } from "@/lib/feeding-care";
import { hygieneSearchExtrasFromDisplayTitle } from "@/lib/hygiene-care";
import { isInDateRange } from "@/lib/neonatal-stats";
import type { RecordSource, TimelineItem } from "@/types/database";

/**
 * Legacy soft fetch cap kept for older call sites / contract tests.
 * `/historico` no longer uses this as a “complete history” window.
 */
export const FAMILY_HISTORY_FETCH_LIMIT = 500;

/** Page size for cursor pagination on `/historico`. */
export const FAMILY_HISTORY_PAGE_SIZE = 50;

/** Home mini-history preview size. */
export const HOME_ACTIVITY_PREVIEW_LIMIT = 3;

export type FamilyHistoryCursor = {
  occurred_at: string;
  source: RecordSource;
  id: string;
};

export const FAMILY_HISTORY_TYPE_OPTIONS = [
  { value: "all", label: "Todos" },
  { value: "feeding", label: "Alimentação" },
  { value: "urine", label: "Xixi" },
  { value: "stool", label: "Cocô" },
  { value: "temperature", label: "Temperatura" },
  { value: "weight", label: "Peso" },
  { value: "vaccine", label: "Vacina" },
  { value: "deworming", label: "Vermífugo" },
  { value: "medication", label: "Remédio" },
  { value: "consultation", label: "Consulta" },
  { value: "exam", label: "Exame" },
  { value: "surgery", label: "Cirurgia" },
  { value: "hygiene", label: "Higiene" },
  { value: "observation", label: "Nota" },
  { value: "other", label: "Outro" },
] as const;

export type FamilyHistoryTypeFilter = (typeof FAMILY_HISTORY_TYPE_OPTIONS)[number]["value"];

const TYPE_VALUES = new Set<string>(FAMILY_HISTORY_TYPE_OPTIONS.map((option) => option.value));

const KIND_SEARCH_LABELS: Record<string, string> = Object.fromEntries(
  FAMILY_HISTORY_TYPE_OPTIONS.filter((option) => option.value !== "all").map((option) => [option.value, option.label]),
);

export type FamilyHistoryFilters = {
  q: string;
  from: string | null;
  to: string | null;
  type: FamilyHistoryTypeFilter;
};

/** Lowercase + strip combining marks for accent-tolerant matching. */
export function normalizeSearchText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("pt-BR")
    .trim();
}

/**
 * Central searchable blob for a timeline row.
 * Only uses fields that exist on TimelineItem (+ optional pet name).
 * Structured for a future server-side search without UI rewrites.
 */
export function buildTimelineSearchText(
  item: TimelineItem,
  petNames?: Record<string, string> | Map<string, string>,
): string {
  const petName =
    petNames instanceof Map ? petNames.get(item.pet_id) : petNames?.[item.pet_id];
  const kindLabel = KIND_SEARCH_LABELS[item.kind] ?? item.kind;
  const hygieneExtras = item.kind === "hygiene" ? hygieneSearchExtrasFromDisplayTitle(item.title) : "";
  const feedingExtras = item.kind === "feeding" ? feedingSearchExtrasFromDisplay(item.title, item.detail) : "";
  return [item.title, item.detail, kindLabel, petName, hygieneExtras, feedingExtras].filter(Boolean).join(" ");
}

export function timelineItemMatchesQuery(
  item: TimelineItem,
  rawQuery: string,
  petNames?: Record<string, string> | Map<string, string>,
): boolean {
  const needle = normalizeSearchText(rawQuery);
  if (!needle) return true;
  return normalizeSearchText(buildTimelineSearchText(item, petNames)).includes(needle);
}

export function resolveFamilyHistoryType(raw: string | null | undefined): FamilyHistoryTypeFilter {
  const value = String(raw ?? "").trim();
  if (TYPE_VALUES.has(value)) return value as FamilyHistoryTypeFilter;
  return "all";
}

export function resolveFamilyHistoryQuery(raw: string | null | undefined): string {
  return String(raw ?? "").trim().slice(0, 120);
}

/**
 * Query filters for /historico (family-wide — no pet chip filter).
 * Missing from/to = no date window.
 */
export function resolveFamilyHistoryFilters(input: {
  q?: string | null;
  from?: string | null;
  to?: string | null;
  type?: string | null;
}): FamilyHistoryFilters {
  let from = input.from && isCivilDateString(input.from) ? input.from : null;
  let to = input.to && isCivilDateString(input.to) ? input.to : null;
  if (from && to && from > to) {
    const swap = from;
    from = to;
    to = swap;
  }

  return {
    q: resolveFamilyHistoryQuery(input.q),
    from,
    to,
    type: resolveFamilyHistoryType(input.type),
  };
}

export function familyHistoryHasAdvancedFilters(filters: FamilyHistoryFilters): boolean {
  return Boolean(filters.from || filters.to || filters.type !== "all");
}

/** Build /historico?... preserving active search/filters. */
export function familyHistoryHref(filters: FamilyHistoryFilters, basePath = "/historico"): string {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  if (filters.type !== "all") params.set("type", filters.type);
  const query = params.toString();
  return query ? `${basePath}?${query}` : basePath;
}

function matchesDateFilter(occurredAt: string, from: string | null, to: string | null): boolean {
  if (!from && !to) return true;
  if (from && to) return isInDateRange(occurredAt, from, to);
  if (from) return isInDateRange(occurredAt, from, "9999-12-31");
  return isInDateRange(occurredAt, "0001-01-01", to!);
}

/**
 * Newest-first order with a stable tie-break:
 * occurred_at DESC → source ASC → id ASC.
 */
export function compareTimelineItemsDesc(a: TimelineItem, b: TimelineItem): number {
  const ta = new Date(a.occurred_at).getTime();
  const tb = new Date(b.occurred_at).getTime();
  if (Number.isNaN(ta) || Number.isNaN(tb)) {
    if (a.occurred_at !== b.occurred_at) return a.occurred_at < b.occurred_at ? 1 : -1;
  } else if (tb !== ta) {
    return tb - ta;
  }
  if (a.source !== b.source) return a.source < b.source ? -1 : 1;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  return 0;
}

export function timelineItemCursor(item: Pick<TimelineItem, "occurred_at" | "source" | "id">): FamilyHistoryCursor {
  return { occurred_at: item.occurred_at, source: item.source, id: item.id };
}

/** True when `item` is strictly older than `cursor` in newest-first order. */
export function isTimelineItemAfterCursor(
  item: Pick<TimelineItem, "occurred_at" | "source" | "id">,
  cursor: FamilyHistoryCursor,
): boolean {
  return compareTimelineItemsDesc(item as TimelineItem, cursor as TimelineItem) > 0;
}

function encodeBase64Url(text: string): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(text, "utf8").toString("base64url");
  }
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64Url(raw: string): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(raw, "base64url").toString("utf8");
  }
  const padded = raw.replace(/-/g, "+").replace(/_/g, "/");
  const pad = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
  const binary = atob(padded + pad);
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function encodeFamilyHistoryCursor(cursor: FamilyHistoryCursor): string {
  return encodeBase64Url(JSON.stringify(cursor));
}

export function decodeFamilyHistoryCursor(raw: string | null | undefined): FamilyHistoryCursor | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(decodeBase64Url(raw)) as Partial<FamilyHistoryCursor>;
    if (
      typeof parsed.occurred_at !== "string" ||
      typeof parsed.id !== "string" ||
      (parsed.source !== "weight" &&
        parsed.source !== "health" &&
        parsed.source !== "neonatal" &&
        parsed.source !== "feeding")
    ) {
      return null;
    }
    return { occurred_at: parsed.occurred_at, source: parsed.source, id: parsed.id };
  } catch {
    return null;
  }
}

/** Civil-day bounds as timestamptz strings using the app's fixed -03:00 writer contract. */
export function civilDateRangeBounds(from: string | null, to: string | null): { gte?: string; lte?: string } {
  const bounds: { gte?: string; lte?: string } = {};
  if (from && isCivilDateString(from)) bounds.gte = `${from}T00:00:00.000-03:00`;
  if (to && isCivilDateString(to)) bounds.lte = `${to}T23:59:59.999-03:00`;
  return bounds;
}

export function familyHistoryItemMatchesFilters(
  item: TimelineItem,
  filters: FamilyHistoryFilters,
  petNames?: Record<string, string> | Map<string, string>,
): boolean {
  if (filters.type !== "all" && item.kind !== filters.type) return false;
  if (!matchesDateFilter(item.occurred_at, filters.from, filters.to)) return false;
  return timelineItemMatchesQuery(item, filters.q, petNames);
}

export function filterFamilyHistoryItems(
  items: readonly TimelineItem[],
  filters: FamilyHistoryFilters,
  petNames?: Record<string, string> | Map<string, string>,
): TimelineItem[] {
  return items.filter((item) => familyHistoryItemMatchesFilters(item, filters, petNames));
}

/**
 * Walk a newest-first stream (already sorted) and collect a page of filter matches
 * after an optional cursor. Pure helper for tests and the DB-backed pager.
 */
export function takeFamilyHistoryPage(
  stream: readonly TimelineItem[],
  filters: FamilyHistoryFilters,
  options: {
    cursor?: FamilyHistoryCursor | null;
    limit: number;
    petNames?: Record<string, string> | Map<string, string>;
  },
): { items: TimelineItem[]; nextCursor: FamilyHistoryCursor | null; hasMore: boolean; scanned: number } {
  const matched: TimelineItem[] = [];
  for (const item of stream) {
    if (options.cursor && !isTimelineItemAfterCursor(item, options.cursor)) continue;
    if (!familyHistoryItemMatchesFilters(item, filters, options.petNames)) continue;
    matched.push(item);
  }
  const items = matched.slice(0, options.limit);
  const hasMore = matched.length > options.limit;
  return {
    items,
    nextCursor: hasMore && items.length > 0 ? timelineItemCursor(items[items.length - 1]!) : null,
    hasMore,
    scanned: stream.length,
  };
}

/**
 * Batch-budget page scan mirroring `/historico` server pagination.
 * Advances a read cursor through non-matching batches so sparse search can resume
 * without re-reading the same window or pretending the history is exhausted.
 */
export function scanFamilyHistoryPage(
  stream: readonly TimelineItem[],
  filters: FamilyHistoryFilters,
  options: {
    cursor?: FamilyHistoryCursor | null;
    limit: number;
    batchSize: number;
    maxBatches: number;
    petNames?: Record<string, string> | Map<string, string>;
  },
): {
  items: TimelineItem[];
  nextCursor: FamilyHistoryCursor | null;
  hasMore: boolean;
  exhausted: boolean;
  scanned: number;
  batches: number;
} {
  const matched: TimelineItem[] = [];
  let exclusiveAfter: FamilyHistoryCursor | null = options.cursor ?? null;
  let scanEnd: FamilyHistoryCursor | null = exclusiveAfter;
  let batches = 0;
  let scanned = 0;
  let exhausted = false;
  let reachedLimit = false;

  while (matched.length <= options.limit && batches < options.maxBatches) {
    batches += 1;
    const batch: TimelineItem[] = [];
    for (const item of stream) {
      if (exclusiveAfter && !isTimelineItemAfterCursor(item, exclusiveAfter)) continue;
      batch.push(item);
      if (batch.length >= options.batchSize) break;
    }
    scanned += batch.length;
    if (batch.length === 0) {
      exhausted = true;
      reachedLimit = false;
      break;
    }

    for (const item of batch) {
      if (!familyHistoryItemMatchesFilters(item, filters, options.petNames)) continue;
      matched.push(item);
      if (matched.length > options.limit) break;
    }

    exclusiveAfter = timelineItemCursor(batch[batch.length - 1]!);
    scanEnd = exclusiveAfter;
    reachedLimit = batch.length >= options.batchSize;
    if (!reachedLimit) {
      exhausted = true;
      break;
    }
    if (matched.length > options.limit) break;
  }

  const items = matched.slice(0, options.limit);
  const truncated = matched.length > options.limit;
  const hitScanBudget = !exhausted && !truncated && batches >= options.maxBatches && reachedLimit;
  let nextCursor: FamilyHistoryCursor | null = null;
  if (truncated && items.length > 0) {
    nextCursor = timelineItemCursor(items[items.length - 1]!);
  } else if (hitScanBudget && scanEnd) {
    nextCursor = scanEnd;
  }

  return {
    items,
    nextCursor,
    hasMore: Boolean(nextCursor),
    exhausted: exhausted && !truncated,
    scanned,
    batches,
  };
}

/** Load-more requires a decodable cursor; never fall back to the first page. */
export function resolveLoadMoreCursor(
  raw: string | null | undefined,
): { ok: true; cursor: FamilyHistoryCursor } | { ok: false; error: string } {
  if (!raw) {
    return { ok: false, error: "Cursor ausente. Atualize a página e tente de novo." };
  }
  const cursor = decodeFamilyHistoryCursor(raw);
  if (!cursor) {
    return { ok: false, error: "Cursor inválido. Atualize a página e tente de novo." };
  }
  return { ok: true, cursor };
}
