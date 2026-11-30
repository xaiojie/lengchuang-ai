"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Check, Copy, Cpu, LoaderCircle, Plus, Search, Sparkles, Wand2, X } from "lucide-react";
import DeepSeekIcon from "@lobehub/icons/es/DeepSeek/components/Color";
import KimiIcon from "@lobehub/icons/es/Kimi/components/Color";
import type { ShowcaseCase } from "@/components/landing/gallery-data";

export interface WorkspaceCaseItem extends ShowcaseCase {
  models: { provider: "deepseek" | "moonshotai"; name: string }[];
  stack: string;
  coverBg?: string;
}

const workspaceCases: WorkspaceCaseItem[] = [
  {
    id: "jianxu-atelier",
    title: "间序 JIANXU · 室内与品牌设计工作室官网",
    category: "品牌官网",
    summary: "极简建筑美学官网，涵盖精选作品集筛选、项目详情弹窗、设计服务流程展示与在线预约咨询表单。",
    prompt: "给一家室内与品牌设计工作室做极简高级的官网，包含精选作品集筛选、项目详情弹窗、服务流程介绍与在线预约表单。",
    image: "/cases/jianxu-atelier.jpg",
    coverBg: "#f5f2eb",
    models: [
      { provider: "moonshotai", name: "Kimi K3.1 Pro" },
      { provider: "deepseek", name: "DeepSeek V4.1 Flash" },
    ],
    stack: "React + Tailwind v4 + Express + SQLite",
  },
  {
    id: "qingzhou-studio",
    title: "轻舟 QINGZHOU · 项目报价与收款管理工作台",
    category: "效率工作台",
    summary: "面向独立开发者与设计工作室的全栈经营台，包含回款潮汐趋势图、分期里程碑收款跟踪与可打印报价单生成器。",
    prompt:
      "为独立开发者和设计工作室做一个极简现代风的「轻舟 · 项目报价与收款管理工作台」。视觉参考 Linear / Stripe 风格，清爽浅色背景搭配细腻边框、靛蓝主色和清晰的财务状态徽标。功能需包含：\n\n顶部经营概览：实时汇总本月已到账金额、待收尾款、进行中项目数与平均回款率，并配备近 6 个月“应收 vs 实收”趋势图表（使用 Recharts）；\n客户项目与分期里程碑管理：支持新建项目、按状态（洽谈中/进行中/待结款/已完成）筛选和搜索，展开项目可管理多个收款阶段（如定金、中期款、尾款），一键标记“已到账”后自动同步更新顶部营收统计与图表；\n交互式快速报价单生成器：可勾选或自定义服务条目、人天与单价，实时计算含税/不含税总价，支持保存为报价记录并生成排版精美的“客户报价单预览弹窗”（支持一键打印/导出）；\n所有项目、收款节点与报价记录均通过 Express + SQLite 真实持久化保存，首次启动自动预置 4 个真实感中文工作室项目与近 6 个月收款演示数据。",
    image: "/cases/qingzhou-studio.jpg",
    coverBg: "#f8f9fc",
    models: [
      { provider: "moonshotai", name: "Kimi K3.1 Pro" },
      { provider: "moonshotai", name: "Kimi K2.7 Code 高速版" },
    ],
    stack: "React + Recharts + Express + SQLite",
  },
  {
    id: "soundfield-mixer",
    title: "声境 SOUNDFIELD · 拟物氛围音景与专注混音台",
    category: "交互创意",
    summary: "参考 Teenage Engineering 硬件美学的交互混音台，内置 Canvas 实时声学画布、6 轨纯 Web Audio 白噪音合成、专注番茄钟与持久化配方库。",
    prompt:
      "做一个极具工业设计美学的交互创意全栈应用：「声境 SOUNDFIELD · 拟物氛围音景与专注混音台」。\n\n【视觉与美学风格】\n参考 Teenage Engineering 与博朗（Dieter Rams）的实体音频硬件美学：\n- 整体采用温润的哑光机身灰白底色（#F3F2EE）、精密 1px 金属接缝边框、细微拟物立体按键阴影，搭配标志性的信号橙（#FF4F17）指示灯与深炭黑（#18181B）主显示屏；\n- 布局干净克制，具备强烈的高级仪器感，数字与刻度使用等宽字体，确保 1440px 宽屏首屏一眼惊艳、信息层次清晰。\n\n【核心交互创意功能】\n1. 实时声学可视化舞台（HTML5 Canvas）：顶部宽屏暗色示波器/流体声景画布，根据当前开启的音轨音量与频率实时呈现柔和流动的地形波纹与微光粒子，并随场景切换色温氛围，左上角显示当前场景名、活跃音轨数与总输出电平表；\n2. 6 轨纯代码合成白噪音混音台（原生 Web Audio API，严禁依赖外部 mp3 链接）：\n   - 内置 6 个独立拟物音轨模块：梅雨屋檐、冬夜壁炉、林间山风、夜行电车、海岸潮汐、冥想颂钵；\n   - 每个音轨都有带橙色 LED 指示灯的实体开关、可拖拽调节的垂直推子（实时显示 0-100 刻度与音轨活性）以及音色明暗/空间氛围微调旋钮；\n   - 点击顶部主播放键即可真实发声并实时混音（妥善处理浏览器 AudioContext 自动播放解锁与平滑淡入淡出，无爆音）；\n3. 沉浸式专注番茄钟：集成在硬件面板中的极简数字计时器（支持 25 / 45 / 60 分钟切换、开始/暂停/重置），倒计时结束时用 Web Audio 合成一声轻柔的颂钵余韵提示；\n4. 氛围配方库与全栈持久化（Express + SQLite）：\n   - 底部展示「灵感音景配方库」，首次启动自动预置 6 套高氛围感中文场景预设（如“梅雨书房”、“雪夜炉火”、“京都竹林”、“深夜末班车”、“海边独白”、“晨光冥想”），支持按标签筛选、一键平滑载入所有推子参数、点赞收藏；\n   - 支持将当前自定义混音参数命名、打标签并保存为新配方到 SQLite 数据库，刷新页面后完整保留，也支持删除自定义配方。",
    image: "/cases/soundfield-mixer.jpg",
    coverBg: "#f3f2ee",
    models: [{ provider: "deepseek", name: "DeepSeek V4.1 Flash" }],
    stack: "React + Web Audio API + Canvas + Express + SQLite",
  },
];

const groups = [
  { id: "all", label: "全部案例", categories: null },
  { id: "brand", label: "品牌官网", categories: ["品牌官网"] },
  { id: "commerce", label: "商业系统", categories: ["商业系统", "会员点单"] },
  { id: "saas", label: "效率与看板", categories: ["效率工作台", "数据看板"] },
  { id: "creative", label: "交互创意", categories: ["交互创意"] },
] as const;

type GroupId = (typeof groups)[number]["id"];

function ModelBadgeIcon({ provider }: { provider: "deepseek" | "moonshotai" }) {
  const Icon = provider === "moonshotai" ? KimiIcon : DeepSeekIcon;
  return <Icon size={13} aria-hidden="true" />;
}

export function WorkspaceCases({
  creating,
  onUsePrompt,
  onQuickCreate,
}: {
  creating: boolean;
  onUsePrompt: (prompt: string) => void;
  onQuickCreate: (item: ShowcaseCase) => Promise<void>;
}) {
  const [group, setGroup] = useState<GroupId>("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<WorkspaceCaseItem | null>(null);
  const [launchingId, setLaunchingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = dialog.current;
    if (!selected || !el) return;
    el.showModal();
    return () => el.close();
  }, [selected]);

  const visible = useMemo(() => {
    const current = groups.find((item) => item.id === group) ?? groups[0];
    const q = query.trim().toLowerCase();
    return workspaceCases.filter((item) => {
      if (current.categories && !(current.categories as readonly string[]).includes(item.category)) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.prompt.toLowerCase().includes(q) ||
        item.models.some((m) => m.name.toLowerCase().includes(q))
      );
    });
  }, [group, query]);

  async function launch(item: WorkspaceCaseItem) {
    if (creating || launchingId) return;
    setLaunchingId(item.id);
    try {
      await onQuickCreate(item);
      setSelected(null);
    } finally {
      setLaunchingId(null);
    }
  }

  async function copyPrompt(id: string, prompt: string) {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <section className="ws-profile ws-cases-page" aria-label="案例库">
      <div className="ws-projects-head">
        <div>
          <div className="ws-projects-title-row">
            <h1>案例库</h1>
            <span className="ws-projects-count">{workspaceCases.length} 个实测精品案例</span>
          </div>
          <p className="ws-sublead">所有案例均由棱创AI 全栈沙箱真实生成，公开完整提示词与使用模型，可一键做同款或填入改写。</p>
        </div>
        <div className="ws-projects-toolbar">
          <label className="ws-project-search">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              aria-label="搜索案例、提示词或模型"
              placeholder="搜索案例、模型或关键词…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <Link className="ws-primary" href="/workspace" prefetch={false}>
            <Plus size={15} />
            新建空白应用
          </Link>
        </div>
      </div>

      <div className="ws-cases-filters" role="group" aria-label="按分类筛选案例">
        {groups.map((item) => {
          const count = item.categories
            ? workspaceCases.filter((c) => (item.categories as readonly string[]).includes(c.category)).length
            : workspaceCases.length;
          return (
            <button
              key={item.id}
              type="button"
              className="ws-cases-filter"
              aria-pressed={group === item.id}
              onClick={() => setGroup(item.id)}
            >
              <span>{item.label}</span>
              <small>{count}</small>
            </button>
          );
        })}
      </div>

      {!visible.length ? (
        <div className="ws-box ws-projects-empty">
          <h2>该分类下暂无上架案例</h2>
          <p>更多实测全栈案例正在陆续上架中，你可以查看全部案例或直接新建空白应用。</p>
          <button
            type="button"
            className="ws-outlined"
            onClick={() => {
              setQuery("");
              setGroup("all");
            }}
          >
            查看全部案例
          </button>
        </div>
      ) : (
        <div className="ws-cases-grid">
          {visible.map((item) => {
            const busy = launchingId === item.id;
            const copied = copiedId === item.id;
            return (
              <article key={item.id} className="ws-case-card is-real-case">
                <button
                  type="button"
                  className="ws-case-cover"
                  style={item.coverBg ? { backgroundColor: item.coverBg } : undefined}
                  aria-label={`预览 ${item.title} 案例`}
                  onClick={() => setSelected(item)}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={item.image} alt={item.title} width={1040} height={650} loading="lazy" decoding="async" />
                  <span className="ws-case-badge">{item.category}</span>
                </button>
                <div className="ws-case-body">
                  <h2>{item.title}</h2>
                  <div className="ws-case-models" aria-label="使用模型">
                    <span className="ws-case-model-label">
                      <Cpu size={12} aria-hidden="true" />
                      模型
                    </span>
                    {item.models.map((m) => (
                      <span key={m.name} className="ws-case-model-chip">
                        <ModelBadgeIcon provider={m.provider} />
                        {m.name}
                      </span>
                    ))}
                  </div>
                  <p>{item.summary}</p>
                  <div className="ws-case-prompt-box">
                    <div className="ws-case-prompt-head">
                      <span>完整提示词</span>
                      <button
                        type="button"
                        className="ws-case-copy-btn"
                        onClick={() => void copyPrompt(item.id, item.prompt)}
                        title="复制提示词"
                      >
                        {copied ? <Check size={12} /> : <Copy size={12} />}
                        {copied ? "已复制" : "复制"}
                      </button>
                    </div>
                    <p className="ws-case-prompt-text">“{item.prompt}”</p>
                  </div>
                  <div className="ws-case-actions">
                    <button
                      type="button"
                      className="ws-outlined"
                      disabled={creating || Boolean(launchingId)}
                      onClick={() => onUsePrompt(item.prompt)}
                    >
                      <Wand2 size={13} aria-hidden="true" />
                      填入改写
                    </button>
                    <button
                      type="button"
                      className="ws-primary"
                      disabled={creating || Boolean(launchingId)}
                      onClick={() => void launch(item)}
                    >
                      {busy ? <LoaderCircle size={13} className="ws-spin" aria-hidden="true" /> : <Sparkles size={13} aria-hidden="true" />}
                      {busy ? "创建中…" : "一键做同款"}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {selected && (
        <dialog
          ref={dialog}
          className="ws-dialog ws-case-modal"
          aria-labelledby="ws-case-modal-title"
          onCancel={(e) => {
            e.preventDefault();
            if (!launchingId) setSelected(null);
          }}
          onClick={(e) => {
            if (e.target === dialog.current && !launchingId) setSelected(null);
          }}
        >
          <div className="ws-case-modal-inner">
            <button
              type="button"
              className="ws-dialog-x"
              aria-label="关闭案例详情"
              disabled={Boolean(launchingId)}
              onClick={() => setSelected(null)}
            >
              <X size={18} />
            </button>
            <div
              className="ws-case-modal-media"
              style={selected.coverBg ? { backgroundColor: selected.coverBg } : undefined}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={selected.image} alt={`${selected.title} 界面预览`} width={1040} height={650} />
            </div>
            <div className="ws-case-modal-content">
              <span className="ws-kicker">{selected.category} · {selected.stack}</span>
              <h2 id="ws-case-modal-title">{selected.title}</h2>
              <div className="ws-case-models">
                <span className="ws-case-model-label">
                  <Cpu size={12} aria-hidden="true" />
                  生成模型
                </span>
                {selected.models.map((m) => (
                  <span key={m.name} className="ws-case-model-chip">
                    <ModelBadgeIcon provider={m.provider} />
                    {m.name}
                  </span>
                ))}
              </div>
              <p>{selected.summary}</p>
              <div className="ws-case-modal-prompt">
                <div className="ws-case-prompt-head">
                  <strong>完整提示词</strong>
                  <button
                    type="button"
                    className="ws-case-copy-btn"
                    onClick={() => void copyPrompt(selected.id, selected.prompt)}
                  >
                    {copiedId === selected.id ? <Check size={12} /> : <Copy size={12} />}
                    {copiedId === selected.id ? "已复制" : "复制提示词"}
                  </button>
                </div>
                <blockquote>“{selected.prompt}”</blockquote>
              </div>
              <div className="ws-buttons">
                <button
                  type="button"
                  className="ws-outlined"
                  disabled={creating || Boolean(launchingId)}
                  onClick={() => {
                    const p = selected.prompt;
                    setSelected(null);
                    onUsePrompt(p);
                  }}
                >
                  <Wand2 size={14} aria-hidden="true" />
                  填入需求框微调
                </button>
                <button
                  type="button"
                  className="ws-primary"
                  disabled={creating || Boolean(launchingId)}
                  onClick={() => void launch(selected)}
                >
                  {launchingId === selected.id ? (
                    <LoaderCircle size={14} className="ws-spin" aria-hidden="true" />
                  ) : (
                    <ArrowUpRight size={15} aria-hidden="true" />
                  )}
                  {launchingId === selected.id ? "正在创建项目…" : "直接以此模板开始"}
                </button>
              </div>
            </div>
          </div>
        </dialog>
      )}
    </section>
  );
}
