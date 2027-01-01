import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

const ACCESS_KEY = "test-access-key";
const MISTRAL_API_KEY = "test-mistral-key";

function createEnv(overrides = {}) {
  const statements = [];
  const env = {
    APP_ACCESS_KEY: ACCESS_KEY,
    MISTRAL_API_KEY: MISTRAL_API_KEY,
    MODEL_IDS: "model-a, model-b",
    DB: {
      prepare(sql) {
        const statement = {
          sql,
          params: [],
          bind(...params) {
            this.params = params;
            return this;
          },
          async run() {
            statements.push({ sql: this.sql, params: this.params, op: "run" });
            return { success: true };
          },
          async all() {
            statements.push({ sql: this.sql, params: this.params, op: "all" });
            return { results: [] };
          },
          async first() {
            statements.push({ sql: this.sql, params: this.params, op: "first" });
            return null;
          },
        };
        return statement;
      },
    },
    FILES: {
      async put() {},
      async get() {
        return null;
      },
      async delete() {},
    },
    ...overrides,
  };
  return { env, statements };
}

function apiRequest(path, { method = "GET", headers = {}, body } = {}) {
  return new Request(`https://example.com${path}`, { method, headers, body });
}

test("config returns models without access key", async () => {
  const { env } = createEnv();
  const response = await worker.fetch(apiRequest("/api/config"), env);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.deepEqual(data.models, ["model-a", "model-b"]);
  assert.equal(data.aiConfigured, true);
});

test("chat requires access key", async () => {
  const { env } = createEnv();
  const response = await worker.fetch(apiRequest("/api/chat", { method: "POST" }), env);
  assert.equal(response.status, 401);
});

test("chat requires approval", async () => {
  const { env } = createEnv();
  const response = await worker.fetch(
    apiRequest("/api/chat", {
      method: "POST",
      headers: { "x-access-key": ACCESS_KEY },
    }),
    env
  );
  assert.equal(response.status, 403);
});

test("chat calls Mistral with sanitized messages", async (t) => {
  const { env } = createEnv();
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  let captured;
  globalThis.fetch = async (url, options) => {
    captured = { url, options };
    return new Response(
      JSON.stringify({ choices: [{ message: { content: "hello" } }] }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  };

  const response = await worker.fetch(
    apiRequest("/api/chat", {
      method: "POST",
      headers: {
        "x-access-key": ACCESS_KEY,
        "x-approve": "yes",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: "model-a",
        messages: [{ role: "user", content: " hello " }],
      }),
    }),
    env
  );

  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.content, "hello");
  assert.equal(captured.url, "https://api.mistral.ai/v1/chat/completions");
  const sent = JSON.parse(captured.options.body);
  assert.equal(sent.model, "model-a");
  assert.deepEqual(sent.messages, [{ role: "user", content: "hello" }]);
  assert.equal(captured.options.headers.authorization, `Bearer ${MISTRAL_API_KEY}`);
});

test("chat rejects invalid model", async () => {
  const { env } = createEnv();
  const response = await worker.fetch(
    apiRequest("/api/chat", {
      method: "POST",
      headers: {
        "x-access-key": ACCESS_KEY,
        "x-approve": "yes",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: "unknown",
        messages: [{ role: "user", content: "hello" }],
      }),
    }),
    env
  );
  assert.equal(response.status, 400);
});

test("folder creation saves metadata after approval", async () => {
  const { env, statements } = createEnv();
  const response = await worker.fetch(
    apiRequest("/api/folders", {
      method: "POST",
      headers: {
        "x-access-key": ACCESS_KEY,
        "x-approve": "yes",
        "content-type": "application/json",
      },
      body: JSON.stringify({ name: "Documents" }),
    }),
    env
  );
  assert.equal(response.status, 201);
  assert.equal(statements.length, 1);
  assert.match(statements[0].sql, /INSERT INTO folders/);
  assert.equal(statements[0].params[1], "Documents");
});

test("list files requires access key and returns empty results", async () => {
  const { env } = createEnv();
  const unauthorized = await worker.fetch(apiRequest("/api/files"), env);
  assert.equal(unauthorized.status, 401);

  const authorized = await worker.fetch(
    apiRequest("/api/files", { headers: { "x-access-key": ACCESS_KEY } }),
    env
  );
  assert.equal(authorized.status, 200);
  const data = await authorized.json();
  assert.deepEqual(data, { folders: [], files: [] });
});

test("download unknown file returns 404", async () => {
  const { env } = createEnv();
  const response = await worker.fetch(
    apiRequest("/api/files/00000000-0000-0000-0000-000000000000", {
      headers: { "x-access-key": ACCESS_KEY },
    }),
    env
  );
  assert.equal(response.status, 404);
});

test("missing Mistral key returns 503", async () => {
  const { env } = createEnv({ MISTRAL_API_KEY: "" });
  const response = await worker.fetch(
    apiRequest("/api/chat", {
      method: "POST",
      headers: {
        "x-access-key": ACCESS_KEY,
        "x-approve": "yes",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: "model-a",
        messages: [{ role: "user", content: "hello" }],
      }),
    }),
    env
  );
  assert.equal(response.status, 503);
});

test("file upload stores content in R2 and metadata in D1", async () => {
  let captured;
  const { env, statements } = createEnv({
    FILES: {
      async put(key, value, options) {
        captured = { key, value, options };
      },
      async get() {
        return null;
      },
      async delete() {},
    },
  });

  const form = new FormData();
  form.append("folderId", "folder-1");
  form.append("file", new File(["hello"], "note.txt", { type: "text/plain" }));

  const response = await worker.fetch(
    new Request("https://example.com/api/files", {
      method: "POST",
      headers: {
        "x-access-key": ACCESS_KEY,
        "x-approve": "yes",
      },
      body: form,
    }),
    env
  );

  assert.equal(response.status, 201);
  assert.equal(captured.options.httpMetadata.contentType, "text/plain");
  assert.equal(new TextDecoder().decode(captured.value), "hello");
  assert.equal(statements.length, 1);
  assert.match(statements[0].sql, /INSERT INTO files/);
});
