import { useState, type FormEvent, type KeyboardEvent } from "react";
import { ArrowUp, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PixelCatMark } from "@/components/icons";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/components/utils";

type AgentComposerProps = {
  disabled?: boolean;
  isStreaming: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
};

export function AgentComposer({
  disabled = false,
  isStreaming,
  onSend,
  onStop,
}: AgentComposerProps) {
  const [text, setText] = useState("");
  const [isComposing, setIsComposing] = useState(false);

  const submit = () => {
    const normalized = text.trim();
    if (!normalized || disabled || isStreaming) {
      return;
    }
    setText("");
    onSend(normalized);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submit();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key !== "Enter" ||
      event.shiftKey ||
      isComposing ||
      event.nativeEvent.isComposing
    ) {
      return;
    }
    event.preventDefault();
    submit();
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="mx-auto w-full max-w-[780px] px-3 pb-4 pt-2 min-[768px]:px-5 min-[768px]:pb-6"
    >
      <div className="overflow-hidden rounded-xl border border-border bg-surface shadow-[0_6px_18px_rgba(47,43,38,0.06)] transition-[border-color,box-shadow] focus-within:border-brand/60 focus-within:shadow-[0_8px_24px_rgba(47,43,38,0.08)] dark:shadow-[0_10px_32px_rgba(0,0,0,0.28)]">
        <Textarea
          value={text}
          aria-label="发送给 Agent"
          placeholder="例如：把这些笔记整理成一份周报"
          disabled={disabled}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={handleKeyDown}
          onCompositionStart={() => setIsComposing(true)}
          onCompositionEnd={() => setIsComposing(false)}
          className="min-h-[88px] resize-none border-0 bg-transparent px-4 py-3 text-sm leading-6 shadow-none focus-visible:outline-none focus-visible:ring-0"
        />
        <div className="flex items-center justify-between gap-3 px-2.5 pb-2.5">
          <span
            aria-label={isStreaming ? "Agent 正在生成" : "Agent 已就绪"}
            title={isStreaming ? "Agent 正在生成" : "Agent 已就绪"}
            className="inline-flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-textSecondary"
          >
            <PixelCatMark className="h-[13px] w-auto shrink-0" />
            <span
              aria-hidden="true"
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                isStreaming ? "animate-pulse bg-brand" : "bg-success",
              )}
            />
          </span>
          <Button
            type={isStreaming ? "button" : "submit"}
            variant={isStreaming ? "outline" : "default"}
            size="icon"
            aria-label={isStreaming ? "停止" : "发送"}
            title={isStreaming ? "停止" : "发送"}
            disabled={disabled}
            onClick={isStreaming ? onStop : undefined}
            className="size-8 shrink-0 rounded-full p-0"
          >
            {isStreaming ? (
              <Square aria-hidden="true" size={13} fill="currentColor" />
            ) : (
              <ArrowUp aria-hidden="true" size={18} strokeWidth={2} />
            )}
          </Button>
        </div>
      </div>
    </form>
  );
}
