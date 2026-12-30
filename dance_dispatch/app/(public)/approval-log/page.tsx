'use client';

import Link from 'next/link';
import { awardPoints } from '@/lib/points';
import { useEffect, useState } from 'react';

type PendingReviewItem = {
  eventId: string;
  title: string;
  start: string | null;
  googleCalId: string | null;
  createdBy: string | null;
  createdByUsername: string | null;
};

type PendingReviewResponse = {
  ok?: boolean;
  items?: PendingReviewItem[];
  error?: string;
};

type PendingEntity = {
  id: number | string;
  name: string;
  host_type?: string;
  genres?: string[];
  address?: string | null;
};

type EditRequestItem = {
  id: string;
  table_name: string;
  operation: 'insert' | 'update' | 'delete';
  record_id: number | null;
  changes: Record<string, unknown> | null;
  previous: Record<string, unknown> | null;
};

type EditRequest = {
  id: string;
  event_id: number | null;
  host_id: number | null;
  venue_id: number | null;
  edit_request_items: EditRequestItem[];
  submitted_at: string;
};

export default function ApprovalLogPage() {
  const [pendingReviewItems, setPendingReviewItems] = useState<PendingReviewItem[]>([]);
  const [pendingReviewError, setPendingReviewError] = useState<string | null>(null);
  const [pendingApproveId, setPendingApproveId] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [pendingHosts, setPendingHosts] = useState<PendingEntity[]>([]);
  const [pendingVenues, setPendingVenues] = useState<PendingEntity[]>([]);
  const [entityError, setEntityError] = useState<string | null>(null);
  const [reviewingEntity, setReviewingEntity] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'new' | 'edits'>('new');
  const [editRequests, setEditRequests] = useState<EditRequest[]>([]);
  const [editError, setEditError] = useState<string | null>(null);
  const [reviewingEdit, setReviewingEdit] = useState<string | null>(null);
  const [editConflict, setEditConflict] = useState<{ id: string; current: Record<string, unknown> } | null>(null);
  useEffect(() => {
    const loadAdminData = async () => {
      try {
        const [pendingResponse, entityResponse, editResponse] = await Promise.all([fetch('/api/approval-log/pending-events', {
          method: 'GET',
          cache: 'no-store',
        }), fetch('/api/approval-log/pending-entities', { cache: 'no-store' }),
        fetch('/api/approval-log/edit-requests', { cache: 'no-store' })]);

        const pendingPayload = (await pendingResponse.json()) as PendingReviewResponse;
        const entityPayload = await entityResponse.json() as { hosts?: PendingEntity[]; venues?: PendingEntity[]; error?: string };
        const editPayload = await editResponse.json() as { items?: EditRequest[]; error?: string };
        if (!editResponse.ok) setEditError(editPayload.error || 'Failed to load edit requests');
        else {
          setEditError(null);
          setEditRequests(editPayload.items ?? []);
        }
        if (!entityResponse.ok) {
          setEntityError(entityPayload.error || 'Failed to load pending hosts and venues');
        } else {
          setEntityError(null);
          setPendingHosts(entityPayload.hosts ?? []);
          setPendingVenues(entityPayload.venues ?? []);
        }
        if (!pendingResponse.ok) {
          setPendingReviewError(pendingPayload.error || 'Failed to load pending review items');
          return;
        }

        setPendingReviewError(null);
        setPendingReviewItems(pendingPayload.items || []);
      } catch {
        setPendingReviewError('Failed to load pending review items');
        setEntityError('Failed to load pending hosts and venues');
        setEditError('Failed to load edit requests');
      }
    };

    loadAdminData();
    const interval = window.setInterval(loadAdminData, 5000);
    return () => window.clearInterval(interval);
  }, []);

  const reviewEdit = async (id: string, approve: boolean, expectedCurrent?: Record<string, unknown>) => {
    if (reviewingEdit) return;
    setReviewingEdit(id);
    setEditError(null);
    try {
      const response = await fetch('/api/approval-log/edit-requests', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, approve, expectedCurrent }),
      });
      const payload = await response.json() as { error?: string; conflict?: boolean; current?: Record<string, unknown> };
      if (response.status === 409 && payload.conflict && payload.current) {
        setEditConflict({ id, current: payload.current });
        return;
      }
      if (!response.ok) throw new Error(payload.error || 'Failed to review edit');
      setEditRequests((items) => items.filter((item) => item.id !== id));
      setEditConflict(null);
    } catch (error) {
      setEditError(error instanceof Error ? error.message : 'Failed to review edit');
    } finally {
      setReviewingEdit(null);
    }
  };

  const reviewEntity = async (kind: 'host' | 'venue', id: string, approve: boolean) => {
    if (reviewingEntity) return;
    setReviewingEntity(`${kind}:${id}`);
    setEntityError(null);
    try {
      const response = await fetch('/api/approval-log/pending-entities', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, id, approve }),
      });
      const payload = await response.json() as { error?: string };
      if (!response.ok) throw new Error(payload.error || 'Failed to review item');
      const update = (items: PendingEntity[]) => items.filter((item) => String(item.id) !== id);
      if (kind === 'host') setPendingHosts(update);
      else setPendingVenues(update);
    } catch (error) {
      setEntityError(error instanceof Error ? error.message : 'Failed to review item');
    } finally {
      setReviewingEntity(null);
    }
  };

const approvePendingReviewEvent = async (eventId: string) => {
    if (!eventId || pendingApproveId || pendingDeleteId) return;

    setPendingApproveId(eventId);
    setPendingReviewError(null);

    try {
      if (eventId){

        const createdBy = pendingReviewItems.find((item) => item.eventId === eventId)?.createdBy;

        const response = await fetch('/api/approval-log/exclude-event', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ eventId, createdBy }),
        });

        const payload = (await response.json()) as { ok?: boolean; error?: string };
        if (!response.ok) {
          setPendingReviewError(payload.error || 'Failed to approve pending event');
          return;
        }
        console.log(`Approved pending event ${eventId} created by ${createdBy}`);
        if (createdBy) {
          const awardResult = await awardPoints(createdBy, "submit_event", eventId);
          if (awardResult) {
            setPendingReviewError(awardResult.message || 'Failed to award points for approved event');
          }
        }
      }
      
      setPendingReviewItems((current) => current.filter((item) => item.eventId !== eventId));
    } catch {
      setPendingReviewError('Failed to approve pending event');
    } finally {
      setPendingApproveId(null);
    }
  };

  const deletePendingReviewEvent = async (eventId: string) => {
    if (!eventId || pendingDeleteId || pendingApproveId) return;

    setPendingDeleteId(eventId);
    setPendingReviewError(null);

    try {
      const deleteResponse = await fetch('/api/approval-log/pending-events', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId }),
      });
      const deletePayload = (await deleteResponse.json()) as { error?: string };
      if (!deleteResponse.ok) {
        setPendingReviewError(deletePayload.error || 'Failed to delete event');
        return;
      }
      setPendingReviewItems((current) => current.filter((item) => item.eventId !== eventId));
    } catch {
      setPendingReviewError('Failed to delete pending event');
    } finally {
      setPendingDeleteId(null);
    }
  };

  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <h1 className="text-2xl font-semibold text-text">Approval Log</h1>
      <p className="mt-2 text-sm text-muted">
        Google Calendar is checked for new events every hour.
      </p>

      <div className="mt-6 flex gap-2" role="tablist" aria-label="Approval type">
        <button type="button" role="tab" aria-selected={activeTab === 'new'} onClick={() => setActiveTab('new')} className="rounded border border-default px-3 py-2 text-sm aria-selected:bg-accent-soft">New submissions</button>
        <button type="button" role="tab" aria-selected={activeTab === 'edits'} onClick={() => setActiveTab('edits')} className="rounded border border-default px-3 py-2 text-sm aria-selected:bg-accent-soft">Page edits</button>
      </div>
      {activeTab === 'edits' ? (
        <section className="mt-4" role="tabpanel">
          <h2 className="text-sm font-semibold text-text">Pending page edits</h2>
          {editError ? <p className="mt-2 text-xs text-red-500">{editError}</p> : null}
          {editRequests.length === 0 ? <p className="mt-2 text-sm text-muted">No pending edits.</p> : (
            <ul className="mt-2 space-y-3">
              {editRequests.map((item) => {
                const kind = item.event_id !== null ? 'Event' : item.host_id !== null ? 'Host' : 'Venue';
                const id = item.event_id ?? item.host_id ?? item.venue_id;
                const conflict = editConflict?.id === item.id ? editConflict.current : null;
                return (
                  <li key={item.id} className="rounded-md border border-default bg-surface p-3 text-sm">
                    <div className="font-semibold">{kind} #{id}</div>
                    <div className="mt-1 text-xs text-muted">Submitted {new Date(item.submitted_at).toLocaleString()}</div>
                    {item.edit_request_items.map((edit) => (
                      <div key={edit.id} className="mt-2 break-words">
                        <strong>{edit.table_name} &middot; {edit.operation}{edit.record_id !== null ? ` #${edit.record_id}` : ''}</strong>
                        <div>Previous: {JSON.stringify(edit.previous)}</div>
                        {conflict ? <div>Current: {JSON.stringify(conflict[edit.id])}</div> : null}
                        <div>Proposed: {JSON.stringify(edit.changes)}</div>
                      </div>
                    ))}
                    {conflict ? <p className="mt-2 text-red-500">The current values changed. Confirm to overwrite them.</p> : null}
                    <div className="mt-3 flex gap-2">
                      <button type="button" disabled={Boolean(reviewingEdit)} onClick={() => void reviewEdit(item.id, false)} className="rounded border border-default px-3 py-2 text-xs disabled:opacity-60">Reject</button>
                      <button type="button" disabled={Boolean(reviewingEdit)} onClick={() => void reviewEdit(item.id, true, conflict ?? undefined)} className="rounded border border-default px-3 py-2 text-xs disabled:opacity-60">{conflict ? 'Confirm overwrite' : 'Approve'}</button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ) : <section className="mt-6" role="tabpanel">
        <h2 className="text-sm font-semibold text-text">Pending Approvals</h2>
        <p className="mt-1 text-xs text-muted">
          Rejecting an item removes it from the pending approval list. Google Calendar imports rejected this way will not be imported again.
        </p>
        {pendingReviewError ? (
          <p className="mt-2 text-xs text-red-500">{pendingReviewError}</p>
        ) : null}
        {entityError ? <p className="mt-2 text-xs text-red-500">{entityError}</p> : null}
        {([
          { kind: 'host' as const, label: 'New hosts', items: pendingHosts },
          { kind: 'venue' as const, label: 'New venues', items: pendingVenues },
        ]).map(({ kind, label, items }) => (
          <div key={kind} className="mt-4 rounded-md border border-default bg-surface p-3">
            <h3 className="text-sm font-semibold text-text">{label}</h3>
            {items.length === 0 ? <p className="mt-2 text-xs text-muted">None pending.</p> : (
              <ul className="mt-2 space-y-2">
                {items.map((item) => (
                  <li key={item.id} className="flex items-center gap-3 rounded border border-default/50 p-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-text">{item.name}</div>
                      <div className="text-xs text-muted">
                        {kind === 'host' ? [item.host_type, ...(item.genres ?? [])].filter(Boolean).join(' • ') : item.address}
                      </div>
                    </div>
                    <button type="button" disabled={Boolean(reviewingEntity)} onClick={() => void reviewEntity(kind, String(item.id), false)} className="rounded-md border border-default px-3 py-2 text-xs disabled:opacity-60">Reject</button>
                    <button type="button" disabled={Boolean(reviewingEntity)} onClick={() => void reviewEntity(kind, String(item.id), true)} className="rounded-md border border-default px-3 py-2 text-xs disabled:opacity-60">Approve</button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
        <div className="mt-2 rounded-md border border-default bg-surface p-3">
          {pendingReviewItems.length === 0 ? (
            <p className="text-xs text-muted">No pending events for manual review.</p>
          ) : (
            <ul className="space-y-2">
              {pendingReviewItems.map((item) => (
                <li
                  key={item.eventId}
                  className="flex items-center gap-3 rounded border border-default/50 bg-surface/50 p-2"
                >
                  <Link
                    href={`/events/${item.eventId}`}
                    className="min-w-0 flex-1 cursor-pointer rounded p-1 hover:bg-black/5 focus:outline-none focus:ring-2 focus:ring-black/20"
                  >
                    <div className="text-sm font-medium text-text">{item.title}</div>
                    <div className="mt-1 text-xs text-muted">
                      Event #{item.eventId}
                      {item.start ? ` • ${new Date(item.start).toLocaleString()}` : ''}
                      {item.googleCalId ? ` • Google ID: ${item.googleCalId}` : item.createdBy ? ` • Created by: ${item.createdByUsername || 'Unknown user'}` : ''}
                    </div>
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      void deletePendingReviewEvent(item.eventId);
                    }}
                    disabled={pendingDeleteId === item.eventId}
                    className="shrink-0 rounded-md border border-default px-3 py-2 text-xs font-medium text-text hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {pendingDeleteId === item.eventId ? 'Deleting...' : 'Delete'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void approvePendingReviewEvent(item.eventId);
                    }}
                    disabled={pendingApproveId === item.eventId}
                    className="shrink-0 rounded-md border border-default px-3 py-2 text-xs font-medium text-text hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {pendingApproveId === item.eventId ? 'Approving...' : 'Approve'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>}
    </main>
  );
}
