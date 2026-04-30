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

  it('should return cached result for duplicate PUT request', async () => {
    let updateCount = 0;
    Parse.Cloud.beforeSave('TestClass', () => {
      updateCount++;
    });

    const obj = new Parse.Object('TestClass');
    obj.set('value', 1);
    await obj.save();
    const objectId = obj.id;

    const params = {
      method: 'PUT',
      url: `http://localhost:8378/1/classes/TestClass/${objectId}`,
      body: { value: 2 },
      headers: {
        'X-Parse-Application-Id': Parse.applicationId,
        'X-Parse-Master-Key': Parse.masterKey,
        'X-Parse-Request-Id': 'put-test-123',
      },
    };

    const result1 = await request(params);
    expect(result1.data.updatedAt).toBeDefined();

    const result2 = await request(params);
    expect(result2.data.updatedAt).toEqual(result1.data.updatedAt);

    expect(updateCount).toBe(1);
  });

  it('should return cached result for duplicate DELETE request', async () => {
    let deleteCount = 0;
    Parse.Cloud.beforeDelete('TestDeleteClass', () => {
      deleteCount++;
    });

    const obj = new Parse.Object('TestDeleteClass');
    obj.set('value', 1);
    await obj.save();
    const objectId = obj.id;

    const params = {
      method: 'DELETE',
      url: `http://localhost:8378/1/classes/TestDeleteClass/${objectId}`,
      headers: {
        'X-Parse-Application-Id': Parse.applicationId,
        'X-Parse-Master-Key': Parse.masterKey,
        'X-Parse-Request-Id': 'delete-test-123',
      },
    };

    const result1 = await request(params);
    expect(result1.status).toEqual(200);

    const result2 = await request(params);
    expect(result2.status).toEqual(200);

    expect(deleteCount).toBe(1);
  });

  it('should throw conflict error when requestId is reused with different body', async () => {
    const obj = new Parse.Object('ConflictTestClass');
    obj.set('value', 1);
    await obj.save();
    const objectId = obj.id;

    const params1 = {
      method: 'PUT',
      url: `http://localhost:8378/1/classes/ConflictTestClass/${objectId}`,
      body: { value: 2 },
      headers: {
        'X-Parse-Application-Id': Parse.applicationId,
        'X-Parse-Master-Key': Parse.masterKey,
        'X-Parse-Request-Id': 'conflict-test-123',
      },
    };

    const params2 = {
      method: 'PUT',
      url: `http://localhost:8378/1/classes/ConflictTestClass/${objectId}`,
      body: { value: 3 },
      headers: {
        'X-Parse-Application-Id': Parse.applicationId,
        'X-Parse-Master-Key': Parse.masterKey,
        'X-Parse-Request-Id': 'conflict-test-123',
      },
    };

    await request(params1);
    await request(params2).then(fail, e => {
      expect(e.status).toEqual(400);
      expect(e.data.error).toContain('Request ID has been used for a different request');
    });
  });

  it('should throw conflict error when requestId is reused with different method', async () => {
    const obj = new Parse.Object('MethodConflictClass');
    obj.set('value', 1);
    await obj.save();
    const objectId = obj.id;

    const params1 = {
      method: 'PUT',
      url: `http://localhost:8378/1/classes/MethodConflictClass/${objectId}`,
      body: { value: 2 },
      headers: {
        'X-Parse-Application-Id': Parse.applicationId,
        'X-Parse-Master-Key': Parse.masterKey,
        'X-Parse-Request-Id': 'method-conflict-123',
      },
    };

    const params2 = {
      method: 'DELETE',
      url: `http://localhost:8378/1/classes/MethodConflictClass/${objectId}`,
      headers: {
        'X-Parse-Application-Id': Parse.applicationId,
        'X-Parse-Master-Key': Parse.masterKey,
        'X-Parse-Request-Id': 'method-conflict-123',
      },
    };

    await request(params1);
    await request(params2).then(fail, e => {
      expect(e.status).toEqual(400);
      expect(e.data.error).toContain('Request ID has been used for a different request');
    });
  });

  it('should throw conflict error when requestId is reused with different objectId', async () => {
    const obj1 = new Parse.Object('ObjectIdConflictClass');
    obj1.set('value', 1);
    await obj1.save();
    const objectId1 = obj1.id;

    const obj2 = new Parse.Object('ObjectIdConflictClass');
    obj2.set('value', 2);
    await obj2.save();
    const objectId2 = obj2.id;

    const params1 = {
      method: 'PUT',
      url: `http://localhost:8378/1/classes/ObjectIdConflictClass/${objectId1}`,
      body: { value: 10 },
      headers: {
        'X-Parse-Application-Id': Parse.applicationId,
        'X-Parse-Master-Key': Parse.masterKey,
        'X-Parse-Request-Id': 'objectid-conflict-123',
      },
    };

    const params2 = {
      method: 'PUT',
      url: `http://localhost:8378/1/classes/ObjectIdConflictClass/${objectId2}`,
      body: { value: 10 },
      headers: {
        'X-Parse-Application-Id': Parse.applicationId,
        'X-Parse-Master-Key': Parse.masterKey,
        'X-Parse-Request-Id': 'objectid-conflict-123',
      },
    };

    await request(params1);
    await request(params2).then(fail, e => {
      expect(e.status).toEqual(400);
      expect(e.data.error).toContain('Request ID has been used for a different request');
    });
  });

  it('should not apply idempotency when idempotencyOptions is not enabled', async () => {
    await setup({ paths: [], ttl: 300 });

    let updateCount = 0;
    Parse.Cloud.beforeSave('NoIdempotencyClass', () => {
      updateCount++;
    });

    const obj = new Parse.Object('NoIdempotencyClass');
    obj.set('value', 1);
    await obj.save();
    const objectId = obj.id;

    const params = {
      method: 'PUT',
      url: `http://localhost:8378/1/classes/NoIdempotencyClass/${objectId}`,
      body: { value: 2 },
      headers: {
        'X-Parse-Application-Id': Parse.applicationId,
        'X-Parse-Master-Key': Parse.masterKey,
        'X-Parse-Request-Id': 'no-idempotency-123',
      },
    };

    await request(params);
    await request(params);

    expect(updateCount).toBe(2);
  });

  it('should not apply idempotency to GET requests', async () => {
    const obj = new Parse.Object('GetTestClass');
    obj.set('value', 1);
    await obj.save();
    const objectId = obj.id;

    const params = {
      method: 'GET',
      url: `http://localhost:8378/1/classes/GetTestClass/${objectId}`,
      headers: {
        'X-Parse-Application-Id': Parse.applicationId,
        'X-Parse-Master-Key': Parse.masterKey,
        'X-Parse-Request-Id': 'get-test-123',
      },
    };

    const result1 = await request(params);
    expect(result1.data.objectId).toEqual(objectId);

    const result2 = await request(params);
    expect(result2.data.objectId).toEqual(objectId);
  });

  it('should not apply idempotency to find requests', async () => {
    const obj1 = new Parse.Object('FindTestClass');
    obj1.set('value', 1);
    await obj1.save();

    const obj2 = new Parse.Object('FindTestClass');
    obj2.set('value', 2);
    await obj2.save();

    const params = {
      method: 'GET',
      url: 'http://localhost:8378/1/classes/FindTestClass',
      headers: {
        'X-Parse-Application-Id': Parse.applicationId,
        'X-Parse-Master-Key': Parse.masterKey,
        'X-Parse-Request-Id': 'find-test-123',
      },
    };

    const result1 = await request(params);
    expect(result1.data.results.length).toBeGreaterThan(0);

    const result2 = await request(params);
    expect(result2.data.results.length).toEqual(result1.data.results.length);
  });

  it('should return cached error for failed request', async () => {
    let deleteAttempts = 0;
    Parse.Cloud.beforeDelete('ErrorCacheClass', () => {
      deleteAttempts++;
      throw new Parse.Error(Parse.Error.OBJECT_NOT_FOUND, 'Object not found');
    });

    const obj = new Parse.Object('ErrorCacheClass');
    obj.set('value', 1);
    await obj.save();
    const objectId = obj.id;

    const params = {
      method: 'DELETE',
      url: `http://localhost:8378/1/classes/ErrorCacheClass/${objectId}`,
      headers: {
        'X-Parse-Application-Id': Parse.applicationId,
        'X-Parse-Master-Key': Parse.masterKey,
        'X-Parse-Request-Id': 'error-cache-123',
      },
    };

    await request(params).then(fail, e => {
      expect(e.status).toEqual(404);
      expect(e.data.code).toEqual(Parse.Error.OBJECT_NOT_FOUND);
    });

    await request(params).then(fail, e => {
      expect(e.status).toEqual(404);
      expect(e.data.code).toEqual(Parse.Error.OBJECT_NOT_FOUND);
    });

    expect(deleteAttempts).toBe(1);
  });

  it('should throw conflict error when requestId is reused with different path', async () => {
    const obj1 = new Parse.Object('PathConflictClass1');
    obj1.set('value', 1);
    await obj1.save();
    const objectId1 = obj1.id;

    const obj2 = new Parse.Object('PathConflictClass2');
    obj2.set('value', 2);
    await obj2.save();
    const objectId2 = obj2.id;

    const params1 = {
      method: 'PUT',
      url: `http://localhost:8378/1/classes/PathConflictClass1/${objectId1}`,
      body: { value: 10 },
      headers: {
        'X-Parse-Application-Id': Parse.applicationId,
        'X-Parse-Master-Key': Parse.masterKey,
        'X-Parse-Request-Id': 'path-conflict-123',
      },
    };

    const params2 = {
      method: 'PUT',
      url: `http://localhost:8378/1/classes/PathConflictClass2/${objectId2}`,
      body: { value: 10 },
      headers: {
        'X-Parse-Application-Id': Parse.applicationId,
        'X-Parse-Master-Key': Parse.masterKey,
        'X-Parse-Request-Id': 'path-conflict-123',
      },
    };

    await request(params1);
    await request(params2).then(fail, e => {
      expect(e.status).toEqual(400);
      expect(e.data.error).toContain('Request ID has been used for a different request');
    });
  });

  it('should throw conflict error when requestId is reused with different path (PUT vs DELETE on same object)', async () => {
    const obj = new Parse.Object('PathConflictClass3');
    obj.set('value', 1);
    await obj.save();
    const objectId = obj.id;

    const params1 = {
      method: 'PUT',
      url: `http://localhost:8378/1/classes/PathConflictClass3/${objectId}`,
      body: { value: 10 },
      headers: {
        'X-Parse-Application-Id': Parse.applicationId,
        'X-Parse-Master-Key': Parse.masterKey,
        'X-Parse-Request-Id': 'path-conflict-456',
      },
    };

    const params2 = {
      method: 'DELETE',
      url: `http://localhost:8378/1/classes/PathConflictClass3/${objectId}`,
      headers: {
        'X-Parse-Application-Id': Parse.applicationId,
        'X-Parse-Master-Key': Parse.masterKey,
        'X-Parse-Request-Id': 'path-conflict-456',
      },
    };

    await request(params1);
    await request(params2).then(fail, e => {
      expect(e.status).toEqual(400);
      expect(e.data.error).toContain('Request ID has been used for a different request');
    });
  });
});
