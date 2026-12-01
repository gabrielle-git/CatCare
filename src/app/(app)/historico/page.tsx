import Link from "next/link";
import { History } from "lucide-react";
import { FamilyHistoryPanel } from "@/components/family-history-panel";
import {
  compareTimelineItemsDesc,
  encodeFamilyHistoryCursor,
  FAMILY_HISTORY_PAGE_SIZE,
  familyHistoryHref,
  resolveFamilyHistoryFilters,
  takeFamilyHistoryPage,
} from "@/lib/family-history";
import { ensureHousehold } from "@/lib/households";
import { demoPets, demoTimeline } from "@/lib/mock-data";
import { listPets } from "@/lib/pets";
import { listHouseholdHistoryPage } from "@/lib/records";
import { canEdit, getMyRole } from "@/lib/roles";
import { isLiveData } from "@/lib/demo-mode";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

async function loadHistory(filtersInput: {
  q?: string | null;
  from?: string | null;
  to?: string | null;
  type?: string | null;
}) {
  const filters = resolveFamilyHistoryFilters(filtersInput);

  if (!(await isLiveData())) {
    const pets = demoPets.map((pet) => ({ id: pet.id, name: pet.name }));
    const petNames = Object.fromEntries(pets.map((pet) => [pet.id, pet.name]));
    const sorted = [...demoTimeline].sort(compareTimelineItemsDesc);
    const page = takeFamilyHistoryPage(sorted, filters, {
      limit: FAMILY_HISTORY_PAGE_SIZE,
      petNames,
    });
    return {
      pets,
      items: page.items,
      nextCursor: page.nextCursor ? encodeFamilyHistoryCursor(page.nextCursor) : null,
      hasMore: page.hasMore,
      configured: false,
      editable: false,
      filters,
    };
  }

  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) {
    return {
      pets: [],
      items: [],
      nextCursor: null,
      hasMore: false,
      configured: true,
      editable: false,
      filters,
    };
  }

  const role = await getMyRole(supabase);
  const household = await ensureHousehold(supabase, data.user.id);
  const pets = await listPets(supabase, household.id);
  const petNames = Object.fromEntries(pets.map((pet) => [pet.id, pet.name]));
  const page = await listHouseholdHistoryPage(supabase, household.id, filters, {
    limit: FAMILY_HISTORY_PAGE_SIZE,
    petNames,
  });

  return {
    pets: pets.map((pet) => ({ id: pet.id, name: pet.name })),
    items: page.items,
    nextCursor: page.nextCursor ? encodeFamilyHistoryCursor(page.nextCursor) : null,
    hasMore: page.hasMore,
    configured: true,
    editable: canEdit(role),
    filters,
  };
}

export default async function FamilyHistoryPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; from?: string; to?: string; type?: string; saved?: string }>;
}) {
  const flags = await searchParams;
  const { pets, items, nextCursor, hasMore, editable } = await loadHistory({
    q: flags.q,
    from: flags.from,
    to: flags.to,
    type: flags.type,
  });

  return (
    <div className="mx-auto w-full max-w-[860px] px-5 pb-8 pt-7 md:px-8 lg:py-10">
      <header className="mt-1">
        <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--lavender-strong)]">
          <History size={15} aria-hidden="true" /> Histórico da família
        </p>
        <h1 className="mt-2 text-3xl font-bold tracking-[-0.04em]">O que aconteceu por aqui</h1>
        <p className="mt-2 text-sm text-[var(--muted)]">
          Cuidados de todos os pets. Busque por texto ou refine por período e tipo.
        </p>
      </header>

      {flags.saved ? (
        <div className="mt-5 rounded-[20px] bg-[var(--mint-soft)] px-4 py-3 text-sm font-semibold text-[var(--success)]">
          {Number(flags.saved) > 1 ? `${flags.saved} registros salvos.` : "Tudo salvo direitinho."}
        </div>
      ) : null}

      <section className="mt-8">
        <FamilyHistoryPanel
          key={familyHistoryHref(
            resolveFamilyHistoryFilters({
              q: flags.q,
              from: flags.from,
              to: flags.to,
              type: flags.type,
            }),
          )}
          items={items}
          pets={pets}
          editable={editable}
          initialQ={flags.q}
          initialFrom={flags.from}
          initialTo={flags.to}
          initialType={flags.type}
          initialCursor={nextCursor}
          initialHasMore={hasMore}
        />
      </section>

      <p className="mt-6 text-center text-xs text-[var(--muted)]">
        Quer o histórico de um pet só? Abra o perfil em{" "}
        <Link href="/pets" className="font-bold text-[var(--lavender-strong)]">
          Meus pets
        </Link>
        .
      </p>
    </div>
  );
}
