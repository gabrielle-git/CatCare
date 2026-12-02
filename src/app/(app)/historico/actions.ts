"use server";

import {
  encodeFamilyHistoryCursor,
  FAMILY_HISTORY_PAGE_SIZE,
  resolveFamilyHistoryFilters,
  resolveLoadMoreCursor,
} from "@/lib/family-history";
import { ensureHousehold } from "@/lib/households";
import { listPets } from "@/lib/pets";
import { listHouseholdHistoryPage } from "@/lib/records";
import { isLiveData } from "@/lib/demo-mode";
import { createClient } from "@/lib/supabase/server";
import type { TimelineItem } from "@/types/database";

export type LoadMoreFamilyHistoryResult =
  | {
      ok: true;
      items: TimelineItem[];
      nextCursor: string | null;
      hasMore: boolean;
    }
  | { ok: false; error: string };

export async function loadMoreFamilyHistory(input: {
  cursor: string | null;
  q?: string | null;
  from?: string | null;
  to?: string | null;
  type?: string | null;
}): Promise<LoadMoreFamilyHistoryResult> {
  try {
    if (!(await isLiveData())) {
      return { ok: false, error: "Modo demonstração não pagina o histórico ao vivo." };
    }

    const cursorResult = resolveLoadMoreCursor(input.cursor);
    if (!cursorResult.ok) return cursorResult;

    const supabase = await createClient();
    const { data } = await supabase.auth.getUser();
    if (!data.user) {
      return { ok: false, error: "Faça login para continuar." };
    }

    const household = await ensureHousehold(supabase, data.user.id);
    const pets = await listPets(supabase, household.id);
    const petNames = Object.fromEntries(pets.map((pet) => [pet.id, pet.name]));
    const filters = resolveFamilyHistoryFilters({
      q: input.q,
      from: input.from,
      to: input.to,
      type: input.type,
    });

    const page = await listHouseholdHistoryPage(supabase, household.id, filters, {
      cursor: cursorResult.cursor,
      limit: FAMILY_HISTORY_PAGE_SIZE,
      petNames,
    });

    return {
      ok: true,
      items: page.items,
      nextCursor: page.nextCursor ? encodeFamilyHistoryCursor(page.nextCursor) : null,
      hasMore: page.hasMore,
    };
  } catch {
    return { ok: false, error: "Não foi possível carregar mais registros. Tente de novo." };
  }
}
