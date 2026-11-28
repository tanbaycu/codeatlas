export {
  detectChanges,
  inspectOwnGitRepository,
  type DetectChangesOptions,
  type DetectChangesResult,
  type OwnGitRepoInfo,
} from './GitDiffDetector.js';
export {
  GITHUB_REPO_URL_REGEX,
  GitHubSourceError,
  GitHubSourceManager,
  type PrepareGitHubRepoOptions,
  type PreparedGitHubRepo,
  type ValidatedGitHubRepo,
} from './GitHubSourceManager.js';
export {
  computeContentSignature,
  IndexPipeline,
  IndexPipelineError,
  resolveGitHubRepoId,
  resolveLocalRepoIdentity,
  tagAndSortCycles,
  type IndexGitHubOptions,
  type IndexLocalOptions,
  type IndexPipelineDeps,
} from './IndexPipeline.js';
export {
  IncrementalUpdater,
  type IncrementalUpdaterDeps,
  type RunIncrementalUpdateOptions,
} from './IncrementalUpdater.js';
export {
  RetrievalService,
  RetrievalServiceError,
  type RetrievalServiceDeps,
} from './RetrievalService.js';
