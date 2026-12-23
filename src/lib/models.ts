/** The Claude models there are to pick from, in the composer and for the
 *  Watch in Settings. Rust knows each by its id here (`ai::model_named`). */
export type ClaudeModel = 'haiku' | 'sonnet' | 'opus';

export const CLAUDE_MODELS: { id: ClaudeModel; name: string; hint: string }[] = [
  { id: 'haiku', name: 'Haiku', hint: 'Fastest, and costs the least' },
  { id: 'sonnet', name: 'Sonnet', hint: 'In between on speed and cost' },
  { id: 'opus', name: 'Opus', hint: 'The most careful, and costs the most' },
];

export const isClaudeModel = (v: unknown): v is ClaudeModel => CLAUDE_MODELS.some((m) => m.id === v);
export const modelName = (id: ClaudeModel) => CLAUDE_MODELS.find((m) => m.id === id)!.name;
