import React, { useEffect, useState } from 'react';
import {
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import type {
  ExtractedSkillDraft,
  GitDiffFileItem,
  HandoffBriefDraft,
  HandoffFileMode,
  TerminalSessionSummary,
} from '@agent-mobile/protocol';
import { useAgentMobileStore } from '../store';
import { DARK_UI } from '../theme';

const NEXT_MODE: Record<HandoffFileMode, HandoffFileMode> = {
  path_only: 'include_content',
  include_content: 'omit',
  omit: 'path_only',
};

const MODE_LABEL: Record<HandoffFileMode, string> = {
  path_only: '仅传 @path',
  include_content: '附带全文',
  omit: '✕ 剔除',
};

export function HandoffModal({
  sourceSession,
  onClose,
}: {
  sourceSession: TerminalSessionSummary | null;
  onClose: () => void;
}) {
  const snapshot = useAgentMobileStore((s) => s.snapshot);
  const callRpc = useAgentMobileStore((s) => s.callRpc);
  const openSessionWorkspace = useAgentMobileStore((s) => s.openSessionWorkspace);

  const [draft, setDraft] = useState<HandoffBriefDraft | null>(null);
  const [targetAgentId, setTargetAgentId] = useState<string>('codex');
  const [targetAccountSlotId, setTargetAccountSlotId] = useState<string | undefined>(undefined);
  const [hibernateSource, setHibernateSource] = useState(false);
  const [worktreeBranch, setWorktreeBranch] = useState('');
  const [busy, setBusy] = useState(false);

  const enabledAgents = (snapshot?.agents ?? []).filter((a) => a.installedOnHost || a.enabledInTabBar);

  useEffect(() => {
    if (!sourceSession) {
      setDraft(null);
      return;
    }
    const otherAgent =
      enabledAgents.find((a) => a.id !== sourceSession.agentId)?.id ?? sourceSession.agentId;
    setTargetAgentId(otherAgent);

    callRpc<{ draft: HandoffBriefDraft }>('handoff.prepare', {
      sourceSessionId: sourceSession.sessionId,
    })
      .then((res) => setDraft(res.draft))
      .catch((err) => Alert.alert('提取会话上下文失败', err instanceof Error ? err.message : ''));
  }, [sourceSession?.sessionId]);

  if (!sourceSession) return null;

  const targetAccounts = (snapshot?.accounts ?? []).filter((a) => a.agentId === targetAgentId);

  const recalcTokens = (nextDraft: HandoffBriefDraft): HandoffBriefDraft => {
    let tok = Math.ceil((nextDraft.completedSummary.length + nextDraft.nextGoal.length) / 3) + 120;
    for (const f of nextDraft.files) {
      if (f.mode === 'include_content') tok += f.estimatedTokens;
      else if (f.mode === 'path_only') tok += 18;
    }
    return { ...nextDraft, totalEstimatedTokens: tok };
  };

  const executeTransfer = async () => {
    if (!draft || busy) return;
    setBusy(true);
    try {
      const res = await callRpc<{ newSession: TerminalSessionSummary }>('handoff.execute', {
        draft,
        targetAgentId,
        targetAccountSlotId,
        worktreeBranch: worktreeBranch.trim() || undefined,
        hibernateSource,
        cols: 72,
        rows: 30,
      });
      onClose();
      openSessionWorkspace(res.newSession.sessionId);
    } catch (err) {
      Alert.alert('会话转移失败', err instanceof Error ? err.message : '');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={Boolean(sourceSession)} transparent animationType="slide">
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <Text style={styles.title}>⇄ 一键跨 Agent 会话转移（对标 OC Handoff）</Text>
          <ScrollView style={{ maxHeight: 490 }}>
            <Text style={styles.label}>1. 选择接收接力的目标 Agent</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={styles.rowCenter}>
                {enabledAgents.map((ag) => (
                  <TouchableOpacity
                    key={ag.id}
                    style={[
                      styles.chip,
                      targetAgentId === ag.id && {
                        borderColor: ag.accentColor,
                        backgroundColor: 'rgba(59,130,246,0.2)',
                      },
                    ]}
                    onPress={() => {
                      setTargetAgentId(ag.id);
                      setTargetAccountSlotId(undefined);
                    }}
                  >
                    <Text style={styles.chipText}>
                      {ag.shortLabel}
                      {ag.id === sourceSession.agentId ? ' (新净窗)' : ''}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>

            {targetAccounts.length > 0 && (
              <>
                <Text style={styles.label}>指定目标会话使用的账号（可选）</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={styles.rowCenter}>
                    {targetAccounts.map((acc) => (
                      <TouchableOpacity
                        key={acc.slotId}
                        style={[
                          styles.chip,
                          targetAccountSlotId === acc.slotId && { borderColor: DARK_UI.primary },
                        ]}
                        onPress={() => setTargetAccountSlotId(acc.slotId)}
                      >
                        <Text style={styles.chipText}>
                          {acc.label} ({acc.quotaWindows[0] ? acc.quotaWindows[0].usedPercent + '%' : '暂无数据'})
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </ScrollView>
              </>
            )}

            {draft && (
              <>
                <Text style={styles.label}>2. 下一棒明确目标（Next Goal）</Text>
                <TextInput
                  style={styles.input}
                  value={draft.nextGoal}
                  onChangeText={(nextGoal) => setDraft(recalcTokens({ ...draft, nextGoal }))}
                  multiline
                />

                <Text style={styles.label}>
                  3. 自动提炼进展摘要（总预估 ~{draft.totalEstimatedTokens} tokens）
                </Text>
                <TextInput
                  style={[styles.input, { minHeight: 84 }]}
                  value={draft.completedSummary}
                  onChangeText={(completedSummary) =>
                    setDraft(recalcTokens({ ...draft, completedSummary }))
                  }
                  multiline
                />

                <Text style={styles.label}>
                  4. 涉及文件与 Token 裁剪表（点击右侧胶囊切换传递粒度）
                </Text>
                {draft.files.map((f, idx) => (
                  <View key={f.filePath} style={styles.fileRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.fileName} numberOfLines={1}>
                        {f.gitStatus ? `[${f.gitStatus}] ` : ''}
                        {f.filePath}
                      </Text>
                      <Text style={styles.fileMeta}>~{f.estimatedTokens} tokens</Text>
                    </View>
                    <TouchableOpacity
                      style={styles.modeBtn}
                      onPress={() => {
                        const files = draft.files.map((item, i) =>
                          i === idx ? { ...item, mode: NEXT_MODE[item.mode] } : item,
                        );
                        setDraft(recalcTokens({ ...draft, files }));
                      }}
                    >
                      <Text style={styles.modeBtnText}>{MODE_LABEL[f.mode]}</Text>
                    </TouchableOpacity>
                  </View>
                ))}

                <Text style={styles.label}>可选：在新 Git Worktree 分支中接力</Text>
                <TextInput
                  style={styles.input}
                  value={worktreeBranch}
                  onChangeText={setWorktreeBranch}
                  placeholder="留空则在原目录接力，输入分支名则新建 Worktree"
                  placeholderTextColor={DARK_UI.textMuted}
                  autoCapitalize="none"
                />

                <View style={[styles.rowBetween, { marginTop: 8 }]}>
                  <Text style={styles.label}>转移后自动休眠原会话释放内存</Text>
                  <Switch value={hibernateSource} onValueChange={setHibernateSource} />
                </View>
              </>
            )}
          </ScrollView>

          <View style={[styles.rowBetween, { marginTop: 14 }]}>
            <TouchableOpacity onPress={onClose} style={{ padding: 10 }}>
              <Text style={{ color: DARK_UI.textMuted, fontWeight: '600' }}>取消</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.primaryBtn, (!draft || busy) && { opacity: 0.5 }]}
              disabled={!draft || busy}
              onPress={executeTransfer}
            >
              <Text style={{ color: '#fff', fontWeight: '800' }}>立即转移并跳转 →</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

export function SkillExtractModal({
  session,
  onClose,
}: {
  session: TerminalSessionSummary | null;
  onClose: () => void;
}) {
  const callRpc = useAgentMobileStore((s) => s.callRpc);
  const [draft, setDraft] = useState<ExtractedSkillDraft | null>(null);

  useEffect(() => {
    if (!session) {
      setDraft(null);
      return;
    }
    callRpc<{ draft: ExtractedSkillDraft }>('skill.extract', { sessionId: session.sessionId })
      .then((res) => setDraft(res.draft))
      .catch((err) => Alert.alert('提炼技能失败', err instanceof Error ? err.message : ''));
  }, [session?.sessionId]);

  if (!session) return null;

  const toggleTargetAgent = (id: string) => {
    if (!draft) return;
    const exists = draft.targetAgents.includes(id);
    const next = exists
      ? draft.targetAgents.filter((x) => x !== id)
      : [...draft.targetAgents, id];
    if (next.length > 0) setDraft({ ...draft, targetAgents: next });
  };

  const handleInstall = async () => {
    if (!draft) return;
    try {
      const res = await callRpc<{ installedPaths: string[] }>('skill.install', { draft });
      Alert.alert('技能已同步安装', `已写入 ${res.installedPaths.length} 个 Agent 技能目录`);
      onClose();
    } catch (err) {
      Alert.alert('保存技能失败', err instanceof Error ? err.message : '');
    }
  };

  return (
    <Modal visible={Boolean(session)} transparent animationType="slide">
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <Text style={styles.title}>✦ 提取为跨端通用 SKILL.md（对标 OC / OpenClaw）</Text>
          {draft && (
            <ScrollView style={{ maxHeight: 460 }}>
              <Text style={styles.label}>技能标识名（Slug）</Text>
              <TextInput
                style={styles.input}
                value={draft.skillSlug}
                onChangeText={(skillSlug) => setDraft({ ...draft, skillSlug })}
                autoCapitalize="none"
              />

              <Text style={styles.label}>一键同步安装至本机哪些 Agent 技能库</Text>
              <View style={styles.rowCenter}>
                {['claude', 'codex', 'opencode', 'agy'].map((id) => {
                  const active = draft.targetAgents.includes(id);
                  return (
                    <TouchableOpacity
                      key={id}
                      style={[styles.chip, active && { borderColor: DARK_UI.success }]}
                      onPress={() => toggleTargetAgent(id)}
                    >
                      <Text style={styles.chipText}>
                        {active ? '☑ ' : '☐ '}
                        {id}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={styles.label}>SKILL.md 内容预览与编辑</Text>
              <TextInput
                style={[styles.input, { minHeight: 210, fontFamily: 'Menlo', fontSize: 12 }]}
                value={draft.markdownContent}
                onChangeText={(markdownContent) => setDraft({ ...draft, markdownContent })}
                multiline
              />
            </ScrollView>
          )}
          <View style={[styles.rowBetween, { marginTop: 14 }]}>
            <TouchableOpacity onPress={onClose} style={{ padding: 10 }}>
              <Text style={{ color: DARK_UI.textMuted }}>取消</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.primaryBtn} onPress={handleInstall}>
              <Text style={{ color: '#fff', fontWeight: '800' }}>安装到宿主机技能库</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

export function GitDiffReviewModal({
  session,
  onClose,
}: {
  session: TerminalSessionSummary | null;
  onClose: () => void;
}) {
  const callRpc = useAgentMobileStore((s) => s.callRpc);
  const [files, setFiles] = useState<GitDiffFileItem[]>([]);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [reviewComment, setReviewComment] = useState('');
  const [selectedLineSnippet, setSelectedLineSnippet] = useState('');

  useEffect(() => {
    if (!session) return;
    callRpc<{ files: GitDiffFileItem[] }>('git.diff', { sessionId: session.sessionId })
      .then((res) => {
        setFiles(res.files);
        setSelectedFile(res.files[0]?.filePath ?? null);
      })
      .catch(() => setFiles([]));
  }, [session?.sessionId]);

  if (!session) return null;
  const activeDiff = files.find((f) => f.filePath === selectedFile);

  const sendReviewToSession = async () => {
    if (!reviewComment.trim()) return;
    const msg = `请针对文件 \`${selectedFile}\`${selectedLineSnippet ? ` 中代码行 \`${selectedLineSnippet.trim()}\`` : ''} 进行以下修改：${reviewComment.trim()}`;
    await callRpc('pty.input', {
      sessionId: session.sessionId,
      text: msg,
      submit: true,
      bracketedPaste: true,
    });
    setReviewComment('');
    onClose();
  };

  return (
    <Modal visible={Boolean(session)} transparent animationType="slide">
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <Text style={styles.title}>📝 工作区 Git Diff 单列审查 ({files.length} 个变更文件)</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 38 }}>
            <View style={styles.rowCenter}>
              {files.map((f) => (
                <TouchableOpacity
                  key={f.filePath}
                  style={[styles.chip, selectedFile === f.filePath && { borderColor: DARK_UI.primary }]}
                  onPress={() => setSelectedFile(f.filePath)}
                >
                  <Text style={styles.chipText}>
                    {f.filePath.split('/').pop()} (+{f.additions}/-{f.deletions})
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </ScrollView>

          <ScrollView style={styles.diffBox}>
            {activeDiff ? (
              activeDiff.patch.split('\n').map((line, i) => {
                const isAdd = line.startsWith('+') && !line.startsWith('+++');
                const isDel = line.startsWith('-') && !line.startsWith('---');
                return (
                  <TouchableOpacity key={i} onPress={() => setSelectedLineSnippet(line)}>
                    <Text
                      style={[
                        styles.diffLine,
                        isAdd && { backgroundColor: 'rgba(16,185,129,0.18)', color: '#6EE7B7' },
                        isDel && { backgroundColor: 'rgba(239,68,68,0.18)', color: '#FCA5A5' },
                      ]}
                    >
                      {line}
                    </Text>
                  </TouchableOpacity>
                );
              })
            ) : (
              <Text style={{ color: DARK_UI.textMuted, padding: 12 }}>当前工作区干净，暂无未提交改动。</Text>
            )}
          </ScrollView>

          {selectedLineSnippet ? (
            <Text style={{ color: '#93C5FD', fontSize: 11 }} numberOfLines={1}>
              已选行: {selectedLineSnippet}
            </Text>
          ) : null}

          <View style={styles.rowCenter}>
            <TextInput
              style={[styles.input, { flex: 1 }]}
              value={reviewComment}
              onChangeText={setReviewComment}
              placeholder="点击上方某行代码，输入审查修改意见发回当前会话..."
              placeholderTextColor={DARK_UI.textMuted}
            />
            <TouchableOpacity style={styles.primaryBtn} onPress={sendReviewToSession}>
              <Text style={{ color: '#fff', fontWeight: '700' }}>发回</Text>
            </TouchableOpacity>
          </View>

          <TouchableOpacity onPress={onClose} style={{ alignSelf: 'center', paddingTop: 8 }}>
            <Text style={{ color: DARK_UI.textMuted }}>关闭审查视图</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.68)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: DARK_UI.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 16,
    gap: 8,
    borderTopWidth: 1,
    borderColor: DARK_UI.border,
  },
  title: { color: DARK_UI.text, fontSize: 16, fontWeight: '800', marginBottom: 4 },
  label: { color: DARK_UI.textMuted, fontSize: 12, fontWeight: '700', marginTop: 6, marginBottom: 4 },
  rowCenter: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  chip: {
    backgroundColor: DARK_UI.bg,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  chipText: { color: DARK_UI.text, fontSize: 12, fontWeight: '600' },
  input: {
    backgroundColor: DARK_UI.bg,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: DARK_UI.text,
    fontSize: 13,
  },
  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: DARK_UI.bg,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    marginBottom: 5,
  },
  fileName: { color: DARK_UI.text, fontSize: 12, fontFamily: 'Menlo' },
  fileMeta: { color: DARK_UI.textMuted, fontSize: 10, marginTop: 2 },
  modeBtn: {
    backgroundColor: DARK_UI.surfaceElevated,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 7,
  },
  modeBtnText: { color: '#93C5FD', fontSize: 11, fontWeight: '700' },
  primaryBtn: {
    backgroundColor: DARK_UI.primary,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
  },
  diffBox: {
    maxHeight: 270,
    backgroundColor: '#070B12',
    borderRadius: 10,
    padding: 6,
    borderWidth: 1,
    borderColor: DARK_UI.border,
  },
  diffLine: { color: '#CBD5E1', fontSize: 11, fontFamily: 'Menlo', paddingVertical: 1, paddingHorizontal: 4 },
});
