import { z } from 'zod';
import { transportModeSchema } from './wire';
import {
  agentProfileConfigSchema,
  extractedSkillDraftSchema,
  handoffBriefDraftSchema,
  hostSystemSnapshotSchema,
  pendingApprovalPromptSchema,
  pipelineRunStateSchema,
  pipelineTemplateSchema,
  ptyStreamChunkSchema,
  sessionStatusSchema,
  shellSnippetSchema,
  simulatorAiActionOverlaySchema,
  simulatorFramePacketSchema,
  usageQuerySchema,
} from './models';

export const rpcRequestSchema = z.object({
  kind: z.literal('rpc.req'),
  channelId: z.string().min(16).max(64),
  seq: z.number().int().positive(),
  id: z.string().min(1).max(64),
  method: z.string().min(1).max(64),
  params: z.record(z.string(), z.unknown()).default({}),
});
export type RpcRequestFrame = z.infer<typeof rpcRequestSchema>;

export const rpcResponseSchema = z.object({
  kind: z.literal('rpc.res'),
  id: z.string().min(1).max(64),
  ok: z.boolean(),
  result: z.unknown().optional(),
  error: z
    .object({
      code: z.string(),
      message: z.string(),
    })
    .optional(),
});
export type RpcResponseFrame = z.infer<typeof rpcResponseSchema>;

export const rpcEventSchema = z.discriminatedUnion('event', [
  z.object({
    kind: z.literal('rpc.evt'),
    event: z.literal('host.ready'),
    data: z.object({ channelId: z.string().min(16).max(64) }),
  }),
  z.object({
    kind: z.literal('rpc.evt'),
    event: z.literal('host.snapshot'),
    data: hostSystemSnapshotSchema,
  }),
  z.object({
    kind: z.literal('rpc.evt'),
    event: z.literal('session.statusChanged'),
    data: z.object({
      sessionId: z.string(),
      status: sessionStatusSchema,
      pendingApproval: pendingApprovalPromptSchema.optional(),
      lastLinePreview: z.string(),
      memoryRssMb: z.number().optional(),
      exitCode: z.number().int().optional(),
    }),
  }),
  z.object({
    kind: z.literal('rpc.evt'),
    event: z.literal('session.agentFailure'),
    data: z.object({
      channelId: z.string().min(16).max(64),
      eventId: z.string().min(10).max(64),
    }),
  }),
  z.object({
    kind: z.literal('rpc.evt'),
    event: z.literal('pty.data'),
    data: ptyStreamChunkSchema,
  }),
  z.object({
    kind: z.literal('rpc.evt'),
    event: z.literal('sim.frame'),
    data: simulatorFramePacketSchema,
  }),
  z.object({
    kind: z.literal('rpc.evt'),
    event: z.literal('sim.aiAction'),
    data: simulatorAiActionOverlaySchema,
  }),
  z.object({
    kind: z.literal('rpc.evt'),
    event: z.literal('pipeline.updated'),
    data: pipelineRunStateSchema,
  }),
  z.object({
    kind: z.literal('rpc.evt'),
    event: z.literal('transport.rebindRequired'),
    data: z.object({ mode: transportModeSchema.optional() }).default({}),
  }),
]);
export type RpcEventFrame = z.infer<typeof rpcEventSchema>;

export const peerPayloadSchema = z.union([rpcRequestSchema, rpcResponseSchema, rpcEventSchema]);
export type PeerPayloadFrame = z.infer<typeof peerPayloadSchema>;

export type DesktopObservationList = {
  status: 'ready' | 'disabled' | 'unavailable';
  panes: Array<{ id: string; title: string }>;
};
export type DesktopObservationFrame =
  | { status: 'frame'; revision: string; body: string }
  | { status: 'unchanged' | 'unavailable' };

const desktopObservationDigest = z.string().regex(/^[a-f0-9]{64}$/);

export const rpcParamsSchemas = {
  'observe.acquireControl': z.object({ id: desktopObservationDigest }).strict(),
  'observe.releaseControl': z.object({ id: desktopObservationDigest, token: z.string().uuid() }).strict(),
  'observe.input': z.object({
    id: desktopObservationDigest, token: z.string().uuid(), sequence: z.number().int().positive(),
    text: z.string().min(1).max(16000).regex(/^[^\x00-\x08\x0b-\x1f\x7f]+$/).optional(),
    key: z.enum(['enter','interrupt','up','down','escape','tab']).optional(),
  }).strict().refine(v => Boolean(v.text) !== Boolean(v.key)),
  'agent.commandCatalog': z.union([z.object({sessionId: z.string().min(1).max(160)}).strict(), z.object({agentId:z.enum(['claude','agy','codex'])}).strict()]),
  'observe.list': z.object({}).strict(),
  'observe.refresh': z.object({
    agentId: z.enum(['claude', 'codex', 'agy']),
    ids: z.array(desktopObservationDigest).min(1).max(26),
  }).strict(),
  'observe.frame': z.object({
    id: desktopObservationDigest,
    knownRevision: desktopObservationDigest.optional(),
  }).strict(),
  'host.getSnapshot': z.object({}),
  'host.modelRoutes': z.object({}).strict(),
  'agent.modelCatalog': z.object({
    agentId: z.enum(['agy', 'codex', 'claude', 'opencode', 'grok']),
    accountSlotId: z.string().min(1).max(128).optional(),
    refresh: z.boolean().optional(),
  }).strict(),
  'host.ping': z.object({ clientSentAt: z.number() }),
  'config.saveAgents': z.object({ agents: z.array(agentProfileConfigSchema) }),
  'config.saveSnippets': z.object({ snippets: z.array(shellSnippetSchema) }),
  'config.manageSnippets': z.object({
    previous: z.array(shellSnippetSchema), snippets: z.array(shellSnippetSchema),
  }),
  'config.savePipelines': z.object({
    pipelines: z.array(pipelineTemplateSchema), previous: z.array(pipelineTemplateSchema).optional(),
  }),
  'session.listByAgent': z.object({
    agentId: z.string(),
    includeHistory: z.boolean().default(true),
  }),
  'session.create': z.object({
    agentId: z.string(),
    cwd: z.string().min(1),
    title: z.string().optional(),
    customCommand: z.string().optional(),
    launchArgs: z.array(z.string()).optional(),
    model: z.string().max(128).optional(),
    accountSlotId: z.string().optional(),
    worktreeBranch: z.string().optional(),
    initialPrompt: z.string().optional(),
    cols: z.number().int().min(20).max(400).default(72),
    rows: z.number().int().min(8).max(200).default(30),
  }),
  'session.resume': z.object({
    agentId: z.string(),
    cwd: z.string().min(1),
    resumeId: z.string().min(1),
    title: z.string().optional(),
    resumeArgs: z.array(z.string()).optional(),
    accountSlotId: z.string().optional(),
    cols: z.number().int().min(20).max(400).default(72),
    rows: z.number().int().min(8).max(200).default(30),
  }),
  'session.adoptTmux': z.object({
    tmuxSessionName: z.string().min(1),
    agentId: z.string().default('shell'),
  }),
  'session.kill': z.object({
    sessionId: z.string().min(1),
    hibernateForResume: z.boolean().default(false),
  }),
  'session.rename': z.object({
    sessionId: z.string().min(1),
    title: z.string().min(1).max(80),
  }),
  'pty.attach': z.object({
    sessionId: z.string().min(1),
    lastKnownOffset: z.number().int().nonnegative().optional(),
    cols: z.number().int().min(20).max(400).optional(),
    rows: z.number().int().min(8).max(200).optional(),
  }),
  'pty.detach': z.object({
    sessionId: z.string().min(1),
  }),
  'pty.input': z.object({
    sessionId: z.string().min(1),
    text: z.string(),
    submit: z.boolean().default(true),
    bracketedPaste: z.boolean().default(true),
    echoAckId: z.string().optional(),
  }),
  'pty.key': z.object({
    sessionId: z.string().min(1),
    sequence: z.string().min(1).max(64),
  }),
  'pty.resize': z.object({
    sessionId: z.string().min(1),
    cols: z.number().int().min(20).max(400),
    rows: z.number().int().min(8).max(200),
  }),
  'pty.ack': z.object({
    sessionId: z.string().min(1),
    ackOffset: z.number().int().nonnegative(),
  }),
  'fs.listDirs': z.object({
    basePath: z.string().optional(),
  }),
  'git.diff': z.object({
    sessionId: z.string().min(1),
  }),
  'file.upload': z.object({
    sessionId: z.string().min(1),
    fileName: z.string().min(1).max(128),
    dataBase64: z.string().min(1).max(1_092_268).base64(),
  }),
  'handoff.prepare': z.object({
    sourceSessionId: z.string().min(1),
    nextGoal: z.string().optional(),
  }),
  'handoff.execute': z.object({
    draft: handoffBriefDraftSchema,
    targetAgentId: z.string().min(1),
    targetAccountSlotId: z.string().optional(),
    worktreeBranch: z.string().optional(),
    hibernateSource: z.boolean().default(false),
    cols: z.number().int().min(20).max(400).default(72),
    rows: z.number().int().min(8).max(200).default(30),
  }),
  'skill.extract': z.object({
    sessionId: z.string().min(1),
    hintName: z.string().optional(),
  }),
  'skill.install': z.object({
    draft: extractedSkillDraftSchema,
  }),
  'pipeline.start': z.object({
    pipelineId: z.string().min(1),
    cwd: z.string().min(1),
    initialGoal: z.string().min(1),
  }),
  'pipeline.advance': z.object({
    runId: z.string().min(1),
  }),
  'account.importCurrent': z.object({
    agentId: z.string().min(1),
    label: z.string().min(1).max(40),
  }),
  'account.addApiKeySlot': z.object({
    agentId: z.string().min(1),
    label: z.string().min(1).max(40),
    apiKey: z.string().min(4),
    baseUrl: z.string().optional(),
  }),
  'account.removeSlot': z.object({
    slotId: z.string().min(1),
  }),
  'account.hotSwapDefault': z.object({
    agentId: z.string().min(1),
    slotId: z.string().min(1),
  }),
  'account.switchSessionAccount': z.object({
    sessionId: z.string().min(1),
    targetSlotId: z.string().min(1),
  }),
  'account.setPoolPolicy': z.object({
    agentId: z.string().min(1),
    autoFallbackOnLimit: z.boolean(),
    orderedSlotIds: z.array(z.string()),
  }),
  'account.probe': z.object({
    slotId: z.string().min(1),
  }),
  'quota.refresh': z.object({
    agentId: z.string().optional(),
  }),
  'usage.query': usageQuerySchema,
  'usage.getAnalytics': z.object({
    period: z.enum(['today', '7d', '30d']).default('7d'),
    selectedDate: z.string().optional(),
  }),
  'sim.listDevices': z.object({}),
  'sim.bootDevice': z.object({
    deviceId: z.string().min(1),
    platform: z.enum(['ios', 'android']),
  }),
  'sim.subscribe': z.object({
    deviceId: z.string().min(1),
    platform: z.enum(['ios', 'android']),
    maxFps: z.number().min(1).max(20).default(8),
    maxWidth: z.number().int().min(180).max(720).default(360),
  }),
  'sim.unsubscribe': z.object({
    deviceId: z.string().optional(),
  }),
  'sim.interact': z.object({
    deviceId: z.string().min(1),
    platform: z.enum(['ios', 'android']),
    kind: z.enum(['tap', 'swipe', 'type', 'button']),
    normX: z.number().min(0).max(1).optional(),
    normY: z.number().min(0).max(1).optional(),
    endNormX: z.number().min(0).max(1).optional(),
    endNormY: z.number().min(0).max(1).optional(),
    text: z.string().optional(),
    button: z.enum(['home', 'back', 'rotate', 'lock']).optional(),
  }),
  'sim.captureToSession': z.object({
    deviceId: z.string().min(1),
    platform: z.enum(['ios', 'android']),
    sessionId: z.string().min(1),
    note: z.string().optional(),
    highlightNormRect: z
      .object({
        x: z.number().min(0).max(1),
        y: z.number().min(0).max(1),
        w: z.number().min(0).max(1),
        h: z.number().min(0).max(1),
      })
      .optional(),
  }),
  'device.unbindSelf': z.object({
    mobileId: z.string().min(1),
  }),
} as const;

export type RpcMethodName = keyof typeof rpcParamsSchemas;
