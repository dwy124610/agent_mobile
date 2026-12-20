import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir, hostname as osHostname } from 'node:os';
import { dirname, join } from 'node:path';
import {
  DEFAULT_RELAY_DOMAIN,
  generateEd25519KeyPair,
  generateX25519KeyPair,
  hostIdFromSigningPubKey,
} from '@agent-mobile/protocol';
import type {
  AccountPoolPolicy,
  AgentAccountSlot,
  AgentProfileConfig,
  PipelineTemplate,
  ShellSnippetItem,
} from '@agent-mobile/protocol';
import type { HostTransportConfig } from './transport';

export interface PairedMobileRecord {
  mobileId: string;
  deviceName: string;
  mobilePubKey: string;
  accessTokenHash: string;
  pairedAt: string;
  lastSeenAt: string;
}

export interface StoredAccountSecret {
  slotId: string;
  agentId: string;
  profileDir?: string;
  apiKey?: string;
  baseUrl?: string;
}

export interface HostPersistedState {
  version: 1;
  hostId: string;
  hostName: string;
  relayEndpoint: string;
  transport?: HostTransportConfig;
  dashboardPort: number;
  signingKeys: { privateKey: string; publicKey: string };
  kemKeys: { privateKey: string; publicKey: string };
  pairedDevices: PairedMobileRecord[];
  agents: AgentProfileConfig[];
  shellSnippets: ShellSnippetItem[];
  accounts: AgentAccountSlot[];
  accountSecrets: StoredAccountSecret[];
  poolPolicies: AccountPoolPolicy[];
  pipelines: PipelineTemplate[];
  recentDirs: string[];
}

export interface HostDirectories {
  configDir: string;
  dataDir: string;
  accountsDir: string;
  uploadsDir: string;
  capturesDir: string;
  stateFile: string;
}

export function resolveHostDirectories(customRootDir?: string): HostDirectories {
  const rootOverride = customRootDir ?? process.env.AM_STATE_DIR;
  const home = homedir();
  const configDir = rootOverride ? join(rootOverride, 'config') : join(home, '.config', 'agent-mobile');
  const dataDir = rootOverride ? join(rootOverride, 'data') : join(home, '.local', 'share', 'agent-mobile');
  const accountsDir = join(configDir, 'accounts');
  const uploadsDir = join(dataDir, 'uploads');
  const capturesDir = join(dataDir, 'captures');
  for (const dir of [configDir, dataDir, accountsDir, uploadsDir, capturesDir]) {
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
  }
  return {
    configDir,
    dataDir,
    accountsDir,
    uploadsDir,
    capturesDir,
    stateFile: join(configDir, 'host-state.json'),
  };
}

export function atomicWriteJson(filePath: string, data: unknown, mode = 0o600): void {
  const dir = dirname(filePath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpFile = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmpFile, JSON.stringify(data, null, 2) + '\n', { encoding: 'utf-8', mode });
  try {
    chmodSync(tmpFile, mode);
  } catch {
    // 某些文件系统不支持 chmod，忽略非致命错误
  }
  renameSync(tmpFile, filePath);
}

export function loadOrInitHostState(
  dirs: HostDirectories,
  defaultAgentsFactory: () => AgentProfileConfig[],
  defaultSnippetsFactory: () => ShellSnippetItem[],
  defaultPipelinesFactory: () => PipelineTemplate[],
): HostPersistedState {
  if (existsSync(dirs.stateFile)) {
    try {
      const parsed = JSON.parse(readFileSync(dirs.stateFile, 'utf-8')) as HostPersistedState;
      if (parsed && parsed.version === 1 && parsed.hostId && parsed.signingKeys && parsed.kemKeys) {
        return parsed;
      }
    } catch {
      throw new Error('宿主状态读取失败，已保留原文件，请检查 ' + dirs.stateFile);
    }
    throw new Error('宿主状态格式异常，已保留原文件，请检查 ' + dirs.stateFile);
  }
  const signingKeys = generateEd25519KeyPair();
  const kemKeys = generateX25519KeyPair();
  const hostId = hostIdFromSigningPubKey(signingKeys.publicKey);
  const home = homedir();
  const defaultRecent = Array.from(new Set([process.cwd(), home]));

  const fresh: HostPersistedState = {
    version: 1,
    hostId,
    hostName: osHostname().replace(/\.local$/, ''),
    relayEndpoint: process.env.AM_RELAY_ENDPOINT ?? DEFAULT_RELAY_DOMAIN,
    dashboardPort: Number(process.env.AM_DASHBOARD_PORT ?? '45880'),
    signingKeys,
    kemKeys,
    pairedDevices: [],
    agents: defaultAgentsFactory(),
    shellSnippets: defaultSnippetsFactory(),
    accounts: [],
    accountSecrets: [],
    poolPolicies: [],
    pipelines: defaultPipelinesFactory(),
    recentDirs: defaultRecent,
  };
  atomicWriteJson(dirs.stateFile, fresh, 0o600);
  return fresh;
}
