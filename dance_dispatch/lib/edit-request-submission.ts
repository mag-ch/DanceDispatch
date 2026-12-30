import 'server-only';

import { createServiceClient } from '@/lib/supabase/service';

export class EditSubmissionError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
  }
}

export function validEditId(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));
}

export function editErrorResponse(error: unknown): Response {
  console.error('Failed to submit edit request:', error);
  const message = error instanceof Error ? error.message : 'Failed to submit edit request';
  const status = error instanceof EditSubmissionError ? error.status : message.toLowerCase().includes('unauthorized') ? 401 : 500;
  return Response.json({ error: message }, { status });
}

export async function submitEditRequest(
  kind: 'event' | 'host' | 'venue',
  id: string,
  userId: string,
  changes: Record<string, unknown>,
  expectedRelated?: Record<string, unknown>,
  newVenue?: string
): Promise<{ changed: boolean; id?: string }> {
  if (!validEditId(id)) throw new EditSubmissionError('Invalid record ID');
  if (Object.keys(changes).length === 0 && !newVenue) return { changed: false };
  const { data, error } = await createServiceClient().rpc('submit_edit_request', {
    p_kind: kind,
    p_id: id,
    p_changes: changes,
    p_submitted_by: userId,
    p_expected_related: expectedRelated ?? null,
    p_new_venue: newVenue ?? null,
  });
  if (error) {
    if (error.code === 'P0001') throw new EditSubmissionError(error.message, 409);
    throw new Error(error.message);
  }
  if (typeof data?.changed !== 'boolean') throw new Error('Invalid edit submission response');
  return data;
}

export type HostMediaEdit = {
  id: number | null;
  type: string;
  link: string | null;
  embed_code: string | null;
};

export async function getHostMediaForEdit(hostId: string): Promise<HostMediaEdit[]> {
  if (!validEditId(hostId)) throw new EditSubmissionError('Invalid host ID');
  const { data, error } = await createServiceClient().from('host_media')
    .select('id,type,link,embed_code').eq('host_id', hostId).order('id');
  if (error) throw new Error(error.message);
  return data ?? [];
}

export type VenueAttributeEdit = {
  id: number | null;
  attribute: string;
  value: string;
  data_type: 'unique' | 'rating';
};

export async function getVenueAttributesForEdit(venueId: string): Promise<VenueAttributeEdit[]> {
  if (!validEditId(venueId)) throw new EditSubmissionError('Invalid venue ID');
  const { data, error } = await createServiceClient().from('venue_attributes')
    .select('id,attribute,value,data_type').eq('venue_id', venueId).order('id');
  if (error) throw new Error(error.message);
  return data ?? [];
}
