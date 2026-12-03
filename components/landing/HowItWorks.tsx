import { NO_CVES_FIXED_TEXT, type ProveExampleView } from "@/lib/revived/prove-example";
import type { CrewAgent } from "@/lib/revived/types";

export type HowItWorksProps = {
  /** View model of the Prove example, or null when the registry is empty. */
  example: ProveExampleView | null;
  /** Crew order, passed in so this component renders data only. */
  crew: readonly CrewAgent[];
};

function pluralize(count: string, singular: string, plural: string): string {
  return count === "1" ? singular : plural;
}

function StepIcon({ children }: { children: React.ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-6 w-6 shrink-0 text-ember"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

function ProveExampleLine({ example }: { example: ProveExampleView }) {
  const cves = example.cveIds.length > 0 ? example.cveIds.join(", ") : NO_CVES_FIXED_TEXT;
  return (
    <p className="mt-3 rounded-md border border-spirit/40 bg-night px-3 py-2 text-sm text-mist" data-prove-example="">
      Example: <span className="font-mono text-moon">{example.packageName}</span> {example.originalVersion},{" "}
      {example.properties} {pluralize(example.properties, "property", "properties")}, {example.totalInputs}{" "}
      {pluralize(example.totalInputs, "input", "inputs")}, CVEs fixed:{" "}
      <span className="font-mono text-moon">{cves}</span>
    </p>
  );
}

export function HowItWorks({ example, crew }: HowItWorksProps) {
  const cardClass = "rounded-lg border border-mist-muted/30 bg-night-raised p-5";
  const titleClass = "flex items-center gap-2 text-lg font-semibold text-moon";
  const textClass = "mt-2 text-sm leading-relaxed text-mist";

  return (
    <section aria-labelledby="how-heading">
      <h2 id="how-heading" className="text-2xl font-semibold text-ember">
        How it works
      </h2>
      <ol className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <li className={cardClass}>
          <h3 className={titleClass}>
            <StepIcon>
              <circle cx="11" cy="11" r="6" />
              <path d="M20 20l-4.5-4.5" />
            </StepIcon>
            Scan
          </h3>
          <p className={textClass}>
            Exhume checks every dependency against the npm registry, OSV.dev and GitHub.
          </p>
        </li>
        <li className={cardClass}>
          <h3 className={titleClass}>
            <StepIcon>
              <path d="M12 21v-8" />
              <path d="M12 13c0-4 3-6 7-6 0 4-3 6-7 6z" />
              <path d="M12 15c0-3-2-5-6-5 0 3 2 5 6 5z" />
            </StepIcon>
            Revive
          </h3>
          <p className={textClass}>{`A crew of ${crew.length} Kiro agents ports the package:`}</p>
          <ul className="mt-2 flex flex-wrap gap-2" data-crew="">
            {crew.map((agent) => (
              <li key={agent} className="rounded-full border border-spirit/50 px-2.5 py-0.5 text-xs text-moon">
                {agent}
              </li>
            ))}
          </ul>
        </li>
        <li className={cardClass}>
          <h3 className={titleClass}>
            <StepIcon>
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </StepIcon>
            Prove
          </h3>
          <p className={textClass}>
            Differential property tests run the original and the revived package on the same generated inputs, and
            a passing run produces an equivalence certificate.
          </p>
          {example !== null ? <ProveExampleLine example={example} /> : null}
        </li>
      </ol>
    </section>
  );
}
