import Parse from 'parse/node';
import auth from '../Auth';
import rest from '../rest';
import MongoStorageAdapter from '../Adapters/Storage/Mongo/MongoStorageAdapter';
import PostgresStorageAdapter from '../Adapters/Storage/Postgres/PostgresStorageAdapter';

export const IDEMPOTENCY_CLASS = '_Idempotency';

// ============================================
// RequestId 提取
// ============================================

export function extractRequestId(req) {
  return ((req || {}).headers || {})['x-parse-request-id'];
}

export function hasRequestId(req) {
  return !!extractRequestId(req);
}

// ============================================
// 路径匹配
// ============================================

export function normalizePath(path) {
  return path ? path.replace(/^\/|\/$/g, '') : '';
}

export function matchPathPattern(reqPath, pattern) {
  const normalizedPath = normalizePath(reqPath);
  const regex = new RegExp(pattern.charAt(0) === '^' ? pattern : '^' + pattern);
  return !!normalizedPath.match(regex);
}

export function isPathEnabled(reqPath, paths) {
  if (!paths || !Array.isArray(paths) || paths.length === 0) {
    return false;
  }
  for (const path of paths) {
    if (matchPathPattern(reqPath, path)) {
      return true;
    }
  }
  return false;
}

// ============================================
// 适配器支持判断
// ============================================

export function isSupportedAdapter(adapter) {
  return (
    adapter instanceof MongoStorageAdapter ||
    adapter instanceof PostgresStorageAdapter
  );
}

export function checkAdapterSupport(config) {
  if (!config || !config.database || !config.database.adapter) {
    return false;
  }
  return isSupportedAdapter(config.database.adapter);
}

// ============================================
// TTL 记录管理
// ============================================

export function buildExpiryDate(ttlSeconds) {
  return new Date(new Date().setSeconds(new Date().getSeconds() + ttlSeconds));
}

export function buildIdempotencyRecord(requestId, expiryDate) {
  return {
    reqId: requestId,
    expire: Parse._encode(expiryDate),
  };
}

export function createTTLRecord(requestId, ttlSeconds) {
  const expiryDate = buildExpiryDate(ttlSeconds);
  return buildIdempotencyRecord(requestId, expiryDate);
}

// ============================================
// 错误转换
// ============================================

export function handleIdempotencyError(error) {
  if (error.code === Parse.Error.DUPLICATE_VALUE) {
    throw new Parse.Error(Parse.Error.DUPLICATE_REQUEST, 'Duplicate request');
  }
  throw error;
}

export function isDuplicateRequestError(error) {
  return error && error.code === Parse.Error.DUPLICATE_REQUEST;
}

export function isDuplicateValueError(error) {
  return error && error.code === Parse.Error.DUPLICATE_VALUE;
}

// ============================================
// 核心逻辑
// ============================================

export function shouldEnforceIdempotency(req) {
  const config = req.config;

  if (!config || !config.idempotencyOptions) {
    return false;
  }

  if (!checkAdapterSupport(config)) {
    return false;
  }

  if (!hasRequestId(req)) {
    return false;
  }

  const { paths } = config.idempotencyOptions;
  if (!isPathEnabled(req.path, paths)) {
    return false;
  }

  return true;
}

export function createIdempotencyEntry(config, requestId, ttlSeconds) {
  const record = createTTLRecord(requestId, ttlSeconds);
  return rest.create(config, auth.master(config), IDEMPOTENCY_CLASS, record);
}

export async function ensureIdempotency(req) {
  const config = req.config;
  const requestId = extractRequestId(req);
  const { ttl } = config.idempotencyOptions;

  try {
    await createIdempotencyEntry(config, requestId, ttl);
  } catch (error) {
    handleIdempotencyError(error);
  }
}

export function promiseEnsureIdempotency(req) {
  if (!shouldEnforceIdempotency(req)) {
    return Promise.resolve();
  }
  return ensureIdempotency(req);
}
