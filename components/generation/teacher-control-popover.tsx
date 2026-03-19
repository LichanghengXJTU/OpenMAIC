'use client';

import { Globe2, Image as ImageIcon, ShieldCheck, Video, Volume2 } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useI18n } from '@/lib/hooks/use-i18n';
import { useSettingsStore } from '@/lib/store/settings';
import { cn } from '@/lib/utils';
import { getEnabledToolCount, resolveToolPolicy } from '@/lib/generation/tool-policy';
import type { GenerationMode, ToolPolicyBudgetLevel } from '@/lib/types/generation';

const MODES: GenerationMode[] = ['lesson', 'paper', 'explore'];
const BUDGET_LEVELS: ToolPolicyBudgetLevel[] = ['low', 'medium', 'high'];

interface TeacherControlPopoverProps {
  webSearchAvailable: boolean;
}

export function TeacherControlPopover({ webSearchAvailable }: TeacherControlPopoverProps) {
  const { t, locale } = useI18n();
  const generationMode = useSettingsStore((state) => state.generationMode);
  const generationWebSearchEnabled = useSettingsStore((state) => state.generationWebSearchEnabled);
  const generationBudgetLevel = useSettingsStore((state) => state.generationBudgetLevel);
  const imageGenerationEnabled = useSettingsStore((state) => state.imageGenerationEnabled);
  const videoGenerationEnabled = useSettingsStore((state) => state.videoGenerationEnabled);
  const ttsEnabled = useSettingsStore((state) => state.ttsEnabled);
  const setGenerationMode = useSettingsStore((state) => state.setGenerationMode);
  const setGenerationBudgetLevel = useSettingsStore((state) => state.setGenerationBudgetLevel);

  const effectivePolicy = resolveToolPolicy(generationMode, {
    allowWebSearch: generationWebSearchEnabled && webSearchAvailable,
    allowImageGeneration: imageGenerationEnabled,
    allowVideoGeneration: videoGenerationEnabled,
    allowTTS: ttsEnabled,
    budgetLevel: generationBudgetLevel,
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
