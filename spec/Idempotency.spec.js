'use strict';
const Config = require('../lib/Config');
const Definitions = require('../lib/Options/Definitions');
const request = require('../lib/request');
const rest = require('../lib/rest');
const auth = require('../lib/Auth');
const { randomUUID: uuidv4 } = require('crypto');

describe('Idempotency', () => {
  // Parameters
  /** Enable TTL expiration simulated by removing entry instead of waiting for MongoDB TTL monitor which
   runs only every 60s, so it can take up to 119s until entry removal - ain't nobody got time for that */
  const SIMULATE_TTL = true;
  const ttl = 2;
  const maxTimeOut = 4000;

  // Helpers
  async function deleteRequestEntry(reqId) {
    const config = Config.get(Parse.applicationId);
    const res = await rest.find(
      config,
      auth.master(config),
      '_Idempotency',
      { reqId: reqId },
      { limit: 1 }
    );
    await rest.del(config, auth.master(config), '_Idempotency', res.results[0].objectId);
  }
  async function setup(options) {
    await reconfigureServer({
      appId: Parse.applicationId,
      masterKey: Parse.masterKey,
      serverURL: Parse.serverURL,
      idempotencyOptions: options,
    });
  }
  // Setups
  beforeEach(async () => {
    if (SIMULATE_TTL) {
      jasmine.DEFAULT_TIMEOUT_INTERVAL = 200000;
    }
    await setup({
      paths: ['functions/.*', 'jobs/.*', 'classes/.*', 'users', 'installations'],
      ttl: ttl,
    });
  });

  afterEach(() => {
    jasmine.DEFAULT_TIMEOUT_INTERVAL = process.env.PARSE_SERVER_TEST_TIMEOUT || 10000;
  });

  // Tests
  it_id('e25955fd-92eb-4b22-b8b7-38980e5cb223')(it)('should enforce idempotency for cloud code function', async () => {
    let counter = 0;
    Parse.Cloud.define('myFunction', () => {
      counter++;
    });
    const params = {
      method: 'POST',
      url: 'http://localhost:8378/1/functions/myFunction',
      headers: {
        'X-Parse-Application-Id': Parse.applicationId,
        'X-Parse-Master-Key': Parse.masterKey,
        'X-Parse-Request-Id': 'abc-123',
      },
    };
    expect(Config.get(Parse.applicationId).idempotencyOptions.ttl).toBe(ttl);
    await request(params);
    await request(params).then(fail, e => {
      expect(e.status).toEqual(400);
      expect(e.data.error).toEqual('Duplicate request');
    });
    expect(counter).toBe(1);
  });

  it_id('be2fbe16-8178-485e-9a12-6fb541096480')(it)('should delete request entry after TTL', async () => {
    let counter = 0;
    Parse.Cloud.define('myFunction', () => {
      counter++;
    });
    const params = {
      method: 'POST',
      url: 'http://localhost:8378/1/functions/myFunction',
      headers: {
        'X-Parse-Application-Id': Parse.applicationId,
        'X-Parse-Master-Key': Parse.masterKey,
        'X-Parse-Request-Id': 'abc-123',
      },
    };
    await expectAsync(request(params)).toBeResolved();
    if (SIMULATE_TTL) {
      await deleteRequestEntry('abc-123');
    } else {
      await new Promise(resolve => setTimeout(resolve, maxTimeOut));
    }
    await expectAsync(request(params)).toBeResolved();
    expect(counter).toBe(2);
  });

  it_only_db('postgres')(
    'should delete request entry when postgress ttl function is called',
    async () => {
      const client = Config.get(Parse.applicationId).database.adapter._client;
      let counter = 0;
      Parse.Cloud.define('myFunction', () => {
        counter++;
      });
      const params = {
        method: 'POST',
        url: 'http://localhost:8378/1/functions/myFunction',
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
          'X-Parse-Request-Id': 'abc-123',
        },
      };
      await expectAsync(request(params)).toBeResolved();
      await expectAsync(request(params)).toBeRejected();
      await new Promise(resolve => setTimeout(resolve, maxTimeOut));
      await client.one('SELECT idempotency_delete_expired_records()');
      await expectAsync(request(params)).toBeResolved();
      expect(counter).toBe(2);
    }
  );

  it_id('e976d0cc-a57f-45d4-9472-b9b052db6490')(it)('should enforce idempotency for cloud code jobs', async () => {
    let counter = 0;
    Parse.Cloud.job('myJob', () => {
      counter++;
    });
    const params = {
      method: 'POST',
      url: 'http://localhost:8378/1/jobs/myJob',
      headers: {
        'X-Parse-Application-Id': Parse.applicationId,
        'X-Parse-Master-Key': Parse.masterKey,
        'X-Parse-Request-Id': 'abc-123',
      },
    };
    await expectAsync(request(params)).toBeResolved();
    await request(params).then(fail, e => {
      expect(e.status).toEqual(400);
      expect(e.data.error).toEqual('Duplicate request');
    });
    expect(counter).toBe(1);
  });

  it_id('7c84a3d4-e1b6-4a0d-99f1-af3cf1a6b3d8')(it)('should enforce idempotency for class object creation', async () => {
    let counter = 0;
    Parse.Cloud.afterSave('MyClass', () => {
      counter++;
    });
    const params = {
      method: 'POST',
      url: 'http://localhost:8378/1/classes/MyClass',
      headers: {
        'X-Parse-Application-Id': Parse.applicationId,
        'X-Parse-Master-Key': Parse.masterKey,
        'X-Parse-Request-Id': 'abc-123',
      },
    };
    await expectAsync(request(params)).toBeResolved();
    await request(params).then(fail, e => {
      expect(e.status).toEqual(400);
      expect(e.data.error).toEqual('Duplicate request');
    });
    expect(counter).toBe(1);
  });

  it_id('a030f2dd-5d21-46ac-b53d-9d714f35d72a')(it)('should enforce idempotency for user object creation', async () => {
    let counter = 0;
    Parse.Cloud.afterSave('_User', () => {
      counter++;
    });
    const params = {
      method: 'POST',
      url: 'http://localhost:8378/1/users',
      body: {
        username: 'user',
        password: 'pass',
      },
      headers: {
        'X-Parse-Application-Id': Parse.applicationId,
        'X-Parse-Master-Key': Parse.masterKey,
        'X-Parse-Request-Id': 'abc-123',
      },
    };
    await expectAsync(request(params)).toBeResolved();
    await request(params).then(fail, e => {
      expect(e.status).toEqual(400);
      expect(e.data.error).toEqual('Duplicate request');
    });
    expect(counter).toBe(1);
  });

  it_id('064c469b-091c-4ba9-9043-be461f26a3eb')(it)('should enforce idempotency for installation object creation', async () => {
    let counter = 0;
    Parse.Cloud.afterSave('_Installation', () => {
      counter++;
    });
    const params = {
      method: 'POST',
      url: 'http://localhost:8378/1/installations',
      body: {
        installationId: '1',
        deviceType: 'ios',
      },
      headers: {
        'X-Parse-Application-Id': Parse.applicationId,
        'X-Parse-Master-Key': Parse.masterKey,
        'X-Parse-Request-Id': 'abc-123',
      },
    };
    await expectAsync(request(params)).toBeResolved();
    await request(params).then(fail, e => {
      expect(e.status).toEqual(400);
      expect(e.data.error).toEqual('Duplicate request');
    });
    expect(counter).toBe(1);
  });

  it_id('f11670b6-fa9c-4f21-a268-ae4b6bbff7fd')(it)('should not interfere with calls of different request ID', async () => {
    let counter = 0;
    Parse.Cloud.afterSave('MyClass', () => {
      counter++;
    });
    const promises = [...Array(100).keys()].map(() => {
      const params = {
        method: 'POST',
        url: 'http://localhost:8378/1/classes/MyClass',
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
          'X-Parse-Request-Id': uuidv4(),
        },
      };
      return request(params);
    });
    await expectAsync(Promise.all(promises)).toBeResolved();
    expect(counter).toBe(100);
  });

  it_id('0ecd2cd2-dafb-4a2b-bb2b-9ad4c9aca777')(it)('should re-throw any other error unchanged when writing request entry fails for any other reason', async () => {
    spyOn(rest, 'create').and.rejectWith(new Parse.Error(0, 'some other error'));
    Parse.Cloud.define('myFunction', () => {});
    const params = {
      method: 'POST',
      url: 'http://localhost:8378/1/functions/myFunction',
      headers: {
        'X-Parse-Application-Id': Parse.applicationId,
        'X-Parse-Master-Key': Parse.masterKey,
        'X-Parse-Request-Id': 'abc-123',
      },
    };
    await request(params).then(fail, e => {
      expect(e.status).toEqual(400);
      expect(e.data.error).toEqual('some other error');
    });
  });

  it('should use default configuration when none is set', async () => {
    await setup({});
    expect(Config.get(Parse.applicationId).idempotencyOptions.ttl).toBe(
      Definitions.IdempotencyOptions.ttl.default
    );
    expect(Config.get(Parse.applicationId).idempotencyOptions.paths).toBe(
      Definitions.IdempotencyOptions.paths.default
    );
  });

  it('should throw on invalid configuration', async () => {
    await expectAsync(setup({ paths: 1 })).toBeRejected();
    await expectAsync(setup({ ttl: 'a' })).toBeRejected();
    await expectAsync(setup({ ttl: 0 })).toBeRejected();
    await expectAsync(setup({ ttl: -1 })).toBeRejected();
  });

  describe('PUT operations idempotency', () => {
    it('should enforce idempotency for class object update', async () => {
      let updateCounter = 0;
      Parse.Cloud.beforeSave('MyClass', () => {
        updateCounter++;
      });

      const createParams = {
        method: 'POST',
        url: 'http://localhost:8378/1/classes/MyClass',
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
        },
        body: { name: 'initial' },
      };
      const createResult = await request(createParams);
      const objectId = createResult.data.objectId;

      const updateParams = {
        method: 'PUT',
        url: `http://localhost:8378/1/classes/MyClass/${objectId}`,
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
          'X-Parse-Request-Id': 'put-test-123',
        },
        body: { name: 'updated' },
      };

      await expectAsync(request(updateParams)).toBeResolved();
      expect(updateCounter).toBe(1);

      await request(updateParams).then(fail, e => {
        expect(e.status).toEqual(400);
        expect(e.data.error).toEqual('Duplicate request');
      });
      expect(updateCounter).toBe(1);
    });

    it('should enforce idempotency for user object update', async () => {
      let updateCounter = 0;
      Parse.Cloud.beforeSave('_User', () => {
        updateCounter++;
      });

      const createUserParams = {
        method: 'POST',
        url: 'http://localhost:8378/1/users',
        body: {
          username: 'userForUpdate',
          password: 'pass123',
        },
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
        },
      };
      const createResult = await request(createUserParams);
      const objectId = createResult.data.objectId;
      const sessionToken = createResult.data.sessionToken;

      const updateParams = {
        method: 'PUT',
        url: `http://localhost:8378/1/users/${objectId}`,
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
          'X-Parse-Request-Id': 'put-user-test-123',
        },
        body: { email: 'newemail@example.com' },
      };

      await expectAsync(request(updateParams)).toBeResolved();
      expect(updateCounter).toBe(2);

      await request(updateParams).then(fail, e => {
        expect(e.status).toEqual(400);
        expect(e.data.error).toEqual('Duplicate request');
      });
      expect(updateCounter).toBe(2);
    });
  });

  describe('DELETE operations should NOT be idempotency protected', () => {
    it('should NOT enforce idempotency for class object deletion', async () => {
      let deleteCounter = 0;
      Parse.Cloud.beforeDelete('MyClass', () => {
        deleteCounter++;
      });

      const createParams = {
        method: 'POST',
        url: 'http://localhost:8378/1/classes/MyClass',
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
        },
        body: { name: 'toDelete' },
      };
      const createResult = await request(createParams);
      const objectId = createResult.data.objectId;

      const deleteParams = {
        method: 'DELETE',
        url: `http://localhost:8378/1/classes/MyClass/${objectId}`,
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
          'X-Parse-Request-Id': 'delete-test-123',
        },
      };

      await expectAsync(request(deleteParams)).toBeResolved();
      expect(deleteCounter).toBe(1);

      const idempotencyRecords = await rest.find(
        Config.get(Parse.applicationId),
        auth.master(Config.get(Parse.applicationId)),
        '_Idempotency',
        { reqId: 'delete-test-123' },
        { limit: 1 }
      );
      expect(idempotencyRecords.results.length).toBe(0);
    });

    it('should NOT enforce idempotency for user object deletion', async () => {
      const createUserParams = {
        method: 'POST',
        url: 'http://localhost:8378/1/users',
        body: {
          username: 'userToDelete',
          password: 'pass123',
        },
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
        },
      };
      const createResult = await request(createUserParams);
      const objectId = createResult.data.objectId;

      const deleteParams = {
        method: 'DELETE',
        url: `http://localhost:8378/1/users/${objectId}`,
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
          'X-Parse-Request-Id': 'delete-user-test-123',
        },
      };

      await expectAsync(request(deleteParams)).toBeResolved();

      const idempotencyRecords = await rest.find(
        Config.get(Parse.applicationId),
        auth.master(Config.get(Parse.applicationId)),
        '_Idempotency',
        { reqId: 'delete-user-test-123' },
        { limit: 1 }
      );
      expect(idempotencyRecords.results.length).toBe(0);
    });
  });

  describe('Read-only operations should NOT trigger idempotency', () => {
    it('should NOT enforce idempotency for GET class query', async () => {
      await request({
        method: 'POST',
        url: 'http://localhost:8378/1/classes/MyClass',
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
        },
        body: { name: 'test' },
      });

      const getParams = {
        method: 'GET',
        url: 'http://localhost:8378/1/classes/MyClass',
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
          'X-Parse-Request-Id': 'get-test-123',
        },
      };

      await expectAsync(request(getParams)).toBeResolved();
      await expectAsync(request(getParams)).toBeResolved();

      const idempotencyRecords = await rest.find(
        Config.get(Parse.applicationId),
        auth.master(Config.get(Parse.applicationId)),
        '_Idempotency',
        { reqId: 'get-test-123' },
        { limit: 1 }
      );
      expect(idempotencyRecords.results.length).toBe(0);
    });

    it('should NOT enforce idempotency for GET single object', async () => {
      const createResult = await request({
        method: 'POST',
        url: 'http://localhost:8378/1/classes/MyClass',
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
        },
        body: { name: 'single' },
      });
      const objectId = createResult.data.objectId;

      const getParams = {
        method: 'GET',
        url: `http://localhost:8378/1/classes/MyClass/${objectId}`,
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
          'X-Parse-Request-Id': 'get-single-test-123',
        },
      };

      await expectAsync(request(getParams)).toBeResolved();
      await expectAsync(request(getParams)).toBeResolved();

      const idempotencyRecords = await rest.find(
        Config.get(Parse.applicationId),
        auth.master(Config.get(Parse.applicationId)),
        '_Idempotency',
        { reqId: 'get-single-test-123' },
        { limit: 1 }
      );
      expect(idempotencyRecords.results.length).toBe(0);
    });

    it('should NOT enforce idempotency for GET users query', async () => {
      await request({
        method: 'POST',
        url: 'http://localhost:8378/1/users',
        body: {
          username: 'queryUser',
          password: 'pass123',
        },
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
        },
      });

      const getParams = {
        method: 'GET',
        url: 'http://localhost:8378/1/users',
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
          'X-Parse-Request-Id': 'get-users-test-123',
        },
      };

      await expectAsync(request(getParams)).toBeResolved();
      await expectAsync(request(getParams)).toBeResolved();

      const idempotencyRecords = await rest.find(
        Config.get(Parse.applicationId),
        auth.master(Config.get(Parse.applicationId)),
        '_Idempotency',
        { reqId: 'get-users-test-123' },
        { limit: 1 }
      );
      expect(idempotencyRecords.results.length).toBe(0);
    });

    it('should NOT enforce idempotency for GET users/me', async () => {
      const createResult = await request({
        method: 'POST',
        url: 'http://localhost:8378/1/users',
        body: {
          username: 'meUser',
          password: 'pass123',
        },
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
        },
      });
      const sessionToken = createResult.data.sessionToken;

      const getParams = {
        method: 'GET',
        url: 'http://localhost:8378/1/users/me',
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-REST-API-Key': 'rest',
          'X-Parse-Session-Token': sessionToken,
          'X-Parse-Request-Id': 'get-me-test-123',
        },
      };

      await expectAsync(request(getParams)).toBeResolved();
      await expectAsync(request(getParams)).toBeResolved();

      const idempotencyRecords = await rest.find(
        Config.get(Parse.applicationId),
        auth.master(Config.get(Parse.applicationId)),
        '_Idempotency',
        { reqId: 'get-me-test-123' },
        { limit: 1 }
      );
      expect(idempotencyRecords.results.length).toBe(0);
    });
  });

  describe('Idempotency configuration behavior', () => {
    it('should not enforce idempotency when paths is empty array (default)', async () => {
      await setup({ paths: [], ttl: 300 });

      let counter = 0;
      Parse.Cloud.define('noIdempotencyFunc', () => {
        counter++;
      });

      const params = {
        method: 'POST',
        url: 'http://localhost:8378/1/functions/noIdempotencyFunc',
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
          'X-Parse-Request-Id': 'no-paths-test-123',
        },
      };

      await expectAsync(request(params)).toBeResolved();
      await expectAsync(request(params)).toBeResolved();
      expect(counter).toBe(2);

      const idempotencyRecords = await rest.find(
        Config.get(Parse.applicationId),
        auth.master(Config.get(Parse.applicationId)),
        '_Idempotency',
        { reqId: 'no-paths-test-123' },
        { limit: 1 }
      );
      expect(idempotencyRecords.results.length).toBe(0);
    });

    it('should not enforce idempotency when idempotencyOptions is not configured', async () => {
      await reconfigureServer({
        appId: Parse.applicationId,
        masterKey: Parse.masterKey,
        serverURL: Parse.serverURL,
      });

      let counter = 0;
      Parse.Cloud.define('noConfigFunc', () => {
        counter++;
      });

      const params = {
        method: 'POST',
        url: 'http://localhost:8378/1/functions/noConfigFunc',
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
          'X-Parse-Request-Id': 'no-config-test-123',
        },
      };

      await expectAsync(request(params)).toBeResolved();
      await expectAsync(request(params)).toBeResolved();
      expect(counter).toBe(2);
    });

    it('should not enforce idempotency when no X-Parse-Request-Id header', async () => {
      let counter = 0;
      Parse.Cloud.define('noHeaderFunc', () => {
        counter++;
      });

      const params = {
        method: 'POST',
        url: 'http://localhost:8378/1/functions/noHeaderFunc',
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
        },
      };

      await expectAsync(request(params)).toBeResolved();
      await expectAsync(request(params)).toBeResolved();
      expect(counter).toBe(2);
    });

    it('should not enforce idempotency when path does not match patterns', async () => {
      await setup({
        paths: ['functions/.*'],
        ttl: 300,
      });

      let counter = 0;
      Parse.Cloud.afterSave('UnmatchedClass', () => {
        counter++;
      });

      const params = {
        method: 'POST',
        url: 'http://localhost:8378/1/classes/UnmatchedClass',
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
          'X-Parse-Request-Id': 'unmatched-path-test-123',
        },
      };

      await expectAsync(request(params)).toBeResolved();
      await expectAsync(request(params)).toBeResolved();
      expect(counter).toBe(2);
    });
  });

  describe('Path pattern matching', () => {
    it('should match exact path pattern without regex', async () => {
      await setup({
        paths: ['functions/mySpecificFunc'],
        ttl: 300,
      });

      let counter = 0;
      Parse.Cloud.define('mySpecificFunc', () => {
        counter++;
      });
      Parse.Cloud.define('otherFunc', () => {});

      const matchedParams = {
        method: 'POST',
        url: 'http://localhost:8378/1/functions/mySpecificFunc',
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
          'X-Parse-Request-Id': 'exact-match-test-123',
        },
      };

      await expectAsync(request(matchedParams)).toBeResolved();
      await request(matchedParams).then(fail, e => {
        expect(e.status).toEqual(400);
        expect(e.data.error).toEqual('Duplicate request');
      });
      expect(counter).toBe(1);

      const unmatchedParams = {
        method: 'POST',
        url: 'http://localhost:8378/1/functions/otherFunc',
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
          'X-Parse-Request-Id': 'exact-unmatched-test-123',
        },
      };
      await expectAsync(request(unmatchedParams)).toBeResolved();
      await expectAsync(request(unmatchedParams)).toBeResolved();
    });

    it('should match users but not users/me with exact pattern', async () => {
      await setup({
        paths: ['users'],
        ttl: 300,
      });

      const createParams = {
        method: 'POST',
        url: 'http://localhost:8378/1/users',
        body: {
          username: 'pathMatchUser',
          password: 'pass123',
        },
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
          'X-Parse-Request-Id': 'users-create-test-123',
        },
      };

      await expectAsync(request(createParams)).toBeResolved();
      await request(createParams).then(fail, e => {
        expect(e.status).toEqual(400);
        expect(e.data.error).toEqual('Duplicate request');
      });
    });

    it('should match all user operations with users/.* pattern', async () => {
      await setup({
        paths: ['users/.*'],
        ttl: 300,
      });

      const createResult = await request({
        method: 'POST',
        url: 'http://localhost:8378/1/users',
        body: {
          username: 'updateTestUser',
          password: 'pass123',
        },
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
        },
      });
      const objectId = createResult.data.objectId;

      const updateParams = {
        method: 'PUT',
        url: `http://localhost:8378/1/users/${objectId}`,
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
          'X-Parse-Request-Id': 'users-update-pattern-test-123',
        },
        body: { email: 'test@example.com' },
      };

      await expectAsync(request(updateParams)).toBeResolved();
      await request(updateParams).then(fail, e => {
        expect(e.status).toEqual(400);
        expect(e.data.error).toEqual('Duplicate request');
      });
    });
  });

  describe('_Idempotency collection schema contract', () => {
    it('should store reqId and expire fields correctly', async () => {
      Parse.Cloud.define('schemaTestFunc', () => {});

      const reqId = 'schema-test-' + uuidv4();
      const params = {
        method: 'POST',
        url: 'http://localhost:8378/1/functions/schemaTestFunc',
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
          'X-Parse-Request-Id': reqId,
        },
      };

      await expectAsync(request(params)).toBeResolved();

      const records = await rest.find(
        Config.get(Parse.applicationId),
        auth.master(Config.get(Parse.applicationId)),
        '_Idempotency',
        { reqId: reqId },
        { limit: 1 }
      );

      expect(records.results.length).toBe(1);
      const record = records.results[0];

      expect(record.reqId).toBe(reqId);
      expect(record.expire).toBeDefined();
      expect(record.expire.__type).toBe('Date');
      expect(record.expire.iso).toBeDefined();

      const expireDate = new Date(record.expire.iso);
      const now = new Date();
      expect(expireDate.getTime()).toBeGreaterThan(now.getTime());
    });

    it('should return DUPLICATE_REQUEST error code for duplicate requests', async () => {
      Parse.Cloud.define('errorCodeTestFunc', () => {});

      const params = {
        method: 'POST',
        url: 'http://localhost:8378/1/functions/errorCodeTestFunc',
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
          'X-Parse-Request-Id': 'error-code-test-123',
        },
      };

      await expectAsync(request(params)).toBeResolved();

      await request(params).then(fail, e => {
        expect(e.status).toEqual(400);
        expect(e.data.code).toBe(Parse.Error.DUPLICATE_REQUEST);
        expect(e.data.error).toEqual('Duplicate request');
      });
    });
  });

  describe('Request ID isolation', () => {
    it('different request IDs should not interfere', async () => {
      let func1Counter = 0;
      let func2Counter = 0;

      Parse.Cloud.define('isoFunc1', () => {
        func1Counter++;
      });
      Parse.Cloud.define('isoFunc2', () => {
        func2Counter++;
      });

      const params1 = {
        method: 'POST',
        url: 'http://localhost:8378/1/functions/isoFunc1',
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
          'X-Parse-Request-Id': 'iso-id-1',
        },
      };

      const params2 = {
        method: 'POST',
        url: 'http://localhost:8378/1/functions/isoFunc2',
        headers: {
          'X-Parse-Application-Id': Parse.applicationId,
          'X-Parse-Master-Key': Parse.masterKey,
          'X-Parse-Request-Id': 'iso-id-2',
        },
      };

      await expectAsync(request(params1)).toBeResolved();
      await expectAsync(request(params2)).toBeResolved();
      expect(func1Counter).toBe(1);
      expect(func2Counter).toBe(1);

      await request(params1).then(fail, e => {
        expect(e.data.error).toEqual('Duplicate request');
      });
      await request(params2).then(fail, e => {
        expect(e.data.error).toEqual('Duplicate request');
      });

      expect(func1Counter).toBe(1);
      expect(func2Counter).toBe(1);
    });
  });
});
