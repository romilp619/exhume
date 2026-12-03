"use client";

import { useEffect, useRef, useState } from "react";

import { Graveyard } from "@/components/graveyard/Graveyard";
import { Footer } from "@/components/landing/Footer";
import { Hero } from "@/components/landing/Hero";
import { HowItWorks } from "@/components/landing/HowItWorks";
import { UseInEditor } from "@/components/landing/UseInEditor";
import { ScanForm, type ScanFormHandle } from "@/components/scan/ScanForm";
import { scrollToAndFocus } from "@/components/ui/scroll-focus";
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
 * ScanForm shows the error (Req 14.7). When a scan finishes, the page scrolls to
 * the "Your graveyard" heading and moves focus to it.
 */
export default function Page() {
  const [scan, setScan] = useState<ScanView | null>(null);
  const [scanPending, setScanPending] = useState(false);
  const scanFormRef = useRef<ScanFormHandle>(null);
  const graveyardHeadingRef = useRef<HTMLHeadingElement>(null);
  const scanId = scan?.id ?? null;

  // Runs once per finished scan: a failed scan leaves `scanId` unchanged.
  useEffect(() => {
    if (scanId === null || graveyardHeadingRef.current === null) return;
    scrollToAndFocus(graveyardHeadingRef.current);
  }, [scanId]);

  const handleResult = (result: ScanResult): void => {
    setScan((previous) => ({ result, id: (previous?.id ?? 0) + 1 }));
  };

  return (
    <>
      <Hero
        onScanProject={() => scanFormRef.current?.focusRepoInput()}
        onTryExample={() => scanFormRef.current?.runExample()}
        exampleDisabled={scanPending}
      />
      <main className="mx-auto flex max-w-5xl flex-col gap-10 px-4 py-10 sm:px-8">
        <HowItWorks example={PROVE_EXAMPLE} crew={CREW_ORDER} />

        <ScanForm ref={scanFormRef} onResult={handleResult} onPendingChange={setScanPending} />

        {scan !== null ? (
          <section aria-labelledby="graveyard-heading" className="flex flex-col gap-4">
            <h2
              id="graveyard-heading"
              ref={graveyardHeadingRef}
              tabIndex={-1}
              className="text-2xl font-bold text-ember focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember"
            >
              Your graveyard
            </h2>
            <Graveyard key={scan.id} result={scan.result} registry={REGISTRY} />
          </section>
        ) : null}
        <UseInEditor />
      </main>
      <Footer />
    </>
  );
}
