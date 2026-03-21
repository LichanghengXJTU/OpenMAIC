/**
 * Generation Types - Two-Stage Content Generation System
 *
 * Stage 1: User requirements + documents → Scene Outlines (per-page)
 * Stage 2: Scene Outlines → Full Scenes (slide/quiz/interactive/pbl with actions)
 */

import type { ActionType } from './action';
import type { MediaGenerationRequest } from '@/lib/media/types';

// ==================== PDF Image Types ====================

/**
 * Image extracted from PDF with metadata
 */
export interface PdfImage {
  id: string; // e.g., "img_1", "img_2"
  src: string; // base64 data URL (empty when stored in IndexedDB)
  pageNumber: number; // Page number in PDF
  description?: string; // Optional description for AI context
  storageId?: string; // Reference to IndexedDB (session_xxx_img_1)
  width?: number; // Image width (px or normalized)
  height?: number; // Image height (px or normalized)
}

/**
 * Image mapping for post-processing: image_id → base64 URL
 */
export type ImageMapping = Record<string, string>;

export interface PaperInputReference {
  id: string;
  title: string;
}

export interface PaperInputState extends PaperInputReference {
  pdfStorageKey?: string;
  pdfFileName?: string;
  pdfProviderId?: string;
  pdfProviderConfig?: { apiKey?: string; baseUrl?: string };
  parsedPdfText?: string;
  parsedPdfImages?: PdfImage[];
  imageStorageIds?: string[];
  paperContext?: SinglePaperContext;
}

export type GenerationMode = 'lesson' | 'paper' | 'explore';

export type ToolPolicyBudgetLevel = 'low' | 'medium' | 'high';
export type EvidenceDiscipline = 'display' | 'guard';

export type PaperSection =
  | 'overview'
  | 'problem'
  | 'method'
  | 'formula_or_reasoning'
  | 'experiment'
  | 'limitations'
  | 'quiz';

export type ClaimVerificationStatus = 'verified' | 'needs_review' | 'not_found';
export type SceneEvidenceStatus = 'supported' | 'guarded' | 'missing_support';

export type ClaimVerificationMode = 'local' | 'local+web';

export interface PaperEvidenceRef {
  id: string;
  kind: 'formula' | 'figure' | 'table' | 'search' | 'retrieval' | 'claim-gap';
  title: string;
  summary: string;
  page?: number;
  url?: string;
  sceneSection?: PaperSection;
  paperInputId?: string;
  paperTitle?: string;
}

export interface ClaimVerificationSource {
  kind: 'paper' | 'search';
  title: string;
  summary: string;
  page?: number;
  url?: string;
  evidenceRefId?: string;
  paperInputId?: string;
  paperTitle?: string;
}

export interface PaperClaimCandidate {
  id: string;
  claim: string;
  sceneSection: PaperSection;
}

export interface PaperClaimVerification {
  id: string;
  claim: string;
  sceneSection: PaperSection;
  status: ClaimVerificationStatus;
  rationale: string;
  evidenceRefIds: string[];
  sources: ClaimVerificationSource[];
  paperInputIds?: string[];
  targetEvidenceRefIds?: string[];
  selectedSourceIndices?: number[];
  selectionLabel?: string;
  mode: ClaimVerificationMode;
  updatedAt: number;
}

export interface SceneEvidenceSummary {
  status: SceneEvidenceStatus;
  verifiedClaimIds: string[];
  reviewClaimIds: string[];
  missingClaimIds: string[];
  note: string;
}

export interface ResearchSourceSummary {
  title: string;
  url: string;
  summary?: string;
}

export interface ResearchTaskSelection {
  paperInputId?: string | null;
  evidenceRefIds?: string[];
  selectionLabel?: string;
}

export type ResearchTaskKind =
  | 'claim_verify'
  | 'academic_search'
  | 'derivation_check'
  | 'repo_read';

export type ResearchArtifactStatus = 'ready' | 'needs_review' | 'gated' | 'unavailable' | 'empty';
export type ResearchExecutionProvider = 'local' | 'openai_responses';
export type ResearchExecutionMode = 'foreground' | 'background';
export type ResearchKnowledgeBaseProvider = 'openai_file_search';
export type ResearchKnowledgeBaseStatus = 'idle' | 'building' | 'ready' | 'failed';
export type ResearchJobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export type DerivationCheckStatus = 'supported' | 'needs_review' | 'evidence_gap';
export type ResearchBootstrapStatus =
  | 'idle'
  | 'running'
  | 'ready'
  | 'needs_review'
  | 'failed'
  | 'stale';
export type ResearchWorkflowTrigger =
  | 'auto_bootstrap'
  | 'manual_deepen'
  | 'manual_repo_scan';
export type OutlineFailureKind =
  | 'empty_response'
  | 'unparseable_response'
  | 'stream_error'
  | 'client_abort';

export type ResearchRepoFocus = 'entrypoints' | 'training' | 'inference' | 'configs';

export interface OutlineSseDiagnostics {
  finalEventType: 'none' | 'retry' | 'outline' | 'done' | 'error';
  retryCount: number;
  outlineCount: number;
  attemptCount: number;
  failureKind?: OutlineFailureKind;
  rawPreview: string;
  fallbackUsed: boolean;
  error?: string;
  model?: string;
}

export interface ResearchRepoTarget {
  kind: 'workspace';
  path: string;
  focus?: ResearchRepoFocus[];
  subpath?: string;
}

export interface ResearchKnowledgeBaseFile {
  fileId?: string;
  vectorStoreFileId?: string;
  filename?: string;
  paperInputId?: string;
  paperTitle?: string;
  attributes?: Record<string, string | number | boolean>;
}

export interface ResearchKnowledgeBase {
  provider: ResearchKnowledgeBaseProvider;
  status: ResearchKnowledgeBaseStatus;
  contextSignature?: string;
  vectorStoreId?: string;
  files: ResearchKnowledgeBaseFile[];
  lastError?: string;
  updatedAt: number;
}

export interface ResearchJob {
  id: string;
  intent: ResearchPlanIntent;
  provider: ResearchExecutionProvider;
  executionMode: ResearchExecutionMode;
  status: ResearchJobStatus;
  message: string;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
  pollUrl?: string;
  cancelUrl?: string;
  canCancel?: boolean;
  phase?: string;
  selectionLabel?: string;
  planSignature?: string;
  responseId?: string;
  resultSummary?: string;
  error?: string;
}

export interface ClaimVerificationArtifactItem extends PaperClaimVerification {
  itemType: 'claim';
}

export interface AcademicSearchArtifactItem extends ResearchSourceSummary {
  itemType: 'source';
  id: string;
}

export interface DerivationSymbol {
  name: string;
  meaning: string;
}

export interface DerivationStep {
  index: number;
  what: string;
  why: string;
}

export interface DerivationSuspiciousJump {
  label: string;
  detail: string;
}

export interface DerivationCheckArtifactItem {
  itemType: 'formula_check';
  id: string;
  title: string;
  formulaDescription: string;
  formulaLatex?: string;
  page?: number;
  sceneSection?: PaperSection;
  status: DerivationCheckStatus;
  rationale: string;
  evidenceRefIds: string[];
  symbols: DerivationSymbol[];
  steps: DerivationStep[];
  suspiciousJumps: DerivationSuspiciousJump[];
  relatedSources: ClaimVerificationSource[];
}

export interface RepoReadArtifactItem {
  itemType: 'repo_target';
  id: string;
  title: string;
  summary: string;
  path?: string;
  status: 'gated' | 'unavailable';
}

export interface RepoOverviewArtifactItem {
  itemType: 'repo_overview';
  id: string;
  title: string;
  summary: string;
  path: string;
  focus: ResearchRepoFocus[];
  tree: string[];
}

export interface RepoEntryArtifactItem {
  itemType: 'repo_entry';
  id: string;
  title: string;
  summary: string;
  path: string;
  reason: string;
}

export interface RepoModuleArtifactItem {
  itemType: 'repo_module';
  id: string;
  title: string;
  summary: string;
  path: string;
  reason: string;
  relatedEntryPaths?: string[];
}

export type ResearchArtifactItem =
  | ClaimVerificationArtifactItem
  | AcademicSearchArtifactItem
  | DerivationCheckArtifactItem
  | RepoReadArtifactItem
  | RepoOverviewArtifactItem
  | RepoEntryArtifactItem
  | RepoModuleArtifactItem;

export interface ResearchArtifact {
  id: string;
  kind: ResearchTaskKind;
  title: string;
  summary: string;
  status: ResearchArtifactStatus;
  items: ResearchArtifactItem[];
  sources: ResearchSourceSummary[];
  warnings: string[];
  createdAt: number;
  updatedAt: number;
}

export interface ResearchWorkspace {
  paperInputs?: PaperInputState[];
  paperContext?: PaperContext;
  researchSources?: ResearchSourceSummary[];
  researchArtifacts?: ResearchArtifact[];
  claimCandidates?: PaperClaimCandidate[];
  repoTarget?: ResearchRepoTarget;
  knowledgeBase?: ResearchKnowledgeBase;
  jobs?: ResearchJob[];
  selectedPaperId?: string | null;
  selectedEvidenceRefIds?: string[];
  contextSignature?: string;
  bootstrapStatus?: ResearchBootstrapStatus;
  bootstrapSignature?: string;
  lastBootstrapAt?: number;
  lastBootstrapError?: string;
  workflow?: ResearchWorkflowState;
}

export type ResearchWorkspacePatch = Partial<ResearchWorkspace>;

export type ResearchPlanIntent = 'paper_bootstrap' | 'deepen_selection' | 'repo_scan';

export type ResearchWorkflowStepStatus =
  | 'pending'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'skipped'
  | 'gated';

export interface ResearchWorkflowPlanStep {
  id: string;
  task: ResearchTaskKind;
  optional?: boolean;
  selectionLabel?: string;
}

export interface ResearchWorkflowPlan {
  intent: ResearchPlanIntent;
  trigger: ResearchWorkflowTrigger;
  mode?: GenerationMode;
  provider?: ResearchExecutionProvider;
  executionMode?: ResearchExecutionMode;
  signature: string;
  selectionLabel?: string;
  query?: string;
  steps: ResearchWorkflowPlanStep[];
  createdAt: number;
}

export interface ResearchWorkflowRun {
  planSignature: string;
  intent: ResearchPlanIntent;
  trigger: ResearchWorkflowTrigger;
  stepId: string;
  task: ResearchTaskKind;
  status: ResearchWorkflowStepStatus;
  selectionLabel?: string;
  artifactStatus?: ResearchArtifactStatus;
  summary?: string;
  error?: string;
  warnings?: string[];
  startedAt: number;
  completedAt: number;
}

export interface ResearchWorkflowState {
  currentPlan?: ResearchWorkflowPlan;
  recentRuns?: ResearchWorkflowRun[];
  lastCompletedSignature?: string;
  lastCompletedAt?: number;
}

export interface ResearchTaskMeta {
  task: ResearchTaskKind;
  updatedAt: number;
  selectionLabel?: string;
  claimCount?: number;
  usedWebSourcesCount?: number;
  researchContext?: string;
}

export interface PaperSourceSnapshot {
  textExcerpt: string;
  layout: Array<{
    page: number;
    type: 'title' | 'text' | 'image' | 'table' | 'formula';
    content: string;
  }>;
  tables: Array<{
    page: number;
    caption?: string;
    summary: string;
  }>;
  formulas: Array<{
    page: number;
    latex: string;
  }>;
}

export interface BasePaperContext {
  kind: 'single' | 'compare';
  paperSummary: string;
  contributions: string[];
  methodFlow: string[];
  keyFormulas: Array<{
    latex?: string;
    description: string;
    page?: number;
  }>;
  tablesAndFigures: Array<{
    kind: 'table' | 'figure';
    label?: string;
    summary: string;
    page?: number;
  }>;
  experimentSetup: string[];
  limitations: string[];
  discussionPrompts: string[];
  readingChecklist: string[];
  evidenceRefs: PaperEvidenceRef[];
  claimVerifications: PaperClaimVerification[];
}

export interface SinglePaperContext extends BasePaperContext {
  kind: 'single';
  sourceSnapshot?: PaperSourceSnapshot;
}

export interface ComparePaperMatrixRow {
  id: string;
  dimension:
    | 'problem'
    | 'assumption'
    | 'method'
    | 'evidence'
    | 'limitations'
    | 'fit';
  label: string;
  summary: string;
  entries: Array<{
    paperInputId: string;
    paperTitle: string;
    value: string;
  }>;
}

export interface ComparePaperEntry extends PaperInputReference {
  summary: string;
  contributions: string[];
  methodFlow: string[];
  keyFormulas: Array<{
    latex?: string;
    description: string;
    page?: number;
  }>;
  tablesAndFigures: Array<{
    kind: 'table' | 'figure';
    label?: string;
    summary: string;
    page?: number;
  }>;
  experimentSetup: string[];
  limitations: string[];
  evidenceRefs: PaperEvidenceRef[];
  sourceSnapshot?: PaperSourceSnapshot;
}

export interface ComparePaperContext extends BasePaperContext {
  kind: 'compare';
  papers: ComparePaperEntry[];
  sharedQuestion: string;
  comparisonMatrix: ComparePaperMatrixRow[];
}

export interface ToolPolicy {
  allowWebSearch: boolean;
  allowImageGeneration: boolean;
  allowVideoGeneration: boolean;
  allowTTS: boolean;
  budgetLevel: ToolPolicyBudgetLevel;
  allowAcademicSearch: boolean;
  allowRepoRead: boolean;
  allowDerivationCheck: boolean;
  allowSandbox: boolean;
  evidenceDiscipline: EvidenceDiscipline;
}

export type PaperContext = SinglePaperContext | ComparePaperContext;

// ==================== Stage 1 Input ====================

export interface AudienceProfile {
  gradeLevel: string; // "K-12", "University", "Professional"
  ageRange?: string; // "6-12", "18-25"
  prerequisites?: string[]; // Required prior knowledge
  learningStyles?: ('visual' | 'auditory' | 'kinesthetic' | 'reading')[];
}

export interface StylePreferences {
  tone: 'formal' | 'casual' | 'engaging' | 'academic';
  visualStyle: 'minimalist' | 'colorful' | 'professional' | 'playful';
  interactivityLevel: 'low' | 'medium' | 'high';
  includeExamples: boolean;
  includePractice: boolean;
  language: string; // 'zh-CN', 'en-US'
}

export interface UploadedDocument {
  id: string;
  name: string; // Original filename
  type: 'pdf' | 'docx' | 'pptx' | 'txt' | 'md' | 'image' | 'other';
  size: number; // Bytes
  uploadedAt: Date;
  contentSummary?: string; // Placeholder for parsing
  extractedTopics?: string[]; // Placeholder for parsing
  pageCount?: number;
  storageRef?: string;
}

/**
 * Simplified user requirements for course generation
 * All details (topic, duration, style, etc.) should be included in the requirement text
 */
export interface UserRequirements {
  requirement: string; // Single free-form text for all user input
  language: 'zh-CN' | 'en-US'; // Course language - critical for generation
  userNickname?: string; // Student nickname for personalization
  userBio?: string; // Student background for personalization
  mode?: GenerationMode;
  toolPolicy?: ToolPolicy;
  webSearch?: boolean; // Enable web search for richer context
  paperInputs?: PaperInputReference[];
}

/**
 * @deprecated Use UserRequirements instead
 * Legacy structured requirements - kept for backward compatibility
 */
export interface LegacyUserRequirements {
  topic: string;
  description?: string;
  learningObjectives: string[];
  audience: AudienceProfile;
  durationMinutes: number;
  style: StylePreferences;
  documents?: UploadedDocument[];
  additionalNotes?: string;
}

// ==================== Stage 1 Output: Scene Outlines (Simplified) ====================

/**
 * Simplified scene outline
 * Gives AI more freedom, only requiring intent description and key points
 */
export interface SceneOutline {
  id: string;
  type: 'slide' | 'quiz' | 'interactive' | 'pbl';
  title: string;
  description: string; // 1-2 sentences describing the purpose
  keyPoints: string[]; // 3-5 core key points
  sceneContextBrief?: string;
  teachingObjective?: string;
  estimatedDuration?: number; // seconds
  order: number;
  language?: 'zh-CN' | 'en-US'; // Generation language (inherited from requirements)
  // Suggested image IDs (from PDF-extracted images)
  suggestedImageIds?: string[]; // e.g., ["img_1", "img_3"]
  // AI-generated media requests (when PDF images are insufficient)
  mediaGenerations?: MediaGenerationRequest[]; // e.g., [{ type: 'image', prompt: '...', elementId: 'gen_img_1' }]
  paperSection?: PaperSection;
  evidenceRefs?: PaperEvidenceRef[];
  evidenceSummary?: SceneEvidenceSummary;
  // Quiz-specific config
  quizConfig?: {
    questionCount: number;
    difficulty: 'easy' | 'medium' | 'hard';
    questionTypes: ('single' | 'multiple' | 'text')[];
  };
  // Interactive-specific config
  interactiveConfig?: {
    conceptName: string;
    conceptOverview: string;
    designIdea: string;
    subject?: string;
  };
  // PBL-specific config
  pblConfig?: {
    projectTopic: string;
    projectDescription: string;
    targetSkills: string[];
    issueCount?: number;
    language: 'zh-CN' | 'en-US';
  };
}

// ==================== Stage 3 Output: Generated Content ====================

import type { PPTElement, SlideBackground } from './slides';
import type { QuizQuestion } from './stage';

/**
 * AI-generated slide content
 */
export interface GeneratedSlideContent {
  elements: PPTElement[];
  background?: SlideBackground;
  remark?: string;
}

/**
 * AI-generated quiz content
 */
export interface GeneratedQuizContent {
  questions: QuizQuestion[];
}

// ==================== PBL Generation Types ====================

import type { PBLProjectConfig } from '@/lib/pbl/types';

/**
 * AI-generated PBL content
 */
export interface GeneratedPBLContent {
  projectConfig: PBLProjectConfig;
}

// ==================== Interactive Generation Types ====================

/**
 * Scientific model output from scientific modeling stage
 */
export interface ScientificModel {
  core_formulas: string[];
  mechanism: string[];
  constraints: string[];
  forbidden_errors: string[];
}

/**
 * AI-generated interactive content
 */
export interface GeneratedInteractiveContent {
  html: string;
  scientificModel?: ScientificModel;
}

// ==================== Legacy Types (for compatibility) ====================

export interface SuggestedSlideElement {
  type: 'text' | 'image' | 'shape' | 'chart' | 'latex' | 'line';
  purpose: 'title' | 'subtitle' | 'content' | 'example' | 'diagram' | 'formula' | 'highlight';
  contentHint: string;
  position?: 'top' | 'center' | 'bottom' | 'left' | 'right';
  chartType?: 'bar' | 'line' | 'pie' | 'radar';
  textOutline?: string[];
}

export interface SuggestedQuizQuestion {
  type: 'single' | 'multiple' | 'short_answer';
  questionOutline: string;
  suggestedOptions?: string[];
  targetConceptId?: string;
  difficulty: 'easy' | 'medium' | 'hard';
}

export interface SuggestedAction {
  type: ActionType;
  description: string;
  timing?: 'start' | 'middle' | 'end' | 'after-content';
}

// ==================== Generation Session ====================

export interface GenerationProgress {
  currentStage: 1 | 2 | 3;
  overallProgress: number; // 0-100
  stageProgress: number; // 0-100
  statusMessage: string;
  scenesGenerated: number;
  totalScenes: number;
  errors?: string[];
}

export interface GenerationSession {
  id: string;
  requirements: UserRequirements;
  sceneOutlines?: SceneOutline[];
  progress: GenerationProgress;
  startedAt: Date;
  completedAt?: Date;
  generatedStageId?: string;
}
