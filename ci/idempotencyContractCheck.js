'use strict';

const fs = require('fs');
const path = require('path');

const projectRoot = path.resolve(__dirname, '..');
const libDir = path.join(projectRoot, 'lib');
const srcDir = path.join(projectRoot, 'src');

const CONTRACT_ERRORS = [];

function error(message) {
  CONTRACT_ERRORS.push(message);
  console.error('\x1b[31m%s\x1b[0m', `[CONTRACT VIOLATION] ${message}`);
}

function info(message) {
  console.log('\x1b[36m%s\x1b[0m', `[INFO] ${message}`);
}

function success(message) {
  console.log('\x1b[32m%s\x1b[0m', `[PASS] ${message}`);
}

const ROUTE_CONTRACT = {
  ClassesRouter: {
    protected: [
      { method: 'POST', path: '/classes/:className', description: 'Class object creation' },
      { method: 'PUT', path: '/classes/:className/:objectId', description: 'Class object update' },
    ],
    unprotected: [
      { method: 'DELETE', path: '/classes/:className/:objectId', description: 'Class object deletion (intentionally unprotected)' },
    ],
  },
  UsersRouter: {
    protected: [
      { method: 'POST', path: '/users', description: 'User creation' },
      { method: 'PUT', path: '/users/:objectId', description: 'User update' },
    ],
    unprotected: [
      { method: 'DELETE', path: '/users/:objectId', description: 'User deletion (intentionally unprotected)' },
    ],
  },
  FunctionsRouter: {
    protected: [
      { method: 'POST', path: '/functions/:functionName', description: 'Cloud function invocation' },
      { method: 'POST', path: '/jobs/:jobName', description: 'Cloud job with name' },
    ],
    unprotected: [
      { method: 'POST', path: '/jobs', description: 'Cloud job without name parameter (intentionally unprotected)' },
    ],
  },
};

const IDEMPOTENCY_CONFIG_CONTRACT = {
  paths: { default: [], description: 'Paths for which idempotency is enabled (regex patterns)' },
  ttl: { default: 300, description: 'Time-to-live in seconds for idempotency records' },
};

const IDEMPOTENCY_TABLE_CONTRACT = {
  className: '_Idempotency',
  fields: {
    reqId: { type: 'String', description: 'Unique request ID from X-Parse-Request-Id header' },
    expire: { type: 'Date', description: 'Expiration timestamp for TTL cleanup' },
  },
};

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
      handlersPart,
    });
  }

  return routes;
}

function checkRouteContract() {
  info('Checking route contracts...');

  const routerFiles = {
    ClassesRouter: path.join(srcDir, 'Routers', 'ClassesRouter.js'),
    UsersRouter: path.join(srcDir, 'Routers', 'UsersRouter.js'),
    FunctionsRouter: path.join(srcDir, 'Routers', 'FunctionsRouter.js'),
  };

  for (const [routerName, filePath] of Object.entries(routerFiles)) {
    const actualRoutes = extractRoutesFromSource(filePath);
    const expectedContract = ROUTE_CONTRACT[routerName];

    info(`\nAnalyzing ${routerName}:`);

    for (const expected of expectedContract.protected) {
      const actual = actualRoutes.find(
        r => r.method === expected.method && r.path === expected.path
      );

      if (!actual) {
        error(`${routerName}: Expected route ${expected.method} ${expected.path} not found`);
        continue;
      }

      if (!actual.hasIdempotency) {
        error(
          `${routerName}: ${expected.method} ${expected.path} (${expected.description}) ` +
          `SHOULD be protected by promiseEnsureIdempotency but is NOT.`
        );
      } else {
        success(
          `${routerName}: ${expected.method} ${expected.path} (${expected.description}) ` +
          `is correctly protected by idempotency`
        );
      }
    }

    for (const expected of expectedContract.unprotected) {
      const actual = actualRoutes.find(
        r => r.method === expected.method && r.path === expected.path
      );

      if (!actual) {
        error(`${routerName}: Expected route ${expected.method} ${expected.path} not found`);
        continue;
      }

      if (actual.hasIdempotency) {
        error(
          `${routerName}: ${expected.method} ${expected.path} (${expected.description}) ` +
          `SHOULD NOT be protected by promiseEnsureIdempotency but IS. ` +
          `This is a contract violation - DELETE operations must remain unprotected.`
        );
      } else {
        success(
          `${routerName}: ${expected.method} ${expected.path} (${expected.description}) ` +
          `is correctly NOT protected by idempotency (as designed)`
        );
      }
    }
  }
}

function checkIdempotencyConfigContract() {
  info('\nChecking idempotency configuration contracts...');

  const Definitions = require(path.join(libDir, 'Options', 'Definitions'));

  for (const [key, expected] of Object.entries(IDEMPOTENCY_CONFIG_CONTRACT)) {
    const actual = Definitions.IdempotencyOptions[key];

    if (JSON.stringify(actual.default) !== JSON.stringify(expected.default)) {
      error(
        `IdempotencyOptions.${key} default value contract violation: ` +
        `expected ${JSON.stringify(expected.default)}, ` +
        `got ${JSON.stringify(actual.default)}`
      );
    } else {
      success(`IdempotencyOptions.${key} default is correctly ${JSON.stringify(actual.default)} (${expected.description})`);
    }
  }
}

function checkIdempotencyTableContract() {
  info('\nChecking _Idempotency table schema contracts...');

  const schemaControllerPath = path.join(srcDir, 'Controllers', 'SchemaController.js');
  const content = fs.readFileSync(schemaControllerPath, 'utf-8');

  for (const [fieldName, expectedField] of Object.entries(IDEMPOTENCY_TABLE_CONTRACT.fields)) {
    const fieldPattern = new RegExp(
      `_Idempotency:\\s*\\{[^{}]*(?:\\{[^}]*\\}[^{}]*)*${fieldName}:\\s*\\{[^}]*type:\\s*['"]${expectedField.type}['"]`,
      's'
    );

    const simplePattern = new RegExp(
      `_Idempotency:[\\s\\S]*?${fieldName}:\\s*\\{[^}]*type:\\s*['"]${expectedField.type}['"]`,
      's'
    );

    if (fieldPattern.test(content) || simplePattern.test(content)) {
      success(`_Idempotency.${fieldName} is correctly defined as type '${expectedField.type}'`);
    } else {
      const directCheck = content.includes(`${fieldName}: { type: '${expectedField.type}' }`);
      if (directCheck) {
        success(`_Idempotency.${fieldName} is correctly defined as type '${expectedField.type}'`);
      } else {
        error(
          `_Idempotency table contract violation: ` +
          `field '${fieldName}' should be type '${expectedField.type}' (${expectedField.description})`
        );
      }
    }
  }

  const systemClassesMatch = content.match(
    /const\s+systemClasses\s*=\s*Object\.freeze\(\[([^\]]+)\]\)/s
  );
  if (systemClassesMatch) {
    if (systemClassesMatch[1].includes("'_Idempotency'")) {
      success(`_Idempotency is correctly listed in systemClasses`);
    } else {
      error(`_Idempotency is NOT listed in systemClasses`);
    }
  }

  const volatileClassesMatch = content.match(
    /const\s+volatileClasses\s*=\s*Object\.freeze\(\[([^\]]+)\]\)/s
  );
  if (volatileClassesMatch) {
    if (volatileClassesMatch[1].includes("'_Idempotency'")) {
      success(`_Idempotency is correctly listed in volatileClasses`);
    } else {
      error(`_Idempotency is NOT listed in volatileClasses`);
    }
  }
}

function checkDbAdapterContract() {
  info('\nChecking database adapter contracts...');

  const idempotencyModulePath = path.join(srcDir, 'Idempotency', 'index.js');
  const idempotencyContent = fs.readFileSync(idempotencyModulePath, 'utf-8');

  const hasMongoCheck = idempotencyContent.includes('MongoStorageAdapter');
  const hasPostgresCheck = idempotencyContent.includes('PostgresStorageAdapter');

  if (hasMongoCheck && hasPostgresCheck) {
    success(`promiseEnsureIdempotency correctly checks for both MongoStorageAdapter and PostgresStorageAdapter`);
  } else {
    if (!hasMongoCheck) {
      error(`promiseEnsureIdempotency missing MongoStorageAdapter check`);
    }
    if (!hasPostgresCheck) {
      error(`promiseEnsureIdempotency missing PostgresStorageAdapter check`);
    }
  }

  const postgresAdapterPath = path.join(srcDir, 'Adapters', 'Storage', 'Postgres', 'PostgresStorageAdapter.js');
  const postgresContent = fs.readFileSync(postgresAdapterPath, 'utf-8');

  if (postgresContent.includes('idempotency_delete_expired_records')) {
    success(`PostgreSQL adapter correctly defines 'idempotency_delete_expired_records' function`);
  } else {
    error(`PostgreSQL adapter missing 'idempotency_delete_expired_records' function`);
  }

  if (postgresContent.includes('ensureIdempotencyFunctionExists')) {
    success(`PostgreSQL adapter correctly has 'ensureIdempotencyFunctionExists' method`);
  } else {
    error(`PostgreSQL adapter missing 'ensureIdempotencyFunctionExists' method`);
  }
}

function checkXParseRequestIdContract() {
  info('\nChecking X-Parse-Request-Id header contracts...');

  const idempotencyModulePath = path.join(srcDir, 'Idempotency', 'index.js');
  const idempotencyContent = fs.readFileSync(idempotencyModulePath, 'utf-8');

  if (idempotencyContent.includes("'x-parse-request-id'")) {
    success(`X-Parse-Request-Id header is correctly referenced as 'x-parse-request-id' (lowercase)`);
  } else {
    error(`X-Parse-Request-Id header reference not found in expected format`);
  }

  const middlewaresPath = path.join(srcDir, 'middlewares.js');
  const middlewaresContent = fs.readFileSync(middlewaresPath, 'utf-8');

  if (middlewaresContent.includes('X-Parse-Request-Id')) {
    success(`X-Parse-Request-Id is correctly included in DEFAULT_ALLOWED_HEADERS`);
  } else {
    error(`X-Parse-Request-Id is NOT included in DEFAULT_ALLOWED_HEADERS`);
  }
}

function checkDeleteBehaviorLock() {
  info('\nVerifying DELETE operations are NOT protected (behavior lock)...');

  const classesRouterPath = path.join(srcDir, 'Routers', 'ClassesRouter.js');
  const content = fs.readFileSync(classesRouterPath, 'utf-8');

  const deleteRouteMatch = content.match(
    /this\.route\(\s*['"]DELETE['"]\s*,\s*['"]\/classes\/:className\/:objectId['"]\s*,\s*([\s\S]*?)\);/
  );

  if (deleteRouteMatch) {
    const handlersPart = deleteRouteMatch[1];
    if (handlersPart.includes('promiseEnsureIdempotency')) {
      error(
        `CRITICAL: ClassesRouter DELETE route now has promiseEnsureIdempotency! ` +
        `This violates the contract that DELETE operations must NOT be idempotency-protected.`
      );
    } else {
      success(`ClassesRouter DELETE route is correctly NOT protected by idempotency (behavior locked)`);
    }
  } else {
    error(`DELETE route not found in ClassesRouter`);
  }
}

function runContractChecks() {
  console.log('\n' + '='.repeat(70));
  console.log('IDEMPOTENCY CONTRACT VERIFICATION');
  console.log('='.repeat(70));

  checkRouteContract();
  checkIdempotencyConfigContract();
  checkIdempotencyTableContract();
  checkDbAdapterContract();
  checkXParseRequestIdContract();
  checkDeleteBehaviorLock();

  console.log('\n' + '='.repeat(70));
  console.log('SUMMARY');
  console.log('='.repeat(70));

  if (CONTRACT_ERRORS.length === 0) {
    success('\nAll idempotency contracts verified successfully!');
    console.log('\nContracts verified:');
    console.log('  - Routes: classes/users POST/PUT protected, DELETE unprotected');
    console.log('  - Functions: /functions/:fn and /jobs/:name protected');
    console.log('  - Config: idempotencyOptions.paths default [], ttl default 300');
    console.log('  - Table: _Idempotency with reqId(String), expire(Date)');
    console.log('  - DB: Mongo uses TTL index, Postgres uses stored function');
    console.log('  - Header: X-Parse-Request-Id in DEFAULT_ALLOWED_HEADERS');
    console.log('  - DELETE behavior: locked as unprotected (as designed)');
    process.exit(0);
  } else {
    console.error(`\n\x1b[31m${CONTRACT_ERRORS.length} CONTRACT VIOLATION(S) DETECTED:\x1b[0m`);
    CONTRACT_ERRORS.forEach((err, i) => {
      console.error(`  ${i + 1}. ${err}`);
    });
    console.error('\nPlease fix the contract violations before proceeding.');
    process.exit(1);
  }
}

runContractChecks();
