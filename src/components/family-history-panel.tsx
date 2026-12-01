"use client";

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ListFilter, Search } from "lucide-react";
import { loadMoreFamilyHistory } from "@/app/(app)/historico/actions";
import { TimelineList } from "@/components/timeline-list";
import {
  FAMILY_HISTORY_TYPE_OPTIONS,
  familyHistoryHasAdvancedFilters,
  familyHistoryHref,
  resolveFamilyHistoryFilters,
  type FamilyHistoryFilters,
  type FamilyHistoryTypeFilter,
} from "@/lib/family-history";
import { todayIsoDate } from "@/lib/neonatal-stats";
import type { TimelineItem } from "@/types/database";

type PetOption = { id: string; name: string };

function itemKey(item: TimelineItem) {
  return `${item.source}:${item.id}`;
}

/**
 * Parent remounts this panel (via `key`) whenever URL filters change, so local
 * pagination/search draft state resets without syncing setState inside effects.
 */
export function FamilyHistoryPanel({
  items,
  pets,
  editable,
  initialQ,
  initialFrom,
  initialTo,
  initialType,
  initialCursor,
  initialHasMore,
}: {
  items: TimelineItem[];
  pets: PetOption[];
  editable: boolean;
  initialQ?: string | null;
  initialFrom?: string | null;
  initialTo?: string | null;
  initialType?: string | null;
  initialCursor?: string | null;
  initialHasMore?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const today = todayIsoDate();
  const [isPending, startTransition] = useTransition();

  const filters = useMemo(
    () =>
      resolveFamilyHistoryFilters({
        q: initialQ,
        from: initialFrom,
        to: initialTo,
        type: initialType,
      }),
    [initialQ, initialFrom, initialTo, initialType],
  );

  const advancedOpenDefault = familyHistoryHasAdvancedFilters(filters);
  const [filtersOpen, setFiltersOpen] = useState(advancedOpenDefault);
  const [draftQ, setDraftQ] = useState(filters.q);
  const [loadedItems, setLoadedItems] = useState(items);
  const [cursor, setCursor] = useState(initialCursor ?? null);
  const [hasMore, setHasMore] = useState(Boolean(initialHasMore));
  const [loadError, setLoadError] = useState<string | null>(null);

  const persist = useCallback(
    (next: FamilyHistoryFilters) => {
      router.replace(familyHistoryHref(next, pathname || "/historico"), { scroll: false });
    },
    [pathname, router],
  );

  useEffect(() => {
    const normalized = draftQ.trim();
    if (normalized === filters.q) return;
    const timer = window.setTimeout(() => {
      persist({ ...filters, q: normalized.slice(0, 120) });
    }, 280);
    return () => window.clearTimeout(timer);
  }, [draftQ, filters, persist]);

  const petNames = useMemo(
    () => Object.fromEntries(pets.map((pet) => [pet.id, pet.name])),
    [pets],
  );

  const returnTo = familyHistoryHref(filters, pathname || "/historico");
  const hasAdvanced = familyHistoryHasAdvancedFilters(filters);
  const hasActiveQuery = Boolean(filters.q);
  const resultLabel = (() => {
    const noun =
      hasAdvanced || hasActiveQuery
        ? `resultado${loadedItems.length === 1 ? "" : "s"}`
        : `registro${loadedItems.length === 1 ? "" : "s"}`;
    if (hasMore && loadedItems.length === 0) {
      return "Nenhum resultado neste trecho · continue a busca no histórico";
    }
    if (hasMore) {
      return `${loadedItems.length}+ ${noun} · role para carregar mais`;
    }
    return `${loadedItems.length} ${noun}`;
  })();

  const emptyText =
    hasMore && loadedItems.length === 0
      ? "Ainda há histórico por examinar com essa busca."
      : "Nenhum cuidado encontrado com essa busca.";

  const loadMoreLabel =
    isPending ? "Carregando…" : loadedItems.length === 0 ? "Continuar busca" : "Carregar mais";

  const onLoadMore = () => {
    if (!hasMore || !cursor || isPending) return;
    setLoadError(null);
    startTransition(async () => {
      const result = await loadMoreFamilyHistory({
        cursor,
        q: filters.q,
        from: filters.from,
        to: filters.to,
        type: filters.type,
      });
      if (!result.ok) {
        setLoadError(result.error);
        return;
      }
      setLoadedItems((prev) => {
        const seen = new Set(prev.map(itemKey));
        const appended = result.items.filter((item) => !seen.has(itemKey(item)));
        return [...prev, ...appended];
      });
      setCursor(result.nextCursor);
      setHasMore(result.hasMore);
    });
  };

  return (
    <div className="space-y-4">
      <section className="cat-card space-y-3 p-4 md:p-5">
        <label className="flex w-full items-center gap-2.5 rounded-[16px] border border-[var(--border)] bg-white px-3.5 transition focus-within:border-[var(--lavender)] focus-within:shadow-[0_0_0_3px_rgba(142,125,190,0.16)]">
          <span className="sr-only">Buscar no histórico</span>
          <Search size={16} className="shrink-0 text-[var(--muted)]" aria-hidden="true" />
          <input
            type="search"
            value={draftQ}
            onChange={(event) => setDraftQ(event.target.value)}
            placeholder="Buscar por leite, vacina, consulta..."
            className="min-w-0 flex-1 border-0 bg-transparent py-[0.8rem] text-[var(--foreground)] outline-none"
            autoComplete="off"
            enterKeyHint="search"
          />
        </label>

        <div>
          <button
            type="button"
            onClick={() => setFiltersOpen((open) => !open)}
            className={`focus-ring inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-bold transition ${
              hasAdvanced
                ? "bg-[var(--lavender-soft)] text-[var(--lavender-strong)]"
                : filtersOpen
                  ? "border border-[var(--lavender)] bg-[var(--lavender-soft)]/50 text-[var(--lavender-strong)]"
                  : "border border-[var(--border)] bg-white text-[var(--muted)]"
            }`}
            aria-expanded={filtersOpen}
            aria-controls="family-history-filters"
          >
            <ListFilter size={14} aria-hidden="true" />
            Filtros
            {hasAdvanced ? <span className="text-[10px]">• ativos</span> : null}
          </button>

          <div id="family-history-filters" hidden={!filtersOpen} className={filtersOpen ? "mt-4 space-y-5" : undefined}>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--lavender-strong)]">Período</p>
              <div className="mt-2.5 flex flex-wrap items-end gap-3">
                <div className="min-w-[140px] flex-1">
                  <label className="block text-[11px] font-bold text-[var(--muted)]">De</label>
                  <input
                    type="date"
                    value={filters.from ?? ""}
                    max={filters.to ?? undefined}
                    onChange={(e) => {
                      persist(
                        resolveFamilyHistoryFilters({
                          q: filters.q,
                          from: e.target.value || null,
                          to: filters.to,
                          type: filters.type,
                        }),
                      );
                    }}
                    className="field mt-1.5"
                  />
                </div>
                <div className="min-w-[140px] flex-1">
                  <label className="block text-[11px] font-bold text-[var(--muted)]">Até</label>
                  <input
                    type="date"
                    value={filters.to ?? ""}
                    min={filters.from ?? undefined}
                    onChange={(e) => {
                      persist(
                        resolveFamilyHistoryFilters({
                          q: filters.q,
                          from: filters.from,
                          to: e.target.value || null,
                          type: filters.type,
                        }),
                      );
                    }}
                    className="field mt-1.5"
                  />
                </div>
                <button
                  type="button"
                  onClick={() =>
                    persist(
                      resolveFamilyHistoryFilters({
                        q: filters.q,
                        from: today,
                        to: today,
                        type: filters.type,
                      }),
                    )
                  }
                  className="focus-ring rounded-full border border-[var(--border)] bg-white px-3 py-2 text-[11px] font-bold text-[var(--muted)]"
                >
                  Hoje
                </button>
                {(filters.from || filters.to) && (
                  <button
                    type="button"
                    onClick={() => persist({ ...filters, from: null, to: null })}
                    className="focus-ring rounded-full border border-[var(--border)] bg-white px-3 py-2 text-[11px] font-bold text-[var(--muted)]"
                  >
                    Limpar datas
                  </button>
                )}
              </div>
            </div>

            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--lavender-strong)]">Tipo</p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {FAMILY_HISTORY_TYPE_OPTIONS.map((option) => (
                  <FilterChip
                    key={option.value}
                    active={filters.type === option.value}
                    label={option.label}
                    onClick={() =>
                      persist({
                        ...filters,
                        type: option.value as FamilyHistoryTypeFilter,
                      })
                    }
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      <p className="px-1 text-[11px] text-[var(--muted)]">{resultLabel}</p>

      <TimelineList
        items={loadedItems}
        emptyText={emptyText}
        editable={editable}
        returnTo={returnTo}
        filterMode="all"
        petNames={petNames}
        showNewRecord={editable}
        showTypeFilters={false}
        showResultCount={false}
      />

      {loadError ? (
        <div className="rounded-[16px] border border-[var(--border)] bg-white px-4 py-3 text-sm text-[var(--muted)]">
          <p>{loadError}</p>
          <button
            type="button"
            onClick={onLoadMore}
            className="focus-ring mt-2 text-[12px] font-bold text-[var(--lavender-strong)]"
          >
            Tentar de novo
          </button>
        </div>
      ) : null}

      {hasMore ? (
        <div className="flex justify-center pt-1">
          <button
            type="button"
            onClick={onLoadMore}
            disabled={isPending || !cursor}
            className="focus-ring rounded-full border border-[var(--border)] bg-white px-4 py-2.5 text-[12px] font-bold text-[var(--lavender-strong)] disabled:opacity-60"
          >
            {loadMoreLabel}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function FilterChip({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`focus-ring rounded-full px-3 py-1.5 text-[11px] font-bold transition ${
        active ? "bg-[var(--graphite)] text-white" : "border border-[var(--border)] bg-white text-[var(--muted)]"
      }`}
    >
      {label}
    </button>
  );
}
