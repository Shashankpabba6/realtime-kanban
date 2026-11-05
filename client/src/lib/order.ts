import type { Card } from "./api";

// positions are compared byte-wise, same as the server's COLLATE "C"
export const byPosition = (a: { position: string }, b: { position: string }) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0);

export function cardsIn(cards: Card[], columnId: number) {
  return cards.filter((c) => c.column_id === columnId).sort(byPosition);
}
