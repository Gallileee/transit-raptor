/**
 * Work in pieces of a few milliseconds: a generator that yields after each piece and returns the
 * answer. The server lets other requests in between (Slices in service.ts), as a day of journeys
 * from a hub takes seconds and a date's timetable a quarter of one; the command line just runs it.
 */
export type InPieces<T> = Generator<undefined, T>;

/** The answer of work in pieces, without a pause. */
export function finish<T>(work: InPieces<T>): T {
  for (;;) {
    const { done, value } = work.next();
    if (done) return value;
  }
}
