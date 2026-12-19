import { z } from 'zod';

// IDs are single CLI arguments, never URLs, secrets, or arbitrary terminal text.
export function cleanModelId(input: unknown): string | undefined {
  if (typeof input !== 'string') return;
  const value = input.trim();
  if (value.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9._:@+/-]*(?:\[1m\])?$/i.test(value) || value.includes('//') ||
      value.includes('..') || /(?:^|[^\d])(?:\d{1,3}\.){3}\d{1,3}(?:[^\d]|$)/.test(value) ||
      /^(?:sk[-_]|gh[pousr]_|ya29\.)/i.test(value)) return;
  return value;
}
const modelId = z.string().refine(v => cleanModelId(v) === v);
export const modelLaunchSchema = z.object({
  selected: modelId.optional(),
  requested: modelId.optional(),
  configured: modelId.optional(),
  source: z.enum(['explicit', 'arguments', 'profile', 'provider']),
  confirmed: z.object({
    id: modelId,
    observedAt: z.number().int().positive(),
    evidence: z.literal('provider-response'),
  }).optional(),
});
export type ModelLaunch = z.infer<typeof modelLaunchSchema>;

export const modelCatalogSchema = z.object({
  status: z.enum(['available', 'unavailable']),
  choices: z.array(z.object({ id: modelId, label: z.string().min(1).max(128) })).max(2048),
});
export type ModelCatalog = z.infer<typeof modelCatalogSchema>;

export const modelRoutesSchema = z.object({
  routes: z.array(z.object({
    sessionId: z.string(),
    agentId: z.string(),
    origin: z.enum(['desktop','mobile']).optional(),
    activity: z.enum(['working','waiting_input','idle']).optional(),
    projectKey: z.string().regex(/^[a-f0-9]{24}$/),
    projectLabel: z.string().min(1).max(64).refine(v => !/[\\/\u0000-\u001f\u007f]/.test(v)),
    model: modelLaunchSchema.optional(),
  })).max(80),
  omitted: z.number().int().nonnegative(),
});
export type ModelRoutes = z.infer<typeof modelRoutesSchema>;

function optionModel(args: readonly string[]): { index: number; end: number; value: string }[] {
  const out: { index: number; end: number; value: string }[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--') break;
    if (arg === '--model' || arg === '-m') {
      const next = args[i + 1] ?? '';
      const end = !next || next.startsWith('-') ? i + 1 : i + 2;
      out.push({ index: i, end, value: end === i + 2 ? next : '' });
      i = end - 1;
    } else if (arg.startsWith('--model=') || arg.startsWith('-m=')) {
      out.push({ index: i, end: i + 1, value: arg.slice(arg.indexOf('=') + 1) });
    }
  }
  return out;
}

export function withoutModelOptions(args: readonly string[]): string[] {
  const filtered = new Set(optionModel(args).flatMap(({ index, end }) =>
    Array.from({ length: end - index }, (_, offset) => index + offset)));
  return args.filter((_, index) => !filtered.has(index));
}

/** Match the launch request shown by the phone, and override conflicting
 * provider model arguments only when the user selected a different model. */
export function planModelArguments(
  agentId: string, args: readonly string[], selected?: string, profileDefault?: string,
): { args: string[]; model: ModelLaunch; invalid: boolean } {
  const options = optionModel(args);
  const explicit = selected?.trim();
  const fallback = profileDefault?.trim();
  const selectedId = cleanModelId(explicit);
  const configured = selectedId ?? cleanModelId(options.at(-1)?.value ?? fallback);
  const source = explicit ? 'explicit' : options.length ? 'arguments' : fallback ? 'profile' : 'provider';
  const invalid = Boolean(explicit && !selectedId || !explicit && ((options.length && !configured) || (!options.length && fallback && !configured)));
  if (invalid || !configured || source === 'arguments' && options.length === 1) {
    return { args: [...args], model: { requested: selectedId, configured, source }, invalid };
  }
  const next = withoutModelOptions(args);
  const terminator = next.indexOf('--');
  const beforeResume = agentId === 'codex' ? next.indexOf('resume') : -1;
  next.splice(beforeResume >= 0 && (terminator < 0 || beforeResume < terminator) ? beforeResume :
    terminator < 0 ? next.length : terminator, 0, agentId === 'codex' || agentId === 'opencode' ? '-m' : '--model', configured);
  return { args: next, model: { requested: selectedId, configured, source }, invalid: false };
}

export function modelComparison(agentId: string, model?: ModelLaunch): 'match' | 'mismatch' | 'unverified' {
  if (!model?.configured || !model.confirmed) return 'unverified';
  const comparable = (id: string) => id.toLowerCase().replace(agentId === 'claude' ? /\[1m\]$/ : /$^/, '');
  const intended = comparable(model.configured);
  const actual = comparable(model.confirmed.id);
  if (intended === actual) return 'match';
  // Claude family aliases resolve to a real version; do not call it an exact
  // match (or incorrect) when only the family was requested.
  if (agentId === 'claude' && (/^(?:sonnet|opus|haiku)$/.test(intended) && actual.startsWith('claude-' + intended + '-') ||
      /^claude-(?:sonnet|opus|haiku)-/.test(intended) && /^\d{8}$/.test(actual.slice(intended.length + 1)) &&
      actual.startsWith(intended + '-'))) return 'unverified';
  return 'mismatch';
}
