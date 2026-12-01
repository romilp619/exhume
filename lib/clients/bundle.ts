/**
 * Client bundle: the three API clients a scan needs, built from one injected
 * transport, an optional GitHub token, and an optional deadline signal.
 *
 * Call `createClientBundle` once per scan. The GitHub client owns the per-scan
 * redirect alias map (Req 9.2), so every call builds a fresh one. The token is
 * handed only to the GitHub client; it is never stored on the bundle.
 */

import { createGithubClient, type GithubClient } from "@/lib/clients/github";
import type { Transport } from "@/lib/clients/http";
import { createNpmClient, type NpmClient } from "@/lib/clients/npm-registry";
import { fetchVulnerabilities } from "@/lib/clients/osv";
import type { Fetched, VulnerabilityRecord } from "@/lib/types";

export type OsvClient = {
  fetchVulnerabilities(name: string, version: string): Promise<Fetched<VulnerabilityRecord[]>>;
};

export type ClientBundle = {
  npm: NpmClient;
  osv: OsvClient;
  github: GithubClient;
};

export type ClientBundleOptions = {
  /** Replaces the network for all three clients. Defaults to the global `fetch`. */
  transport?: Transport;
  /** `GITHUB_TOKEN`, or undefined for unauthenticated GitHub requests. */
  token?: string | undefined;
  /** Scan deadline, passed to every client and combined with each request's own limit. */
  signal?: AbortSignal;
};

export function createClientBundle(options: ClientBundleOptions = {}): ClientBundle {
  const shared = {
    ...(options.transport !== undefined ? { transport: options.transport } : {}),
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  };

  return {
    npm: createNpmClient(shared),
    osv: {
      fetchVulnerabilities: (name, version) => fetchVulnerabilities(name, version, shared),
    },
    github: createGithubClient(options.token, shared),
  };
}
