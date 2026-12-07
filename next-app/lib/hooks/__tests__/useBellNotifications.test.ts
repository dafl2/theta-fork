import { describe, it, expect } from "vitest";
import { placeNew, unreadFirst } from "../useBellNotifications";
import type { Notification } from "../useNotifications";

function row(id: number, isRead: boolean, groupedIds: number[] = [id]) {
  return { id, isRead, groupedIds } as unknown as Notification;
}
const ids = (rows: Notification[]) => rows.map((n) => n.id);

describe("unreadFirst", () => {
  it("puts unread rows first, each part newest first", () => {
    const all = [row(5, true), row(4, false), row(3, true), row(2, false)];
    const { top, rest } = unreadFirst(all, [], new Map());
    expect(ids(top)).toEqual([4, 2]);
    expect(ids(rest)).toEqual([5, 3]);
  });

  it("adds the unread rows the loaded pages do not reach, after the ones they do", () => {
    const all = [row(5, false), row(4, true)];
    const { top } = unreadFirst(all, [row(5, false), row(1, false)], new Map());
    expect(ids(top)).toEqual([5, 1]);
  });

  it("matches a collapsed row on its members, whatever id each list gives it", () => {
    // Under ?unreadOnly=true the group's newest unread member is its id.
    const all = [row(9, false, [9, 8, 7])];
    const { top } = unreadFirst(all, [row(8, false, [8, 7])], new Map());
    expect(ids(top)).toEqual([9]);
  });

  it("keeps a placed row where it was after it is read, and a read one after it is unread", () => {
    const places = new Map([
      [3, true],
      [2, false],
    ]) as unknown as Map<Notification["id"], boolean>;
    const { top, rest } = unreadFirst([row(3, true), row(2, false)], [], places);
    expect(ids(top)).toEqual([3]);
    expect(ids(rest)).toEqual([2]);
  });
});

describe("placeNew", () => {
  it("places only the rows not placed yet, by whether they are read", () => {
    const first = placeNew([row(2, false), row(1, true)], [], new Map());
    expect(first && [...first]).toEqual([
      [2, true],
      [1, false],
    ]);
    // Read since: still placed on top.
    expect(placeNew([row(2, true), row(1, true)], [], first!)).toBeNull();
    const more = placeNew([row(3, false), row(2, true)], [], first!);
    expect(more?.get(3 as unknown as Notification["id"])).toBe(true);
    expect(more?.get(2 as unknown as Notification["id"])).toBe(true);
  });
});
