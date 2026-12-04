export type EventPreference = {
  eventAId: string;
  eventBId: string;
  winnerId: string;
};

export type EventRanking = {
  eventId: string;
  rank: number;
  wins: number;
  losses: number;
  score: number;
};

export function rankEvents(
  eventIds: string[],
  comparisons: EventPreference[],
  focusEventIds?: string[],
  skippedPairs: [string, string][] = []
): {
  rankings: EventRanking[];
  nextMatchup: [string, string] | null;
  hasConflicts: boolean;
} {
  const ids = [...new Set(eventIds)];
  const edges = new Map(ids.map((id) => [id, new Set<string>()]));
  const reverseEdges = new Map(ids.map((id) => [id, new Set<string>()]));
  const stats = new Map(ids.map((id) => [id, { wins: 0, losses: 0 }]));

  for (const comparison of comparisons) {
    const { eventAId, eventBId, winnerId } = comparison;
    if (eventAId === eventBId || !edges.has(eventAId) || !edges.has(eventBId)) continue;
    if (winnerId !== eventAId && winnerId !== eventBId) continue;

    const loserId = winnerId === eventAId ? eventBId : eventAId;
    edges.get(winnerId)!.add(loserId);
    reverseEdges.get(loserId)!.add(winnerId);
    stats.get(winnerId)!.wins++;
    stats.get(loserId)!.losses++;
  }

  const skippedEventIds = new Set<string>();
  for (const [eventAId, eventBId] of skippedPairs) {
    if (eventAId === eventBId || !edges.has(eventAId) || !edges.has(eventBId)) continue;
    edges.get(eventAId)!.add(eventBId);
    edges.get(eventBId)!.add(eventAId);
    reverseEdges.get(eventAId)!.add(eventBId);
    reverseEdges.get(eventBId)!.add(eventAId);
    skippedEventIds.add(eventAId);
    skippedEventIds.add(eventBId);
  }

  // Condense conflicting cycles into ties before ordering the preference graph.
  const visited = new Set<string>();
  const finishOrder: string[] = [];
  for (const id of ids) {
    if (visited.has(id)) continue;
    visited.add(id);
    const stack: { id: string; neighbors: Iterator<string> }[] = [
      { id, neighbors: edges.get(id)!.values() },
    ];
    while (stack.length) {
      const current = stack[stack.length - 1];
      const neighbor = current.neighbors.next();
      if (neighbor.done) {
        finishOrder.push(current.id);
        stack.pop();
      } else if (!visited.has(neighbor.value)) {
        visited.add(neighbor.value);
        stack.push({ id: neighbor.value, neighbors: edges.get(neighbor.value)!.values() });
      }
    }
  }

  const componentById = new Map<string, number>();
  const components: string[][] = [];
  for (const id of finishOrder.reverse()) {
    if (componentById.has(id)) continue;
    const component = components.length;
    const members: string[] = [];
    const stack = [id];
    componentById.set(id, component);
    while (stack.length) {
      const current = stack.pop()!;
      members.push(current);
      for (const neighbor of reverseEdges.get(current)!) {
        if (!componentById.has(neighbor)) {
          componentById.set(neighbor, component);
          stack.push(neighbor);
        }
      }
    }
    components.push(members);
  }

  const componentEdges = components.map(() => new Set<number>());
  const inDegree = components.map(() => 0);
  for (const [winner, losers] of edges) {
    const from = componentById.get(winner)!;
    for (const loser of losers) {
      const to = componentById.get(loser)!;
      if (from !== to && !componentEdges[from].has(to)) {
        componentEdges[from].add(to);
        inDegree[to]++;
      }
    }
  }

  const originalIndex = new Map(ids.map((id, index) => [id, index]));
  const score = (id: string) => stats.get(id)!.wins - stats.get(id)!.losses;
  const compareIds = (a: string, b: string) =>
    score(b) - score(a) || stats.get(b)!.wins - stats.get(a)!.wins ||
    originalIndex.get(a)! - originalIndex.get(b)!;
  components.forEach((members) => members.sort(compareIds));

  const ready = components.map((_, index) => index).filter((index) => inDegree[index] === 0);
  const ordered: number[] = [];
  while (ready.length) {
    ready.sort((a, b) => compareIds(components[a][0], components[b][0]));
    const component = ready.shift()!;
    ordered.push(component);
    for (const next of componentEdges[component]) {
      if (--inDegree[next] === 0) ready.push(next);
    }
  }

  const reaches = (from: number, to: number) => {
    const seen = new Set([from]);
    const stack = [from];
    while (stack.length) {
      for (const next of componentEdges[stack.pop()!]) {
        if (next === to) return true;
        if (!seen.has(next)) {
          seen.add(next);
          stack.push(next);
        }
      }
    }
    return false;
  };

  // Binary insertion asks only for comparisons needed to order the components.
  // Already-compared events are always ordered; of the focus events (e.g. this
  // week's) only about half must be compared, so a clear ranking ends matchups.
  const firstIndex = (component: number) =>
    Math.min(...components[component].map((id) => originalIndex.get(id)!));
  const compareCount = (id: string) =>
    stats.get(id)!.wins + stats.get(id)!.losses + (skippedEventIds.has(id) ? 1 : 0);
  const isCompared = (component: number) =>
    components[component].some((id) => stats.get(id)!.wins + stats.get(id)!.losses > 0 || skippedEventIds.has(id));
  const focusProvided = focusEventIds !== undefined;
  const focus = new Set((focusEventIds ?? ids).filter((id) => edges.has(id)));
  const comparedFocusCount = [...focus].filter((id) => compareCount(id) > 0).length;
  // Roughly half cut-off, adjust is stricter or looser is needed
  const neededFocus = focusProvided
    ? Math.min(focus.size, Math.max(2, Math.ceil(focus.size / 2)))
    : focus.size;
  const byIndex = (a: number, b: number) => firstIndex(a) - firstIndex(b);
  const all = components.map((_, index) => index);
  const insertionOrder = [
    ...all.filter(isCompared).sort(byIndex),
    ...all.filter((c) => !isCompared(c) && components[c].some((id) => focus.has(id)))
      .sort(byIndex)
      .slice(0, Math.max(0, neededFocus - comparedFocusCount)),
  ];
  for (const component of all.filter((c) => !isCompared(c)).sort(byIndex)) {
    if (insertionOrder.length >= 2) break;
    if (!insertionOrder.includes(component)) insertionOrder.push(component);
  }
  const sorted: number[] = [];
  let nextMatchup: [string, string] | null = null;
  for (const component of insertionOrder) {
    let low = 0;
    let high = sorted.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      const other = sorted[mid];
      if (reaches(component, other)) {
        high = mid;
      } else if (reaches(other, component)) {
        low = mid + 1;
      } else {
        nextMatchup = [components[component][0], components[other][0]];
        break;
      }
    }
    if (nextMatchup) break;
    sorted.splice(low, 0, component);
  }

  const rankings: EventRanking[] = [];
  for (const component of [...ordered.filter(isCompared), ...ordered.filter((c) => !isCompared(c))]) {
    const rank = rankings.length + 1;
    for (const eventId of components[component]) {
      const { wins, losses } = stats.get(eventId)!;
      rankings.push({ eventId, rank, wins, losses, score: wins - losses });
    }
  }

  return {
    rankings,
    nextMatchup,
    hasConflicts: components.some((component) => component.length > 1),
  };
}
