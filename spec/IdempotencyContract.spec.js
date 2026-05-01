'use strict';

const fs = require('fs');
const path = require('path');
const Definitions = require('../lib/Options/Definitions');

const srcDir = path.resolve(__dirname, '..', 'src');

function extractRoutesFromSource(filePath) {
  const content = fs.readFileSync(filePath, 'utf-8');
  const routes = [];

  const routePattern = /this\.route\s*\(\s*['"](GET|POST|PUT|DELETE)['"]\s*,\s*['"]([^'"]+)['"]\s*,\s*([\s\S]*?)\);/g;
  let match;

  while ((match = routePattern.exec(content)) !== null) {
    const method = match[1];
    const pathPattern = match[2];
    const handlersPart = match[3];

    const hasIdempotency = handlersPart.includes('promiseEnsureIdempotency');

    routes.push({
      method,
      path: pathPattern,
      hasIdempotency,
    });
  }

  return routes;
}

describe('Idempotency Contract Tests (Static Only)', () => {

  describe('Route Contract', () => {

    describe('ClassesRouter routes', () => {
      let routes;

      beforeAll(() => {
        const filePath = path.join(srcDir, 'Routers', 'ClassesRouter.js');
        routes = extractRoutesFromSource(filePath);
      });

      it('POST /classes/:className SHOULD be protected by idempotency', () => {
        const route = routes.find(
          r => r.method === 'POST' && r.path === '/classes/:className'
        );
        expect(route).toBeDefined();
        expect(route.hasIdempotency).toBe(true);
      });

      it('PUT /classes/:className/:objectId SHOULD be protected by idempotency', () => {
        const route = routes.find(
          r => r.method === 'PUT' && r.path === '/classes/:className/:objectId'
        );
        expect(route).toBeDefined();
        expect(route.hasIdempotency).toBe(true);
      });

      it('DELETE /classes/:className/:objectId SHOULD NOT be protected by idempotency (behavior locked)', () => {
        const route = routes.find(
          r => r.method === 'DELETE' && r.path === '/classes/:className/:objectId'
        );
        expect(route).toBeDefined();
        expect(route.hasIdempotency).toBe(false);
      });

      it('GET /classes/:className should NOT be protected by idempotency (read operation)', () => {
        const route = routes.find(
          r => r.method === 'GET' && r.path === '/classes/:className'
        );
        expect(route).toBeDefined();
        expect(route.hasIdempotency).toBe(false);
      });
    });

    describe('UsersRouter routes', () => {
      let routes;

      beforeAll(() => {
        const filePath = path.join(srcDir, 'Routers', 'UsersRouter.js');
        routes = extractRoutesFromSource(filePath);
      });

      it('POST /users SHOULD be protected by idempotency', () => {
        const route = routes.find(
          r => r.method === 'POST' && r.path === '/users'
        );
        expect(route).toBeDefined();
        expect(route.hasIdempotency).toBe(true);
      });

      it('PUT /users/:objectId SHOULD be protected by idempotency', () => {
        const route = routes.find(
          r => r.method === 'PUT' && r.path === '/users/:objectId'
        );
        expect(route).toBeDefined();
        expect(route.hasIdempotency).toBe(true);
      });

      it('DELETE /users/:objectId SHOULD NOT be protected by idempotency (behavior locked)', () => {
        const route = routes.find(
          r => r.method === 'DELETE' && r.path === '/users/:objectId'
        );
        expect(route).toBeDefined();
        expect(route.hasIdempotency).toBe(false);
      });
    });

    describe('FunctionsRouter routes', () => {
      let routes;

      beforeAll(() => {
        const filePath = path.join(srcDir, 'Routers', 'FunctionsRouter.js');
        routes = extractRoutesFromSource(filePath);
      });

      it('POST /functions/:functionName SHOULD be protected by idempotency', () => {
        const route = routes.find(
          r => r.method === 'POST' && r.path === '/functions/:functionName'
        );
        expect(route).toBeDefined();
        expect(route.hasIdempotency).toBe(true);
      });

      it('POST /jobs/:jobName SHOULD be protected by idempotency', () => {
        const route = routes.find(
          r => r.method === 'POST' && r.path === '/jobs/:jobName'
        );
        expect(route).toBeDefined();
        expect(route.hasIdempotency).toBe(true);
      });

      it('POST /jobs (without :jobName param) SHOULD NOT be protected by idempotency', () => {
        const route = routes.find(
          r => r.method === 'POST' && r.path === '/jobs'
        );
        expect(route).toBeDefined();
        expect(route.hasIdempotency).toBe(false);
      });
    });
  });

  describe('Configuration Contract', () => {

    describe('IdempotencyOptions defaults', () => {

      it('paths default should be empty array', () => {
        expect(Definitions.IdempotencyOptions.paths.default).toEqual([]);
      });

      it('ttl default should be 300 seconds', () => {
        expect(Definitions.IdempotencyOptions.ttl.default).toBe(300);
      });

      it('paths should be array type', () => {
        expect(Definitions.IdempotencyOptions.paths.action.name).toBe('arrayParser');
      });

      it('ttl should use numberParser', () => {
        expect(Definitions.IdempotencyOptions.ttl.action.toString()).toContain('numberParser');
      });
    });
  });

  describe('_Idempotency Table Schema Contract (Source Code)', () => {
    let schemaControllerContent;

    beforeAll(() => {
      const filePath = path.join(srcDir, 'Controllers', 'SchemaController.js');
      schemaControllerContent = fs.readFileSync(filePath, 'utf-8');
    });

    it('should be defined in defaultColumns', () => {
      expect(schemaControllerContent).toContain('_Idempotency:');
    });

    it('should have reqId field of type String', () => {
      expect(schemaControllerContent).toContain("reqId: { type: 'String' }");
    });

    it('should have expire field of type Date', () => {
      expect(schemaControllerContent).toContain("expire: { type: 'Date' }");
    });

    it('should be listed in systemClasses', () => {
      const systemClassesMatch = schemaControllerContent.match(
        /const\s+systemClasses\s*=\s*Object\.freeze\(\[([^\]]+)\]\)/s
      );
      expect(systemClassesMatch).toBeTruthy();
      expect(systemClassesMatch[1]).toContain("'_Idempotency'");
    });

    it('should be listed in volatileClasses', () => {
      const volatileClassesMatch = schemaControllerContent.match(
        /const\s+volatileClasses\s*=\s*Object\.freeze\(\[([^\]]+)\]\)/s
      );
      expect(volatileClassesMatch).toBeTruthy();
      expect(volatileClassesMatch[1]).toContain("'_Idempotency'");
    });
  });

  describe('X-Parse-Request-Id Header Contract (Source Code)', () => {
    let idempotencyContent;
    let middlewaresContent;

    beforeAll(() => {
      const idempotencyPath = path.join(srcDir, 'Idempotency', 'index.js');
      idempotencyContent = fs.readFileSync(idempotencyPath, 'utf-8');

      const middlewaresPath = path.join(srcDir, 'middlewares.js');
      middlewaresContent = fs.readFileSync(middlewaresPath, 'utf-8');
    });

    it('should check for x-parse-request-id (lowercase) in Idempotency module', () => {
      expect(idempotencyContent).toContain("'x-parse-request-id'");
    });

    it('should be included in DEFAULT_ALLOWED_HEADERS', () => {
      expect(middlewaresContent).toContain('X-Parse-Request-Id');
    });
  });

  describe('Database Adapter Contract (Source Code)', () => {
    let idempotencyContent;
    let postgresAdapterContent;

    beforeAll(() => {
      const idempotencyPath = path.join(srcDir, 'Idempotency', 'index.js');
      idempotencyContent = fs.readFileSync(idempotencyPath, 'utf-8');

      const postgresAdapterPath = path.join(srcDir, 'Adapters', 'Storage', 'Postgres', 'PostgresStorageAdapter.js');
      postgresAdapterContent = fs.readFileSync(postgresAdapterPath, 'utf-8');
    });

    it('should check for MongoStorageAdapter support', () => {
      expect(idempotencyContent).toContain('MongoStorageAdapter');
    });

    it('should check for PostgresStorageAdapter support', () => {
      expect(idempotencyContent).toContain('PostgresStorageAdapter');
    });

    it('PostgreSQL adapter should define idempotency_delete_expired_records function', () => {
      expect(postgresAdapterContent).toContain('idempotency_delete_expired_records');
    });

    it('PostgreSQL adapter should have ensureIdempotencyFunctionExists method', () => {
      expect(postgresAdapterContent).toContain('ensureIdempotencyFunctionExists');
    });
  });

  describe('DELETE Operation Behavior Lock (Source Code Verification)', () => {
    let classesRouterContent;

    beforeAll(() => {
      const filePath = path.join(srcDir, 'Routers', 'ClassesRouter.js');
      classesRouterContent = fs.readFileSync(filePath, 'utf-8');
    });

    it('ClassesRouter DELETE route should NOT reference promiseEnsureIdempotency', () => {
      const deleteRouteMatch = classesRouterContent.match(
        /this\.route\s*\(\s*['"]DELETE['"]\s*,\s*['"]\/classes\/:className\/:objectId['"]\s*,\s*([\s\S]*?)\);/
      );

      expect(deleteRouteMatch).toBeTruthy();
      expect(deleteRouteMatch[1]).not.toContain('promiseEnsureIdempotency');
    });

    it('ClassesRouter POST route should reference promiseEnsureIdempotency (for comparison)', () => {
      const postRouteMatch = classesRouterContent.match(
        /this\.route\s*\(\s*['"]POST['"]\s*,\s*['"]\/classes\/:className['"]\s*,\s*([\s\S]*?)\);/
      );

      expect(postRouteMatch).toBeTruthy();
      expect(postRouteMatch[1]).toContain('promiseEnsureIdempotency');
    });
  });
});
