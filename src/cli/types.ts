import type {
  AppendixItem,
  AppendixTarget,
  Options,
  PastoralistJSON,
  PastoralistResult,
} from "../types";
import type { update } from "../core/update";
import type { createTerminalGraph } from "../dx";
import type { resolveJSON } from "../core/package";
import type { loadConfig, loadConfigWithSource } from "../config";
import type { getLedgerAddedDate } from "../utils";
import type { createSpinner } from "../dx";
import type { green } from "../dx/utils";
import type { logger as createLogger } from "../observability";
import type { quickConfirm } from "./prompts";
import type { initCommand } from "./init";
import type { buildMergedOptions, handleSecurityResults, runSecurityCheck } from "./security";
import type { SecurityPhaseResult, SecurityResultSummary } from "./security/types";

export type UpdateOutcome = Pick<
  PastoralistResult,
  | "appliedOverrides"
  | "nativeDeclarations"
  | "nativeCapability"
  | "hasUnusedOverrides"
  | "overrideCount"
  | "unusedOverrideCount"
  | "unusedOverrides"
  | "updated"
>;

export type UpdateOutputArgs = [
  graph: CliGraph,
  updateContext: UpdateContext,
  updateResultData: UpdateResultData,
  securityResult: SecurityResultSummary,
  packagesScanned: number,
  mergedOptions: Options,
  options: Options,
];

export type OverrideEntry = {
  pkg: string;
  version: string;
};

export type OverrideDisplayContext = {
  finalOverrides: Record<string, unknown>;
  finalAppendix: Record<string, AppendixItem>;
};

export type MetricsKey = keyof NonNullable<PastoralistResult["metrics"]>;
export type SpecialSummaryKey = "total" | "writeStatus" | "severityHeader";

export type SummaryRowConfig = {
  label: string;
  key: MetricsKey | SpecialSummaryKey;
};

export type TableColor = "green" | "yellow" | "red" | "cyan" | "gray";

export type CliGraph = ReturnType<typeof createTerminalGraph>;

export type UpdateResultData = Pick<
  PastoralistResult,
  "overrideCount" | "appliedOverrides" | "updated"
>;

export type UpdateContext = ReturnType<typeof update>;

export type LoadedCliConfig = {
  appendixTarget?: AppendixTarget;
  path: string;
  config: PastoralistJSON;
  manifestConfig: PastoralistJSON;
  mergedOptions: Options;
};

export type CliConfigDeps = {
  resolveJSON: typeof resolveJSON;
  buildMergedOptions: typeof buildMergedOptions;
  loadConfig?: typeof loadConfig;
  loadConfigWithSource?: typeof loadConfigWithSource;
};

export type RuntimeDeps = {
  createLogger: typeof createLogger;
  createTerminalGraph: typeof createTerminalGraph;
};

export type HandleTestMode = (
  isTestingCLI: boolean,
  log: ReturnType<typeof createLogger>,
  options: Options,
) => boolean;

export type HandleInitMode = (
  init: Options["init"],
  options: Options,
  rest: Omit<Options, "isTestingCLI" | "init">,
  deps?: Pick<RunDeps, "initCommand">,
) => Promise<boolean>;

export type EarlyActionDeps = {
  handleTestMode: HandleTestMode;
  handleInitMode: HandleInitMode;
};

export type UpdateWorkflowDeps = CliConfigDeps & {
  getLedgerAddedDate: typeof getLedgerAddedDate;
  update: typeof update;
  runSecurityCheck: typeof runSecurityCheck;
  handleSecurityResults: typeof handleSecurityResults;
  quickConfirm: typeof quickConfirm;
};

export type ActionWorkflowDeps = UpdateWorkflowDeps & {
  processExit: (code: number) => void | Promise<void>;
};

export type ActionDeps = ActionWorkflowDeps &
  EarlyActionDeps &
  RuntimeDeps & {
    createSpinner: typeof createSpinner;
    green: typeof green;
    quickConfirm: typeof quickConfirm;
  };

export type InitSecurityProvider = NonNullable<
  Parameters<typeof initCommand>[0]
>["securityProvider"];

export type ActionRuntime = {
  emptyResult: PastoralistResult;
  graph: CliGraph;
  init: Options["init"];
  isJsonOutput: boolean;
  isLogging: boolean;
  isQuietMode: boolean;
  isTestingCLI: boolean;
  log: ReturnType<typeof createLogger>;
  rest: Omit<Options, "isTestingCLI" | "init">;
};

export type UpdateWorkflow = LoadedCliConfig & {
  mergedOptions: Options;
  securityPhase: SecurityPhaseResult;
  updateContext: UpdateContext;
  updateResultData: UpdateResultData;
};

export type SecurityPhaseDeps = {
  runSecurityCheck: typeof runSecurityCheck;
  handleSecurityResults: typeof handleSecurityResults;
  quickConfirm: typeof quickConfirm;
};

export type CliAction = (options?: Options, deps?: ActionDeps) => Promise<PastoralistResult>;

export type RunDeps = {
  initCommand: typeof initCommand;
  action: CliAction;
  showOnboarding: (options?: Pick<Options, "root" | "path">) => Promise<void> | void;
  setupAgentSkill: (options: Options, args?: readonly string[]) => Promise<void> | void;
  styleguide?: () => Promise<void> | void;
};
