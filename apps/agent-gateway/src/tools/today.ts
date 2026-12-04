import { defineBusinessTool } from "@craftingtable/agent";
import { SkillRegistry } from "@craftingtable/agent-skills";
import {
  defineTool,
  ToolRegistry,
} from "@craftingtable/agent-tools";
import { tool } from "ai";
import { z } from "zod";

type TodayResponse<T> = {
  data: T;
};

type TodayItem = {
  id: string;
  kind: "task" | "event";
  title: string;
  description?: string;
  status: "unplanned" | "planned" | "done";
  startAt?: string;
  endAt?: string;
};

export function createTodayTools(goAPIURL: string) {
  const listToday = createTodayReader(goAPIURL);

  const search = defineBusinessTool({
    name: "today_search",
    version: "1.0.0",
    skillName: "today",
    skillVersion: "1.0.0",
    description: "Search tasks and events for one local calendar day.",
    inputSchema: z.object({
      date: z.string().describe("Local calendar date in YYYY-MM-DD format."),
      timezone: z.string().default("Asia/Shanghai"),
      query: z.string().optional(),
    }),
    execute: async ({ date, timezone, query }) => {
      const items = await listToday(date, timezone);
      const needle = query?.trim().toLocaleLowerCase();
      if (!needle) {
        return { items };
      }
      return {
        items: items.filter((item) =>
          `${item.title}\n${item.description ?? ""}`
            .toLocaleLowerCase()
            .includes(needle),
        ),
      };
    },
  });

  const getItem = defineBusinessTool({
    name: "today_get_item",
    version: "1.0.0",
    skillName: "today",
    skillVersion: "1.0.0",
    description: "Read one task or event by ID from a local calendar day.",
    inputSchema: z.object({
      id: z.string().min(1),
      date: z.string(),
      timezone: z.string().default("Asia/Shanghai"),
    }),
    execute: async ({ id, date, timezone }) => {
      const items = await listToday(date, timezone);
      return { item: items.find((item) => item.id === id) ?? null };
    },
  });

  const summary = defineBusinessTool({
    name: "today_summary",
    version: "1.0.0",
    skillName: "today",
    skillVersion: "1.0.0",
    description: "Summarize counts and items for one local calendar day.",
    inputSchema: z.object({
      date: z.string(),
      timezone: z.string().default("Asia/Shanghai"),
    }),
    execute: async ({ date, timezone }) => {
      const items = await listToday(date, timezone);
      return {
        total: items.length,
        completed: items.filter((item) => item.status === "done").length,
        tasks: items.filter((item) => item.kind === "task").length,
        events: items.filter((item) => item.kind === "event").length,
      };
    },
  });

  return { today_search: search, today_get_item: getItem, today_summary: summary };
}

export function createTodayRuntimeTools(goAPIURL: string): ToolRegistry {
  const listToday = createTodayReader(goAPIURL);
  return new ToolRegistry([
    defineTool({
      name: "today_search",
      version: "1.0.0",
      description: "Search tasks and events for one local calendar day.",
      inputSchema: z.object({
        date: z.string(),
        timezone: z.string().default("Asia/Shanghai"),
        query: z.string().optional(),
      }),
      execute: async ({ date, timezone, query }) => {
        const items = await listToday(
          date,
          timezone ?? "Asia/Shanghai",
        );
        const needle = query?.trim().toLocaleLowerCase();
        return {
          items: needle
            ? items.filter((item) =>
                `${item.title}\n${item.description ?? ""}`
                  .toLocaleLowerCase()
                  .includes(needle),
              )
            : items,
        };
      },
      sideEffect: false,
      idempotent: true,
    }),
    defineTool({
      name: "today_get_item",
      version: "1.0.0",
      description: "Read one task or event by ID from a local calendar day.",
      inputSchema: z.object({
        id: z.string().min(1),
        date: z.string(),
        timezone: z.string().default("Asia/Shanghai"),
      }),
      execute: async ({ id, date, timezone }) => {
        const items = await listToday(
          date,
          timezone ?? "Asia/Shanghai",
        );
        return { item: items.find((item) => item.id === id) ?? null };
      },
      sideEffect: false,
      idempotent: true,
    }),
    defineTool({
      name: "today_summary",
      version: "1.0.0",
      description: "Summarize counts and items for one local calendar day.",
      inputSchema: z.object({
        date: z.string(),
        timezone: z.string().default("Asia/Shanghai"),
      }),
      execute: async ({ date, timezone }) => {
        const items = await listToday(
          date,
          timezone ?? "Asia/Shanghai",
        );
        return {
          total: items.length,
          completed: items.filter((item) => item.status === "done").length,
          tasks: items.filter((item) => item.kind === "task").length,
          events: items.filter((item) => item.kind === "event").length,
        };
      },
      sideEffect: false,
      idempotent: true,
    }),
  ]);
}

export function createTodayRuntimeSkills(
  tools: ToolRegistry,
): SkillRegistry {
  return new SkillRegistry().register(
    {
      name: "today",
      title: "Today",
      description: "Read tasks, events, and daily summaries.",
      version: "1.0.0",
      instructions:
        "Load the today skill before reading the user's calendar. " +
        "Only report data returned by tools.",
      allowedTools: [
        "today_search",
        "today_get_item",
        "today_summary",
      ],
      enabled: true,
    },
    tools,
  );
}

function createTodayReader(goAPIURL: string) {
  return async (date: string, timezone: string) => {
    const url = new URL("/api/v1/today", goAPIURL);
    url.searchParams.set("date", date);
    url.searchParams.set("tz", timezone);
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`today request failed with ${response.status}`);
    }
    const payload = (await response.json()) as TodayResponse<TodayItem[]>;
    return payload.data;
  };
}
