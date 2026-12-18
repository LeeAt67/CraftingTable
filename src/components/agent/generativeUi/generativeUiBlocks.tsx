import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/utils";
import type {
  GenerativeUiBlock,
  GenerativeUiInput,
} from "@craftingtable/agent-protocol";

function BlockHeading({
  id,
  children,
}: {
  id: string;
  children?: string;
}) {
  if (!children) {
    return null;
  }
  return (
    <h4
      id={id}
      className="min-w-0 break-words text-sm font-semibold leading-5 text-textPrimary"
    >
      {children}
    </h4>
  );
}

function TextBlock({ block }: { block: GenerativeUiBlock }) {
  return (
    <section aria-labelledby={block.title ? `${block.id}-title` : undefined}>
      <BlockHeading id={`${block.id}-title`}>{block.title}</BlockHeading>
      <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-textPrimary">
        {block.text}
      </p>
    </section>
  );
}

function MetricGrid({
  metrics,
}: {
  metrics: NonNullable<GenerativeUiBlock["metrics"]>;
}) {
  return (
    <dl className="mt-2 grid min-w-0 grid-cols-2 gap-2 min-[768px]:grid-cols-3">
      {metrics.map((metric) => (
        <div
          key={metric.id}
          className="min-w-0 rounded-md bg-surfaceSubtle/80 px-2.5 py-2"
        >
          <dt className="break-words text-xs font-medium text-textSecondary">
            {metric.label}
          </dt>
          <dd className="mt-1 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="break-words text-lg font-semibold leading-6 text-textPrimary">
              {metric.value}
            </span>
            {metric.delta && (
              <span className="break-words text-xs text-brand">
                {metric.delta}
              </span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function MetricBlock({ block }: { block: GenerativeUiBlock }) {
  return (
    <section aria-labelledby={block.title ? `${block.id}-title` : undefined}>
      <BlockHeading id={`${block.id}-title`}>{block.title}</BlockHeading>
      <MetricGrid metrics={block.metrics ?? []} />
    </section>
  );
}

function ListBlock({ block }: { block: GenerativeUiBlock }) {
  return (
    <section aria-labelledby={block.title ? `${block.id}-title` : undefined}>
      <BlockHeading id={`${block.id}-title`}>{block.title}</BlockHeading>
      <ul className="mt-2 min-w-0 space-y-2">
        {block.items?.map((item) => (
          <li
            key={item.id}
            className="min-w-0 border-l-2 border-brand/45 pl-3"
          >
            <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
              <p className="min-w-0 break-words text-sm font-medium text-textPrimary">
                {item.label}
              </p>
              {item.value && (
                <p className="min-w-0 break-words text-xs text-textSecondary">
                  {item.value}
                </p>
              )}
            </div>
            {item.description && (
              <p className="mt-0.5 whitespace-pre-wrap break-words text-xs leading-5 text-textSecondary">
                {item.description}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ComparisonBlock({ block }: { block: GenerativeUiBlock }) {
  return (
    <section aria-labelledby={block.title ? `${block.id}-title` : undefined}>
      <BlockHeading id={`${block.id}-title`}>{block.title}</BlockHeading>
      <div className="mt-2 grid min-w-0 grid-cols-1 gap-2 overflow-x-hidden sm:grid-cols-2">
        {block.items?.map((item) => (
          <div
            key={item.id}
            className="min-w-0 rounded-md border border-border/70 bg-background/35 px-3 py-2.5"
          >
            <p className="break-words text-sm font-medium text-textPrimary">
              {item.label}
            </p>
            {item.value && (
              <p className="mt-1 break-words text-xs leading-5 text-brand">
                {item.value}
              </p>
            )}
            {item.description && (
              <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-textSecondary">
                {item.description}
              </p>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

function BarChartContent({
  points,
  label,
}: {
  points: NonNullable<GenerativeUiBlock["points"]>;
  label: string;
}) {
  const max = Math.max(1, ...points.map((point) => point.value));

  return (
    <div
      role="img"
      aria-label={`${label}柱状图`}
      data-generative-ui-chart
      className="mt-3 min-w-0 max-w-full overflow-x-hidden rounded-md bg-surfaceSubtle/70 px-3 pb-2 pt-4"
    >
      <div className="flex h-40 min-w-0 items-end gap-2">
        {points.map((point) => {
          const height = Math.max(6, Math.round((point.value / max) * 96));
          return (
            <div
              key={point.id}
              className="flex min-w-0 flex-1 flex-col items-center justify-end gap-2"
            >
              <span className="max-w-full break-words text-[11px] font-medium text-textPrimary">
                {point.value}
              </span>
              <span
                aria-hidden="true"
                className="w-full max-w-12 rounded-t-sm bg-brand"
                style={{ height: `${height}px` }}
              />
              <span className="max-w-full break-words text-center text-[11px] leading-4 text-textSecondary">
                {point.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function BarChartBlock({ block }: { block: GenerativeUiBlock }) {
  const label = block.title?.trim() || "数据";

  return (
    <section aria-labelledby={block.title ? `${block.id}-title` : undefined}>
      <BlockHeading id={`${block.id}-title`}>{block.title}</BlockHeading>
      <BarChartContent points={block.points ?? []} label={label} />
    </section>
  );
}

function TabsBlock({ block }: { block: GenerativeUiBlock }) {
  const id = useId();
  const views = block.views ?? [];
  const [requestedViewId, setRequestedViewId] = useState(views[0]?.id ?? "");
  const activeView =
    views.find((view) => view.id === requestedViewId) ?? views[0];
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeIndex = activeView
    ? views.findIndex((view) => view.id === activeView.id)
    : -1;
  const panelId = `${id}-panel`;

  if (!activeView) {
    return null;
  }

  const selectView = (index: number) => {
    const view = views[index];
    if (!view) {
      return;
    }
    setRequestedViewId(view.id);
    tabRefs.current[index]?.focus();
  };

  return (
    <section
      aria-labelledby={block.title ? `${block.id}-title` : undefined}
      className="min-w-0"
    >
      <BlockHeading id={`${block.id}-title`}>{block.title}</BlockHeading>
      <div
        role="tablist"
        aria-label={`${block.title || "内容"}视图切换`}
        className="mt-2 flex min-w-0 flex-wrap gap-1 rounded-md bg-surfaceSubtle/75 p-1"
      >
        {views.map((view, index) => {
          const selected = view.id === activeView.id;
          return (
            <Button
              key={view.id}
              ref={(element) => {
                tabRefs.current[index] = element;
              }}
              id={`${id}-tab-${view.id}`}
              type="button"
              role="tab"
              size="sm"
              variant={selected ? "default" : "ghost"}
              aria-selected={selected}
              aria-controls={panelId}
              tabIndex={selected ? 0 : -1}
              onClick={() => setRequestedViewId(view.id)}
              onKeyDown={(event) => {
                let nextIndex: number | null = null;
                if (event.key === "ArrowRight") {
                  nextIndex = (index + 1) % views.length;
                } else if (event.key === "ArrowLeft") {
                  nextIndex = (index - 1 + views.length) % views.length;
                } else if (event.key === "Home") {
                  nextIndex = 0;
                } else if (event.key === "End") {
                  nextIndex = views.length - 1;
                }
                if (nextIndex === null) {
                  return;
                }
                event.preventDefault();
                selectView(nextIndex);
              }}
              className="min-h-9 min-w-0 whitespace-normal px-2.5 text-center"
            >
              <span className="break-words">{view.label}</span>
            </Button>
          );
        })}
      </div>
      <div
        id={panelId}
        role="tabpanel"
        aria-labelledby={`${id}-tab-${activeView.id}`}
        tabIndex={0}
        className="mt-3 min-w-0 rounded-md border border-border/60 bg-background/30 px-3 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
      >
        {activeView.title && (
          <h5 className="min-w-0 break-words text-sm font-semibold leading-5 text-textPrimary">
            {activeView.title}
          </h5>
        )}
        {activeView.text && (
          <p
            className={cn(
              "whitespace-pre-wrap break-words text-sm leading-6 text-textPrimary",
              activeView.title && "mt-1",
            )}
          >
            {activeView.text}
          </p>
        )}
        {activeView.metrics && <MetricGrid metrics={activeView.metrics} />}
        {activeView.items && (
          <ul className="mt-2 min-w-0 space-y-2">
            {activeView.items.map((item) => (
              <li
                key={item.id}
                className="min-w-0 border-l-2 border-brand/45 pl-3"
              >
                <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
                  <p className="min-w-0 break-words text-sm font-medium text-textPrimary">
                    {item.label}
                  </p>
                  {item.value && (
                    <p className="min-w-0 break-words text-xs text-textSecondary">
                      {item.value}
                    </p>
                  )}
                </div>
                {item.description && (
                  <p className="mt-0.5 whitespace-pre-wrap break-words text-xs leading-5 text-textSecondary">
                    {item.description}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
        {activeView.points && (
          <BarChartContent
            points={activeView.points}
            label={activeView.title || activeView.label}
          />
        )}
        {activeView.caption && (
          <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-5 text-textSecondary">
            {activeView.caption}
          </p>
        )}
      </div>
      {block.caption && (
        <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-5 text-textSecondary">
          {block.caption}
        </p>
      )}
    </section>
  );
}

function QuizBlock({ block }: { block: GenerativeUiBlock }) {
  const id = useId();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const selected = block.options?.find((option) => option.id === selectedId);
  const correct = selected?.isCorrect === true;

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="min-w-0 rounded-md bg-surfaceSubtle/70 px-3 py-3"
    >
      <BlockHeading id={`${id}-title`}>
        {block.title || "小测验"}
      </BlockHeading>
      <fieldset className="relative mt-2 min-w-0 space-y-2">
        <legend className="sr-only">选择答案</legend>
        {block.options?.map((option) => (
          <label
            key={option.id}
            htmlFor={`${id}-option-${option.id}`}
            className={cn(
              "flex min-h-11 min-w-0 cursor-pointer items-start gap-2 rounded-md border px-3 py-2.5",
              selectedId === option.id
                ? "border-brand/60 bg-brandSoft/55"
                : "border-border/70 bg-background/35",
            )}
          >
            <input
              id={`${id}-option-${option.id}`}
              type="radio"
              name={`${id}-quiz`}
              value={option.id}
              checked={selectedId === option.id}
              onChange={() => {
                setSelectedId(option.id);
                setRevealed(false);
              }}
              className="mt-1 size-4 shrink-0 accent-brand"
            />
            <span className="min-w-0 flex-1 break-words text-sm leading-5 text-textPrimary">
              {option.label}
            </span>
          </label>
        ))}
      </fieldset>
      <Button
        type="button"
        size="sm"
        disabled={!selectedId || revealed}
        onClick={() => setRevealed(true)}
        className="mt-3 min-h-9"
      >
        提交答案
      </Button>
      {revealed && selected && (
        <div aria-live="polite" className="mt-2 min-w-0">
          <p
            className={cn(
              "text-sm font-semibold",
              correct ? "text-brand" : "text-destructive",
            )}
          >
            {correct ? "回答正确" : "回答错误"}
          </p>
          {block.text && (
            <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-textSecondary">
              {block.text}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function renderBlock(block: GenerativeUiBlock, index: number) {
  switch (block.kind) {
    case "text":
      return <TextBlock key={`${block.id}-${index}`} block={block} />;
    case "metric":
      return <MetricBlock key={`${block.id}-${index}`} block={block} />;
    case "list":
      return <ListBlock key={`${block.id}-${index}`} block={block} />;
    case "comparison":
      return <ComparisonBlock key={`${block.id}-${index}`} block={block} />;
    case "bar_chart":
      return <BarChartBlock key={`${block.id}-${index}`} block={block} />;
    case "quiz":
      return <QuizBlock key={`${block.id}-${index}`} block={block} />;
    case "tabs":
      return <TabsBlock key={`${block.id}-${index}`} block={block} />;
  }
}

export function GenerativeUiBlocks({ input }: { input: GenerativeUiInput }) {
  return (
    <div className="min-w-0 space-y-4">
      {input.blocks?.map(renderBlock)}
    </div>
  );
}
