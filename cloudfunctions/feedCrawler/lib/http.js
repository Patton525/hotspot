/**
 * 零依赖 HTTP 客户端：兼容 Node 12+（微信云函数）与本地 Node 22。
 * 只使用内置 http/https/zlib，无需 npm install。
 */
const http = require('http');
const https = require('https');
const zlib = require('zlib');
const { URL } = require('url');

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

const MAX_BODY = 4 * 1024 * 1024; // 4MB 上限，防止异常页面拖垮内存

function decodeBuffer(buf, encoding) {
  const enc = String(encoding || '').toLowerCase();
  if (enc.includes('br') && typeof zlib.brotliDecompressSync === 'function') {
    return zlib.brotliDecompressSync(buf);
  }
  if (enc.includes('gzip')) return zlib.gunzipSync(buf);
  if (enc.includes('deflate')) {
    try {
      return zlib.inflateSync(buf);
    } catch (e) {
      return zlib.inflateRawSync(buf);
    }
  }
  return buf;
}

function singleRequest(targetUrl, options) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch (e) {
      reject(new Error('无效链接: ' + targetUrl));
      return;
    }
    const lib = parsed.protocol === 'http:' ? http : https;
    const timeout = options.timeout || 10000;
    const req = lib.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || undefined,
        path: parsed.pathname + parsed.search,
        method: options.method || 'GET',
        headers: Object.assign(
          {
            'User-Agent': DEFAULT_UA,
            Accept: '*/*',
            'Accept-Encoding': 'gzip, deflate',
            'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
          },
          options.body ? { 'Content-Length': Buffer.byteLength(options.body) } : {},
          options.headers || {}
        )
      },
      (res) => {
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > MAX_BODY) {
            req.destroy(new Error('响应体过大: ' + targetUrl));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          try {
            const raw = Buffer.concat(chunks);
            const body = decodeBuffer(raw, res.headers['content-encoding']).toString('utf8');
            resolve({ status: res.statusCode || 0, headers: res.headers, body });
          } catch (e) {
            reject(e);
          }
        });
        res.on('error', reject);
      }
    );
    req.setTimeout(timeout, () => {
      req.destroy(new Error('请求超时(' + timeout + 'ms): ' + targetUrl));
    });
    req.on('error', reject);
    req.end();
  });
}

/**
 * GET 任意链接，自动跟随重定向。
 * @returns {Promise<{status:number, headers:object, body:string, finalUrl:string}>}
 */
async function fetchText(url, options = {}) {
  const maxRedirects = options.maxRedirects == null ? 4 : options.maxRedirects;
  let current = url;
  let res;
  for (let i = 0; i <= maxRedirects; i++) {
    res = await singleRequest(current, options);
    const loc = res.headers && res.headers.location;
    if (res.status >= 300 && res.status < 400 && loc) {
      current = new URL(loc, current).toString();
      continue;
    }
    break;
  }
  res.finalUrl = current;
  if (options.expectOk !== false && (res.status < 200 || res.status >= 300)) {
    throw new Error('HTTP ' + res.status + ' ' + current);
  }
  return res;
}

async function fetchJson(url, options = {}) {
  const res = await fetchText(url, options);
  const text = res.body.replace(/^\uFEFF/, '').trim();
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error('JSON 解析失败 ' + url + ': ' + e.message);
  }
}


/** POST 表单并返回文本 */
async function fetchPostText(url, body, options = {}) {
  const headers = Object.assign(
    { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' },
    options.headers || {}
  );
  const res = await fetchText(url, Object.assign({}, options, { method: 'POST', headers, body: body || '' }));
  return res;
}
async function fetchPostJson(url, body, options = {}) {
  const res = await fetchPostText(url, body, options);
  const text = res.body.replace(/^\uFEFF/, '').trim();
  try { return JSON.parse(text); } catch (e) { throw new Error('JSON 解析失败 ' + url + ': ' + e.message); }
}
module.exports = { fetchText, fetchJson, fetchPostText, fetchPostJson, DEFAULT_UA };

