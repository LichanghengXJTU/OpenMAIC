import { nanoid } from 'nanoid';
import type {
  PaperClaimVerification,
  ResearchArtifact,
  ResearchSourceSummary,
} from '../types/generation.ts';

type Language = 'zh-CN' | 'en-US';

export function buildClaimVerifyArtifact(params: {
  language: Language;
  claimVerifications: PaperClaimVerification[];
  usedWebSources: ResearchSourceSummary[];
  warnings?: string[];
}): ResearchArtifact {
  const now = Date.now();
  const verifiedCount = params.claimVerifications.filter((claim) => claim.status === 'verified').length;
  const reviewCount = params.claimVerifications.filter(
    (claim) => claim.status === 'needs_review',
  ).length;
  const missingCount = params.claimVerifications.filter((claim) => claim.status === 'not_found').length;
  const status =
    params.claimVerifications.length === 0
      ? 'empty'
      : reviewCount > 0 || missingCount > 0
        ? 'needs_review'
        : 'ready';

  const summary =
    params.language === 'zh-CN'
      ? `已核验 ${params.claimVerifications.length} 条断言：${verifiedCount} 条通过，${reviewCount} 条待复核，${missingCount} 条未定位直接证据。`
      : `Verified ${params.claimVerifications.length} claims: ${verifiedCount} verified, ${reviewCount} need review, ${missingCount} missing direct support.`;

  return {
    id: `research_claim_verify_${nanoid(8)}`,
    kind: 'claim_verify',
    title: params.language === 'zh-CN' ? '断言核验' : 'Claim Verification',
    summary,
    status,
    items: params.claimVerifications.map((claim) => ({
      itemType: 'claim' as const,
      ...claim,
    })),
    sources: params.usedWebSources,
    warnings: params.warnings || [],
    createdAt: now,
    updatedAt: now,
  };
}

export function buildAcademicSearchArtifact(params: {
  language: Language;
  sources: ResearchSourceSummary[];
  warnings?: string[];
  status?: ResearchArtifact['status'];
  summaryOverride?: string;
}): ResearchArtifact {
  const now = Date.now();
  const status =
    params.status || (params.sources.length > 0 ? 'ready' : params.warnings?.length ? 'unavailable' : 'empty');

  return {
    id: `research_academic_search_${nanoid(8)}`,
    kind: 'academic_search',
    title: params.language === 'zh-CN' ? '背景检索' : 'Background Search',
    summary:
      params.summaryOverride ||
      (params.language === 'zh-CN'
        ? `已整理 ${params.sources.length} 条背景来源。`
        : `Collected ${params.sources.length} background sources.`),
    status,
    items: params.sources.map((source, index) => ({
      itemType: 'source' as const,
      id: `source_${index + 1}`,
      ...source,
    })),
    sources: params.sources,
    warnings: params.warnings || [],
    createdAt: now,
    updatedAt: now,
  };
}
