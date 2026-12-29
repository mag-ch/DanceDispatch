// import { checkEventSaved, userSaveEvent } from '@/lib/utils';
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAuth } from '@/lib/auth-helpers';
import { userSaveEvent } from '@/lib/utils_supabase_server';
import { createServiceClient } from '@/lib/supabase/service';
import { awardPoints } from '@/lib/points';
import { isPastStoredEvent } from '@/lib/event-attendance';


export async function GET(
    _request: Request,
    { params }: { params: Promise<{ eventId: string }> }
) {
    try {
        const { eventId } = await params;
        const numericEventId = Number(eventId);
        if (Number.isNaN(numericEventId)) {
            return NextResponse.json({ error: 'Invalid event id' }, { status: 400 });
        }

        const user = await requireAuth();
        const supabase = await createClient();
        const { data: event, error: eventError } = await supabase
            .from('Events')
            .select('start,end')
            .eq('id', numericEventId)
            .maybeSingle();
        if (eventError) throw eventError;
        if (!event) return NextResponse.json({ error: 'Event not found' }, { status: 404 });
        const isPastEvent = isPastStoredEvent(event.start, event.end);

        const { data, error } = await supabase
            .from('SavedEvents')
            .select('id')
            .eq('user_id', user.id)
            .eq('event_id', numericEventId)
            .maybeSingle();

        if (error) {
            console.error('Error checking saved event:', error);
            return NextResponse.json({ error: 'Failed to check saved event' }, { status: 500 });
        }

        return NextResponse.json({ isSaved: !!data, isPastEvent });
    } catch (error) {
        console.error('Error checking saved event:', error);
        return NextResponse.json({ error: 'Failed to check saved event' }, { status: 500 });
    }
}

export async function POST(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
    try {
        const { saveToggle, attendanceConfirmed } = await request.json();
        if (typeof saveToggle !== 'boolean') {
            return NextResponse.json({ error: 'saveToggle must be a boolean' }, { status: 400 });
        }

        const { eventId } = await params;
        const numericEventId = Number(eventId);
        if (Number.isNaN(numericEventId)) {
            return NextResponse.json({ error: 'Invalid event id' }, { status: 400 });
        }

        const user = await requireAuth();
        const supabase = await createClient();
        // query event id from Events table to ensure it exists
        const { data: eventData, error: eventError } = await supabase
            .from('Events')
            .select('id,start,end')
            .eq('id', numericEventId)
            .maybeSingle();
        if (eventError) {
            console.error('Error finding event:', eventError);
            return NextResponse.json({ error: 'Failed to load event' }, { status: 500 });
        }
        if (!eventData) {
            return NextResponse.json({ error: 'Event not found' }, { status: 404 });
        }

        const isPastEvent = isPastStoredEvent(eventData.start, eventData.end);
        if (saveToggle && isPastEvent && attendanceConfirmed !== true) {
            return NextResponse.json({ error: 'Please confirm that you attended', attendanceConfirmationRequired: true }, { status: 409 });
        }

        await userSaveEvent(String(eventData.id), user.id, saveToggle);

        if (saveToggle && !isPastEvent) {
            await awardPoints(user.id, 'rsvp', String(eventData.id), createServiceClient());
        }

        return NextResponse.json({ success: true, isPastEvent });
    } catch (error) {
        console.error('Error in POST /saved-events:', error);
        return NextResponse.json({ error: 'Failed to save event' }, { status: 500 });
    }
}

// export async function GET(
//     request: NextRequest,
//     { params }: { params: Promise<{ eventId: string }> }
// ) {
//     try {
//         const { eventId } = await params;
//         const user = await requireAuth();
//         const isSaved = await checkEventSaved({ id: eventId } as any, user.id);
//         return NextResponse.json({ isSaved });
//     } catch (error) {
//         console.error('Error checking saved event:', error);
//         return NextResponse.json({ error: 'Failed to check saved event' }, { status: 500 });
//     }
// }



// export async function POST(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
//     try {
//         const { saveToggle } = await request.json();
//         const { eventId } = await params;
//         const user = await requireAuth();
       
//         await userSaveEvent(eventId, user.id, saveToggle);


//         return new Response(JSON.stringify({ success: true }), {
//             status: 200,
//             headers: { 'Content-Type': 'application/json' },
//         });
//     } catch (error) {
//         console.error('Error in POST /saved-events:', error);
//         return new Response(JSON.stringify({ error: 'Failed to save event' }), {
//             status: 500,
//             headers: { 'Content-Type': 'application/json' },
//         });
//     }
// }