import 'server-only';

import { createClient } from '@/lib/supabase/server';
import type { EventPreference } from '@/lib/event-rankings';

export type StoredEventComparison = EventPreference & { id: string };

export async function getAllEventComparisons(userId: string): Promise<StoredEventComparison[]> {
  const supabase = await createClient();
  const pageSize = 1000;
  const comparisons: StoredEventComparison[] = [];

  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from('event_comparisons')
      .select('id, event_a_id, event_b_id, winner_is_a')
      .eq('user_id', userId)
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) throw new Error(`Failed to load event comparisons: ${error.message}`);

    const page = data ?? [];
    comparisons.push(...page.map((row) => ({
      id: String(row.id),
      eventAId: String(row.event_a_id),
      eventBId: String(row.event_b_id),
      winnerId: String(row.winner_is_a ? row.event_a_id : row.event_b_id),
    })));
    if (page.length < pageSize) break;
  }

  return comparisons;
}

export async function getAllSkippedEventComparisons(userId: string): Promise<[string, string][]> {
  const supabase = await createClient();
  const pageSize = 1000;
  const skippedPairs: [string, string][] = [];

  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from('event_comparison_skips')
      .select('event_a_id, event_b_id')
      .eq('user_id', userId)
      .order('event_a_id', { ascending: true })
      .order('event_b_id', { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) throw new Error(`Failed to load skipped event comparisons: ${error.message}`);

    const page = data ?? [];
    skippedPairs.push(...page.map((row) => [String(row.event_a_id), String(row.event_b_id)] as [string, string]));
    if (page.length < pageSize) break;
  }

  return skippedPairs;
}
