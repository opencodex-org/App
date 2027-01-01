const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
const MAX_FILE_SIZE = 2 * 1024 * 1024;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

function error(message, status = 400) {
  return json({ error: message }, status);
}

function modelsFromEnv(env) {
  return (env.MODEL_IDS || "")
    .split(",")
    .map((model) => model.trim())
    .filter(Boolean);
}

function requireApiAccess(request, env) {
  if (!env.APP_ACCESS_KEY) return error("APP_ACCESS_KEY is not configured", 503);
  if (request.headers.get("x-access-key") !== env.APP_ACCESS_KEY) return error("Unauthorized", 401);
  return null;
}

function requireApproval(request) {
  if (request.headers.get("x-approve") !== "yes") return error("Approval required", 403);
  return null;
}

async function handleChat(request, env) {
  if (!env.MISTRAL_API_KEY) return error("MISTRAL_API_KEY is not configured", 503);

  let body;
  try {
    body = await request.json();
  } catch {
    return error("Invalid JSON", 400);
  }

  const model = typeof body.model === "string" ? body.model.trim() : "";
  if (!model || !modelsFromEnv(env).includes(model)) return error("Invalid model", 400);

  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (messages.length === 0 || messages.length > 20) return error("Invalid messages", 400);

  const sanitizedMessages = [];
  for (const message of messages) {
    if (
      !message ||
      (message.role !== "user" && message.role !== "assistant") ||
      typeof message.content !== "string"
    ) {
      return error("Invalid messages", 400);
    }
    const content = message.content.trim();
    if (!content || content.length > 4000) return error("Invalid messages", 400);
    sanitizedMessages.push({ role: message.role, content });
  }

  let response;
  try {
    response = await fetch("https://api.mistral.ai/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${env.MISTRAL_API_KEY}`,
      },
      body: JSON.stringify({ model, messages: sanitizedMessages }),
    });
  } catch {
    return error("Mistral request failed", 502);
  }

  if (!response.ok) return error("Mistral request failed", 502);

  const data = await response.json();
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== "string") return error("Mistral returned an invalid response", 502);
  return json({ content });
}

async function handleCreateFolder(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return error("Invalid JSON", 400);
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 100) return error("Invalid folder name", 400);

  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();

  try {
    await env.DB.prepare(
      "INSERT INTO folders (id, name, created_at) VALUES (?, ?, ?)"
    )
      .bind(id, name, createdAt)
      .run();
  } catch {
    return error("Could not save folder", 500);
  }

  return json({ id, name, created_at: createdAt }, 201);
}

async function handleListFiles(env) {
  try {
    const folders = await env.DB.prepare(
      "SELECT id, name, created_at FROM folders ORDER BY created_at DESC"
    ).all();
    const files = await env.DB.prepare(
      "SELECT id, folder_id, name, content_type, created_at FROM files ORDER BY created_at DESC"
    ).all();
    return json({ folders: folders.results || [], files: files.results || [] });
  } catch {
    return error("Could not list files", 500);
  }
}

async function handleCreateFile(request, env) {
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.includes("multipart/form-data")) return error("Expected multipart/form-data", 400);

  let form;
  try {
    form = await request.formData();
  } catch {
    return error("Invalid form data", 400);
  }

  const upload = form.get("file");
  if (!upload || typeof upload.arrayBuffer !== "function") return error("File is required", 400);

  const folderIdValue = form.get("folderId");
  const folderId = typeof folderIdValue === "string" && folderIdValue ? folderIdValue : null;
  const nameValue = typeof upload.name === "string" && upload.name ? upload.name : "file";
  const name = nameValue.replace(/[\/\\]/g, "_").slice(0, 100);
  const fileContentType = typeof upload.type === "string" && upload.type ? upload.type : "application/octet-stream";
  const arrayBuffer = await upload.arrayBuffer();

  if (arrayBuffer.byteLength === 0) return error("File is empty", 400);
  if (arrayBuffer.byteLength > MAX_FILE_SIZE) return error("File too large", 413);

  const id = crypto.randomUUID();
  const storageKey = `${id}/${name}`;
  const createdAt = new Date().toISOString();

  try {
    await env.FILES.put(storageKey, arrayBuffer, {
      httpMetadata: { contentType: fileContentType },
    });
    await env.DB.prepare(
      "INSERT INTO files (id, folder_id, name, content_type, storage_key, created_at) VALUES (?, ?, ?, ?, ?, ?)"
    )
      .bind(id, folderId, name, fileContentType, storageKey, createdAt)
      .run();
  } catch {
    return error("Could not save file", 500);
  }

  return json(
    { id, folder_id: folderId, name, content_type: fileContentType, created_at: createdAt },
    201
  );
}

async function handleDownloadFile(env, id) {
  try {
    const row = await env.DB.prepare(
      "SELECT id, folder_id, name, content_type, storage_key FROM files WHERE id = ?"
    )
      .bind(id)
      .first();
    if (!row) return error("Not found", 404);

    const object = await env.FILES.get(row.storage_key);
    if (!object) return error("Not found", 404);

    const safeName = row.name.replace(/["\r\n]/g, "");
    return new Response(object.body, {
      headers: {
        "content-type": row.content_type,
        "content-disposition": `attachment; filename="${safeName}"`,
        "cache-control": "no-store",
      },
    });
  } catch {
    return error("Could not download file", 500);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/api/config" && request.method === "GET") {
      return json({ models: modelsFromEnv(env), aiConfigured: Boolean(env.MISTRAL_API_KEY), accessConfigured: Boolean(env.APP_ACCESS_KEY) });
    }

    if (path.startsWith("/api/")) {
      const accessError = requireApiAccess(request, env);
      if (accessError) return accessError;
    }

    if (path === "/api/chat" && request.method === "POST") {
      const approvalError = requireApproval(request);
      if (approvalError) return approvalError;
      return handleChat(request, env);
    }

    if (path === "/api/files" && request.method === "GET") {
      return handleListFiles(env);
    }

    if (path === "/api/files" && request.method === "POST") {
      const approvalError = requireApproval(request);
      if (approvalError) return approvalError;
      return handleCreateFile(request, env);
    }

    if (path === "/api/folders" && request.method === "POST") {
      const approvalError = requireApproval(request);
      if (approvalError) return approvalError;
      return handleCreateFolder(request, env);
    }

    const fileMatch = path.match(/^\/api\/files\/([a-f0-9-]+)$/i);
    if (fileMatch && request.method === "GET") return handleDownloadFile(env, fileMatch[1]);

    if (!path.startsWith("/api/") && env.ASSETS) return env.ASSETS.fetch(request);
    return error("Not found", 404);
  },
};
