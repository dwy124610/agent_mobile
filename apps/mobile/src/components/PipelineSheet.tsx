import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type {
  AgentProfileConfig,
  PipelineRunState,
  PipelineTemplate,
} from '@agent-mobile/protocol';
import { formatModelLabel, getModelPresetsForAgent } from '../agentPresets';
import { useStableSafeAreaInsets } from '../layoutHooks';
import { haptic } from '../motion';
import { useAgentMobileStore } from '../store';
import { RADIUS, SPACING, TYPOGRAPHY, useAppTheme, type UiColors } from '../theme';
import { AppIcon } from './AppIcons';
import { DirectoryTreePicker } from './DirectoryTreePicker';
import { PressableScale, Sheet } from './motion';

interface EditableStep {
  agentId: string;
  model: string;
  roleTitle: string;
  promptTemplate: string;
}

function createEmptyStep(defaultAgentId: string, idx: number): EditableStep {
  if (idx === 0) {
    return {
      agentId: defaultAgentId,
      model: '',
      roleTitle: '方案设计与编码实现',
      promptTemplate: '请完成以下任务并保持代码简洁可测：\n{{goal}}',
    };
  }
  return {
    agentId: defaultAgentId,
    model: '',
    roleTitle: idx === 1 ? '代码审查与测试验收' : `阶段 ${idx + 1} 执行`,
    promptTemplate: '请基于上一阶段产出进行检查、完善并验证结果。',
  };
}

export function PipelineSheet({
  visible,
  initialCwd,
  onClose,
}: {
  visible: boolean;
  initialCwd: string;
  onClose: () => void;
}) {
  const { ui } = useAppTheme();
  const insets = useStableSafeAreaInsets();
  const styles = useMemo(() => createStyles(ui), [ui]);

  const snapshot = useAgentMobileStore((s) => s.snapshot);
  const callRpc = useAgentMobileStore((s) => s.callRpc);
  const openSessionWorkspace = useAgentMobileStore((s) => s.openSessionWorkspace);

  const pipelines = snapshot?.pipelines ?? [];
  const agents = useMemo(
    () => [...(snapshot?.agents ?? [])].sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshot?.agents],
  );
  const agentMap = useMemo(() => {
    const m = new Map<string, AgentProfileConfig>();
    for (const a of agents) m.set(a.id, a);
    return m;
  }, [agents]);

  const [mode, setMode] = useState<'run' | 'editor'>('run');
  const [selectedPipelineId, setSelectedPipelineId] = useState<string>(
    pipelines[0]?.pipelineId ?? 'pipe_claude_to_codex_review',
  );
  const [cwdInput, setCwdInput] = useState(initialCwd);
  const [pipelineGoal, setPipelineGoal] = useState('');
  const [launching, setLaunching] = useState(false);

  // Template editor state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [tplName, setTplName] = useState('');
  const [tplDesc, setTplDesc] = useState('');
  const [steps, setSteps] = useState<EditableStep[]>([]);
  const [openModelStepIdx, setOpenModelStepIdx] = useState<number | null>(null);
  const [savingTpl, setSavingTpl] = useState(false);

  useEffect(() => {
    if (visible) {
      setCwdInput(initialCwd || snapshot?.recentDirs[0] || '~');
      if (pipelines.length > 0 && !pipelines.some((p) => p.pipelineId === selectedPipelineId)) {
        setSelectedPipelineId(pipelines[0]!.pipelineId);
      }
    }
  }, [visible, initialCwd, snapshot?.recentDirs, pipelines, selectedPipelineId]);

  const openNewTemplateEditor = () => {
    const firstAgent = agents[0]?.id ?? 'claude';
    const secondAgent = agents[1]?.id ?? firstAgent;
    setEditingId(null);
    setTplName('');
    setTplDesc('');
    setSteps([createEmptyStep(firstAgent, 0), createEmptyStep(secondAgent, 1)]);
    setOpenModelStepIdx(null);
    setMode('editor');
    haptic.selection();
  };

  const openEditTemplateEditor = (tpl: PipelineTemplate, asCopy = false) => {
    setEditingId(asCopy || tpl.isBuiltin ? null : tpl.pipelineId);
    setTplName(asCopy || tpl.isBuiltin ? `${tpl.name} (自定义)` : tpl.name);
    setTplDesc(tpl.description);
    setSteps(
      tpl.steps.map((st) => ({
        agentId: st.agentId,
        model: st.model ?? '',
        roleTitle: st.roleTitle,
        promptTemplate: st.promptTemplate,
      })),
    );
    setOpenModelStepIdx(null);
    setMode('editor');
    haptic.selection();
  };

  const handleDeleteTemplate = (tpl: PipelineTemplate) => {
    Alert.alert('删除编排模板？', `确定删除「${tpl.name}」吗？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: async () => {
          const next = pipelines.filter((p) => p.pipelineId !== tpl.pipelineId);
          try {
            await callRpc('config.savePipelines', { pipelines: next });
            if (selectedPipelineId === tpl.pipelineId) {
              setSelectedPipelineId(next[0]?.pipelineId ?? '');
            }
          } catch (err) {
            Alert.alert('删除失败', err instanceof Error ? err.message : '');
          }
        },
      },
    ]);
  };

  const updateStep = (index: number, patch: Partial<EditableStep>) => {
    setSteps((prev) => prev.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  };

  const moveStep = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= steps.length) return;
    setSteps((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      if (item) next.splice(target, 0, item);
      return next;
    });
    haptic.selection();
  };

  const removeStep = (index: number) => {
    if (steps.length <= 2) {
      Alert.alert('至少保留 2 个步骤');
      return;
    }
    setSteps((prev) => prev.filter((_, i) => i !== index));
  };

  const addStep = () => {
    if (steps.length >= 5) {
      Alert.alert('最多支持 5 个接力步骤');
      return;
    }
    const nextAgent = agents[steps.length % Math.max(1, agents.length)]?.id ?? 'claude';
    setSteps((prev) => [...prev, createEmptyStep(nextAgent, prev.length)]);
    haptic.selection();
  };

  const handleSaveTemplate = async () => {
    if (!tplName.trim()) {
      Alert.alert('请填写模板名称');
      return;
    }
    if (steps.length < 2) {
      Alert.alert('至少需要 2 个步骤');
      return;
    }
    for (let i = 0; i < steps.length; i++) {
      if (!steps[i]!.roleTitle.trim() || !steps[i]!.promptTemplate.trim()) {
        Alert.alert(`请完善步骤 ${i + 1} 的阶段名与工作内容`);
        return;
      }
    }
    Keyboard.dismiss();
    setSavingTpl(true);
    try {
      const pipelineId = editingId ?? `pipe_custom_${Date.now().toString(36)}`;
      const nextTpl: PipelineTemplate = {
        pipelineId,
        name: tplName.trim(),
        description:
          tplDesc.trim() ||
          steps.map((s, idx) => `${idx + 1}. ${s.roleTitle.trim()}`).join(' → '),
        autoAdvance: false,
        isBuiltin: false,
        steps: steps.map((s, idx) => ({
          stepIndex: idx,
          agentId: s.agentId,
          model: s.model.trim() || undefined,
          roleTitle: s.roleTitle.trim(),
          promptTemplate: s.promptTemplate.trim(),
        })),
      };
      const exists = pipelines.some((p) => p.pipelineId === pipelineId);
      const nextList = exists
        ? pipelines.map((p) => (p.pipelineId === pipelineId ? nextTpl : p))
        : [...pipelines, nextTpl];
      await callRpc('config.savePipelines', { pipelines: nextList });
      setSelectedPipelineId(pipelineId);
      setMode('run');
      haptic.success();
    } catch (err) {
      Alert.alert('保存模板失败', err instanceof Error ? err.message : '');
    } finally {
      setSavingTpl(false);
    }
  };

  const handleStartPipeline = async () => {
    if (launching || !pipelineGoal.trim() || !selectedPipelineId) return;
    Keyboard.dismiss();
    setLaunching(true);
    haptic.light();
    try {
      const res = await callRpc<{ pipelineRun: PipelineRunState }>('pipeline.start', {
        pipelineId: selectedPipelineId,
        cwd: cwdInput.trim() || snapshot?.recentDirs[0] || '~',
        initialGoal: pipelineGoal.trim(),
      });
      setPipelineGoal('');
      onClose();
      haptic.success();
      if (res.pipelineRun.activeSessionId) {
        openSessionWorkspace(res.pipelineRun.activeSessionId);
      }
    } catch (err) {
      Alert.alert('启动失败', err instanceof Error ? err.message : '');
    } finally {
      setLaunching(false);
    }
  };

  return (
    <Sheet
      variant="bottom"
      visible={visible}
      onClose={onClose}
      contentStyle={[styles.modalSheet, { paddingBottom: Math.max(SPACING.xl, insets.bottom) }]}
    >
      <View style={styles.rowBetween}>
        <Text style={styles.modalTitle}>多 Agent 编排</Text>
        <PressableScale style={styles.modalCloseBtn} onPress={onClose}>
          <AppIcon name="close" size={18} color={ui.textMuted} />
        </PressableScale>
      </View>

      {/* 模式切换：选择模板运行 / 沉淀固定模板 */}
      <View style={styles.modeSwitch}>
        <PressableScale
          scaleTo={0.98}
          style={[styles.modeTab, mode === 'run' && styles.modeTabActive]}
          onPress={() => {
            if (mode !== 'run') haptic.selection();
            setMode('run');
          }}
        >
          <Text style={[styles.modeTabText, mode === 'run' && styles.modeTabTextActive]}>
            选择模板启动
          </Text>
        </PressableScale>
        <PressableScale
          scaleTo={0.98}
          style={[styles.modeTab, mode === 'editor' && styles.modeTabActive]}
          onPress={() => {
            if (mode !== 'editor') openNewTemplateEditor();
          }}
        >
          <Text style={[styles.modeTabText, mode === 'editor' && styles.modeTabTextActive]}>
            {editingId ? '编辑模板' : '+ 沉淀固定模板'}
          </Text>
        </PressableScale>
      </View>

      {mode === 'run' ? (
        <>
          <ScrollView
            style={{ maxHeight: 480 }}
            showsVerticalScrollIndicator={false}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
          >
            <Pressable accessible={false} onPress={Keyboard.dismiss}>
              <View style={styles.rowBetween}>
                <Text style={[styles.fieldLabel, { marginTop: 4 }]}>编排模板（每步分工明细）</Text>
                <PressableScale onPress={openNewTemplateEditor}>
                  <Text style={styles.linkText}>+ 新建模板</Text>
                </PressableScale>
              </View>

              {pipelines.map((tpl) => {
                const selected = selectedPipelineId === tpl.pipelineId;
                return (
                  <PressableScale
                    key={tpl.pipelineId}
                    scaleTo={0.99}
                    style={[
                      styles.tplCard,
                      selected && { borderColor: ui.primary, backgroundColor: ui.primarySoft },
                    ]}
                    onPress={() => {
                      Keyboard.dismiss();
                      if (selectedPipelineId !== tpl.pipelineId) haptic.selection();
                      setSelectedPipelineId(tpl.pipelineId);
                    }}
                  >
                    <View style={styles.rowBetween}>
                      <View style={[styles.rowCenter, { flex: 1 }]}>
                        <Text style={styles.tplTitle} numberOfLines={2}>
                          {tpl.name}
                        </Text>
                        {!tpl.isBuiltin && (
                          <View style={styles.customBadge}>
                            <Text style={styles.customBadgeText}>自定义</Text>
                          </View>
                        )}
                      </View>
                      <View style={styles.rowCenter}>
                        <PressableScale
                          style={styles.smallActionBtn}
                          onPress={() => openEditTemplateEditor(tpl, Boolean(tpl.isBuiltin))}
                        >
                          <Text style={styles.smallActionText}>
                            {tpl.isBuiltin ? '复制定制' : '编辑'}
                          </Text>
                        </PressableScale>
                        {!tpl.isBuiltin && (
                          <PressableScale
                            style={styles.smallActionBtn}
                            onPress={() => handleDeleteTemplate(tpl)}
                          >
                            <Text style={[styles.smallActionText, { color: ui.danger }]}>删除</Text>
                          </PressableScale>
                        )}
                      </View>
                    </View>

                    {/* 清晰的步骤分工链路视图 */}
                    <View style={styles.stepsTimeline}>
                      {tpl.steps.map((step, idx) => {
                        const ag = agentMap.get(step.agentId);
                        const modelLabel = step.model
                          ? formatModelLabel(step.agentId, step.model)
                          : ag?.defaultModel
                            ? formatModelLabel(step.agentId, ag.defaultModel)
                            : '默认模型';
                        return (
                          <View key={`${tpl.pipelineId}_${idx}`}>
                            <View style={styles.stepPreviewBox}>
                              <View style={styles.stepHeaderRow}>
                                <View style={styles.stepNumBadge}>
                                  <Text style={styles.stepNumText}>{idx + 1}</Text>
                                </View>
                                <Text style={styles.stepRoleTitle} numberOfLines={1}>
                                  {step.roleTitle}
                                </Text>
                                <View style={styles.agentPill}>
                                  <Text style={styles.agentPillText}>
                                    {ag?.shortLabel ?? step.agentId}
                                  </Text>
                                </View>
                                <View style={styles.modelPill}>
                                  <Text style={styles.modelPillText} numberOfLines={1}>
                                    {modelLabel}
                                  </Text>
                                </View>
                              </View>
                              <Text style={styles.stepPromptPreview} numberOfLines={2}>
                                {step.promptTemplate}
                              </Text>
                            </View>
                            {idx < tpl.steps.length - 1 && (
                              <Text style={styles.stepArrow}>↓ 自动交接上下文与 Diff</Text>
                            )}
                          </View>
                        );
                      })}
                    </View>
                  </PressableScale>
                );
              })}

              <Text style={styles.fieldLabel}>工作目录</Text>
              <DirectoryTreePicker value={cwdInput} onChange={setCwdInput} maxHeight={175} />

              <Text style={styles.fieldLabel}>本次任务目标（将注入 {'{{goal}}'}）</Text>
              <TextInput
                style={[styles.modalInput, { minHeight: 74, textAlignVertical: 'top' }]}
                value={pipelineGoal}
                onChangeText={setPipelineGoal}
                placeholder="输入本次需要按步骤接力完成的具体需求或问题"
                placeholderTextColor={ui.textMuted}
                multiline
              />
            </Pressable>
          </ScrollView>

          <View style={styles.modalActions}>
            <PressableScale
              style={styles.cancelBtn}
              onPress={() => {
                Keyboard.dismiss();
                onClose();
              }}
            >
              <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.textSecondary }]}>取消</Text>
            </PressableScale>
            <PressableScale
              style={[
                styles.confirmBtn,
                (!pipelineGoal.trim() || launching) && { opacity: 0.6 },
              ]}
              disabled={!pipelineGoal.trim() || launching}
              onPress={handleStartPipeline}
            >
              {launching ? (
                <ActivityIndicator size="small" color={ui.onPrimary} />
              ) : (
                <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.onPrimary }]}>启动编排</Text>
              )}
            </PressableScale>
          </View>
        </>
      ) : (
        <>
          <ScrollView
            style={{ maxHeight: 480 }}
            showsVerticalScrollIndicator={false}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
          >
            <Pressable accessible={false} onPress={Keyboard.dismiss}>
              <Text style={[styles.fieldLabel, { marginTop: 4 }]}>模板名称</Text>
              <TextInput
                style={styles.modalInput}
                value={tplName}
                onChangeText={setTplName}
                placeholder="例如：架构设计 → 编码实现 → 审查单测"
                placeholderTextColor={ui.textMuted}
              />

              <Text style={styles.fieldLabel}>适用场景说明（可选）</Text>
              <TextInput
                style={styles.modalInput}
                value={tplDesc}
                onChangeText={setTplDesc}
                placeholder="简述该固定模板的适用场景"
                placeholderTextColor={ui.textMuted}
              />

              <View style={[styles.rowBetween, { marginTop: SPACING.md }]}>
                <Text style={[styles.fieldLabel, { marginTop: 0, marginBottom: 0 }]}>
                  接力步骤 ({steps.length}/5)
                </Text>
                <PressableScale onPress={addStep}>
                  <Text style={styles.linkText}>+ 添加步骤</Text>
                </PressableScale>
              </View>

              {steps.map((step, idx) => {
                const modelPresets = getModelPresetsForAgent(step.agentId);
                const isModelOpen = openModelStepIdx === idx;
                return (
                  <View key={idx} style={styles.stepEditorCard}>
                    <View style={styles.rowBetween}>
                      <View style={styles.rowCenter}>
                        <View style={styles.stepNumBadge}>
                          <Text style={styles.stepNumText}>{idx + 1}</Text>
                        </View>
                        <Text style={styles.stepEditorHeading}>第 {idx + 1} 棒</Text>
                      </View>
                      <View style={styles.rowCenter}>
                        <PressableScale
                          disabled={idx === 0}
                          style={[styles.smallActionBtn, idx === 0 && { opacity: 0.3 }]}
                          onPress={() => moveStep(idx, -1)}
                        >
                          <Text style={styles.smallActionText}>上移</Text>
                        </PressableScale>
                        <PressableScale
                          disabled={idx === steps.length - 1}
                          style={[styles.smallActionBtn, idx === steps.length - 1 && { opacity: 0.3 }]}
                          onPress={() => moveStep(idx, 1)}
                        >
                          <Text style={styles.smallActionText}>下移</Text>
                        </PressableScale>
                        {steps.length > 2 && (
                          <PressableScale
                            style={styles.smallActionBtn}
                            onPress={() => removeStep(idx)}
                          >
                            <Text style={[styles.smallActionText, { color: ui.danger }]}>移除</Text>
                          </PressableScale>
                        )}
                      </View>
                    </View>

                    <Text style={styles.subLabel}>执行 Agent</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                      <View style={styles.rowCenter}>
                        {agents.map((ag) => {
                          const active = step.agentId === ag.id;
                          return (
                            <PressableScale
                              key={ag.id}
                              style={[
                                styles.chipBtn,
                                active && { borderColor: ui.primary, backgroundColor: ui.primarySoft },
                              ]}
                              onPress={() => {
                                updateStep(idx, { agentId: ag.id, model: ag.defaultModel ?? '' });
                                haptic.selection();
                              }}
                            >
                              <Text
                                style={[
                                  styles.chipText,
                                  active && { color: ui.accentText, fontWeight: '700' },
                                ]}
                              >
                                {ag.shortLabel}
                              </Text>
                            </PressableScale>
                          );
                        })}
                      </View>
                    </ScrollView>

                    <Text style={styles.subLabel}>指定模型</Text>
                    <PressableScale
                      style={styles.dropdownTrigger}
                      onPress={() => setOpenModelStepIdx(isModelOpen ? null : idx)}
                    >
                      <Text style={styles.dropdownTriggerText} numberOfLines={1}>
                        {formatModelLabel(step.agentId, step.model)}
                      </Text>
                      <AppIcon
                        name={isModelOpen ? 'chevronDown' : 'chevronRight'}
                        size={15}
                        color={ui.textMuted}
                      />
                    </PressableScale>
                    {isModelOpen && (
                      <View style={styles.dropdownMenu}>
                        {modelPresets.map((m) => {
                          const active = step.model === m.value;
                          return (
                            <PressableScale
                              key={m.id}
                              style={[styles.dropdownItem, active && { backgroundColor: ui.primarySoft }]}
                              onPress={() => {
                                updateStep(idx, { model: m.value });
                                setOpenModelStepIdx(null);
                                haptic.selection();
                              }}
                            >
                              <Text
                                style={[
                                  styles.dropdownItemText,
                                  active && { color: ui.accentText, fontWeight: '700' },
                                ]}
                              >
                                {m.label}
                              </Text>
                              {active && <AppIcon name="check" size={15} color={ui.accentText} />}
                            </PressableScale>
                          );
                        })}
                        <TextInput
                          style={[styles.modalInput, { marginTop: 6, minHeight: 38, paddingVertical: 6 }]}
                          value={step.model}
                          onChangeText={(v) => updateStep(idx, { model: v })}
                          placeholder="或输入自定义模型名（留空跟随默认）"
                          placeholderTextColor={ui.textMuted}
                          autoCapitalize="none"
                          autoCorrect={false}
                        />
                      </View>
                    )}

                    <Text style={styles.subLabel}>工作角色 / 阶段名</Text>
                    <TextInput
                      style={styles.modalInput}
                      value={step.roleTitle}
                      onChangeText={(v) => updateStep(idx, { roleTitle: v })}
                      placeholder="例如：代码库探索 / 核心实现 / 审查与测试"
                      placeholderTextColor={ui.textMuted}
                    />

                    <View style={[styles.rowBetween, { marginTop: 8, marginBottom: 4 }]}>
                      <Text style={[styles.subLabel, { marginTop: 0, marginBottom: 0 }]}>
                        具体工作内容 (Prompt 模板)
                      </Text>
                      <PressableScale
                        onPress={() =>
                          updateStep(idx, {
                            promptTemplate: step.promptTemplate.includes('{{goal}}')
                              ? step.promptTemplate
                              : `${step.promptTemplate}\n{{goal}}`,
                          })
                        }
                      >
                        <Text style={styles.linkText}>+ 插入 {'{{goal}}'}</Text>
                      </PressableScale>
                    </View>
                    <TextInput
                      style={[styles.modalInput, { minHeight: 68, textAlignVertical: 'top' }]}
                      value={step.promptTemplate}
                      onChangeText={(v) => updateStep(idx, { promptTemplate: v })}
                      placeholder="明确描述这一棒需要完成的具体工作、输出格式和验收标准"
                      placeholderTextColor={ui.textMuted}
                      multiline
                    />
                  </View>
                );
              })}
            </Pressable>
          </ScrollView>

          <View style={styles.modalActions}>
            <PressableScale
              style={styles.cancelBtn}
              onPress={() => {
                Keyboard.dismiss();
                setMode('run');
              }}
            >
              <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.textSecondary }]}>返回</Text>
            </PressableScale>
            <PressableScale
              style={[styles.confirmBtn, savingTpl && { opacity: 0.6 }]}
              disabled={savingTpl}
              onPress={handleSaveTemplate}
            >
              {savingTpl ? (
                <ActivityIndicator size="small" color={ui.onPrimary} />
              ) : (
                <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.onPrimary }]}>保存为固定模板</Text>
              )}
            </PressableScale>
          </View>
        </>
      )}
    </Sheet>
  );
}

const createStyles = (ui: UiColors) =>
  StyleSheet.create({
    modalSheet: {
      backgroundColor: ui.surface,
      borderTopLeftRadius: RADIUS.xl,
      borderTopRightRadius: RADIUS.xl,
      paddingHorizontal: SPACING.xl,
      paddingTop: 4,
      paddingBottom: SPACING.xl,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderColor: ui.border,
    },
    rowBetween: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: SPACING.sm,
    },
    rowCenter: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    modalTitle: { ...TYPOGRAPHY.cardTitle, fontSize: 18, color: ui.text },
    modalCloseBtn: {
      width: 32,
      minHeight: 44,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
    },
    modeSwitch: {
      flexDirection: 'row',
      backgroundColor: ui.surfaceElevated,
      borderRadius: RADIUS.md,
      padding: 3,
      marginVertical: SPACING.sm,
      borderWidth: 1,
      borderColor: ui.border,
    },
    modeTab: {
      flex: 1,
      minHeight: 38,
      borderRadius: RADIUS.sm,
      alignItems: 'center',
      justifyContent: 'center',
    },
    modeTabActive: { backgroundColor: ui.surface },
    modeTabText: { fontSize: 13, fontWeight: '600', color: ui.textSecondary },
    modeTabTextActive: { color: ui.accentText, fontWeight: '700' },
    fieldLabel: {
      ...TYPOGRAPHY.caption,
      color: ui.textMuted,
      fontWeight: '700',
      marginTop: SPACING.md,
      marginBottom: 6,
    },
    subLabel: {
      fontSize: 12,
      fontWeight: '600',
      color: ui.textMuted,
      marginTop: 8,
      marginBottom: 4,
    },
    linkText: { color: ui.accentText, fontSize: 12.5, fontWeight: '700' },
    tplCard: {
      backgroundColor: ui.bg,
      borderColor: ui.border,
      borderWidth: 1,
      borderRadius: RADIUS.lg,
      padding: SPACING.md,
      marginBottom: SPACING.sm,
    },
    tplTitle: { fontSize: 15, fontWeight: '700', color: ui.text, flexShrink: 1 },
    customBadge: {
      backgroundColor: ui.primarySoft,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 6,
    },
    customBadgeText: { fontSize: 11, fontWeight: '700', color: ui.accentText },
    smallActionBtn: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 6,
      backgroundColor: ui.surfaceElevated,
    },
    smallActionText: { fontSize: 12, fontWeight: '600', color: ui.textSecondary },
    stepsTimeline: { marginTop: 10, gap: 4 },
    stepPreviewBox: {
      backgroundColor: ui.surface,
      borderRadius: RADIUS.md,
      padding: 10,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: ui.border,
    },
    stepHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexWrap: 'wrap',
    },
    stepNumBadge: {
      width: 20,
      height: 20,
      borderRadius: 10,
      backgroundColor: ui.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    stepNumText: { color: ui.onPrimary, fontSize: 11, fontWeight: '800' },
    stepRoleTitle: { fontSize: 13.5, fontWeight: '700', color: ui.text, flexShrink: 1 },
    agentPill: {
      backgroundColor: ui.surfaceElevated,
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 6,
    },
    agentPillText: { fontSize: 11.5, fontWeight: '700', color: ui.textSecondary },
    modelPill: {
      backgroundColor: ui.primarySoft,
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 6,
      maxWidth: 140,
    },
    modelPillText: { fontSize: 11.5, fontWeight: '600', color: ui.accentText },
    stepPromptPreview: {
      fontSize: 12.5,
      lineHeight: 18,
      color: ui.textMuted,
      marginTop: 5,
    },
    stepArrow: {
      fontSize: 11.5,
      color: ui.textMuted,
      paddingLeft: 10,
      paddingVertical: 3,
      fontWeight: '600',
    },
    stepEditorCard: {
      backgroundColor: ui.bg,
      borderColor: ui.border,
      borderWidth: 1,
      borderRadius: RADIUS.lg,
      padding: SPACING.md,
      marginTop: SPACING.sm,
    },
    stepEditorHeading: { fontSize: 14, fontWeight: '700', color: ui.text },
    chipBtn: {
      paddingHorizontal: 10,
      height: 34,
      borderRadius: RADIUS.sm,
      borderWidth: 1,
      borderColor: ui.border,
      backgroundColor: ui.surface,
      justifyContent: 'center',
    },
    chipText: { fontSize: 13, fontWeight: '500', color: ui.text },
    dropdownTrigger: {
      minHeight: 40,
      borderRadius: RADIUS.md,
      borderWidth: 1,
      borderColor: ui.border,
      backgroundColor: ui.surface,
      paddingHorizontal: 12,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    dropdownTriggerText: { fontSize: 13.5, color: ui.text, fontWeight: '500', flex: 1 },
    dropdownMenu: {
      marginTop: 6,
      backgroundColor: ui.surface,
      borderRadius: RADIUS.md,
      borderWidth: 1,
      borderColor: ui.border,
      padding: 6,
      gap: 4,
    },
    dropdownItem: {
      minHeight: 36,
      borderRadius: RADIUS.sm,
      paddingHorizontal: 10,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    dropdownItemText: { fontSize: 13.5, color: ui.text },
    modalInput: {
      backgroundColor: ui.surface,
      borderColor: ui.border,
      borderWidth: 1,
      borderRadius: RADIUS.md,
      paddingHorizontal: SPACING.md,
      paddingVertical: 9,
      color: ui.text,
      fontSize: 14,
    },
    modalActions: {
      flexDirection: 'row',
      gap: SPACING.sm,
      marginTop: SPACING.lg,
    },
    cancelBtn: {
      flex: 1,
      height: 46,
      borderRadius: RADIUS.md,
      backgroundColor: ui.surfaceElevated,
      alignItems: 'center',
      justifyContent: 'center',
    },
    confirmBtn: {
      flex: 1.5,
      height: 46,
      borderRadius: RADIUS.md,
      backgroundColor: ui.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
