"use client";

import { useState } from "react";

import { Graveyard } from "@/components/graveyard/Graveyard";
import { ScanForm } from "@/components/scan/ScanForm";
import registryData from "@/lib/revived/registry.generated.json";
import { parseRegistry } from "@/lib/revived/registry";
import type { ScanResult } from "@/lib/types";

/**
 * The bundled Revived_Registry, parsed and validated once when the module
 * loads. It is static data: no fetch and no server storage (Req 12.13, 19.1,
 * 19.2). `parseRegistry` never throws and returns an empty registry when the
 * data is invalid, so every grave then shows its verdict (Req 13.11).
 */
const REGISTRY = parseRegistry(JSON.stringify(registryData));

/**
 * Landing page. The Scan_Result lives only in this component's state: nothing
 * is persisted and there is no navigation, so results render on this route
 * (Req 15.1). A later successful scan replaces the previous result; a failed
 * scan leaves it in place and ScanForm shows the error (Req 14.7).
 */
export default function Page() {
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);

  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col gap-8 px-4 py-10 sm:px-8">
      <header className="text-center">
        <h1 className="text-4xl font-bold tracking-tight text-orange-400">Exhume</h1>
        <p className="mt-2 text-zinc-300">
          Find the dead and dying packages haunting your dependencies.
        </p>
      </header>

      <ScanForm onResult={setScanResult} />

      {scanResult !== null ? (
        <section aria-labelledby="graveyard-heading" className="flex flex-col gap-4">
          <h2 id="graveyard-heading" className="text-2xl font-bold text-orange-300">
            Your graveyard
          </h2>
          <Graveyard result={scanResult} registry={REGISTRY} />
        </section>
      ) : null}
    </main>
  );
}
