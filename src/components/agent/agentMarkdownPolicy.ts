import { createElement, type ComponentPropsWithoutRef } from "react";
import type { Components, Options } from "react-markdown";
import rehypeKatex from "rehype-katex";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remend from "remend";

const allowedUrlProtocols = new Set(["http:", "https:", "mailto:"]);
const mathClassNames = ["math", "math-inline", "math-display"];

export const agentMarkdownSanitizeSchema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    div: [
      ...(defaultSchema.attributes?.div ?? []),
      ["className", ...mathClassNames],
    ],
    span: [
      ...(defaultSchema.attributes?.span ?? []),
      ["className", ...mathClassNames],
    ],
  },
} satisfies typeof defaultSchema;

export function safeAgentMarkdownUrl(url: string): string {
  const candidate = url.trim();
  if (!candidate) {
    return "";
  }

  try {
    const parsed = new URL(candidate);
    return allowedUrlProtocols.has(parsed.protocol) ? candidate : "";
  } catch {
    return "";
  }
}

export function completeStreamingMarkdown(text: string): string {
  return remend(text, {
    bold: true,
    italic: true,
    boldItalic: true,
    inlineCode: true,
    strikethrough: true,
    links: true,
    images: true,
    katex: true,
    inlineKatex: true,
    singleTilde: true,
    setextHeadings: true,
  });
}

export function normalizeLegacyAdjacentBold(text: string): string {
  return text
    .split(/(```[\s\S]*?```|`[^`\n]+`)/g)
    .map((segment, index) =>
      index % 2 === 0
        ? segment
            .replace(/\*\*\*\*/g, "**\n\n**")
            .replace(
              /(\*\*[^*\n]+\*\*)(?=[\u3400-\u9fffA-Za-z0-9])/g,
              "$1 ",
            )
        : segment,
    )
    .join("");
}

type LinkProps = ComponentPropsWithoutRef<"a">;
type ImageProps = ComponentPropsWithoutRef<"img">;
type TableProps = ComponentPropsWithoutRef<"table">;

export const agentMarkdownComponents: Components = {
  a: ({ href, children, node: _node, ...props }: LinkProps & { node?: unknown }) => {
    const safeHref = safeAgentMarkdownUrl(href ?? "");
    if (!safeHref) {
      return createElement("span", null, children);
    }
    return createElement(
      "a",
      {
        ...props,
        href: safeHref,
        target: "_blank",
        rel: "noopener noreferrer",
      },
      children,
    );
  },
  img: ({ alt, node: _node, ..._props }: ImageProps & { node?: unknown }) =>
    createElement(
      "span",
      { className: "agent-markdown-blocked-image" },
      alt ? `图片已隐藏：${alt}` : "图片已隐藏",
    ),
  table: ({ children, node: _node, ...props }: TableProps & { node?: unknown }) =>
    createElement(
      "div",
      { className: "agent-markdown-table-scroll", tabIndex: 0 },
      createElement("table", props, children),
    ),
};

export const agentMarkdownRemarkPlugins = [
  remarkGfm,
  remarkMath,
  remarkBreaks,
] satisfies NonNullable<Options["remarkPlugins"]>;

export const agentMarkdownRehypePlugins = [
  [rehypeSanitize, agentMarkdownSanitizeSchema],
  [
    rehypeKatex,
    {
      throwOnError: false,
      strict: "warn",
      trust: false,
      maxExpand: 1000,
    },
  ],
] satisfies NonNullable<Options["rehypePlugins"]>;
