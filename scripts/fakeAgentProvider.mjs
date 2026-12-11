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

function latestToolOutcome(messages) {
  const toolMessage = [...messages]
    .reverse()
    .find((message) => message.role === "tool");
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

    const outcome = latestToolOutcome(messages);
    if (outcome) {
      writeChunk(response, finalReply(outcome));
      setTimeout(() => finish(response), 120);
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
