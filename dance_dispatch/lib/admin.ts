import 'server-only';

import { requireAuth } from '@/lib/auth-helpers';
import { createServiceClient } from '@/lib/supabase/service';

/** Admins are the accounts listed in the admin_users table. */
export async function isAdmin(userId?: string | null): Promise<boolean> {
    if (!userId) return false;
    const { data, error } = await createServiceClient()
        .from('admin_users')
        .select('user_id')
        .eq('user_id', userId)
        .maybeSingle();
    if (error) throw new Error(`Failed to check admin access: ${error.message}`);
    return Boolean(data);
}

export async function requireAdmin() {
    const user = await requireAuth();
    if (!(await isAdmin(user.id))) {
        throw new Error('Unauthorized - admin access required');
    }
    return user;
}

// Invite-code generation is temporarily disabled and retained for later.
// import { createClient } from '@/lib/supabase/server';
// function generateInviteCode(): string {
//     return Array.from({ length: 6 }, () => Math.floor(Math.random() * 36).toString(36))
//         .join('')
//         .toUpperCase();
// }
// export async function getOrCreateInviteCode(userId: string, numberofuses: number = 1) {
//     const supabase = await createClient();
//     const { data: existing, error: fetchError } = await supabase
//         .from('admin_invite_codes')
//         .select('code, max_uses, uses_count, revoked')
//         .eq('owner_user_id', userId)
//         .maybeSingle();
//     if (fetchError) throw fetchError;
//     if (existing) return existing;
//     const { data: created, error: insertError } = await supabase
//         .from('admin_invite_codes')
//         .insert({ owner_user_id: userId, code: generateInviteCode(), max_uses: numberofuses })
//         .select('code, max_uses, uses_count, revoked')
//         .single();
//     if (insertError) throw insertError;
//     return created;
// }

