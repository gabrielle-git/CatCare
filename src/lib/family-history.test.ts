import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { join } from "node:path";
import {
  FAMILY_HISTORY_FETCH_LIMIT,
  FAMILY_HISTORY_PAGE_SIZE,
  HOME_ACTIVITY_PREVIEW_LIMIT,
  buildTimelineSearchText,
  civilDateRangeBounds,
  compareTimelineItemsDesc,
  decodeFamilyHistoryCursor,
  encodeFamilyHistoryCursor,
  familyHistoryHasAdvancedFilters,
  familyHistoryHref,
  filterFamilyHistoryItems,
  normalizeSearchText,
  resolveFamilyHistoryFilters,
  resolveLoadMoreCursor,
  scanFamilyHistoryPage,
  takeFamilyHistoryPage,
  timelineItemCursor,
  timelineItemMatchesQuery,
} from "./family-history";
import {
  ACCOUNT_LINK,
  ASSISTANT_UTILITY,
  MORE_ACTION,
  PRIMARY_NAV,
  REGISTER_ACTION,
  resolveShellTarget,
} from "./app-navigation";
import { MORE_MENU_ACCOUNT, MORE_MENU_GROUPS, isMoreMenuPath } from "./more-menu";
import { resolveReturnTo, safeReturnPath } from "./record-form";
import type { TimelineItem } from "@/types/database";

function item(
  partial: Partial<TimelineItem> & Pick<TimelineItem, "id" | "pet_id" | "kind" | "occurred_at">,
): TimelineItem {
  return {
    source: partial.source ?? "neonatal",
    title: partial.title ?? partial.kind,
    detail: partial.detail ?? null,
    tone: partial.tone ?? "peach",
    ...partial,
  };
}

const PET_A = "pet-a";
const PET_B = "pet-b";
const NAMES = { [PET_A]: "Gwen", [PET_B]: "Hinata" };

const SAMPLE: TimelineItem[] = [
  item({
    id: "1",
    pet_id: PET_A,
    kind: "feeding",
    title: "Alimentação",
    detail: "Leite materno 12 ml",
    occurred_at: "2026-09-07T08:00:00-03:00",
    source: "neonatal",
  }),
  item({
    id: "2",
    pet_id: PET_B,
    kind: "weight",
    title: "Pesagem",
    detail: "285 g",
    occurred_at: "2026-09-06T10:00:00-03:00",
    source: "weight",
  }),
  item({
    id: "3",
    pet_id: PET_A,
    kind: "vaccine",
    title: "Vacina antirrábica",
    detail: "Clínica Vet Vida",
    occurred_at: "2026-08-20T15:00:00-03:00",
    source: "health",
  }),
  item({
    id: "4",
    pet_id: PET_B,
    kind: "feeding",
    title: "Alimentação",
    detail: "Sachê frango",
    occurred_at: "2026-09-01T07:00:00-03:00",
    source: "neonatal",
  }),
  item({
    id: "5",
    pet_id: PET_A,
    kind: "observation",
    title: "Nota",
    detail: "Mamadeira no meio da noite",
    occurred_at: "2026-07-01T12:00:00-03:00",
    source: "neonatal",
  }),
  item({
    id: "6",
    pet_id: PET_B,
    kind: "deworming",
    title: "Vermífugo",
    detail: "Dose mensal",
    occurred_at: "2026-08-12T11:00:00-03:00",
    source: "health",
  }),
];

function readSrc(relative: string) {
  return readFileSync(join(process.cwd(), "src", relative), "utf8");
}

describe("family history helpers", () => {
  it("keeps multi-pet records without pet chip filter", () => {
    const filters = resolveFamilyHistoryFilters({});
    const result = filterFamilyHistoryItems(SAMPLE, filters, NAMES);
    assert.equal(result.length, SAMPLE.length);
    assert.ok(result.some((row) => row.pet_id === PET_A));
    assert.ok(result.some((row) => row.pet_id === PET_B));
  });

  it("B. empty search shows all", () => {
    const filters = resolveFamilyHistoryFilters({ q: "   " });
    assert.equal(filterFamilyHistoryItems(SAMPLE, filters, NAMES).length, SAMPLE.length);
  });

  it("C. search leite", () => {
    const filters = resolveFamilyHistoryFilters({ q: "leite" });
    const result = filterFamilyHistoryItems(SAMPLE, filters, NAMES);
    assert.deepEqual(
      result.map((row) => row.id),
      ["1"],
    );
  });

  it("D. search in notes/detail", () => {
    const filters = resolveFamilyHistoryFilters({ q: "mamadeira" });
    assert.deepEqual(
      filterFamilyHistoryItems(SAMPLE, filters, NAMES).map((row) => row.id),
      ["5"],
    );
  });

  it("E. search is case-insensitive", () => {
    const filters = resolveFamilyHistoryFilters({ q: "SACHÊ" });
    assert.equal(filterFamilyHistoryItems(SAMPLE, filters, NAMES).length, 1);
  });

  it("F. search is accent-tolerant", () => {
    assert.equal(normalizeSearchText("Sachê"), normalizeSearchText("sache"));
    assert.ok(timelineItemMatchesQuery(SAMPLE[3], "sache", NAMES));
    assert.ok(timelineItemMatchesQuery(SAMPLE[2], "antirrabica", NAMES));
  });

  it("G. search + type", () => {
    const filters = resolveFamilyHistoryFilters({ q: "leite", type: "feeding" });
    assert.deepEqual(
      filterFamilyHistoryItems(SAMPLE, filters, NAMES).map((row) => row.id),
      ["1"],
    );
    const mismatch = resolveFamilyHistoryFilters({ q: "leite", type: "vaccine" });
    assert.deepEqual(filterFamilyHistoryItems(SAMPLE, mismatch, NAMES), []);
  });

  it("H. search + period", () => {
    const filters = resolveFamilyHistoryFilters({ q: "alimentação", from: "2026-09-01", to: "2026-09-30" });
    assert.deepEqual(
      filterFamilyHistoryItems(SAMPLE, filters, NAMES)
        .map((row) => row.id)
        .sort(),
      ["1", "4"],
    );
  });

  it("I. search + type + period", () => {
    const filters = resolveFamilyHistoryFilters({
      q: "leite",
      from: "2026-08-01",
      to: "2026-08-31",
      type: "feeding",
    });
    assert.deepEqual(filterFamilyHistoryItems(SAMPLE, filters, NAMES), []);

    const hit = resolveFamilyHistoryFilters({
      q: "leite",
      from: "2026-09-01",
      to: "2026-09-30",
      type: "feeding",
    });
    assert.deepEqual(
      filterFamilyHistoryItems(SAMPLE, hit, NAMES).map((row) => row.id),
      ["1"],
    );
  });

  it("J/K. q/from/to/type persist in URL and returnTo", () => {
    const filters = resolveFamilyHistoryFilters({
      q: "leite",
      from: "2026-08-01",
      to: "2026-08-31",
      type: "feeding",
    });
    const href = familyHistoryHref(filters);
    assert.equal(href, "/historico?q=leite&from=2026-08-01&to=2026-08-31&type=feeding");
    assert.equal(resolveReturnTo(href), href);
    assert.equal(safeReturnPath(href, "/"), href);
  });

  it("finds pet name via searchable text without pet chips", () => {
    const filters = resolveFamilyHistoryFilters({ q: "Gwen" });
    const result = filterFamilyHistoryItems(SAMPLE, filters, NAMES);
    assert.ok(result.every((row) => row.pet_id === PET_A));
    assert.ok(buildTimelineSearchText(SAMPLE[0], NAMES).includes("Gwen"));
  });

  it("advanced filters flag ignores search-only", () => {
    assert.equal(familyHistoryHasAdvancedFilters(resolveFamilyHistoryFilters({ q: "leite" })), false);
    assert.equal(familyHistoryHasAdvancedFilters(resolveFamilyHistoryFilters({ type: "weight" })), true);
  });

  it("G home preview limit remains 3", () => {
    assert.equal(HOME_ACTIVITY_PREVIEW_LIMIT, 3);
    assert.equal(FAMILY_HISTORY_FETCH_LIMIT, 500);
    assert.equal(FAMILY_HISTORY_PAGE_SIZE, 50);
  });

  it("civil date bounds use fixed -03:00 writer contract", () => {
    assert.deepEqual(civilDateRangeBounds("2026-09-01", "2026-09-07"), {
      gte: "2026-09-01T00:00:00.000-03:00",
      lte: "2026-09-07T23:59:59.999-03:00",
    });
  });

  it("stable sort tie-breaks by source then id", () => {
    const stamp = "2026-09-07T12:00:00.000-03:00";
    const rows = [
      item({ id: "b", pet_id: PET_A, kind: "weight", occurred_at: stamp, source: "weight" }),
      item({ id: "a", pet_id: PET_A, kind: "feeding", occurred_at: stamp, source: "feeding" }),
      item({ id: "c", pet_id: PET_A, kind: "vaccine", occurred_at: stamp, source: "health" }),
      item({ id: "d", pet_id: PET_A, kind: "urine", occurred_at: stamp, source: "neonatal" }),
    ];
    const sorted = [...rows].sort(compareTimelineItemsDesc);
    assert.deepEqual(
      sorted.map((row) => `${row.source}:${row.id}`),
      ["feeding:a", "health:c", "neonatal:d", "weight:b"],
    );
  });

  it("cursor encode/decode round-trips", () => {
    const cursor = { occurred_at: "2026-09-07T08:00:00-03:00", source: "neonatal" as const, id: "1" };
    assert.deepEqual(decodeFamilyHistoryCursor(encodeFamilyHistoryCursor(cursor)), cursor);
    assert.equal(decodeFamilyHistoryCursor("not-a-cursor"), null);
  });

  it("paginates a stream larger than 500 without raising the soft fetch cap", () => {
    const stamp = "2026-01-01T12:00:00.000-03:00";
    const stream: TimelineItem[] = [];
    for (let i = 0; i < 620; i += 1) {
      const source = (["feeding", "health", "neonatal", "weight"] as const)[i % 4]!;
      stream.push(
        item({
          id: `id-${String(i).padStart(4, "0")}`,
          pet_id: i % 2 === 0 ? PET_A : PET_B,
          kind: source === "feeding" ? "feeding" : source === "weight" ? "weight" : source === "health" ? "vaccine" : "urine",
          title: i === 550 ? "Needle rare-term-xyz" : `Row ${i}`,
          detail: i === 550 ? "needle rare-term-xyz" : null,
          occurred_at: stamp,
          source,
        }),
      );
    }
    stream.sort(compareTimelineItemsDesc);
    assert.ok(stream.length > FAMILY_HISTORY_FETCH_LIMIT);

    const filters = resolveFamilyHistoryFilters({});
    const first = takeFamilyHistoryPage(stream, filters, { limit: 50 });
    assert.equal(first.items.length, 50);
    assert.equal(first.hasMore, true);
    assert.ok(first.nextCursor);

    const second = takeFamilyHistoryPage(stream, filters, { cursor: first.nextCursor, limit: 50 });
    assert.equal(second.items.length, 50);
    const overlap = first.items.filter((row) =>
      second.items.some((other) => other.source === row.source && other.id === row.id),
    );
    assert.equal(overlap.length, 0);

    const keys = new Set<string>();
    let cursor = null as ReturnType<typeof timelineItemCursor> | null;
    let pages = 0;
    let total = 0;
    while (pages < 20) {
      const page = takeFamilyHistoryPage(stream, filters, { cursor, limit: 50 });
      for (const row of page.items) {
        const key = `${row.source}:${row.id}`;
        assert.equal(keys.has(key), false, `duplicate ${key}`);
        keys.add(key);
      }
      total += page.items.length;
      pages += 1;
      if (!page.hasMore) break;
      cursor = page.nextCursor;
    }
    assert.equal(total, stream.length);

    const search = resolveFamilyHistoryFilters({ q: "rare-term-xyz" });
    const hitPage = takeFamilyHistoryPage(stream, search, { limit: 50 });
    assert.equal(hitPage.items.length, 1);
    assert.equal(hitPage.items[0]?.title.includes("rare-term-xyz"), true);

    const period = resolveFamilyHistoryFilters({ from: "2026-01-01", to: "2026-01-01", type: "vaccine" });
    const typed = takeFamilyHistoryPage(stream, period, { limit: 50 });
    assert.ok(typed.items.every((row) => row.kind === "vaccine"));
    assert.ok(typed.hasMore || typed.items.length > 0);
  });

  it("rejects missing/invalid load-more cursors instead of restarting the first page", () => {
    assert.equal(resolveLoadMoreCursor(null).ok, false);
    assert.equal(resolveLoadMoreCursor("").ok, false);
    assert.equal(resolveLoadMoreCursor("%%%").ok, false);
    const encoded = encodeFamilyHistoryCursor({
      occurred_at: "2026-01-01T12:00:00.000-03:00",
      source: "health",
      id: "abc",
    });
    const ok = resolveLoadMoreCursor(encoded);
    assert.equal(ok.ok, true);
    if (ok.ok) assert.equal(ok.cursor.id, "abc");
  });

  it("sparse search resumes after empty intermediate batches without looping or skipping", () => {
    const stamp = "2026-03-01T09:00:00.000-03:00";
    const stream: TimelineItem[] = [];
    for (let i = 0; i < 80; i += 1) {
      stream.push(
        item({
          id: `n-${String(i).padStart(3, "0")}`,
          pet_id: PET_A,
          kind: "observation",
          title: i === 73 ? "Needle deep-token-qq" : `Noise ${i}`,
          detail: i === 73 ? "deep-token-qq" : "comum",
          occurred_at: stamp,
          source: "neonatal",
        }),
      );
    }
    stream.sort(compareTimelineItemsDesc);
    const filters = resolveFamilyHistoryFilters({ q: "deep-token-qq" });

    const first = scanFamilyHistoryPage(stream, filters, {
      limit: 5,
      batchSize: 10,
      maxBatches: 3,
    });
    assert.equal(first.items.length, 0);
    assert.equal(first.hasMore, true);
    assert.ok(first.nextCursor);
    assert.equal(first.exhausted, false);

    // Same cursor twice must stay stable (no inventing a new window).
    const again = scanFamilyHistoryPage(stream, filters, {
      cursor: first.nextCursor,
      limit: 5,
      batchSize: 10,
      maxBatches: 3,
    });
    assert.deepEqual(again.nextCursor, scanFamilyHistoryPage(stream, filters, {
      cursor: first.nextCursor,
      limit: 5,
      batchSize: 10,
      maxBatches: 3,
    }).nextCursor);

    const seen = new Set<string>();
    let cursor = first.nextCursor;
    let found: TimelineItem | null = null;
    let emptyPages = 0;
    for (let page = 0; page < 20 && cursor; page += 1) {
      const next = scanFamilyHistoryPage(stream, filters, {
        cursor,
        limit: 5,
        batchSize: 10,
        maxBatches: 3,
      });
      assert.ok(
        !next.nextCursor ||
          next.nextCursor.occurred_at !== cursor.occurred_at ||
          next.nextCursor.source !== cursor.source ||
          next.nextCursor.id !== cursor.id,
        "scan cursor must advance",
      );
      for (const row of next.items) {
        const key = `${row.source}:${row.id}`;
        assert.equal(seen.has(key), false, `duplicate ${key}`);
        seen.add(key);
        found = row;
      }
      if (next.items.length === 0) emptyPages += 1;
      if (!next.hasMore || !next.nextCursor) {
        assert.equal(next.exhausted || next.items.length > 0, true);
        break;
      }
      cursor = next.nextCursor;
    }

    assert.ok(emptyPages >= 1, "expected empty intermediate pages before the hit");
    assert.ok(found);
    assert.match(found!.detail ?? "", /deep-token-qq/);
  });

  it("scan budget exhaustion keeps Carregar mais until the stream ends", () => {
    const stream: TimelineItem[] = [];
    for (let i = 0; i < 40; i += 1) {
      stream.push(
        item({
          id: `x-${i}`,
          pet_id: PET_B,
          kind: "vaccine",
          title: i === 39 ? "final-rare-zz" : `Skip ${i}`,
          detail: i === 39 ? "final-rare-zz" : null,
          occurred_at: `2026-04-${String((i % 28) + 1).padStart(2, "0")}T10:00:00.000-03:00`,
          source: "health",
        }),
      );
    }
    stream.sort(compareTimelineItemsDesc);
    const filters = resolveFamilyHistoryFilters({ q: "final-rare-zz" });

    let cursor = null as ReturnType<typeof timelineItemCursor> | null;
    let hit = false;
    for (let step = 0; step < 30; step += 1) {
      const page = scanFamilyHistoryPage(stream, filters, {
        cursor,
        limit: 5,
        batchSize: 5,
        maxBatches: 2,
      });
      if (page.items.some((row) => row.detail === "final-rare-zz")) hit = true;
      if (!page.hasMore || !page.nextCursor) {
        assert.equal(page.exhausted || page.items.length > 0, true);
        break;
      }
      cursor = page.nextCursor;
    }
    assert.equal(hit, true);
  });
});

describe("family history + more navigation contracts", () => {
  it("A/L/M. historico UI has search, collapsed filters, no pet chips, single count ownership", () => {
    const panel = readSrc("components/family-history-panel.tsx");
    assert.equal(panel.includes("Todos os pets"), false);
    assert.equal(panel.includes("initialPet"), false);
    assert.ok(panel.includes("Buscar por leite, vacina, consulta"));
    assert.ok(panel.includes("Filtros"));
    assert.equal(panel.includes("ChevronDown"), false);
    assert.ok(panel.includes("useState(advancedOpenDefault)"));
    assert.ok(panel.includes("showResultCount={false}"));
    assert.ok(panel.includes("resultado"));
    assert.equal(panel.includes("em todo o histórico carregado"), false);
    assert.ok(panel.includes("flex w-full items-center gap-2.5"));
    assert.equal(panel.includes("absolute left-"), false);
    assert.ok(panel.includes("Carregar mais"));
    assert.ok(panel.includes("Continuar busca"));
    assert.ok(panel.includes("loadMoreFamilyHistory"));
    assert.equal(panel.includes("filterFamilyHistoryItems"), false);

    const page = readSrc("app/(app)/historico/page.tsx");
    assert.ok(page.includes("listHouseholdHistoryPage"));
    assert.ok(page.includes("key={familyHistoryHref("));
    assert.equal(page.includes("FAMILY_HISTORY_FETCH_LIMIT"), false);

    const actions = readSrc("app/(app)/historico/actions.ts");
    assert.ok(actions.includes("resolveLoadMoreCursor"));
    assert.equal(actions.includes("decodeFamilyHistoryCursor"), false);

    const records = readSrc("lib/records.ts");
    assert.ok(records.includes("listHouseholdHistoryPage"));
    assert.ok(records.includes('eq("household_id", householdId)'));
    assert.ok(records.includes("reachedLimit"));
    assert.ok(records.includes("applySourceCursorFilter"));
  });

  it("N. shell contract B: five primary destinations including Registrar; Início not Agora", () => {
    assert.deepEqual(
      PRIMARY_NAV.map(({ id, label, href }) => ({ id, label, href })),
      [
        { id: "inicio", label: "Início", href: "/" },
        { id: "pets", label: "Pets", href: "/pets" },
        { id: "registrar", label: "Registrar", href: "/records/new" },
        { id: "cuidados", label: "Cuidados", href: "/cuidados" },
        { id: "financas", label: "Finanças", href: "/financas" },
      ],
    );
    assert.equal(PRIMARY_NAV.find((item) => item.id === "registrar")?.action, true);
    assert.equal(REGISTER_ACTION.href, "/records/new");
    assert.equal(REGISTER_ACTION.label, "Registrar cuidado");
    assert.equal(MORE_ACTION.href, "/more");
    assert.equal(ASSISTANT_UTILITY.href, "/assistant");
    assert.equal(ACCOUNT_LINK.href, MORE_MENU_ACCOUNT.href);
    const primaryHrefs = PRIMARY_NAV.map((item) => item.href);
    for (const href of [MORE_ACTION.href, ASSISTANT_UTILITY.href, ACCOUNT_LINK.href, "/memories", "/agenda"]) {
      assert.equal(primaryHrefs.includes(href), false, `${href} must not be a primary destination`);
    }
  });

  it("O. mobile B: five-destination dock with Registrar inside; Assistente/Conta in header", () => {
    const bottom = readSrc("components/bottom-nav.tsx");
    assert.ok(bottom.includes("lg:hidden"));
    assert.ok(bottom.includes("cd-app-dock-b"));
    assert.equal(bottom.includes("cd-mob-dock-4"), false);
    assert.equal(bottom.includes("cd-mob-action-strip"), false);
    assert.equal(bottom.includes("MoreMenuSheet"), false);

    const dock = bottom.slice(bottom.indexOf("<nav"), bottom.indexOf("</nav>"));
    assert.ok(dock.includes("PRIMARY_NAV.map"));
    assert.ok(dock.includes('data-nav={item.id}'));

    const header = readSrc("components/mobile-header.tsx");
    assert.ok(header.includes("lg:hidden"));
    assert.ok(header.includes("ASSISTANT_UTILITY.href"));
    assert.ok(header.includes("ACCOUNT_LINK.href"));
    assert.equal(header.includes("MoreMenuSheet"), false);
    assert.equal(header.includes("Abrir menu Mais"), false);
  });

  it("P–Y. M1B.3: Mais trigger gone; Memórias lives in Pets; /more still routable", () => {
    const sheet = readSrc("components/more-menu-sheet.tsx");
    assert.ok(sheet.includes("Mais recursos"));
    assert.ok(sheet.includes('aria-label="Fechar menu Mais"'));
    assert.ok(sheet.includes("showModal"));

    assert.deepEqual(MORE_MENU_GROUPS, []);
    assert.equal(MORE_MENU_ACCOUNT.label, "Conta e família");
    assert.equal(MORE_MENU_ACCOUNT.href, "/settings");
    assert.equal(isMoreMenuPath("/memories"), false);
    assert.ok(isMoreMenuPath("/more"));
    assert.equal(isMoreMenuPath("/agenda"), false);
    assert.equal(isMoreMenuPath("/expenses"), false);
    assert.equal(isMoreMenuPath("/settings"), false);
    assert.equal(isMoreMenuPath("/historico"), false);
  });

  it("Z. desktop rail B: brand, Assistente, five destinations, Conta; Mais trigger removed", () => {
    const sidebar = readSrc("components/desktop-sidebar.tsx");
    assert.ok(sidebar.includes("hidden") && sidebar.includes("lg:block"));
    for (const token of ["FinalLogoImg", "ASSISTANT_UTILITY.href", "PRIMARY_NAV.map", "ACCOUNT_LINK.href", "isRecordEditPath", "LOGO_WIDTH"]) {
      assert.ok(sidebar.includes(token), `missing ${token}`);
    }
    assert.equal(sidebar.includes("MoreMenuPopover"), false);
    assert.equal(sidebar.includes("Abrir menu Mais"), false);
    assert.equal(sidebar.includes("MoreMenuSheet"), false);
    assert.ok(sidebar.includes("data-nav={item.id}"));
    assert.equal(PRIMARY_NAV[0].label, "Início");
    const link = readSrc("components/shell-nav-link.tsx");
    assert.ok(link.includes("prefetch={false}"));
    assert.ok(link.includes("<a href={href}"));
  });

  it("active route contract B", () => {
    const cases: [string, ReturnType<typeof resolveShellTarget>][] = [
      ["/", "inicio"],
      ["/pets", "pets"],
      ["/pets/new", "pets"],
      ["/pets/abc", "pets"],
      ["/pets/abc/historico", "pets"],
      ["/pets/abc/neonatal-history", "pets"],
      ["/cuidados", "cuidados"],
      ["/historico", "cuidados"],
      ["/agenda", "cuidados"],
      ["/agenda/abc/edit", "cuidados"],
      ["/routines/abc", "cuidados"],
      ["/neonatal/historico", "cuidados"],
      ["/financas", "financas"],
      ["/expenses", "financas"],
      ["/shopping/products/abc/edit", "financas"],
      ["/health-plan/guides/abc", "financas"],
      ["/memories/new", "pets"],
      ["/records/new", "registrar"],
      ["/records/abc/edit", null],
      ["/assistant", "assistant"],
      ["/settings/members", "account"],
      ["/more", "more"],
      ["/petsitter", null],
    ];
    for (const [pathname, expected] of cases) {
      assert.equal(resolveShellTarget(pathname), expected, pathname);
    }
  });

  it("home composition still simplified", () => {
    const home = readSrc("app/(app)/page.tsx");
    assert.equal(home.includes("HomeFamilyStats"), false);
    assert.equal(home.includes("HomeAgendaPanel"), false);
    assert.ok(home.includes("HomeAssistantCard"));
    assert.ok(home.includes("HomeCareAlerts"));
  });

  it("Settings still without Meus pets shortcut", () => {
    const settings = readSrc("app/(app)/settings/page.tsx");
    assert.equal(settings.includes('href: "/pets"'), false);
    assert.equal(settings.includes("Meus pets"), false);
  });
});
