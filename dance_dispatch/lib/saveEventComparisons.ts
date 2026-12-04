'use server';

import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { createClient as createServerClient } from '@/lib/supabase/server';
import { requireAuth } from './auth-helpers';

function getWeekKey(d = new Date()): string {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((date.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export async function saveEventComparison(
  eventAId: string,
  eventBId: string,
  winnerId: string
): Promise<{ success: boolean; comparisonId?: string; error?: string }> {

  const user = await requireAuth();

  const supabase = createServerClient();

  if (!user) {
    return { success: false, error: 'Not authenticated' };
  }

  const weekKey = getWeekKey();
  const aId = Math.min(Number(eventAId), Number(eventBId));
  const bId = Math.max(Number(eventAId), Number(eventBId));
  const winnerIsA = winnerId === String(aId);

  const { data: inserted, error: insertError } = await (await supabase)
    .from('event_comparisons')
    .insert({
      user_id: user.id,
      event_a_id: aId,
      event_b_id: bId,
      winner_is_a: winnerIsA,
      week_key: weekKey,
    })
    .select('id')
    .single();
    console.log('Inserted comparison:', inserted, 'Error:', insertError);
  if (insertError) {
    if (insertError.code === '23505') {
      return { success: false, error: 'You already compared these events' };
    }
    return { success: false, error: insertError.message };
  }

  revalidatePath('/');
  revalidatePath('/profile');
  return { success: true, comparisonId: inserted?.id };
}

export async function skipEventComparison(
  eventAId: string,
  eventBId: string
): Promise<{ success: boolean; error?: string }> {
  const user = await requireAuth();
  if (!user) {
    return { success: false, error: 'Not authenticated' };
  }

  const numericAId = Number(eventAId);
  const numericBId = Number(eventBId);
  if (!Number.isSafeInteger(numericAId) || !Number.isSafeInteger(numericBId) || numericAId === numericBId) {
    return { success: false, error: 'Invalid event matchup' };
  }

  const supabase = await createServerClient();
  const { error } = await supabase
    .from('event_comparison_skips')
    .upsert({
      user_id: user.id,
      event_a_id: Math.min(numericAId, numericBId),
      event_b_id: Math.max(numericAId, numericBId),
    }, {
      onConflict: 'user_id,event_a_id,event_b_id',
      ignoreDuplicates: true,
    });

  if (error) return { success: false, error: error.message };

  revalidatePath('/');
  revalidatePath('/profile');
  return { success: true };
}


export async function markEventNotAttended(
  eventId: string
): Promise<{ success: boolean; error?: string }> {
  const user = await requireAuth();
  if (!user) {
    return { success: false, error: 'Not authenticated' };
  }

  const supabase = await createServerClient();
  const numericId = Number(eventId);

  const { error } = await supabase
    .from('SavedEvents')
    .delete()
    .eq('user_id', user.id)
    .eq('event_id', numericId);
  if (error) return { success: false, error: error.message };

  const { error: compError } = await supabase
    .from('event_comparisons')
    .delete()
    .eq('user_id', user.id)
    .or(`event_a_id.eq.${numericId},event_b_id.eq.${numericId}`);
  if (compError) return { success: false, error: compError.message };

  const { error: skipError } = await supabase
    .from('event_comparison_skips')
    .delete()
    .eq('user_id', user.id)
    .or(`event_a_id.eq.${numericId},event_b_id.eq.${numericId}`);
  if (skipError) return { success: false, error: skipError.message };

  revalidatePath('/');
  revalidatePath('/profile');
  return { success: true };
}

export async function updateEventComparison(
  comparisonId: string,
  winnerId: string,
  eventAId: string,
  eventBId: string
): Promise<{ success: boolean; error?: string }> {

  const user = await requireAuth();

  const supabase = createServerClient( );

  if (!user) {
    return { success: false, error: 'Not authenticated' };
  }

  const winnerIsA = winnerId === eventAId;

  const { error } = await (await supabase)
    .from('event_comparisons')
    .update({ winner_is_a: winnerIsA })
    .eq('id', comparisonId)
    .eq('user_id', user.id);

  if (error) {
    return { success: false, error: error.message };
  }

  revalidatePath('/');
  revalidatePath('/profile');
  return { success: true };
}