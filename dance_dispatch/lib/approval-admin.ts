import 'server-only';

import { requireAuth } from '@/lib/auth-helpers';
import { createServiceClient } from '@/lib/supabase/service';

export async function isApprovalAdmin(userId: string): Promise<boolean> {
  const { data, error } = await createServiceClient()
    .from('admin_users')
    .select('user_id')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) throw error;
  return Boolean(data);
}

export async function requireApprovalAdmin() {
  const user = await requireAuth();
  if (!(await isApprovalAdmin(user.id))) throw new Error('Unauthorized - approval admin access required');
  return user;
}
