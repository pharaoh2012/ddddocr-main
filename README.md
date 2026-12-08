# ddddocr HTTP 服务

基于 `ddddocr-node` 的 OpenAI 兼容验证码识别服务。纯 Node.js 进程，不调用 Python 子进程。

## 特性

- `POST /v1/chat/completions`，兼容 OpenAI Chat Completions 请求格式
- 图片来源支持：`image_url` 中的 data URL、http(s) URL、裸 base64；也支持顶层 `image` / `image_url` / `images`
- 支持 `stream: true`，返回 SSE 流式响应
- `GET /v1/models`、`GET /health`
- OCR 调用串行执行，避免并发推断互相干扰
- 默认端口 `3654`，可用 `PORT` 环境变量覆盖

## 环境要求

- Node.js 18+（用到全局 `fetch`），推荐 Node.js 22
- npm

## 安装

```bash
npm install
```

国内网络可用镜像：

```bash
npm install --registry=https://registry.npmmirror.com
```

## 启动

```bash
node server.js
```

或：

```bash
npm start
```

Windows 下也可以双击 `orcServer.bat`。

修改端口：

```bash
# bash
PORT=8080 node server.js
```

```cmd
rem cmd
set PORT=8080 && node server.js
```

```powershell
# PowerShell
$env:PORT=8080; node server.js
```

## 接口

### `POST /v1/chat/completions`

OpenAI Vision 风格请求：

```json
{
  "model": "ddddocr",
  "messages": [
    {
      "role": "user",
      "content": [
        { "type": "text", "text": "识别验证码" },
        {
          "type": "image_url",
          "image_url": {
            "url": "data:image/png;base64,iVBORw0KGgo..."
          }
        }
      ]
    }
  ]
}
```

也可以用简化格式：

```json
{
  "image": "data:image/png;base64,iVBORw0KGgo..."
}
```

响应示例：

```json
{
  "id": "chatcmpl-xxx",
  "object": "chat.completion",
  "created": 1730000000,
  "model": "ddddocr",
  "choices": [
    {
      "index": 0,
      "message": {
        "role": "assistant",
        "content": "beqH"
      },
      "finish_reason": "stop"
    }
  ],
  "usage": {
    "prompt_tokens": 0,
    "completion_tokens": 0,
    "total_tokens": 0
  }
}
```

验证码文本在 `choices[0].message.content`。

流式请求传 `"stream": true`，响应为 `text/event-stream`，格式与 OpenAI 的 `chat.completion.chunk` 一致，最后以 `data: [DONE]` 结束。

### `GET /v1/models`

```json
{
  "object": "list",
  "data": [
    {
      "id": "ddddocr",
      "object": "model",
      "owned_by": "local"
    }
  ]
}
```

### `GET /health`

```json
{
  "status": "ok",
  "engine": "ddddocr-node"
}
```

## 说明

- `ddddocr-node` 是 ddddocr 的 JS 移植版，不需要 Python 环境；但底层依赖 `onnxruntime-node` 原生 addon、`@tensorflow/tfjs`、`onnxruntime-web`、`jimp`，不是严格意义上的零原生依赖纯 JS。
- 模型文件已打进 npm 包，运行时不需要额外下载模型。
- 启动时可能出现 onnxruntime 输出形状警告和 TensorFlow.js 提示，属于库自身日志，不影响识别结果。
- 请求体上限 12MB，超过会返回 413 语义的错误响应。
