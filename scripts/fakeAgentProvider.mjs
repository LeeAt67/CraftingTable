import { createServer } from "node:http";

const port = Number.parseInt(process.env.FAKE_AGENT_PORT ?? "3201", 10);

function chunk(content) {
  return `data: ${JSON.stringify({
    choices: [{ delta: { content } }],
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

    const prompt =
      [...payload.messages]
        .reverse()
        .find((message) => message.role === "user")?.content ?? "";

    response.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    response.flushHeaders();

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
