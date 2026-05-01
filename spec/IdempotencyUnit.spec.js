'use strict';
const Parse = require('parse/node');

const {
  extractRequestId,
  hasRequestId,
  normalizePath,
  matchPathPattern,
  isPathEnabled,
  buildExpiryDate,
  buildIdempotencyRecord,
  createTTLRecord,
  handleIdempotencyError,
  isDuplicateRequestError,
  isDuplicateValueError,
  shouldEnforceIdempotency,
} = require('../lib/Idempotency');

describe('Idempotency Unit Tests', () => {

  describe('RequestIdExtractor', () => {
    it('extractRequestId should extract x-parse-request-id header', () => {
      const req = { headers: { 'x-parse-request-id': 'test-request-id' } };
      expect(extractRequestId(req)).toBe('test-request-id');
    });

    it('extractRequestId should return undefined if no header', () => {
      const req = { headers: {} };
      expect(extractRequestId(req)).toBeUndefined();
    });

    it('extractRequestId should handle null/undefined req', () => {
      expect(extractRequestId(null)).toBeUndefined();
      expect(extractRequestId(undefined)).toBeUndefined();
      expect(extractRequestId({})).toBeUndefined();
    });

    it('hasRequestId should return true if request id exists', () => {
      const req = { headers: { 'x-parse-request-id': 'test-request-id' } };
      expect(hasRequestId(req)).toBe(true);
    });

    it('hasRequestId should return false if no request id', () => {
      expect(hasRequestId({ headers: {} })).toBe(false);
      expect(hasRequestId({})).toBe(false);
      expect(hasRequestId(null)).toBe(false);
    });
  });

  describe('PathMatcher', () => {
    describe('normalizePath', () => {
      it('should remove leading and trailing slashes', () => {
        expect(normalizePath('/classes/TestObject/')).toBe('classes/TestObject');
        expect(normalizePath('/classes/TestObject')).toBe('classes/TestObject');
        expect(normalizePath('classes/TestObject/')).toBe('classes/TestObject');
        expect(normalizePath('classes/TestObject')).toBe('classes/TestObject');
      });

      it('should handle empty string and undefined', () => {
        expect(normalizePath('')).toBe('');
        expect(normalizePath(undefined)).toBe('');
      });

      it('should handle single slash', () => {
        expect(normalizePath('/')).toBe('');
      });
    });

    describe('matchPathPattern', () => {
      it('should match exact path with ^ prefix', () => {
        expect(matchPathPattern('/classes/TestObject', '^classes/TestObject')).toBe(true);
      });

      it('should match path without ^ prefix (automatically prepended)', () => {
        expect(matchPathPattern('/classes/TestObject', 'classes/TestObject')).toBe(true);
      });

      it('should match path with regex pattern', () => {
        expect(matchPathPattern('/classes/TestObject', 'classes/.*')).toBe(true);
        expect(matchPathPattern('/users/me', 'users/.*')).toBe(true);
        expect(matchPathPattern('/functions/testFunc', 'functions/.*')).toBe(true);
      });

      it('should not match wrong path', () => {
        expect(matchPathPattern('/classes/TestObject', 'users/.*')).toBe(false);
        expect(matchPathPattern('/users/me', 'classes/.*')).toBe(false);
      });

      it('should handle leading/trailing slashes in request path', () => {
        expect(matchPathPattern('classes/TestObject/', 'classes/TestObject')).toBe(true);
        expect(matchPathPattern('/classes/TestObject', 'classes/TestObject')).toBe(true);
      });
    });

    describe('isPathEnabled', () => {
      const testPaths = [
        'classes/.*',
        'users/.*',
        'functions/.*',
        'jobs/.*',
      ];

      it('should return false if paths is not provided', () => {
        expect(isPathEnabled('/classes/TestObject', undefined)).toBe(false);
        expect(isPathEnabled('/classes/TestObject', null)).toBe(false);
        expect(isPathEnabled('/classes/TestObject', [])).toBe(false);
      });

      it('should return true if path matches any pattern', () => {
        expect(isPathEnabled('/classes/TestObject', testPaths)).toBe(true);
        expect(isPathEnabled('/users/me', testPaths)).toBe(true);
        expect(isPathEnabled('/functions/testFunc', testPaths)).toBe(true);
        expect(isPathEnabled('/jobs/testJob', testPaths)).toBe(true);
      });

      it('should return false if path does not match any pattern', () => {
        expect(isPathEnabled('/schemas/TestObject', testPaths)).toBe(false);
        expect(isPathEnabled('/config', testPaths)).toBe(false);
      });

      it('should handle paths with leading/trailing slashes', () => {
        expect(isPathEnabled('classes/TestObject/', testPaths)).toBe(true);
        expect(isPathEnabled('/classes/TestObject/', testPaths)).toBe(true);
        expect(isPathEnabled('classes/TestObject', testPaths)).toBe(true);
      });
    });
  });

  describe('RecordManager', () => {
    describe('buildExpiryDate', () => {
      it('should build expiry date in the future', () => {
        const now = new Date();
        const ttlSeconds = 300;
        const expiry = buildExpiryDate(ttlSeconds);

        expect(expiry.getTime()).toBeGreaterThan(now.getTime());
        expect(expiry.getTime() - now.getTime()).toBeGreaterThanOrEqual(ttlSeconds * 1000 - 1000);
      });
    });

    describe('buildIdempotencyRecord', () => {
      it('should build record with reqId and expire fields', () => {
        const requestId = 'test-request-id';
        const expiryDate = new Date();
        const record = buildIdempotencyRecord(requestId, expiryDate);

        expect(record.reqId).toBe(requestId);
        expect(record.expire).toBeDefined();
        expect(record.expire.__type).toBe('Date');
        expect(record.expire.iso).toBeDefined();
      });
    });

    describe('createTTLRecord', () => {
      it('should create TTL record with requestId and expiry', () => {
        const requestId = 'test-request-id';
        const ttlSeconds = 300;
        const now = new Date();
        const record = createTTLRecord(requestId, ttlSeconds);

        expect(record.reqId).toBe(requestId);
        expect(record.expire).toBeDefined();
        expect(record.expire.__type).toBe('Date');

        const expiryTime = new Date(record.expire.iso).getTime();
        expect(expiryTime).toBeGreaterThan(now.getTime());
      });
    });
  });

  describe('ErrorConverter', () => {
    describe('handleIdempotencyError', () => {
      it('should convert DUPLICATE_VALUE to DUPLICATE_REQUEST', () => {
        const duplicateValueError = new Parse.Error(Parse.Error.DUPLICATE_VALUE, 'Duplicate value');

        expect(() => {
          handleIdempotencyError(duplicateValueError);
        }).toThrowError('Duplicate request');
      });

      it('should throw DUPLICATE_REQUEST error code', () => {
        const duplicateValueError = new Parse.Error(Parse.Error.DUPLICATE_VALUE, 'Duplicate value');

        try {
          handleIdempotencyError(duplicateValueError);
          fail('Should have thrown');
        } catch (e) {
          expect(e.code).toBe(Parse.Error.DUPLICATE_REQUEST);
          expect(e.message).toBe('Duplicate request');
        }
      });

      it('should re-throw other errors', () => {
        const otherError = new Parse.Error(Parse.Error.INTERNAL_SERVER_ERROR, 'Internal error');

        expect(() => {
          handleIdempotencyError(otherError);
        }).toThrowError('Internal error');
      });
    });

    describe('isDuplicateRequestError', () => {
      it('should return true for DUPLICATE_REQUEST error', () => {
        const error = new Parse.Error(Parse.Error.DUPLICATE_REQUEST, 'Duplicate request');
        expect(isDuplicateRequestError(error)).toBe(true);
      });

      it('should return false for other errors', () => {
        const error1 = new Parse.Error(Parse.Error.DUPLICATE_VALUE, 'Duplicate value');
        const error2 = new Parse.Error(Parse.Error.INTERNAL_SERVER_ERROR, 'Internal error');
        expect(isDuplicateRequestError(error1)).toBe(false);
        expect(isDuplicateRequestError(error2)).toBe(false);
      });

      it('should return falsy for null/undefined', () => {
        expect(isDuplicateRequestError(null)).toBeFalsy();
        expect(isDuplicateRequestError(undefined)).toBeFalsy();
      });
    });

    describe('isDuplicateValueError', () => {
      it('should return true for DUPLICATE_VALUE error', () => {
        const error = new Parse.Error(Parse.Error.DUPLICATE_VALUE, 'Duplicate value');
        expect(isDuplicateValueError(error)).toBe(true);
      });

      it('should return false for other errors', () => {
        const error1 = new Parse.Error(Parse.Error.DUPLICATE_REQUEST, 'Duplicate request');
        const error2 = new Parse.Error(Parse.Error.INTERNAL_SERVER_ERROR, 'Internal error');
        expect(isDuplicateValueError(error1)).toBe(false);
        expect(isDuplicateValueError(error2)).toBe(false);
      });

      it('should return falsy for null/undefined', () => {
        expect(isDuplicateValueError(null)).toBeFalsy();
        expect(isDuplicateValueError(undefined)).toBeFalsy();
      });
    });
  });

  describe('shouldEnforceIdempotency', () => {
    it('should return false if config is missing', () => {
      const req = { config: undefined };
      expect(shouldEnforceIdempotency(req)).toBe(false);
    });

    it('should return false if idempotencyOptions is not configured', () => {
      const req = { config: {} };
      expect(shouldEnforceIdempotency(req)).toBe(false);

      const req2 = { config: { idempotencyOptions: null } };
      expect(shouldEnforceIdempotency(req2)).toBe(false);
    });

    it('should return false if no request id in headers', () => {
      const req = {
        config: {
          idempotencyOptions: {
            paths: ['classes/.*'],
            ttl: 300,
          },
          database: {
            adapter: {},
          },
        },
        headers: {},
        path: '/classes/TestObject',
      };
      expect(shouldEnforceIdempotency(req)).toBe(false);
    });

    it('should return false if path is not enabled', () => {
      const req = {
        config: {
          idempotencyOptions: {
            paths: ['classes/.*'],
            ttl: 300,
          },
          database: {
            adapter: {},
          },
        },
        headers: { 'x-parse-request-id': 'test-request-id' },
        path: '/schemas/TestObject',
      };
      expect(shouldEnforceIdempotency(req)).toBe(false);
    });

    it('should return false if database adapter is not supported', () => {
      const req = {
        config: {
          idempotencyOptions: {
            paths: ['classes/.*'],
            ttl: 300,
          },
          database: {
            adapter: {},
          },
        },
        headers: { 'x-parse-request-id': 'test-request-id' },
        path: '/classes/TestObject',
      };
      expect(shouldEnforceIdempotency(req)).toBe(false);
    });
  });

  describe('Path pattern matching edge cases', () => {
    it('should match paths with ^ anchor explicitly', () => {
      expect(matchPathPattern('/functions/test', '^functions/test')).toBe(true);
      expect(matchPathPattern('/other/functions/test', '^functions/test')).toBe(false);
    });

    it('should match wildcard patterns correctly', () => {
      expect(matchPathPattern('/classes/AnyClass', 'classes/.*')).toBe(true);
      expect(matchPathPattern('/classes/AnyClass/SubPath', 'classes/.*')).toBe(true);
      expect(matchPathPattern('/users/me', 'users/.*')).toBe(true);
      expect(matchPathPattern('/users/me/profile', 'users/.*')).toBe(true);
    });

    it('isPathEnabled returns false for empty paths array', () => {
      expect(isPathEnabled('/classes/TestObject', [])).toBe(false);
    });

    it('isPathEnabled checks multiple patterns', () => {
      const patterns = ['classes/.*', 'functions/.*', 'jobs/.*'];
      expect(isPathEnabled('/classes/Test', patterns)).toBe(true);
      expect(isPathEnabled('/functions/test', patterns)).toBe(true);
      expect(isPathEnabled('/jobs/test', patterns)).toBe(true);
      expect(isPathEnabled('/users/me', patterns)).toBe(false);
    });
  });

  describe('Request id extraction', () => {
    it('should extract x-parse-request-id header (lowercase, as in Node.js HTTP)', () => {
      const req = { headers: { 'x-parse-request-id': 'test-request-id' } };
      expect(extractRequestId(req)).toBe('test-request-id');
    });

    it('hasRequestId returns true when header exists', () => {
      const req = { headers: { 'x-parse-request-id': 'test' } };
      expect(hasRequestId(req)).toBe(true);
    });
  });

  describe('TTL calculation edge cases', () => {
    it('buildExpiryDate handles zero TTL', () => {
      const now = new Date();
      const expiry = buildExpiryDate(0);
      expect(expiry.getTime()).toBeGreaterThanOrEqual(now.getTime() - 1000);
    });

    it('createTTLRecord creates valid Parse date object', () => {
      const record = createTTLRecord('test-id', 300);
      expect(record.reqId).toBe('test-id');
      expect(record.expire.__type).toBe('Date');
      expect(typeof record.expire.iso).toBe('string');
    });
  });

  describe('Error handling edge cases', () => {
    it('handleIdempotencyError throws for non-Parse errors', () => {
      const genericError = new Error('Generic error');
      expect(() => {
        handleIdempotencyError(genericError);
      }).toThrowError('Generic error');
    });

    it('isDuplicateRequestError returns falsy for non-object inputs', () => {
      expect(isDuplicateRequestError(null)).toBeFalsy();
      expect(isDuplicateRequestError(undefined)).toBeFalsy();
      expect(isDuplicateRequestError('string')).toBeFalsy();
      expect(isDuplicateRequestError(123)).toBeFalsy();
    });

    it('isDuplicateValueError returns falsy for non-object inputs', () => {
      expect(isDuplicateValueError(null)).toBeFalsy();
      expect(isDuplicateValueError(undefined)).toBeFalsy();
      expect(isDuplicateValueError('string')).toBeFalsy();
      expect(isDuplicateValueError(123)).toBeFalsy();
    });
  });

  describe('normalizePath behavior', () => {
    it('removes leading slash', () => {
      expect(normalizePath('/classes/TestObject')).toBe('classes/TestObject');
    });

    it('returns empty string for single slash', () => {
      expect(normalizePath('/')).toBe('');
    });

    it('handles empty string and undefined', () => {
      expect(normalizePath('')).toBe('');
      expect(normalizePath(undefined)).toBe('');
    });
  });
});
