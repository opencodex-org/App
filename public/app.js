const DEVICE_PRESETS = {
  phone: { width: 390, height: 844 },
  laptop: { width: 900, height: 600 },
  computer: { width: 1100, height: 700 },
  custom: { width: 390, height: 844 },
};

const state = {
  accessKey: sessionStorage.getItem("duo_access_key") || "",
  models: [],
  messages: [],
  cameraFile: null,
  deviceType: "phone",
  isLarge: true,
  width: DEVICE_PRESETS.phone.width,
  height: DEVICE_PRESETS.phone.height,
};

const elements = {
  accessKey: document.querySelector("#access-key"),
  modelSelect: document.querySelector("#model-select"),
  deviceType: document.querySelector("#device-type"),
  sizeToggle: document.querySelector("#size-toggle"),
  widthInput: document.querySelector("#width-input"),
  heightInput: document.querySelector("#height-input"),
  applySize: document.querySelector("#apply-size"),
  deviceFrame: document.querySelector("#device-frame"),
  cameraInput: document.querySelector("#camera-input"),
  cameraPreview: document.querySelector("#camera-preview"),
  cameraPlaceholder: document.querySelector("#camera-placeholder"),
  saveCamera: document.querySelector("#save-camera"),
  chatForm: document.querySelector("#chat-form"),
  chatInput: document.querySelector("#chat-input"),
  chatMessages: document.querySelector("#chat-messages"),
  folderForm: document.querySelector("#folder-form"),
  folderName: document.querySelector("#folder-name"),
  fileForm: document.querySelector("#file-form"),
  fileInput: document.querySelector("#file-input"),
  folderSelect: document.querySelector("#folder-select"),
  filesList: document.querySelector("#files-list"),
  status: document.querySelector("#status"),
  aiInfo: document.querySelector("#ai-info"),
};

function setStatus(message, isError = false) {
  elements.status.textContent = message;
  elements.status.classList.toggle("error", isError);
}

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (state.accessKey) headers.set("x-access-key", state.accessKey);
  if (options.approve) headers.set("x-approve", "yes");

  const response = await fetch(path, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed: ${response.status}`);
  return data;
}

function requireAccessKey() {
  if (!state.accessKey) {
    setStatus("أدخل Access key أولًا", true);
    return false;
  }
  return true;
}

function updateDevice() {
  elements.deviceFrame.className = `device-frame device-${state.deviceType}`;
  elements.deviceFrame.style.width = `${state.width}px`;
  elements.deviceFrame.style.height = `${state.height}px`;
  elements.widthInput.value = state.width;
  elements.heightInput.value = state.height;
  elements.sizeToggle.textContent = state.isLarge ? "تحويل إلى صغير" : "تحويل إلى كبير";
}

function applyDevicePreset() {
  const preset = DEVICE_PRESETS[state.deviceType];
  state.width = preset.width;
  state.height = preset.height;
  state.isLarge = true;
  updateDevice();
}

function toggleDeviceSize() {
  state.isLarge = !state.isLarge;
  const preset = DEVICE_PRESETS[state.deviceType];
  const factor = state.isLarge ? 1 : 0.75;
  state.width = Math.round(preset.width * factor);
  state.height = Math.round(preset.height * factor);
  updateDevice();
}

function applyCustomSize() {
  const width = Number(elements.widthInput.value);
  const height = Number(elements.heightInput.value);
  if (!Number.isFinite(width) || !Number.isFinite(height)) {
    setStatus("العرض والطول يجب أن يكونا أرقامًا", true);
    return;
  }
  state.width = Math.min(1600, Math.max(240, Math.round(width)));
  state.height = Math.min(1200, Math.max(320, Math.round(height)));
  updateDevice();
}

function renderChat() {
  elements.chatMessages.replaceChildren();
  for (const message of state.messages) {
    const item = document.createElement("div");
    item.className = `message ${message.role}`;
    item.textContent = message.content;
    elements.chatMessages.append(item);
  }
}

async function loadAiConfig() {
  try {
    const response = await fetch("/ai.config.json");
    if (!response.ok) return;
    const config = await response.json();
    const company = typeof config.aiCompany === "string" ? config.aiCompany.trim() : "";
    const modelName = typeof config.aiModelName === "string" ? config.aiModelName.trim() : "";
    const label = [company, modelName].filter(Boolean).join(" — ");
    elements.aiInfo.textContent = label || "واجهة أجهزة ذكية مع محادثة وملفات";
    if (modelName) document.title = `${modelName} - Duo Devices`;
  } catch {}
}

async function loadConfig() {
  try {
    const data = await api("/api/config");
    state.models = data.models || [];
    elements.modelSelect.replaceChildren();
    if (state.models.length === 0) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "لا توجد نماذج مهيئة";
      elements.modelSelect.append(option);
      return;
    }
    for (const model of state.models) {
      const option = document.createElement("option");
      option.value = model;
      option.textContent = model;
      elements.modelSelect.append(option);
    }
  } catch (error) {
    setStatus(error.message, true);
  }
}

async function loadFiles() {
  if (!requireAccessKey()) return;
  try {
    const data = await api("/api/files");
    renderFiles(data);
    setStatus("تم تحميل الملفات");
  } catch (error) {
    setStatus(error.message, true);
  }
}

function renderFiles(data) {
  elements.folderSelect.replaceChildren();
  const noFolder = document.createElement("option");
  noFolder.value = "";
  noFolder.textContent = "بدون مجلد";
  elements.folderSelect.append(noFolder);

  for (const folder of data.folders || []) {
    const option = document.createElement("option");
    option.value = folder.id;
    option.textContent = folder.name;
    elements.folderSelect.append(option);
  }

  elements.filesList.replaceChildren();
  for (const folder of data.folders || []) {
    const title = document.createElement("h3");
    title.textContent = `المجلد: ${folder.name}`;
    elements.filesList.append(title);
  }

  for (const file of data.files || []) {
    const item = document.createElement("div");
    item.className = "file-item";
    const name = document.createElement("span");
    name.textContent = file.name;
    const download = document.createElement("button");
    download.type = "button";
    download.textContent = "تنزيل";
    download.addEventListener("click", () => downloadFile(file.id, file.name));
    item.append(name, download);
    elements.filesList.append(item);
  }
}

async function downloadFile(id, name) {
  if (!requireAccessKey()) return;
  try {
    const response = await fetch(`/api/files/${id}`, {
      headers: { "x-access-key": state.accessKey },
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "Download failed");
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
    setStatus("تم تنزيل الملف");
  } catch (error) {
    setStatus(error.message, true);
  }
}

async function uploadFile(file, folderId) {
  if (!requireAccessKey()) return false;
  if (!file) {
    setStatus("اختر ملفًا أولًا", true);
    return false;
  }
  if (!confirm("هل تريد رفع هذا الملف؟")) return false;

  const form = new FormData();
  form.append("file", file);
  if (folderId) form.append("folderId", folderId);

  try {
    setStatus("جارٍ رفع الملف...");
    await api("/api/files", { method: "POST", body: form, approve: true });
    await loadFiles();
    setStatus("تم رفع الملف");
    return true;
  } catch (error) {
    setStatus(error.message, true);
    return false;
  }
}

elements.accessKey.value = state.accessKey;
elements.accessKey.addEventListener("change", () => {
  state.accessKey = elements.accessKey.value.trim();
  sessionStorage.setItem("duo_access_key", state.accessKey);
  loadFiles();
});

elements.deviceType.addEventListener("change", () => {
  state.deviceType = elements.deviceType.value;
  applyDevicePreset();
});

elements.sizeToggle.addEventListener("click", toggleDeviceSize);
elements.applySize.addEventListener("click", applyCustomSize);

elements.cameraInput.addEventListener("change", () => {
  const file = elements.cameraInput.files[0];
  if (!file) return;
  state.cameraFile = file;
  elements.cameraPreview.src = URL.createObjectURL(file);
  elements.cameraPreview.hidden = false;
  elements.cameraPlaceholder.hidden = true;
  elements.saveCamera.hidden = false;
});

elements.saveCamera.addEventListener("click", async () => {
  const uploaded = await uploadFile(state.cameraFile, elements.folderSelect.value);
  if (uploaded) {
    state.cameraFile = null;
    elements.cameraPreview.hidden = true;
    elements.cameraPlaceholder.hidden = false;
    elements.saveCamera.hidden = true;
    elements.cameraInput.value = "";
  }
});

elements.chatForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const content = elements.chatInput.value.trim();
  if (!content) return;
  if (!requireAccessKey()) return;
  if (!elements.modelSelect.value) {
    setStatus("اختر نموذجًا أولًا", true);
    return;
  }
  if (!confirm("إرسال الرسالة إلى Mistral؟ قد يتم احتساب تكلفة استخدام.")) return;

  const userMessage = { role: "user", content };
  const nextMessages = [...state.messages, userMessage];

  try {
    setStatus("جارٍ إرسال الرسالة...");
    const data = await api("/api/chat", {
      method: "POST",
      approve: true,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: elements.modelSelect.value, messages: nextMessages }),
    });
    state.messages = [...nextMessages, { role: "assistant", content: data.content }];
    elements.chatInput.value = "";
    renderChat();
    setStatus("تم");
  } catch (error) {
    setStatus(error.message, true);
  }
});

elements.folderForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!requireAccessKey()) return;
  const name = elements.folderName.value.trim();
  if (!name) return;
  if (!confirm("هل تريد إنشاء هذا المجلد؟")) return;

  try {
    await api("/api/folders", {
      method: "POST",
      approve: true,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name }),
    });
    elements.folderName.value = "";
    await loadFiles();
    setStatus("تم إنشاء المجلد");
  } catch (error) {
    setStatus(error.message, true);
  }
});

elements.fileForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const uploaded = await uploadFile(elements.fileInput.files[0], elements.folderSelect.value);
  if (uploaded) elements.fileInput.value = "";
});

updateDevice();
loadAiConfig();
loadConfig();
if (state.accessKey) loadFiles();
