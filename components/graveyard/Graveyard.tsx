"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { DeathCertificate, ScanResult } from "@/lib/types";
import { DeathCertificateDrawer } from "./DeathCertificateDrawer";
import { Grave } from "./Grave";
import { PartialDataNotices } from "./PartialDataNotices";
import { SummaryBar } from "./SummaryBar";
import { UnscannedList } from "./UnscannedList";

export type GraveyardProps = {
  result: ScanResult;
};

/**
 * Renders a ScanResult: summary, partial-data notices, one Grave per
 * certificate (in the order received), the unscanned list, and the death
 * certificate drawer for the selected Grave. Selecting a Grave only changes
 * local state; there is no navigation (Req 17.1). Closing the drawer returns
 * focus to the Grave that opened it (Req 17.5).
 */
export function Graveyard({ result }: GraveyardProps) {
  const [selected, setSelected] = useState<DeathCertificate | null>(null);
  const buttonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const returnFocusTo = useRef<string | null>(null);

  const setButtonRef = useCallback(
    (name: string) => (element: HTMLButtonElement | null) => {
      if (element === null) buttonRefs.current.delete(name);
      else buttonRefs.current.set(name, element);
    },
    [],
  );

  const handleSelect = useCallback((certificate: DeathCertificate) => {
    returnFocusTo.current = certificate.name;
    setSelected(certificate);
  }, []);

  const handleClose = useCallback(() => {
    setSelected(null);
  }, []);

  // Focus is restored after the drawer has unmounted. While it is mounted its
  // focus trap pulls focus back inside, so focusing the Grave inside onClose
  // would be undone.
  useEffect(() => {
    if (selected !== null) return;
    const name = returnFocusTo.current;
    if (name === null) return;
    returnFocusTo.current = null;
    buttonRefs.current.get(name)?.focus();
  }, [selected]);

  // A new result invalidates any open certificate.
  useEffect(() => {
    setSelected(null);
    returnFocusTo.current = null;
  }, [result]);

  return (
    <div className="flex flex-col gap-6">
      <SummaryBar summary={result.summary} />
      <PartialDataNotices dataGaps={result.dataGaps} />

      {result.certificates.length > 0 ? (
        <section aria-label="Dependencies">
          <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {result.certificates.map((certificate) => (
              <li key={certificate.name} className="min-w-0">
                <Grave
                  certificate={certificate}
                  onSelect={handleSelect}
                  buttonRef={setButtonRef(certificate.name)}
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <UnscannedList
        unscanned={result.unscanned}
        rejected={result.rejected}
        certificateCount={result.certificates.length}
      />

      {selected !== null ? (
        <DeathCertificateDrawer
          certificate={selected}
          scanTime={result.scanTime}
          onClose={handleClose}
        />
      ) : null}
    </div>
  );
}
