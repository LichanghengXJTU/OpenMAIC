import type {
  AcademicSearchArtifactItem,
  ClaimVerificationArtifactItem,
  DerivationCheckArtifactItem,
  PaperContext,
  RepoEntryArtifactItem,
  RepoModuleArtifactItem,
  RepoOverviewArtifactItem,
  RepoReadArtifactItem,
  ResearchArtifact,
  ResearchArtifactItem,
  ResearchTaskKind,
} from '../types/generation.ts';

export function getResearchArtifact(
  artifacts: ResearchArtifact[] | undefined,
  kind: ResearchTaskKind,
): ResearchArtifact | undefined {
  return (artifacts || []).find((artifact) => artifact.kind === kind);
}

export function upsertResearchArtifact(
  artifacts: ResearchArtifact[] | undefined,
  artifact: ResearchArtifact,
): ResearchArtifact[] {
  const existing = artifacts || [];
  const next = existing.filter((item) => item.kind !== artifact.kind);
  next.push(artifact);
  return next.sort((a, b) => a.createdAt - b.createdAt);
}

export function getClaimVerificationItems(
  artifacts: ResearchArtifact[] | undefined,
): ClaimVerificationArtifactItem[] {
  return getArtifactItems<ClaimVerificationArtifactItem>(artifacts, 'claim_verify', 'claim');
}

export function getAcademicSearchItems(artifacts: ResearchArtifact[] | undefined) {
  return getArtifactItems<AcademicSearchArtifactItem>(artifacts, 'academic_search', 'source');
}

export function getDerivationCheckItems(artifacts: ResearchArtifact[] | undefined) {
  return getArtifactItems<DerivationCheckArtifactItem>(
    artifacts,
    'derivation_check',
    'formula_check',
  );
}

export function getRepoTargetItems(artifacts: ResearchArtifact[] | undefined) {
  return getArtifactItems<RepoReadArtifactItem>(artifacts, 'repo_read', 'repo_target');
}

export function getRepoOverviewItems(artifacts: ResearchArtifact[] | undefined) {
  return getArtifactItems<RepoOverviewArtifactItem>(artifacts, 'repo_read', 'repo_overview');
}

export function getRepoEntryItems(artifacts: ResearchArtifact[] | undefined) {
  return getArtifactItems<RepoEntryArtifactItem>(artifacts, 'repo_read', 'repo_entry');
}

export function getRepoModuleItems(artifacts: ResearchArtifact[] | undefined) {
  return getArtifactItems<RepoModuleArtifactItem>(artifacts, 'repo_read', 'repo_module');
}

export function syncPaperContextClaimVerifications(
  paperContext: PaperContext | undefined,
  artifacts: ResearchArtifact[] | undefined,
): PaperContext | undefined {
  if (!paperContext) return paperContext;

  const claimVerifications = getClaimVerificationItems(artifacts).map(
    ({ itemType: _itemType, ...claim }) => claim,
  );

  if (claimVerifications.length === 0) {
    return paperContext;
  }

  return {
    ...paperContext,
    claimVerifications,
  };
}

function getArtifactItems<T extends ResearchArtifactItem>(
  artifacts: ResearchArtifact[] | undefined,
  kind: ResearchTaskKind,
  itemType: ResearchArtifactItem['itemType'],
): T[] {
  const artifact = getResearchArtifact(artifacts, kind);
  if (!artifact) return [];
  return artifact.items.filter((item): item is T => item.itemType === itemType);
}
