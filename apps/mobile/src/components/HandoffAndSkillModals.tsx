import React, { useEffect, useMemo, useState } from 'react';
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
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAgentMobileStore } from '../store';
import { useAppTheme, type UiColors, MONO_FONT, TYPOGRAPHY } from '../theme';

const NEXT_MODE: Record<HandoffFileMode, HandoffFileMode> = {
  path_only: 'include_content',
  include_content: 'omit',
  omit: 'path_only',
};

const MODE_LABEL: Record<HandoffFileMode, string> = {
  path_only: '仅传 @path',
  include_content: '附带全文',
  omit: '忽略',
};

export function HandoffModal({
  sourceSession,
  onClose,
}: {
  sourceSession: TerminalSessionSummary | null;
  onClose: () => void;
}) {
  const { ui } = useAppTheme();
  const styles = useMemo(() => createStyles(ui), [ui]);
  const insets = useSafeAreaInsets();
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
    <Modal visible={Boolean(sourceSession)} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { paddingBottom: Math.max(16, insets.bottom) }]}>
          <Text style={styles.title}>转移会话</Text>
          <ScrollView style={{ maxHeight: 490 }}>
            <Text style={styles.label}>目标 Agent</Text>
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
                <Text style={styles.label}>目标账号</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={styles.rowCenter}>
                    {targetAccounts.map((acc) => (
                      <TouchableOpacity
                        key={acc.slotId}
                        style={[
                          styles.chip,
                          targetAccountSlotId === acc.slotId && { borderColor: ui.primary },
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
                <Text style={styles.label}>下一步目标</Text>
                <TextInput
                  style={styles.input}
                  value={draft.nextGoal}
                  onChangeText={(nextGoal) => setDraft(recalcTokens({ ...draft, nextGoal }))}
                  multiline
                />

                <Text style={styles.label}>
                  进展摘要 · 约 {draft.totalEstimatedTokens} tokens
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
                  关联文件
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

                <Text style={styles.label}>新分支（可选）</Text>
                <TextInput
                  style={styles.input}
                  value={worktreeBranch}
                  onChangeText={setWorktreeBranch}
                  placeholder="留空则在原目录接力，输入分支名则新建 Worktree"
                  placeholderTextColor={ui.textMuted}
                  autoCapitalize="none"
                />

                <View style={[styles.rowBetween, { marginTop: 8 }]}>
                  <Text style={styles.label}>休眠原会话</Text>
                  <Switch value={hibernateSource} onValueChange={setHibernateSource} />
                </View>
              </>
            )}
          </ScrollView>

          <View style={[styles.rowBetween, { marginTop: 14 }]}>
            <TouchableOpacity onPress={onClose} style={{ padding: 10 }}>
              <Text style={{ color: ui.textMuted, fontWeight: '600' }}>取消</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.primaryBtn, (!draft || busy) && { opacity: 0.5 }]}
              disabled={!draft || busy}
              onPress={executeTransfer}
            >
              <Text style={{ color: ui.onPrimary, fontWeight: '800' }}>转移</Text>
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
  const { ui } = useAppTheme();
  const styles = useMemo(() => createStyles(ui), [ui]);
  const insets = useSafeAreaInsets();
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
    <Modal visible={Boolean(session)} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { paddingBottom: Math.max(16, insets.bottom) }]}>
          <Text style={styles.title}>提取技能</Text>
          {draft && (
            <ScrollView style={{ maxHeight: 460 }}>
              <Text style={styles.label}>技能标识</Text>
              <TextInput
                style={styles.input}
                value={draft.skillSlug}
                onChangeText={(skillSlug) => setDraft({ ...draft, skillSlug })}
                autoCapitalize="none"
              />

              <Text style={styles.label}>安装位置</Text>
              <View style={styles.rowCenter}>
                {['claude', 'codex', 'opencode', 'agy'].map((id) => {
                  const active = draft.targetAgents.includes(id);
                  return (
                    <TouchableOpacity
                      key={id}
                      style={[styles.chip, active && { borderColor: ui.success }]}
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

              <Text style={styles.label}>SKILL.md</Text>
              <TextInput
                style={[styles.input, { minHeight: 210, fontFamily: MONO_FONT, fontSize: 13 }]}
                value={draft.markdownContent}
                onChangeText={(markdownContent) => setDraft({ ...draft, markdownContent })}
                multiline
              />
            </ScrollView>
          )}
          <View style={[styles.rowBetween, { marginTop: 14 }]}>
            <TouchableOpacity onPress={onClose} style={{ padding: 10 }}>
              <Text style={{ color: ui.textMuted }}>取消</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.primaryBtn} onPress={handleInstall}>
              <Text style={{ color: ui.onPrimary, fontWeight: '800' }}>安装</Text>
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
  const { ui } = useAppTheme();
  const styles = useMemo(() => createStyles(ui), [ui]);
  const insets = useSafeAreaInsets();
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
    <Modal visible={Boolean(session)} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { paddingBottom: Math.max(16, insets.bottom) }]}>
          <Text style={styles.title}>代码变更 · {files.length}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 38 }}>
            <View style={styles.rowCenter}>
              {files.map((f) => (
                <TouchableOpacity
                  key={f.filePath}
                  style={[styles.chip, selectedFile === f.filePath && { borderColor: ui.primary }]}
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
                        isAdd && { backgroundColor: ui.diffAddBg, color: ui.diffAddText },
                        isDel && { backgroundColor: ui.diffDelBg, color: ui.diffDelText },
                      ]}
                    >
                      {line}
                    </Text>
                  </TouchableOpacity>
                );
              })
            ) : (
              <Text style={{ color: ui.textMuted, padding: 12 }}>暂无变更</Text>
            )}
          </ScrollView>

          {selectedLineSnippet ? (
            <Text style={{ color: ui.accentText, fontSize: 13 }} numberOfLines={1}>
              已选行: {selectedLineSnippet}
            </Text>
          ) : null}

          <View style={styles.rowCenter}>
            <TextInput
              style={[styles.input, { flex: 1 }]}
              value={reviewComment}
              onChangeText={setReviewComment}
              placeholder="输入修改意见"
              placeholderTextColor={ui.textMuted}
            />
            <TouchableOpacity style={styles.primaryBtn} onPress={sendReviewToSession}>
              <Text style={{ color: ui.onPrimary, fontWeight: '700' }}>发回</Text>
            </TouchableOpacity>
          </View>

          <TouchableOpacity onPress={onClose} style={{ alignSelf: 'center', paddingTop: 8 }}>
            <Text style={{ color: ui.textMuted }}>关闭</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (ui: UiColors) => StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: ui.scrim, justifyContent: 'flex-end' },
  sheet: {
    maxHeight: '90%',
    backgroundColor: ui.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 16,
    gap: 8,
    borderTopWidth: 1,
    borderColor: ui.border,
  },
  title: { ...TYPOGRAPHY.sectionTitle, color: ui.text, marginBottom: 4 },
  label: { ...TYPOGRAPHY.bodyMedium, color: ui.textSecondary, marginTop: 6, marginBottom: 4 },
  rowCenter: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  chip: {
    minHeight: 44, justifyContent: 'center',
    backgroundColor: ui.bg,
    borderColor: ui.border,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  chipText: { color: ui.text, fontSize: 13, fontWeight: '600' },
  input: {
    minHeight: 44, justifyContent: 'center',
    backgroundColor: ui.bg,
    borderColor: ui.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: ui.text,
    fontSize: 13,
  },
  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: ui.bg,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    marginBottom: 5,
  },
  fileName: { color: ui.text, fontSize: 13, fontFamily: MONO_FONT },
  fileMeta: { color: ui.textMuted, fontSize: 13, marginTop: 2 },
  modeBtn: {
    minHeight: 44, justifyContent: 'center',
    backgroundColor: ui.surfaceElevated,
    borderColor: ui.border,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 7,
  },
  modeBtnText: { color: ui.accentText, fontSize: 13, fontWeight: '700' },
  primaryBtn: {
    minHeight: 44, justifyContent: 'center',
    backgroundColor: ui.primary,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
  },
  diffBox: {
    maxHeight: 270,
    backgroundColor: ui.codeBg,
    borderRadius: 10,
    padding: 6,
    borderWidth: 1,
    borderColor: ui.border,
  },
  diffLine: { color: ui.codeText, fontSize: 13, fontFamily: MONO_FONT, paddingVertical: 1, paddingHorizontal: 4 },
});
