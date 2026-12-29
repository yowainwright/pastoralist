import type {
  SecurityAlert,
  OSVAffected,
  OSVBatchApiResult,
  OSVBatchResult,
  OSVPackageQuery,
  OSVPartialVulnerability,
  OSVSeverityVulnerability,
  OSVVersionEvent,
  OSVVersionInterval,
  OSVVersionIntervalState,
  OSVVersionRange,
  OSVVulnerability,
  SecurityProviderScanOptions,
  OSVProviderOptions,
  Severity,
} from "../../../types";
import {
  compareVersions,
  createLimit,
  retry,
  type RetryError,
  type RetryOptions,
} from "../../../utils";
import { logger } from "../../../observability";
import { isOSVVulnerability, toOSVBatchApiResults } from "../utils";
import {
  OSV_API,
  OSV_CACHE_MAX_ENTRIES,
  OSV_CVSS_VECTOR_PREFIX,
  OSV_GIT_RANGE_TYPE,
  OSV_NPM_ECOSYSTEM,
  SEVERITY_MAP,
  OSV_DETAIL_CONCURRENCY,
  DEFAULT_FETCH_TIMEOUT,
  OSV_IRL_CATCH_ALERT,
  OSV_IRL_FIX_ALERT,
} from "../constants";
import {
  DiskCache,
  resolveCacheDir,
  CACHE_NAMESPACES,
  CACHE_TTLS,
  CACHE_NS_VERSIONS,
} from "../../../utils/cache";

type OSVPendingQuery = {
  query: OSVPackageQuery;
  vulnerabilities: Map<string, OSVPartialVulnerability>;
  seenTokens: Set<string>;
};

const limitOSVDetails = createLimit(OSV_DETAIL_CONCURRENCY);

export const clearOSVCache = (): void => {
  const dir = resolveCacheDir();
  const { OSV: ttl } = CACHE_TTLS;
  const { OSV: version } = CACHE_NS_VERSIONS;
  const cache = new DiskCache<OSVVulnerability>(CACHE_NAMESPACES.OSV, {
    dir,
    ttl,
    version,
  });
  cache.clear();
};

export class OSVProvider {
  readonly providerType = "osv" as const;
  protected debug: boolean;
  protected isIRLFix: boolean;
  protected isIRLCatch: boolean;
  protected strict: boolean;
  protected log: ReturnType<typeof logger>;
  protected retryOptions: RetryOptions;
  private readonly osvCache: DiskCache<OSVVulnerability>;
  private readonly pendingVulnerabilities: Map<string, Promise<OSVVulnerability>>;
  private readonly noCache: boolean;
  private readonly refreshCache: boolean;

  constructor(options: OSVProviderOptions = {}) {
    this.debug = options.debug || false;
    this.isIRLFix = options.isIRLFix || false;
    this.isIRLCatch = options.isIRLCatch || false;
    this.strict = options.strict || false;
    this.noCache = options.noCache ?? false;
    this.refreshCache = options.refreshCache ?? false;
    this.pendingVulnerabilities = new Map();
    const { debug: isLogging } = this;
    this.log = logger({ file: "security/osv.ts", isLogging });
    this.retryOptions = options.retryOptions || {
      retries: 3,
      factor: 2,
      minTimeout: 1000,
    };
    this.osvCache = this.createCache(options);
  }

  private createCache(options: OSVProviderOptions): DiskCache<OSVVulnerability> {
    const cacheTtl = options.cacheTtl;
    const hasCustomCacheTtl = cacheTtl !== undefined;
    const cacheTtlMs = hasCustomCacheTtl ? cacheTtl * 1000 : CACHE_TTLS.OSV;
    const isCacheDisabled = options.noCache ?? false;
    const cacheEnabled = !isCacheDisabled;
    const defaultDir = cacheEnabled ? resolveCacheDir(options) : "";
    const dir = options.cacheDir ?? defaultDir;
    const { OSV: version } = CACHE_NS_VERSIONS;
    const cache = new DiskCache<OSVVulnerability>(CACHE_NAMESPACES.OSV, {
      dir,
      ttl: cacheTtlMs,
      version,
      maxEntries: OSV_CACHE_MAX_ENTRIES,
      enabled: cacheEnabled,
    });
    return cache;
  }

  async isAvailable(): Promise<boolean> {
    try {
      const pkg = { name: "test", ecosystem: "npm" };
      const body = JSON.stringify({ package: pkg });
      const headers = { "Content-Type": "application/json" };
      const signal = AbortSignal.timeout(DEFAULT_FETCH_TIMEOUT);
      const response = await fetch(OSV_API.QUERY, {
        method: "POST",
        headers,
        body,
        signal,
      });
      const result = response.ok;
      return result;
    } catch {
      return false;
    }
  }

  private async fetchFromOSVBatchAPI(
    packages: Array<{ name: string; version: string }>,
    options: SecurityProviderScanOptions,
  ): Promise<OSVBatchResult[]> {
    const queries = this.createOSVQueries(packages);
    const batchResults = await this.fetchOSVBatchPages(queries);
    const enriched = this.enrichBatchResults(batchResults, options);
    return enriched;
  }

  private async fetchOSVBatchPages(queries: OSVPackageQuery[]): Promise<OSVBatchApiResult[]> {
    const entries = queries.map((query): OSVPendingQuery => {
      const vulnerabilities = new Map<string, OSVPartialVulnerability>();
      const seenTokens = new Set<string>();
      const entry = { query, vulnerabilities, seenTokens };
      return entry;
    });
    await this.fetchOSVBatchPage(entries);
    const results = entries.map(({ vulnerabilities }) => {
      const vulns = Array.from(vulnerabilities.values());
      const result = { vulns };
      return result;
    });
    return results;
  }

  private async fetchOSVBatchPage(pending: OSVPendingQuery[]): Promise<void> {
    if (pending.length === 0) return;

    const queries = pending.map(({ query }) => query);
    const response = await this.requestOSVBatch(queries);
    const data: unknown = await response.json();
    const results = toOSVBatchApiResults(data);
    const hasExpectedResultCount = results.length === pending.length;
    if (!hasExpectedResultCount) throw new Error("OSV returned an incomplete batch response");

    const next = results.flatMap((result, index) => {
      const query = this.appendOSVBatchPage(pending[index], result);
      const nextQueries = query ? [query] : [];
      return nextQueries;
    });
    await this.fetchOSVBatchPage(next);
  }

  private appendOSVBatchPage(
    entry: OSVPendingQuery,
    page: OSVBatchApiResult,
  ): OSVPendingQuery | undefined {
    const { vulnerabilities, seenTokens } = entry;
    const vulns = page.vulns ?? [];
    for (const vulnerability of vulns) vulnerabilities.set(vulnerability.id, vulnerability);

    const pageToken = page.next_page_token;
    if (!pageToken) return;

    const alreadySeen = seenTokens.has(pageToken);
    if (alreadySeen) throw new Error("OSV returned a repeated page token");
    seenTokens.add(pageToken);

    const query = Object.assign({}, entry.query, { page_token: pageToken });
    const next = { query, vulnerabilities, seenTokens };
    return next;
  }

  private createOSVQueries(packages: Array<{ name: string; version: string }>): OSVPackageQuery[] {
    const queries = packages.map(({ name, version }): OSVPackageQuery => {
      const pkg: OSVPackageQuery["package"] = { name, ecosystem: "npm" };
      const query = { package: pkg, version };
      return query;
    });
    return queries;
  }

  private async requestOSVBatch(queries: OSVPackageQuery[]): Promise<Response> {
    const headers = { "Content-Type": "application/json" };
    const body = JSON.stringify({ queries });
    const signal = AbortSignal.timeout(DEFAULT_FETCH_TIMEOUT);
    const response = await fetch(OSV_API.QUERY_BATCH, {
      method: "POST",
      headers,
      body,
      signal,
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    return response;
  }

  private async enrichBatchResults(
    batchResults: OSVBatchApiResult[],
    options: SecurityProviderScanOptions,
  ): Promise<OSVBatchResult[]> {
    const results = await Promise.allSettled(
      batchResults.map(async (result) => {
        const vulns = await this.fetchBatchVulnerabilities(result, options);
        const enriched = { vulns };
        return enriched;
      }),
    );
    const enriched = results.map((result) => {
      if (result.status === "rejected") throw result.reason;
      const { value } = result;
      return value;
    });
    return enriched;
  }

  private fetchBatchVulnerabilities(
    result: OSVBatchApiResult,
    options: SecurityProviderScanOptions,
  ): OSVVulnerability[] | undefined | Promise<OSVVulnerability[]> {
    const vulns = result?.vulns;

    const hasVulnerabilities = vulns && vulns.length > 0;
    if (!hasVulnerabilities) {
      return vulns;
    }

    const batchVulnerabilities = this.fetchFullVulnerabilityDetails(vulns, options);
    return batchVulnerabilities;
  }

  private fetchSingleVulnerability(
    vuln: OSVPartialVulnerability,
    options: SecurityProviderScanOptions,
  ): Promise<OSVVulnerability> {
    const cacheKey = `osv:${vuln.id}`;
    const shouldSkipCacheRead =
      this.noCache || options.noCache || this.refreshCache || options.refreshCache;
    const cached = shouldSkipCacheRead ? undefined : this.osvCache.get(cacheKey);
    if (cached) {
      const cachedResult = Promise.resolve(cached);
      return cachedResult;
    }
    const pending = this.pendingVulnerabilities.get(cacheKey);
    if (pending) return pending;

    const request = limitOSVDetails(() => this.requestVulnerability(vuln, cacheKey, options));
    this.trackPendingVulnerability(cacheKey, request);
    return request;
  }

  private trackPendingVulnerability(cacheKey: string, request: Promise<OSVVulnerability>): void {
    this.pendingVulnerabilities.set(cacheKey, request);
    const clearPending = (): void => {
      const isCurrentRequest = this.pendingVulnerabilities.get(cacheKey) === request;
      if (!isCurrentRequest) return;
      this.pendingVulnerabilities.delete(cacheKey);
    };
    void request.then(clearPending, clearPending);
  }

  private async requestVulnerability(
    vuln: OSVPartialVulnerability,
    cacheKey: string,
    options: SecurityProviderScanOptions,
  ): Promise<OSVVulnerability> {
    const signal = AbortSignal.timeout(DEFAULT_FETCH_TIMEOUT);
    const response = await fetch(OSV_API.VULN(vuln.id), { signal });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const result: unknown = await response.json();
    if (!isOSVVulnerability(result)) throw new Error(`Invalid OSV response for ${vuln.id}`);
    const shouldWriteCache = !this.noCache && !options.noCache;
    if (shouldWriteCache) this.osvCache.set(cacheKey, result);
    return result;
  }

  private fetchFullVulnerabilityDetails(
    partialVulns: OSVPartialVulnerability[],
    options: SecurityProviderScanOptions,
  ): Promise<OSVVulnerability[]> {
    const details = this.createVulnerabilityBatches(partialVulns).reduce<
      Promise<OSVVulnerability[]>
    >(async (accPromise, batch) => {
      const acc = await accPromise;
      const results = await this.fetchVulnerabilityBatch(batch, options);
      const result = acc.concat(results);
      return result;
    }, Promise.resolve([]));
    return details;
  }

  private createVulnerabilityBatches(
    partialVulns: OSVPartialVulnerability[],
  ): OSVPartialVulnerability[][] {
    const batchCount = Math.ceil(partialVulns.length / OSV_DETAIL_CONCURRENCY);
    const batches = Array.from({ length: batchCount }, (_, index) => {
      const start = index * OSV_DETAIL_CONCURRENCY;
      const result = partialVulns.slice(start, start + OSV_DETAIL_CONCURRENCY);
      return result;
    });
    return batches;
  }

  private async fetchVulnerabilityBatch(
    batch: OSVPartialVulnerability[],
    options: SecurityProviderScanOptions,
  ): Promise<OSVVulnerability[]> {
    const results = await Promise.allSettled(
      batch.map((vuln) => this.fetchSingleVulnerability(vuln, options)),
    );

    const vulnerabilities = results.map((result, index) => {
      const vulnerability = this.resolveVulnerabilityResult(result, batch[index], options);
      return vulnerability;
    });
    return vulnerabilities;
  }

  private resolveVulnerabilityResult(
    result: PromiseSettledResult<OSVVulnerability>,
    fallback: OSVPartialVulnerability,
    options: SecurityProviderScanOptions,
  ): OSVVulnerability {
    if (result.status === "fulfilled") {
      const vulnerabilityResult = result.value;
      return vulnerabilityResult;
    }

    const partialVulnerability = this.resolveRejectedVulnerability(
      result.reason,
      fallback,
      options,
    );
    return partialVulnerability;
  }

  private resolveRejectedVulnerability(
    reason: unknown,
    fallback: OSVPartialVulnerability,
    options: SecurityProviderScanOptions,
  ): OSVVulnerability {
    const errorMsg = `Failed to fetch ${fallback.id}: ${reason}`;
    const shouldFail = this.strict || options.requireCompleteScan;

    if (shouldFail) throw new Error(errorMsg);

    options.onIncomplete?.();
    this.log.warn(
      `${errorMsg}. Using partial vulnerability data.`,
      "fetchFullVulnerabilityDetails",
    );
    const rejectedVulnerability = fallback as OSVVulnerability;
    return rejectedVulnerability;
  }

  async fetchAlerts(
    packages: Array<{ name: string; version: string }>,
    options: SecurityProviderScanOptions = {},
  ): Promise<SecurityAlert[]> {
    this.log.debug(`OSV checking ${packages.length} packages`, "fetchAlerts");

    if (packages.length === 0) {
      const alerts: SecurityAlert[] = [];
      return alerts;
    }

    const batchResults = await this.fetchBatchResults(packages, options);
    const realAlerts = this.convertBatchResultsToAlerts(packages, batchResults);
    const alerts = realAlerts.concat(this.getIRLFixtureAlerts());
    return alerts;
  }

  private fetchBatchResults(
    packages: Array<{ name: string; version: string }>,
    options: SecurityProviderScanOptions,
  ): Promise<OSVBatchResult[]> {
    const retryOptions: RetryOptions = Object.assign({}, this.retryOptions, {
      onFailedAttempt: (error: RetryError) => {
        this.log.debug(`Batch API attempt ${error.attemptNumber} failed`, "fetchAlerts");
      },
    });
    const batchResults = retry(
      () => this.fetchFromOSVBatchAPI(packages, options),
      retryOptions,
    ).catch((error) => this.handleBatchFetchError(error, options));
    return batchResults;
  }

  private handleBatchFetchError(
    error: unknown,
    options: SecurityProviderScanOptions,
  ): OSVBatchResult[] {
    this.log.debug("Failed to fetch batch results after retries", "fetchAlerts", { error });
    const isError = error instanceof Error;
    const reason = isError ? error.message : "Unknown error";
    const shouldFail = this.strict || options.requireCompleteScan;

    if (shouldFail) {
      throw new Error(
        `OSV security check failed after ${this.retryOptions.retries} retries. ` +
          `Reason: ${reason}. Failing due to --strict mode.`,
      );
    }

    options.onIncomplete?.();
    this.log.warn(this.createBatchWarning(reason), "fetchAlerts");
    const result: OSVBatchResult[] = [];
    return result;
  }

  private createBatchWarning(reason: string): string {
    const warning =
      `OSV security check failed after ${this.retryOptions.retries} retries. ` +
      `Your dependencies were NOT checked for vulnerabilities. ` +
      `Reason: ${reason}. Run with --debug for details or --strict to fail on errors.`;
    return warning;
  }

  private convertBatchResultsToAlerts(
    packages: Array<{ name: string; version: string }>,
    batchResults: OSVBatchResult[],
  ): SecurityAlert[] {
    const alerts = packages.flatMap((pkg, index) => {
      const vulns = batchResults[index]?.vulns;
      if (!vulns?.length) {
        const result: SecurityAlert[] = [];
        return result;
      }
      const packageAlerts = this.convertOSVAlerts(pkg, vulns);
      return packageAlerts;
    });
    return alerts;
  }

  private getIRLFixtureAlerts(): SecurityAlert[] {
    const alerts = [
      this.isIRLFix ? OSV_IRL_FIX_ALERT : undefined,
      this.isIRLCatch ? OSV_IRL_CATCH_ALERT : undefined,
    ].filter((alert): alert is SecurityAlert => Boolean(alert));
    return alerts;
  }

  private convertOSVAlerts(
    pkg: { name: string; version: string },
    vulns: OSVVulnerability[],
  ): SecurityAlert[] {
    const alerts = vulns.map((vuln) => this.convertOSVAlert(pkg, vuln));
    return alerts;
  }

  private convertOSVAlert(
    pkg: { name: string; version: string },
    vuln: OSVVulnerability,
  ): SecurityAlert {
    const cves = this.extractCVEs(vuln);
    const base = this.buildOSVAlert(pkg, vuln);
    if (cves.length === 0) return base;
    const alert = Object.assign({}, base, { cves });
    return alert;
  }

  private buildOSVAlert(
    pkg: { name: string; version: string },
    vuln: OSVVulnerability,
  ): SecurityAlert {
    const { name: packageName, version: currentVersion } = pkg;
    const interval = this.findVersionInterval(vuln, pkg);
    const patchedVersion = interval?.fixed;
    const vulnerableVersions = this.formatVersionInterval(interval);
    const severity = this.extractSeverity(vuln);
    const title = vuln.summary || vuln.details || `Vulnerability in ${packageName}`;
    const { details: description } = vuln;
    const url = vuln.references?.[0]?.url || `https://osv.dev/vulnerability/${vuln.id}`;
    const fixAvailable = Boolean(patchedVersion);
    const versions = { packageName, currentVersion, vulnerableVersions, patchedVersion };
    const advisory = { severity, title, description, url, fixAvailable };
    const alert = Object.assign({}, versions, advisory);
    return alert;
  }

  private isMatchingAffected(affected: OSVAffected, packageName: string): boolean {
    const isSamePackage = affected.package?.name === packageName;
    const isNpmEcosystem = affected.package?.ecosystem === OSV_NPM_ECOSYSTEM;
    const isMatching = isSamePackage && isNpmEcosystem;
    return isMatching;
  }

  private getVersionIntervals(vuln: OSVVulnerability, packageName: string): OSVVersionInterval[] {
    const affectedEntries = vuln.affected ?? [];
    const matchingEntries = affectedEntries.filter((affected) =>
      this.isMatchingAffected(affected, packageName),
    );
    const ranges = matchingEntries
      .flatMap((affected) => affected.ranges ?? [])
      .filter((range) => range.type !== OSV_GIT_RANGE_TYPE);
    const versionIntervals = ranges.flatMap((range) => this.toVersionIntervals(range));
    return versionIntervals;
  }

  private closeVersionInterval(
    state: OSVVersionIntervalState,
    event: OSVVersionEvent,
  ): OSVVersionIntervalState {
    const introduced = state.currentIntroduced;
    if (introduced === undefined) return state;
    const { fixed, last_affected: lastAffected } = event;
    const interval = fixed ? { introduced, fixed } : { introduced, lastAffected };
    const intervals = state.intervals.concat(interval);
    const closed = { intervals };
    return closed;
  }

  private applyVersionEvent(
    state: OSVVersionIntervalState,
    event: OSVVersionEvent,
  ): OSVVersionIntervalState {
    const { introduced: currentIntroduced } = event;
    if (currentIntroduced !== undefined) {
      const versionEvent = Object.assign({}, state, { currentIntroduced });
      return versionEvent;
    }
    const hasUpperBound = Boolean(event.fixed) || Boolean(event.last_affected);
    if (!hasUpperBound) return state;
    const closed = this.closeVersionInterval(state, event);
    return closed;
  }

  private toVersionIntervals(range: OSVVersionRange): OSVVersionInterval[] {
    const intervals: OSVVersionInterval[] = [];
    const initial: OSVVersionIntervalState = { currentIntroduced: "0", intervals };
    const state = range.events.reduce<OSVVersionIntervalState>(
      (current, event) => this.applyVersionEvent(current, event),
      initial,
    );
    if (state.currentIntroduced === undefined) {
      const result = state.intervals;
      return result;
    }
    const { currentIntroduced: introduced } = state;
    const openInterval = { introduced };
    const complete = state.intervals.concat(openInterval);
    return complete;
  }

  private isBelowUpperBound(version: string, interval: OSVVersionInterval): boolean {
    const { fixed, lastAffected } = interval;
    if (fixed) {
      const isBeforeFixed = compareVersions(version, fixed) < 0;
      return isBeforeFixed;
    }
    if (!lastAffected) return true;
    const isAtOrBeforeLastAffected = compareVersions(version, lastAffected) <= 0;
    return isAtOrBeforeLastAffected;
  }

  private findVersionInterval(
    vuln: OSVVulnerability,
    pkg: { name: string; version: string },
  ): OSVVersionInterval | undefined {
    const { name, version } = pkg;
    const matched = this.getVersionIntervals(vuln, name).find((interval) => {
      const meetsLowerBound = compareVersions(version, interval.introduced) >= 0;
      const meetsUpperBound = this.isBelowUpperBound(version, interval);
      const result = meetsLowerBound && meetsUpperBound;
      return result;
    });
    return matched;
  }

  private formatVersionInterval(interval: OSVVersionInterval | undefined): string {
    if (!interval) return "";
    const { introduced, fixed, lastAffected } = interval;
    const lowerBound = `>= ${introduced}`;
    const fixedInterval = `${lowerBound} < ${fixed}`;
    const lastAffectedInterval = `${lowerBound} <= ${lastAffected}`;
    if (fixed) return fixedInterval;
    if (lastAffected) return lastAffectedInterval;
    return lowerBound;
  }

  private extractSeverity(vuln: OSVSeverityVulnerability): Severity {
    const labelSeverity = this.parseSeverityLabel(vuln.database_specific?.severity);
    if (labelSeverity) return labelSeverity;
    const scoreSeverity = this.parseSeverity(vuln.severity?.[0]?.score);
    const severity = scoreSeverity ?? "medium";
    return severity;
  }

  private parseSeverityLabel(value: string | undefined): Severity | undefined {
    const normalized = value?.trim().toLowerCase() ?? "";
    const isKnownLabel = Object.hasOwn(SEVERITY_MAP, normalized);
    if (!isKnownLabel) return undefined;
    const severity = SEVERITY_MAP[normalized];
    return severity;
  }

  private parseSeverity(value: string | undefined): Severity | undefined {
    const labelSeverity = this.parseSeverityLabel(value);
    if (labelSeverity) return labelSeverity;
    const isVector = value?.startsWith(OSV_CVSS_VECTOR_PREFIX) ?? true;
    if (isVector) return undefined;
    const score = parseFloat(value ?? "");
    if (isNaN(score)) return undefined;
    const severity = this.cvssScoreToSeverity(score);
    return severity;
  }

  private cvssScoreToSeverity(score: number): "low" | "medium" | "high" | "critical" {
    const isCritical = score >= 9.0;
    const isHigh = score >= 7.0;
    const isMedium = score >= 4.0;
    if (isCritical) return "critical";
    if (isHigh) return "high";
    if (isMedium) return "medium";
    return "low";
  }

  private extractCVEs(vuln: OSVVulnerability): string[] {
    const cVEs = vuln.aliases?.filter((a) => a.startsWith("CVE-")) || [];
    return cVEs;
  }
}
