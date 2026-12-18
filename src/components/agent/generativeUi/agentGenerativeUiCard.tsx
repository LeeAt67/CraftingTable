import { useId } from "react";
import { ArrowRight } from "lucide-react";
import {
  parseGenerativeUiInput,
  type GenerativeUiAction,
} from "@craftingtable/agent-protocol";
import { AgentToolPart } from "@/components/agent/agentToolPart";
import { GenerativeUiBlocks } from "@/components/agent/generativeUi/generativeUiBlocks";
import {
  GenerativeUiForm,
  type GenerativeUiFormAction,
} from "@/components/agent/generativeUi/generativeUiForm";
import { Button } from "@/components/ui/button";
import type { AgentToolPart as AgentToolPartModel } from "@/models/agentContracts";

function DisplayActions({
  actions,
  enabled,
  onSendPrompt,
}: {
  actions: GenerativeUiAction[];
  enabled: boolean;
  onSendPrompt?: (prompt: string) => void;
}) {
  if (actions.length === 0) {
    return null;
  }
  return (
    <div className="mt-4 flex min-w-0 flex-wrap gap-2">
      {actions.map((action) => (
        <Button
          key={action.id}
          type="button"
          size="sm"
          variant={action.style === "secondary" ? "outline" : "default"}
          disabled={!enabled || !onSendPrompt}
          onClick={() => onSendPrompt?.(action.prompt)}
          className="min-h-10 max-w-full whitespace-normal"
        >
          <span className="min-w-0 break-words">{action.label}</span>
          <ArrowRight aria-hidden="true" size={14} />
        </Button>
      ))}
    </div>
  );
}

export function AgentGenerativeUiCard({
  part,
  actionsEnabled = true,
  onSendPrompt,
  formEnabled = true,
  onSubmit,
}: {
  part: AgentToolPartModel;
  actionsEnabled?: boolean;
  onSendPrompt?: (prompt: string) => void;
  formEnabled?: boolean;
  onSubmit?: (action: GenerativeUiFormAction) => void;
}) {
  const id = useId();
  const input = parseGenerativeUiInput(part.content.arguments);

  if (!input) {
    return <AgentToolPart part={part} />;
  }

  return (
    <section
      aria-labelledby={`${id}-title`}
      data-generative-ui-root
      className="min-h-24 min-w-0 max-w-full overflow-hidden rounded-lg border border-border/80 bg-surface/65 p-3"
    >
      <h3
        id={`${id}-title`}
        className="min-w-0 break-words text-sm font-semibold leading-6 text-textPrimary"
      >
        {input.title}
      </h3>
      {input.description && (
        <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-textSecondary">
          {input.description}
        </p>
      )}
      {input.mode === "display" ? (
        <>
          <div className="mt-3 min-w-0">
            <GenerativeUiBlocks input={input} />
          </div>
          <DisplayActions
            actions={input.actions ?? []}
            enabled={actionsEnabled}
            onSendPrompt={onSendPrompt}
          />
        </>
      ) : (
        <GenerativeUiForm
          input={input}
          part={part}
          enabled={formEnabled}
          onSubmit={onSubmit}
        />
      )}
    </section>
  );
}
