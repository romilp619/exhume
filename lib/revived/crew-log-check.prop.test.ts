import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { checkCrewLog } from "@/lib/revived/crew-log";
import {
  arbCrewLogEntries,
  arbCrewLogEntriesInOrder,
  arbLooseCrewLogEntry,
  arbValidCrewLogEntry,
  arbValidCrewLogEntryFor,
} from "@/lib/revived/revived.arbitraries";
import { CREW_ORDER } from "@/lib/revived/types";
import type { CrewAgent, CrewLogCheck, CrewLogEntry, CrewLogProblem } from "@/lib/revived/types";

const NUM_RUNS = 100;

/** True when `problem` is one of the two Crew_Log_Problem shapes naming Crew agents. */
function isWellFormedProblem(problem: CrewLogProblem): boolean {
  const agents: readonly string[] = CREW_ORDER;
  if (problem.kind === "missing-agent") return agents.includes(problem.agent);
  return (
    problem.kind === "out-of-order" &&
    agents.includes(problem.earlier) &&
    agents.includes(problem.later)
  );
}

describe("checkCrewLog (Crew_Log_Check)", () => {
  // Feature: resurrection, Property 10: For all lists of Crew_Log_Entries, including the
  // empty list and lists with arbitrary agents, dates, and orders, checkCrewLog returns
  // either an ok result or a non-empty list of Crew_Log_Problems, and never throws.
  // **Validates: Requirements 23.10**
  it("Property 10: is total, returning ok or a non-empty list of problems", () => {
    fc.assert(
      fc.property(arbCrewLogEntries, (entries) => {
        let result: CrewLogCheck | undefined;
        expect(() => {
          result = checkCrewLog(entries);
        }).not.toThrow();

        if (result === undefined) throw new Error("checkCrewLog returned undefined");
        if (result.ok) {
          // An ok result carries no problem list.
          expect(Object.keys(result)).toEqual(["ok"]);
        } else {
          expect(result.problems.length).toBeGreaterThan(0);
          expect(result.problems.every(isWellFormedProblem)).toBe(true);
        }
      }),
      { numRuns: NUM_RUNS, examples: [[[]]] },
    );
  });

  // Feature: resurrection, Property 11: For all lists of Crew_Log_Entries in which at least
  // one Crew agent has no entry, checkCrewLog does not return ok and returns a missing-agent
  // problem for each absent agent.
  // **Validates: Requirements 23.11, 23.4**
  it("Property 11: every absent agent yields a missing-agent problem", () => {
    // Pick a proper subset of Crew_Order (possibly empty) as the agents that appear,
    // then build entries (valid or loose) whose agents come only from that subset,
    // in any order and with repeats.
    const arbPresentAgents: fc.Arbitrary<CrewAgent[]> = fc.subarray<CrewAgent>([...CREW_ORDER], {
      maxLength: CREW_ORDER.length - 1,
    });
    const arbEntriesMissingAnAgent: fc.Arbitrary<CrewLogEntry[]> = arbPresentAgents.chain(
      (present): fc.Arbitrary<CrewLogEntry[]> =>
        present.length === 0
          ? fc.constant<CrewLogEntry[]>([])
          : fc.array(
              fc
                .tuple(fc.oneof(arbValidCrewLogEntry, arbLooseCrewLogEntry), fc.constantFrom(...present))
                .map(([entry, agent]): CrewLogEntry => ({ ...entry, agent })),
              { maxLength: 12 },
            ),
    );

    fc.assert(
      fc.property(arbEntriesMissingAnAgent, (entries) => {
        const presentAgents = new Set(entries.map((e) => e.agent));
        const absentAgents = CREW_ORDER.filter((agent) => !presentAgents.has(agent));
        // Precondition of the property: at least one Crew agent has no entry.
        expect(absentAgents.length).toBeGreaterThan(0);

        const result = checkCrewLog(entries);
        expect(result.ok).toBe(false);
        if (result.ok) return;

        // Exactly one missing-agent problem per absent agent, in Crew_Order (Req 23.4).
        const missing = result.problems.flatMap((p) =>
          p.kind === "missing-agent" ? [p.agent] : [],
        );
        expect(missing).toEqual(absentAgents);
      }),
      { numRuns: NUM_RUNS, examples: [[[]]] },
    );
  });

  // Feature: resurrection, Property 12: For all lists of Crew_Log_Entries that contain all
  // four Crew agents with first-entry positions strictly increasing in Crew_Order,
  // checkCrewLog returns ok, including when the list contains additional entries after any
  // agent's first entry.
  // Requirement 23.12: FOR ALL lists of Crew_Log_Entries that contain all four Crew agents
  // with first-entry positions in Crew_Order, THE Crew_Log_Check SHALL return an ok result,
  // including when the list contains additional entries after the first entry of any agent.
  // **Validates: Requirements 23.12, 23.3**
  it("Property 12: all four agents in Crew_Order pass, with any later entries", () => {
    fc.assert(
      fc.property<[CrewLogEntry[]]>(arbCrewLogEntriesInOrder, (entries: CrewLogEntry[]) => {
        // Precondition of the property: every Crew agent has an entry, and the
        // first-entry positions increase strictly in Crew_Order (Req 23.2).
        const firstPositions: number[] = CREW_ORDER.map((agent: CrewAgent): number =>
          entries.findIndex((e: CrewLogEntry): boolean => e.agent === agent),
        );
        expect(firstPositions.every((p: number): boolean => p >= 0)).toBe(true);
        firstPositions.slice(1).forEach((p: number, i: number): void => {
          expect(p).toBeGreaterThan(firstPositions[i] ?? Number.POSITIVE_INFINITY);
        });

        const result: CrewLogCheck = checkCrewLog(entries);
        expect(result).toEqual({ ok: true });
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: resurrection, Property 13: For all lists of Crew_Log_Entries that contain all
  // four Crew agents with first-entry positions not in Crew_Order, checkCrewLog returns at
  // least one out-of-order problem and no missing-agent problem.
  // Requirement 23.13: FOR ALL lists of Crew_Log_Entries that contain all four Crew agents
  // with first-entry positions not in Crew_Order, THE Crew_Log_Check SHALL return at least
  // one `out-of-order` Crew_Log_Problem and no `missing-agent` Crew_Log_Problem.
  // **Validates: Requirements 23.13**
  it("Property 13: all four present but out of order yields only out-of-order problems", () => {
    // The order in which the four agents make their first entry: any permutation of
    // Crew_Order except Crew_Order itself.
    const arbFirstEntryOrder: fc.Arbitrary<CrewAgent[]> = fc
      .shuffledSubarray<CrewAgent>([...CREW_ORDER], {
        minLength: CREW_ORDER.length,
        maxLength: CREW_ORDER.length,
      })
      .filter((order: CrewAgent[]): boolean =>
        order.some((agent: CrewAgent, i: number): boolean => agent !== CREW_ORDER[i]),
      );

    // One first entry per agent in that order. After the k-th first entry, only the
    // agents whose first entry already appeared may add later entries (valid or loose),
    // so the first-entry order is exactly the chosen permutation.
    const arbEntriesOutOfOrder: fc.Arbitrary<CrewLogEntry[]> = arbFirstEntryOrder.chain(
      (order: CrewAgent[]): fc.Arbitrary<CrewLogEntry[]> =>
        fc
          .tuple(
            fc.tuple(...order.map((agent: CrewAgent) => arbValidCrewLogEntryFor(agent))),
            fc.tuple(
              ...order.map((_: CrewAgent, k: number) =>
                fc.array(
                  fc
                    .tuple(
                      fc.oneof(arbValidCrewLogEntry, arbLooseCrewLogEntry),
                      fc.constantFrom<CrewAgent>(...order.slice(0, k + 1)),
                    )
                    .map(([entry, agent]: [CrewLogEntry, CrewAgent]): CrewLogEntry => ({
                      ...entry,
                      agent,
                    })),
                  { maxLength: 3 },
                ),
              ),
            ),
          )
          .map(([firsts, extras]: [CrewLogEntry[], CrewLogEntry[][]]): CrewLogEntry[] =>
            firsts.flatMap((first: CrewLogEntry, k: number): CrewLogEntry[] => [
              first,
              ...(extras[k] ?? []),
            ]),
          ),
    );

    fc.assert(
      fc.property<[CrewLogEntry[]]>(arbEntriesOutOfOrder, (entries: CrewLogEntry[]) => {
        // Precondition of the property: every Crew agent has an entry, and the
        // first-entry positions are not strictly increasing in Crew_Order.
        const firstPositions: number[] = CREW_ORDER.map((agent: CrewAgent): number =>
          entries.findIndex((e: CrewLogEntry): boolean => e.agent === agent),
        );
        expect(firstPositions.every((p: number): boolean => p >= 0)).toBe(true);
        const inOrder: boolean = firstPositions
          .slice(1)
          .every((p: number, i: number): boolean => p > (firstPositions[i] ?? Number.POSITIVE_INFINITY));
        expect(inOrder).toBe(false);

        // Req 23.5: one out-of-order problem per pair of agents consecutive in Crew_Order
        // (all four are present) whose first-entry positions invert.
        const expectedProblems: CrewLogProblem[] = CREW_ORDER.slice(0, -1).flatMap(
          (earlier: CrewAgent, i: number): CrewLogProblem[] => {
            const later: CrewAgent | undefined = CREW_ORDER[i + 1];
            const earlierPos: number = firstPositions[i] ?? -1;
            const laterPos: number = firstPositions[i + 1] ?? -1;
            return later !== undefined && earlierPos > laterPos
              ? [{ kind: "out-of-order", earlier, later }]
              : [];
          },
        );

        const result: CrewLogCheck = checkCrewLog(entries);
        expect(result.ok).toBe(false);
        if (result.ok) return;

        expect(result.problems.some((p: CrewLogProblem): boolean => p.kind === "missing-agent")).toBe(
          false,
        );
        expect(
          result.problems.filter((p: CrewLogProblem): boolean => p.kind === "out-of-order").length,
        ).toBeGreaterThan(0);
        expect(result.problems).toEqual(expectedProblems);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: resurrection, Property 14: For all lists L and Crew_Log_Entries e whose agent
  // already has an entry in L, checkCrewLog(L followed by e) equals checkCrewLog(L).
  // Requirement 23.14: FOR ALL lists `L` and Crew_Log_Entries `e` whose agent already has an
  // entry in `L`, THE Crew_Log_Check applied to `L` followed by `e` SHALL return the same
  // result as the Crew_Log_Check applied to `L` (invariance under extra later entries).
  // **Validates: Requirements 23.14**
  it("Property 14: later entries from an already-present agent do not change the result", () => {
    // Base lists L with at least one entry: arbitrary agents and orders (mostly failing
    // checks) mixed with in-order lists of all four agents (ok checks).
    const arbBaseEntries: fc.Arbitrary<CrewLogEntry[]> = fc.oneof(
      arbCrewLogEntries.filter((entries: CrewLogEntry[]): boolean => entries.length > 0),
      arbCrewLogEntriesInOrder,
    );

    // For a base list, one appended entry e whose agent is present in L, plus a series of
    // insertions, each for a present agent at a position after that agent's first entry.
    type Insertion = { entry: CrewLogEntry; offset: number };
    const arbCase: fc.Arbitrary<[CrewLogEntry[], CrewLogEntry, Insertion[]]> = arbBaseEntries.chain(
      (base: CrewLogEntry[]): fc.Arbitrary<[CrewLogEntry[], CrewLogEntry, Insertion[]]> => {
        const present: CrewAgent[] = CREW_ORDER.filter((agent: CrewAgent): boolean =>
          base.some((e: CrewLogEntry): boolean => e.agent === agent),
        );
        const arbPresentEntry: fc.Arbitrary<CrewLogEntry> = fc
          .tuple(
            fc.oneof(arbValidCrewLogEntry, arbLooseCrewLogEntry),
            fc.constantFrom<CrewAgent>(...present),
          )
          .map(([entry, agent]: [CrewLogEntry, CrewAgent]): CrewLogEntry => ({ ...entry, agent }));
        const arbInsertion: fc.Arbitrary<Insertion> = fc.record({
          entry: arbPresentEntry,
          offset: fc.nat(),
        });
        return fc.tuple(
          fc.constant<CrewLogEntry[]>(base),
          arbPresentEntry,
          fc.array(arbInsertion, { maxLength: 6 }),
        );
      },
    );

    fc.assert(
      fc.property<[[CrewLogEntry[], CrewLogEntry, Insertion[]]]>(
        arbCase,
        ([base, appended, insertions]: [CrewLogEntry[], CrewLogEntry, Insertion[]]) => {
          const expected: CrewLogCheck = checkCrewLog(base);

          // Precondition of the property: e's agent already has an entry in L.
          expect(base.some((e: CrewLogEntry): boolean => e.agent === appended.agent)).toBe(true);

          // L followed by e.
          expect(checkCrewLog([...base, appended])).toEqual(expected);

          // Repeated insertions anywhere after the inserted agent's first entry.
          const extended: CrewLogEntry[] = [...base];
          for (const { entry, offset } of insertions) {
            const first: number = extended.findIndex(
              (e: CrewLogEntry): boolean => e.agent === entry.agent,
            );
            expect(first).toBeGreaterThanOrEqual(0);
            const position: number = first + 1 + (offset % (extended.length - first));
            extended.splice(position, 0, entry);
          }
          expect(checkCrewLog(extended)).toEqual(expected);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
