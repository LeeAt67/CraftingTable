import { createServer } from "node:http";

const port = Number.parseInt(process.env.FAKE_AGENT_PORT ?? "3201", 10);

function chunk(content) {
  return `data: ${JSON.stringify({
    choices: [{ delta: { content } }],
  })}\n\n`;
}

function toolCallChunk(fragment) {
  return `data: ${JSON.stringify({
    choices: [{ delta: { tool_calls: [{ index: 0, ...fragment }] } }],
  })}\n\n`;
}

function writeChunk(response, content) {
  if (response.writableEnded || response.destroyed) {
    return false;
  }
  response.write(chunk(content));
  return true;
}

function finish(response) {
  if (response.writableEnded || response.destroyed) {
    return;
  }
  response.write(
    `data: ${JSON.stringify({
      choices: [{ delta: {}, finish_reason: "stop" }],
    })}\n\n`,
  );
  response.end("data: [DONE]\n\n");
}

function finishToolCall(response) {
  if (response.writableEnded || response.destroyed) {
    return;
  }
  response.write(
    `data: ${JSON.stringify({
      choices: [{ delta: {}, finish_reason: "tool_calls" }],
    })}\n\n`,
  );
  response.end("data: [DONE]\n\n");
}

let callSequence = 0;

function streamToolCall(response, toolName, argumentsValue) {
  callSequence += 1;
  const providerCallId = `fake-call-${callSequence}`;
  const argumentsText = JSON.stringify(argumentsValue);
  const split = Math.ceil(argumentsText.length / 2);
  response.write(
    toolCallChunk({
      id: providerCallId,
      type: "function",
      function: {
        name: toolName,
        arguments: argumentsText.slice(0, split),
      },
    }),
  );
  response.write(
    toolCallChunk({
      function: { arguments: argumentsText.slice(split) },
    }),
  );
  finishToolCall(response);
}

const questions = [
  {
    trigger: "问答单选测试",
    question: {
      type: "single_select",
      question: "请选择这次的发布方式",
      allowCustom: true,
      options: [
        { id: "publish-now", label: "立即发布", description: "马上对外发布" },
        { id: "publish-later", label: "稍后发布", description: "先保存为草稿" },
      ],
      placeholder: "补充发布说明",
    },
  },
  {
    trigger: "问答多选测试",
    question: {
      type: "multi_select",
      question: "请选择需要通知的渠道",
      allowCustom: true,
      minSelections: 1,
      maxSelections: 3,
      options: [
        { id: "channel-mail", label: "邮件" },
        { id: "channel-im", label: "站内信" },
        { id: "channel-push", label: "推送" },
      ],
      placeholder: "补充其他通知方式",
    },
  },
  {
    trigger: "问答文本测试",
    question: {
      type: "text",
      question: "请补充本次发布的说明",
      allowCustom: true,
      placeholder: "请输入发布说明",
    },
  },
  {
    trigger: "问答跳过测试",
    question: {
      type: "single_select",
      question: "是否继续处理这条待办？",
      allowCustom: true,
      options: [
        { id: "continue-task", label: "继续处理" },
        { id: "pause-task", label: "暂停处理" },
      ],
    },
  },
  {
    trigger: "问答刷新测试",
    question: {
      type: "single_select",
      question: "刷新后请选择恢复方式",
      allowCustom: true,
      options: [
        { id: "restore-resume", label: "继续执行" },
        { id: "restore-abort", label: "放弃执行" },
      ],
    },
  },
  {
    trigger: "问答停止测试",
    question: {
      type: "single_select",
      question: "停止测试：请选择下一步",
      allowCustom: true,
      options: [
        { id: "stop-proceed", label: "继续下一步" },
        { id: "stop-hold", label: "保持等待" },
      ],
    },
  },
];

const generativeUiDisplay = {
  version: "1",
  mode: "display",
  title: "收入与计划概览",
  description: "以下为示例数据，用于验证受控声明式卡片。",
  blocks: [
    {
      kind: "metric",
      id: "income-expense",
      title: "本月收支",
      metrics: [
        {
          id: "monthly-income",
          label: "本月收入",
          value: "¥18,000",
          delta: "较上月 +8%",
        },
        {
          id: "monthly-expense",
          label: "本月支出",
          value: "¥9,500",
          delta: "较上月 -3%",
        },
      ],
    },
    {
      kind: "comparison",
      id: "plan-comparison",
      title: "计划比较",
      items: [
        { id: "stable", label: "稳健方案", value: "优先保留结余" },
        { id: "growth", label: "增长方案", value: "增加投入" },
      ],
    },
    {
      kind: "bar_chart",
      id: "monthly-income-chart",
      title: "月收入",
      points: [
        { id: "salary", label: "工资", value: 12000 },
        { id: "side-business", label: "副业", value: 4000 },
        { id: "other", label: "其他", value: 2000 },
      ],
    },
    {
      kind: "quiz",
      id: "income-quiz",
      title: "小测验",
      text: "收入大于支出。",
      options: [
        { id: "true", label: "正确", isCorrect: true },
        { id: "false", label: "错误" },
      ],
    },
  ],
  actions: [
    {
      kind: "send_prompt",
      id: "further-planning",
      label: "进一步规划",
      prompt: "请进一步规划收入与支出",
    },
  ],
};

const generativeUiLocalInteraction = {
  version: "1",
  mode: "display",
  title: "按月收入概览",
  description: "以下月份数据已包含在卡片中，可本地切换。",
  blocks: [
    {
      kind: "tabs",
      id: "monthly-income-tabs",
      title: "选择月份",
      caption: "切换只更新当前卡片，不会发送消息。",
      views: [
        {
          id: "may",
          label: "5 月",
          title: "5 月收入",
          text: "5 月收入保持稳定。",
          metrics: [
            {
              id: "may-income",
              label: "总收入",
              value: "¥12.8 万",
              delta: "+6.2%",
            },
          ],
          points: [
            { id: "may-salary", label: "工资", value: 10 },
            { id: "may-side", label: "副业", value: 2.8 },
          ],
        },
        {
          id: "june",
          label: "6 月",
          title: "6 月收入",
          text: "6 月副业收入提升。",
          metrics: [
            {
              id: "june-income",
              label: "总收入",
              value: "¥14.2 万",
              delta: "+10.9%",
            },
          ],
          points: [
            { id: "june-salary", label: "工资", value: 10 },
            { id: "june-side", label: "副业", value: 4.2 },
          ],
        },
      ],
    },
  ],
};

const generativeUiForm = {
  version: "1",
  mode: "form",
  title: "创建周报",
  description: "填写后继续当前 Agent 运行",
  fields: [
    {
      type: "text",
      id: "topic",
      label: "主题",
      required: true,
      maxLength: 50,
    },
    {
      type: "number",
      id: "days",
      label: "天数",
      required: true,
      min: 1,
      max: 7,
    },
    {
      type: "select",
      id: "channel",
      label: "渠道",
      required: true,
      options: [
        { id: "web", label: "网页" },
        { id: "email", label: "邮件" },
      ],
    },
    {
      type: "multiselect",
      id: "topics",
      label: "关注主题",
      required: true,
      options: [
        { id: "work", label: "工作" },
        { id: "life", label: "生活" },
      ],
    },
    {
      type: "toggle",
      id: "notify",
      label: "发送总结",
    },
  ],
  submitLabel: "提交周报",
  skipLabel: "稍后填写",
  allowSkip: true,
};

function latestToolMessage(messages) {
  let lastUserIndex = -1;
  messages.forEach((message, index) => {
    if (message.role === "user") {
      lastUserIndex = index;
    }
  });
  for (let index = messages.length - 1; index > lastUserIndex; index -= 1) {
    if (messages[index]?.role === "tool") {
      return messages[index];
    }
  }
  return null;
}

function toolNameForMessage(messages, toolMessage) {
  if (!toolMessage || typeof toolMessage.tool_call_id !== "string") {
    return "";
  }
  for (const message of [...messages].reverse()) {
    if (message.role !== "assistant" || !Array.isArray(message.tool_calls)) {
      continue;
    }
    const call = message.tool_calls.find(
      (candidate) => candidate.id === toolMessage.tool_call_id,
    );
    if (call && typeof call.function?.name === "string") {
      return call.function.name;
    }
  }
  return "";
}

function hasTool(payload, name) {
  return Array.isArray(payload.tools) && payload.tools.some((tool) => {
    return tool?.function?.name === name || tool?.name === name;
  });
}

function latestToolOutcome(messages) {
  const toolMessage = latestToolMessage(messages);
  if (!toolMessage || typeof toolMessage.content !== "string") {
    return null;
  }

  let parsed;
  try {
    parsed = JSON.parse(toolMessage.content);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return null;
  }

  const candidate =
    typeof parsed.result === "object" && parsed.result !== null
      ? parsed.result
      : parsed;
  const toolName = toolNameForMessage(messages, toolMessage);
  if (
    toolName === "render_ui" &&
    (candidate.status === "displayed" ||
      candidate.status === "submitted" ||
      candidate.status === "skipped")
  ) {
    return {
      toolName,
      status: candidate.status,
      fields: Array.isArray(candidate.fields) ? candidate.fields : [],
    };
  }
  if (candidate.status === "skipped") {
    return { status: "skipped" };
  }
  if (candidate.status === "answered") {
    return {
      status: "answered",
      answer:
        typeof candidate.answer === "object" && candidate.answer !== null
          ? candidate.answer
          : {},
    };
  }
  return null;
}

function finalReply(outcome) {
  if (outcome.toolName === "render_ui") {
    if (outcome.status === "displayed") {
      return "已生成收入概览卡片。";
    }
    if (outcome.status === "skipped") {
      return "已跳过表单。";
    }
    const topic = outcome.fields.find((field) => field.id === "topic");
    return `已收到表单：${typeof topic?.value === "string" ? topic.value : "已提交"}`;
  }
  if (outcome.status === "skipped") {
    return "已跳过问题。";
  }
  const answer = outcome.answer;
  const selectedOptions = Array.isArray(answer.selectedOptions)
    ? answer.selectedOptions.filter(
        (option) =>
          option && typeof option === "object" && typeof option.label === "string",
      )
    : [];
  const text = typeof answer.text === "string" ? answer.text : "";
  if (selectedOptions.length > 0) {
    const labels = selectedOptions.map((option) => option.label).join("、");
    return text ? `已收到选择：${labels}\n\n补充：${text}` : `已收到选择：${labels}`;
  }
  return `已收到回答：${text}`;
}

function streamChunks(response, chunks, delay = 35) {
  let index = 0;

  const writeNext = () => {
    if (index >= chunks.length) {
      setTimeout(() => finish(response), 120);
      return;
    }
    writeChunk(response, chunks[index]);
    index += 1;
    setTimeout(writeNext, delay);
  };

  writeNext();
}

const markdownChunks = [
  "## Markdown 验",
  "收\n\n**重点",
  "内容**\n\n- [x] 安全",
  "渲染\n\n| 列 A | 列 B |\n| --- | --- |\n| ",
  "1 | 2 |\n\n```t",
  "s\nconst answer = ",
  "42;\n```\n\n行内 $E=mc^2$\n\n$$\n\\int_0^1 ",
  "x^2 dx\n$$\n\n<scr",
  "ipt>alert('xss')</script>\n\n[危险",
  "链接](javascript:a",
  "lert(1))\n\n![追踪",
  "像素](https://example.com/pixel.png)\n\n",
  `${"超长内容".repeat(1_300)}\n\nhttps://example.com/${"very-long-url-segment-".repeat(50)}\n\n${"LONG_WORD_".repeat(120)}\n\n超长内容尾部标记`,
];

const server = createServer((request, response) => {
  if (request.method === "GET" && request.url === "/healthz") {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end('{"status":"ok"}');
    return;
  }

  if (request.method !== "POST" || request.url !== "/v1/chat/completions") {
    response.writeHead(404);
    response.end();
    return;
  }

  let body = "";
  request.setEncoding("utf8");
  request.on("data", (value) => {
    body += value;
  });
  request.on("end", () => {
    let payload;
    try {
      payload = JSON.parse(body);
    } catch {
      response.writeHead(400, { "Content-Type": "application/json" });
      response.end('{"error":"invalid json"}');
      return;
    }

    const messages = Array.isArray(payload.messages) ? payload.messages : [];
    const prompt =
      [...messages]
        .reverse()
        .find((message) => message.role === "user")?.content ?? "";

    response.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    response.flushHeaders();

    if (hasTool(payload, "submit_plan")) {
      const dedicatedPlan = prompt.includes("显式规划测试");
      streamToolCall(response, "submit_plan", {
        explanation: dedicatedPlan
          ? "拆成三个可追踪步骤完成请求。"
          : "检查并完成当前请求。",
        steps: dedicatedPlan
          ? [
              { id: "inspect", title: "检查当前请求" },
              { id: "process", title: "处理关键内容" },
              { id: "respond", title: "整理并返回结果" },
            ]
          : [{ id: "complete", title: "处理当前请求" }],
      });
      return;
    }

    const outcome = latestToolOutcome(messages);
    if (outcome) {
      writeChunk(response, finalReply(outcome));
      setTimeout(() => finish(response), 120);
      return;
    }

    if (prompt.includes("显式规划测试")) {
      const planContext = messages.find(
        (message) =>
          message.role === "system" &&
          typeof message.content === "string" &&
          message.content.includes("Current runtime execution plan"),
      )?.content;
      const index = Number.parseInt(
        String(planContext).match(/"index":(\d+)/)?.[1] ?? "1",
        10,
      );
      writeChunk(response, `规划步骤 ${index} 已完成。`);
      setTimeout(() => finish(response), 1_000);
      return;
    }

    const matched = questions.find((entry) => prompt.includes(entry.trigger));
    if (matched) {
      streamToolCall(response, "ask_question", matched.question);
      return;
    }

    if (prompt.includes("Markdown 渲染验收")) {
      streamChunks(response, markdownChunks);
      return;
    }

    if (prompt.includes("生成式UI卡片测试")) {
      streamToolCall(response, "render_ui", generativeUiDisplay);
      return;
    }

    if (prompt.includes("生成式UI本地交互测试")) {
      streamToolCall(response, "render_ui", generativeUiLocalInteraction);
      return;
    }

    if (prompt.includes("生成式UI表单测试")) {
      streamToolCall(response, "render_ui", generativeUiForm);
      return;
    }

    if (prompt.includes("进一步规划")) {
      streamChunks(response, ["已收到卡片动作：进一步规划。"]);
      return;
    }

    if (prompt.includes("Markdown 恢复测试")) {
      writeChunk(response, "## Markdown 恢复\n\n**恢复中");
      setTimeout(() => {
        streamChunks(response, [
          "**\n\n$$\n\\int_0^1 ",
          "x^2 dx\n$$\n\n恢复完成标记",
        ]);
      }, 1_200);
      return;
    }

    if (prompt.includes("流式跟随测试")) {
      writeChunk(response, "## 流式跟随\n\n首段已显示。\n\n");
      setTimeout(() => {
        writeChunk(
          response,
          `${"逐帧增长的段落内容。".repeat(800)}\n\n**流式跟随尾部标记**`,
        );
        setTimeout(() => finish(response), 1_500);
      }, 120);
      return;
    }

    if (prompt.includes("慢速恢复测试")) {
      writeChunk(response, "第一段");
      setTimeout(() => {
        writeChunk(response, "第二段");
        finish(response);
      }, 1_200);
      return;
    }

    writeChunk(response, `已收到：${prompt}`);
    setTimeout(() => {
      writeChunk(response, "\n\n处理完成。");
      finish(response);
    }, 700);
  });
});

server.listen(port, "127.0.0.1");
