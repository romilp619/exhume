"use client";

import { useState } from "react";

import { Graveyard } from "@/components/graveyard/Graveyard";
import { Footer } from "@/components/landing/Footer";
import { Hero } from "@/components/landing/Hero";
import { HowItWorks } from "@/components/landing/HowItWorks";
import { ScanForm } from "@/components/scan/ScanForm";
import {
  describeProveExample,
  selectProveExample,
  type ProveExampleView,
} from "@/lib/revived/prove-example";
import registryData from "@/lib/revived/registry.generated.json";
import { parseRegistry } from "@/lib/revived/registry";
import { CREW_ORDER, type RevivalEntry } from "@/lib/revived/types";
import type { ScanResult } from "@/lib/types";

/**
 * The bundled Revived_Registry, parsed and validated once when the module
 * loads. It is static data: no fetch and no server storage (Req 12.13, 19.1,
 * 19.2). `parseRegistry` never throws and returns an empty registry when the
 * data is invalid, so every grave then shows its verdict (Req 13.11).
 */
const REGISTRY = parseRegistry(JSON.stringify(registryData));

/** Describes the selected entry, or returns null when the registry has none. */
function describeProveExampleOrNull(entry: RevivalEntry | null): ProveExampleView | null {
  return entry === null ? null : describeProveExample(entry);
}

/** The Prove example shown in How it works, computed once from the registry. */
const PROVE_EXAMPLE = describeProveExampleOrNull(selectProveExample(REGISTRY));

/** A Scan_Result and the id of the scan that produced it. */
type ScanView = { result: ScanResult; id: number };

/**
 * Landing page. The Scan_Result lives only in this component's state: nothing
 * is persisted and there is no navigation, so results render on this route
 * (Req 15.1). A later successful scan replaces the previous result and gets a
 * new id, which remounts the Graveyard so the Rise_Animation plays again. A
 * failed scan never calls `onResult`, so the previous result stays in place and
 * ScanForm shows the error (Req 14.7).
 */
export default function Page() {
  const [scan, setScan] = useState<ScanView | null>(null);

  const handleResult = (result: ScanResult): void => {
    setScan((previous) => ({ result, id: (previous?.id ?? 0) + 1 }));
  };

  return (
    <>
      <Hero />
      <main className="mx-auto flex max-w-5xl flex-col gap-10 px-4 py-10 sm:px-8">
        <HowItWorks example={PROVE_EXAMPLE} crew={CREW_ORDER} />

        <ScanForm onResult={handleResult} />

        {scan !== null ? (
          <section aria-labelledby="graveyard-heading" className="flex flex-col gap-4">
            <h2 id="graveyard-heading" className="text-2xl font-bold text-ember">
              Your graveyard
            </h2>
            <Graveyard key={scan.id} result={scan.result} registry={REGISTRY} />
          </section>
        ) : null}
      </main>
      <Footer />
    </>
  );
}
