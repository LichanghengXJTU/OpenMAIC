'use client';

import { FileSearch, Globe2, Image as ImageIcon, ShieldCheck, Sigma, Video, Volume2 } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useI18n } from '@/lib/hooks/use-i18n';
import { useSettingsStore } from '@/lib/store/settings';
import { cn } from '@/lib/utils';
import { getEnabledToolCount, resolveToolPolicy } from '@/lib/generation/tool-policy';
import type {
  EvidenceDiscipline,
  GenerationMode,
  ToolPolicyBudgetLevel,
} from '@/lib/types/generation';

const MODES: GenerationMode[] = ['lesson', 'paper', 'explore'];
const BUDGET_LEVELS: ToolPolicyBudgetLevel[] = ['low', 'medium', 'high'];
const EVIDENCE_DISCIPLINES: EvidenceDiscipline[] = ['display', 'guard'];

interface TeacherControlPopoverProps {
  webSearchAvailable: boolean;
}

export function TeacherControlPopover({ webSearchAvailable }: TeacherControlPopoverProps) {
  const { t, locale } = useI18n();
  const generationMode = useSettingsStore((state) => state.generationMode);
  const generationWebSearchEnabled = useSettingsStore((state) => state.generationWebSearchEnabled);
  const generationBudgetLevel = useSettingsStore((state) => state.generationBudgetLevel);
  const generationAcademicSearchEnabled = useSettingsStore(
    (state) => state.generationAcademicSearchEnabled,
  );
  const generationDerivationCheckEnabled = useSettingsStore(
    (state) => state.generationDerivationCheckEnabled,
  );
  const generationRepoReadEnabled = useSettingsStore((state) => state.generationRepoReadEnabled);
  const generationEvidenceDiscipline = useSettingsStore(
    (state) => state.generationEvidenceDiscipline,
  );
  const imageGenerationEnabled = useSettingsStore((state) => state.imageGenerationEnabled);
  const videoGenerationEnabled = useSettingsStore((state) => state.videoGenerationEnabled);
  const ttsEnabled = useSettingsStore((state) => state.ttsEnabled);
  const setGenerationMode = useSettingsStore((state) => state.setGenerationMode);
  const setGenerationBudgetLevel = useSettingsStore((state) => state.setGenerationBudgetLevel);
  const setGenerationAcademicSearchEnabled = useSettingsStore(
    (state) => state.setGenerationAcademicSearchEnabled,
  );
  const setGenerationDerivationCheckEnabled = useSettingsStore(
    (state) => state.setGenerationDerivationCheckEnabled,
  );
  const setGenerationRepoReadEnabled = useSettingsStore((state) => state.setGenerationRepoReadEnabled);
  const setGenerationEvidenceDiscipline = useSettingsStore(
    (state) => state.setGenerationEvidenceDiscipline,
  );

  const effectivePolicy = resolveToolPolicy(generationMode, {
    allowWebSearch: generationWebSearchEnabled && webSearchAvailable,
    allowImageGeneration: imageGenerationEnabled,
    allowVideoGeneration: videoGenerationEnabled,
    allowTTS: ttsEnabled,
    budgetLevel: generationBudgetLevel,
    allowAcademicSearch: generationAcademicSearchEnabled,
    allowRepoRead: generationRepoReadEnabled,
    allowDerivationCheck: generationDerivationCheckEnabled,
    evidenceDiscipline: generationEvidenceDiscipline,
  });
  const enabledTools = getEnabledToolCount(effectivePolicy);

  const enabledSummary = locale === 'zh-CN' ? `${enabledTools} 项工具` : `${enabledTools} tools`;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-all cursor-pointer select-none whitespace-nowrap border',
            'border-violet-200/60 dark:border-violet-700/50 bg-violet-100 dark:bg-violet-900/30 text-violet-700 dark:text-violet-300',
          )}
        >
          <ShieldCheck className="size-3.5" />
          <span>{getModeLabel(generationMode, t)}</span>
          <span className="text-violet-600/70 dark:text-violet-300/70">·</span>
          <span>{enabledSummary}</span>
          <span className="text-violet-600/70 dark:text-violet-300/70">·</span>
          <span>{getBudgetLabel(generationBudgetLevel, t)}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-3 space-y-4">
        <div className="space-y-1">
          <p className="text-sm font-semibold">{t('toolbar.teacherControlTitle')}</p>
          <p className="text-xs leading-relaxed text-muted-foreground/80">
            {t('toolbar.teacherControlDesc')}
          </p>
        </div>

        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            {t('toolbar.teacherControlMode')}
          </p>
          <div className="grid grid-cols-3 gap-2">
            {MODES.map((mode) => (
              <button
                key={mode}
                onClick={() => setGenerationMode(mode)}
                className={cn(
                  'rounded-lg border px-2 py-2 text-xs font-medium transition-colors',
                  generationMode === mode
                    ? 'border-violet-300 dark:border-violet-700 bg-violet-50 dark:bg-violet-950/30 text-violet-700 dark:text-violet-300'
                    : 'border-border hover:bg-muted/50',
                )}
              >
                {getModeLabel(mode, t)}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            {t('toolbar.teacherControlBudget')}
          </p>
          <Select
            value={generationBudgetLevel}
            onValueChange={(value) => setGenerationBudgetLevel(value as ToolPolicyBudgetLevel)}
          >
            <SelectTrigger className="h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {BUDGET_LEVELS.map((budgetLevel) => (
                <SelectItem key={budgetLevel} value={budgetLevel}>
                  {getBudgetLabel(budgetLevel, t)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            {localize(locale, '研究能力', 'Research Capabilities')}
          </p>
          <CapabilityToggleRow
            icon={Globe2}
            label={localize(locale, '学术检索', 'Academic Search')}
            description={localize(
              locale,
              '把背景检索纳入统一 research artifact。',
              'Route background search into the unified research artifact flow.',
            )}
            checked={effectivePolicy.allowAcademicSearch}
            disabled={generationMode === 'lesson' || !generationWebSearchEnabled || !webSearchAvailable}
            onCheckedChange={setGenerationAcademicSearchEnabled}
          />
          <CapabilityToggleRow
            icon={Sigma}
            label={localize(locale, '推导检查', 'Derivation Check')}
            description={localize(
              locale,
              '基于公式、证据和源文本做只读核查。',
              'Run read-only derivation checks against formulas, evidence, and source text.',
            )}
            checked={effectivePolicy.allowDerivationCheck}
            disabled={generationMode === 'lesson'}
            onCheckedChange={setGenerationDerivationCheckEnabled}
          />
          <CapabilityToggleRow
            icon={FileSearch}
            label={localize(locale, '仓库读取', 'Repo Read')}
            description={localize(
              locale,
              '仅保留 workspace 协议与 gating，不执行命令。',
              'Keep workspace protocol and gating only; no command execution.',
            )}
            checked={effectivePolicy.allowRepoRead}
            disabled={generationMode !== 'explore'}
            onCheckedChange={setGenerationRepoReadEnabled}
          />
        </div>

        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            {localize(locale, '证据约束', 'Evidence Discipline')}
          </p>
          <Select
            value={effectivePolicy.evidenceDiscipline}
            onValueChange={(value) =>
              setGenerationEvidenceDiscipline(value as EvidenceDiscipline)
            }
            disabled={generationMode !== 'paper'}
          >
            <SelectTrigger className="h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {EVIDENCE_DISCIPLINES.map((discipline) => (
                <SelectItem key={discipline} value={discipline}>
                  {getEvidenceDisciplineLabel(discipline, locale)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-[10px] leading-relaxed text-muted-foreground/80">
            {generationMode === 'paper'
              ? localize(
                  locale,
                  'guard 会强制把未充分核验的断言降级成保守表述；display 只把核验结果作为教师参考。',
                  'Guard forces unresolved claims into conservative wording; display keeps the verification results as teacher-facing reference.',
                )
              : localize(
                  locale,
                  '当前仅在 paper / compare 课堂中生效；其它模式固定为 display。',
                  'This only affects paper / compare classrooms right now; other modes stay on display.',
                )}
          </p>
        </div>

        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            {t('toolbar.teacherControlSummary')}
          </p>
          <ToolStatusRow
            icon={Globe2}
            label={t('toolbar.toolWebSearch')}
            enabled={effectivePolicy.allowWebSearch}
            t={t}
          />
          <ToolStatusRow
            icon={ImageIcon}
            label={t('toolbar.toolImageGeneration')}
            enabled={effectivePolicy.allowImageGeneration}
            t={t}
          />
          <ToolStatusRow
            icon={Video}
            label={t('toolbar.toolVideoGeneration')}
            enabled={effectivePolicy.allowVideoGeneration}
            t={t}
          />
          <ToolStatusRow
            icon={Volume2}
            label={t('toolbar.toolTTS')}
            enabled={effectivePolicy.allowTTS}
            t={t}
          />
          <ToolStatusRow
            icon={Globe2}
            label={localize(locale, '学术检索', 'Academic Search')}
            enabled={effectivePolicy.allowAcademicSearch}
            t={t}
          />
          <ToolStatusRow
            icon={Sigma}
            label={localize(locale, '推导检查', 'Derivation Check')}
            enabled={effectivePolicy.allowDerivationCheck}
            t={t}
          />
          <ToolStatusRow
            icon={FileSearch}
            label={localize(locale, '仓库读取', 'Repo Read')}
            enabled={effectivePolicy.allowRepoRead}
            t={t}
          />
          <ToolStatusRow
            icon={ShieldCheck}
            label={localize(
              locale,
              `证据约束 · ${getEvidenceDisciplineLabel(effectivePolicy.evidenceDiscipline, locale)}`,
              `Evidence Discipline · ${getEvidenceDisciplineLabel(effectivePolicy.evidenceDiscipline, locale)}`,
            )}
            enabled={true}
            t={t}
          />
          {!webSearchAvailable && generationWebSearchEnabled && (
            <p className="text-[11px] text-amber-600 dark:text-amber-400">
              {t('toolbar.teacherControlWebSearchUnavailable')}
            </p>
          )}
        </div>

        <div className="rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground/80">
          {t('toolbar.teacherControlOverridesHint')}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function CapabilityToggleRow({
  icon: Icon,
  label,
  description,
  checked,
  disabled,
  onCheckedChange,
}: {
  icon: typeof Globe2;
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div
      className={cn(
        'flex items-start gap-3 rounded-lg border px-3 py-2.5',
        disabled ? 'opacity-60' : 'border-border/60 bg-background/70',
      )}
    >
      <Icon className="mt-0.5 size-3.5 shrink-0 text-violet-600 dark:text-violet-400" />
      <div className="min-w-0 flex-1">
        <div className="text-xs font-medium">{label}</div>
        <div className="text-[10px] leading-relaxed text-muted-foreground/80">{description}</div>
      </div>
      <Switch checked={checked} disabled={disabled} onCheckedChange={onCheckedChange} />
    </div>
  );
}

function ToolStatusRow({
  icon: Icon,
  label,
  enabled,
  t,
}: {
  icon: typeof Globe2;
  label: string;
  enabled: boolean;
  t: (key: string) => string;
}) {
  return (
    <div className="flex items-center gap-2.5 rounded-lg border border-border/50 px-3 py-2">
      <Icon
        className={cn(
          'size-3.5 shrink-0',
          enabled ? 'text-violet-600 dark:text-violet-400' : 'text-muted-foreground/50',
        )}
      />
      <span className={cn('flex-1 text-xs font-medium', !enabled && 'text-muted-foreground')}>
        {label}
      </span>
      <span
        className={cn(
          'text-[11px] font-medium',
          enabled ? 'text-violet-700 dark:text-violet-300' : 'text-muted-foreground/70',
        )}
      >
        {enabled ? t('toolbar.enabled') : t('toolbar.disabled')}
      </span>
    </div>
  );
}

function getModeLabel(mode: GenerationMode, t: (key: string) => string): string {
  if (mode === 'paper') return t('toolbar.modePaper');
  if (mode === 'explore') return t('toolbar.modeExplore');
  return t('toolbar.modeLesson');
}

function getBudgetLabel(budgetLevel: ToolPolicyBudgetLevel, t: (key: string) => string): string {
  if (budgetLevel === 'high') return t('toolbar.budgetHigh');
  if (budgetLevel === 'medium') return t('toolbar.budgetMedium');
  return t('toolbar.budgetLow');
}

function getEvidenceDisciplineLabel(
  discipline: EvidenceDiscipline,
  locale: string,
): string {
  if (discipline === 'guard') {
    return localize(locale, 'Guard / 保守约束', 'Guard / Conservative');
  }
  return localize(locale, 'Display / 仅展示', 'Display / Reference Only');
}

function localize(locale: string, zh: string, en: string): string {
  return locale === 'zh-CN' ? zh : en;
}
