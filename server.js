/**
 * OpenAI 兼容的 ddddocr HTTP 服务。
 *
 * 启动：node server.js
 * 端口：PORT 环境变量，默认 3654
 *
 * 接口：
 *   POST /v1/chat/completions   OpenAI Chat Completions 格式，输出验证码文本
 *   GET  /v1/models             模型列表
 *   GET  /health                健康检查
 */

const http = require('http');
const { spawn } = require('child_process');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 3654);
const HOST = process.env.HOST || '0.0.0.0';
const WORKER = path.join(__dirname, 'ocr_worker.py');
const MAX_BODY = 12 * 1024 * 1024;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    ...corsHeaders,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function sendError(res, statusCode, message, type = 'invalid_request_error') {
  sendJson(res, statusCode, {
    error: { message, type, param: null, code: null }
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function extractImageRefs(body) {
  const refs = [];
  const push = (value) => {
    if (typeof value === 'string' && value.trim()) refs.push(value.trim());
  };

  if (Array.isArray(body.messages)) {
    for (const msg of body.messages) {
      const content = msg && msg.content;
      if (typeof content === 'string') {
        push(content);
        continue;
      }
      if (Array.isArray(content)) {
        for (const part of content) {
          if (!part || typeof part !== 'object') continue;
          if (part.type === 'image_url') {
            const imageUrl = part.image_url;
            if (typeof imageUrl === 'string') push(imageUrl);
            else if (imageUrl && typeof imageUrl === 'object') push(imageUrl.url);
          } else if (part.type === 'image') {
            push(part.image);
          }
        }
      }
    }
  }

  push(body.image);
  push(body.image_url);
  if (Array.isArray(body.images)) body.images.forEach(push);

  return refs;
}

function dataUrlToBase64(ref) {
  const comma = ref.indexOf(',');
  if (comma === -1) throw new Error('无效的 data URL');
  const meta = ref.slice(0, comma);
  const payload = ref.slice(comma + 1);
  if (meta.includes(';base64')) return payload;
  return Buffer.from(decodeURIComponent(payload), 'binary').toString('base64');
}

async function normalizeImage(ref) {
  if (ref.startsWith('data:')) return dataUrlToBase64(ref);
  if (/^https?:\/\//i.test(ref)) {
    const response = await fetch(ref);
    if (!response.ok) throw new Error(`下载图片失败: HTTP ${response.status}`);
    return Buffer.from(await response.arrayBuffer()).toString('base64');
  }
  return ref;
}

function runOcr(base64) {
  return new Promise((resolve, reject) => {
    const child = spawn('python', [WORKER], {
      cwd: __dirname,
      stdio: ['pipe', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('OCR 超时'));
    }, 30000);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`启动 Python 失败: ${err.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(stderr.trim() || `Python 退出码 ${code}`));
        return;
      }
      resolve(stdout.trim());
    });

    child.stdin.write(base64);
    child.stdin.end();
  });
}

function buildCompletion(model, text) {
  return {
    id: `chatcmpl-${crypto.randomUUID()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content: text },
        finish_reason: 'stop'
      }
    ],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
  };
}

function sendStream(res, model, text) {
  res.writeHead(200, {
    ...corsHeaders,
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive'
  });

  const id = `chatcmpl-${crypto.randomUUID()}`;
  const created = Math.floor(Date.now() / 1000);
  const writeChunk = (delta, finishReason = null) => {
    const data = {
      id,
      object: 'chat.completion.chunk',
      created,
      model,
      choices: [{ index: 0, delta, finish_reason: finishReason }]
    };
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  writeChunk({ role: 'assistant', content: '' });
  writeChunk({ content: text });
  writeChunk({}, 'stop');
  res.write('data: [DONE]\n\n');
  res.end();
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders);
    res.end();
    return;
  }

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (url.pathname === '/health' && req.method === 'GET') {
    sendJson(res, 200, { status: 'ok' });
    return;
  }

  if (url.pathname === '/v1/models' && req.method === 'GET') {
    sendJson(res, 200, {
      object: 'list',
      data: [
        {
          id: 'ddddocr',
          object: 'model',
          created: Math.floor(Date.now() / 1000),
          owned_by: 'local'
        }
      ]
    });
    return;
  }

  if (url.pathname === '/' && req.method === 'GET') {
    sendJson(res, 200, {
      service: 'ddddocr-openai-api',
      endpoints: ['/v1/chat/completions', '/v1/models', '/health']
    });
    return;
  }

  if (url.pathname === '/v1/chat/completions' && req.method === 'POST') {
    let body;
    try {
      const raw = await readBody(req);
      body = JSON.parse(raw || '{}');
    } catch (err) {
      sendError(res, 400, `请求体不是合法 JSON: ${err.message}`);
      return;
    }

    const refs = extractImageRefs(body);
    if (!refs.length) {
      sendError(
        res,
        400,
        '未找到图片：请在 messages.content 中提供 image_url，或传 image / image_url 参数'
      );
      return;
    }

    try {
      const base64 = await normalizeImage(refs[0]);
      const text = await runOcr(base64);
      const model = body.model || 'ddddocr';
      if (body.stream === true) {
        sendStream(res, model, text);
        return;
      }
      sendJson(res, 200, buildCompletion(model, text));
    } catch (err) {
      sendError(res, 500, `OCR 失败: ${err.message}`, 'server_error');
    }
    return;
  }

  sendError(res, 404, 'Not Found');
});

server.listen(PORT, HOST, () => {
  console.log(`ddddocr OpenAI-compatible API listening on http://${HOST}:${PORT}`);
});
