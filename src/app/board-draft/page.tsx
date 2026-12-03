"use client";

// Board drafts (Ilies, 2 Dec 2026: "allow allocations to be drafted by Alex, but cannot be sent until confirmed by
// myself ... no editing of people"). The coordinator plans a day's board here - the live board with his draft laid over
// it - and the owner reviews it here (each change before -> after) and confirms, sends back or discards. Nobody else.
import BoardDraftPage from "@/components/boardDraft/BoardDraftPage";

export default function Page() {
  return <BoardDraftPage />;
}
