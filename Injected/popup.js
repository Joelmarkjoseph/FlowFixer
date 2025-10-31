// popup.js – CPI iFlow Summary + Failed Message Resender (Chrome Extension)
// Features:
// ✅ Summary view: shows iFlows with success + failed counts (color-coded)
// ✅ Click failed count → opens detailed failed messages list
// ✅ Can resend message (input payload from 3rd child only)
// ✅ Credentials stored locally, tenant auto-detected if possible

const $ = (id) => document.getElementById(id);

const STATUS_COLORS = {
  FAILED: "red",
  COMPLETED: "#2ecc71"
};

async function getStoredCreds() {
  return new Promise((res) => chrome.storage.local.get(["tenantUrl", "username", "password"], res));
}
async function saveCreds(obj) {
  return new Promise((res) => chrome.storage.local.set(obj, res));
}
async function clearCreds() {
  return new Promise((res) => chrome.storage.local.clear(res));
}
function isoNoMs(dt) {
  return dt.toISOString().split(".")[0];
}

async function detectTenantUrlFromActiveTab() {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tabs || !tabs[0] || !tabs[0].url) return "";
    const url = new URL(tabs[0].url);
    return url.origin;
  } catch {
    return "";
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  const credentialsBox = $("credentialsBox");
  const mainBox = $("mainBox");
  const messagesDiv = $("messages");
  const statusDiv = $("status");
  const modal = $("modal");
  const endpointInput = $("endpointInput");
  const modalInfo = $("modalInfo");
  const sendResult = $("sendResult");

  const tenantUrlInput = $("tenantUrl");
  const usernameInput = $("username");
  const passwordInput = $("password");
  const saveCredsBtn = $("saveCreds");
  const clearCredsBtn = $("clearCreds");
  const refreshBtn = $("refreshBtn");
  const logoutBtn = $("logoutBtn");
  const cancelBtn = $("cancelBtn");
  const sendBtn = $("sendBtn");

  let currentMsgContext = null;
  let currentView = "summary"; // "summary" | "details"
  let lastSummaryData = {};

  const autoTenant = await detectTenantUrlFromActiveTab();
  if (autoTenant) tenantUrlInput.value = autoTenant;

  const stored = await getStoredCreds();
  if (stored.tenantUrl && stored.username && stored.password) {
    credentialsBox.style.display = "none";
    mainBox.style.display = "";
    tenantUrlInput.value = stored.tenantUrl;
    usernameInput.value = stored.username;
    passwordInput.value = stored.password;
    setStatus("Ready — click Refresh to load summary (last hour).");
    await fetchAndRenderSummary();
  } else {
    credentialsBox.style.display = "";
    mainBox.style.display = "none";
    setStatus("Enter credentials and Save to continue.");
  }

  saveCredsBtn.addEventListener("click", async () => {
    const tenantUrl = tenantUrlInput.value.trim();
    const username = usernameInput.value.trim();
    const password = passwordInput.value.trim();
    if (!tenantUrl || !username || !password) {
      alert("Please provide Tenant URL, username and password.");
      return;
    }
    await saveCreds({ tenantUrl, username, password });
    credentialsBox.style.display = "none";
    mainBox.style.display = "";
    setStatus("Saved credentials. Loading summary...");
    await fetchAndRenderSummary();
  });

  clearCredsBtn.addEventListener("click", async () => {
    if (!confirm("Clear stored credentials?")) return;
    await clearCreds();
    location.reload();
  });

  logoutBtn.addEventListener("click", async () => {
    if (!confirm("Clear stored credentials and return to login?")) return;
    await clearCreds();
    location.reload();
  });

  refreshBtn.addEventListener("click", async () => {
    if (currentView === "details") await fetchAndRenderMessages(lastSummaryData.iflow);
    else await fetchAndRenderSummary();
  });

  cancelBtn.addEventListener("click", () => {
    modal.style.display = "none";
    sendResult.textContent = "";
  });

  sendBtn.addEventListener("click", async () => {
    if (!currentMsgContext) return;
    const endpoint = endpointInput.value.trim();
    if (!endpoint) {
      alert("Enter endpoint URL to resend to.");
      return;
    }
    sendResult.textContent = "Sending...";
    try {
      const res = await resendToEndpoint(currentMsgContext, endpoint);
      sendResult.textContent = `Result: ${res.status} ${res.statusText}\n\n${truncate(res.body, 1000)}`;
    } catch (err) {
      sendResult.textContent = `Error: ${err.message}`;
      console.error(err);
    }
  });

  function setStatus(msg) {
    statusDiv.textContent = msg;
  }

  function truncate(s, n) {
    if (!s) return "";
    return s.length > n ? s.slice(0, n) + "\n... (truncated)" : s;
  }

  async function getCreds() {
    const s = await getStoredCreds();
    if (!s.tenantUrl || !s.username || !s.password) throw new Error("Credentials missing.");
    return s;
  }

  async function apiGet(path) {
    const s = await getCreds();
    const base = s.tenantUrl.replace(/\/$/, "") + "/api/v1/";
    const url = base + path;
    console.log("GET", url);
    const res = await fetch(url, {
      headers: { Authorization: "Basic " + btoa(`${s.username}:${s.password}`) },
    });
    console.log("->", res.status, res.statusText);
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`${res.status} ${res.statusText} ${text ? "- " + text : ""}`);
    }
    return res.json();
  }

  async function fetchRawPayload(traceId) {
    const s = await getCreds();
    const base = s.tenantUrl.replace(/\/$/, "") + "/api/v1/";
    const url = base + `TraceMessages(${traceId})/$value`;
    console.log("GET payload", url);
    const res = await fetch(url, {
      headers: { Authorization: "Basic " + btoa(`${s.username}:${s.password}`) },
    });
    console.log("payload->", res.status);
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`Payload fetch failed: ${res.status} ${res.statusText} ${txt ? "- " + txt : ""}`);
    }
    return res.text();
  }

  // 🟢 Summary: group messages by iFlow + count statuses
  async function fetchAndRenderSummary() {
    messagesDiv.innerHTML = "";
    currentView = "summary";
    setStatus("Loading iFlow summary (last hour)...");
    try {
      const lastHour = isoNoMs(new Date(Date.now() - 60 * 60 * 1000));
      const filter = `LogStart gt datetime'${lastHour}'`;
      const path = `MessageProcessingLogs?$filter=${encodeURIComponent(filter)}&$orderby=LogEnd desc&$top=500&$format=json&$select=IntegrationFlowName,Status`;
      const resp = await apiGet(path);
      const items = resp?.d?.results || [];
      if (!items.length) {
        messagesDiv.innerHTML = `<div class="muted">No messages in the last hour.</div>`;
        setStatus("No messages found in the last hour.");
        return;
      }

      // Group by iFlow + count by status
      const summary = {};
      for (const it of items) {
        const name = it.IntegrationFlowName || "(Unknown)";
        summary[name] = summary[name] || { COMPLETED: 0, FAILED: 0 };
        summary[name][it.Status] = (summary[name][it.Status] || 0) + 1;
      }

      messagesDiv.innerHTML = "";
      for (const [name, counts] of Object.entries(summary)) {
        const row = document.createElement("div");
        row.className = "msgRow";
        const title = document.createElement("div");
        title.className = "msgTitle";
        title.textContent = name;

        const actions = document.createElement("div");
        actions.className = "msgActions";

        const completed = document.createElement("span");
        completed.textContent = counts.COMPLETED || 0;
        completed.style.color = STATUS_COLORS.COMPLETED;

        const failed = document.createElement("span");
        failed.textContent = counts.FAILED || 0;
        failed.style.color = counts.FAILED > 0 ? STATUS_COLORS.FAILED : "";

        failed.style.cursor = "pointer";
        failed.title = "Click to view failed messages";
        failed.addEventListener("click", () => {
          lastSummaryData = { iflow: name };
          fetchAndRenderMessages(name);
        });

        actions.innerHTML = `<span>✅ </span>`;
        actions.appendChild(completed);
        actions.innerHTML += ` &nbsp;&nbsp; ❌ `;
        actions.appendChild(failed);

        row.appendChild(title);
        row.appendChild(actions);
        messagesDiv.appendChild(row);
      }
      setStatus("Click on red numbers to view failed messages.");
    } catch (err) {
      console.error(err);
      setStatus("Error loading summary: " + err.message);
    }
  }

  // 🔴 Detailed list for specific iFlow (failed only)
  async function fetchAndRenderMessages(iflowName) {
    messagesDiv.innerHTML = "";
    currentView = "details";
    const backBtn = document.createElement("button");
    backBtn.textContent = "⬅ Back to Summary";
    backBtn.className = "smallBtn";
    backBtn.onclick = fetchAndRenderSummary;
    messagesDiv.appendChild(backBtn);

    const header = document.createElement("h3");
    header.textContent = `Failed messages — ${iflowName}`;
    messagesDiv.appendChild(header);

    try {
      const lastHour = isoNoMs(new Date(Date.now() - 60 * 60 * 1000));
      const filter = `IntegrationFlowName eq '${iflowName}' and Status eq 'FAILED' and LogStart gt datetime'${lastHour}'`;
      const path = `MessageProcessingLogs?$filter=${encodeURIComponent(filter)}&$orderby=LogEnd desc&$top=50&$format=json&$select=MessageGuid,LogStart,LogEnd`;
      const resp = await apiGet(path);
      const items = resp?.d?.results || [];
      if (!items.length) {
        messagesDiv.innerHTML += `<div class="muted">No failed messages for ${iflowName} in last hour.</div>`;
        return;
      }

      for (const it of items) {
        const row = document.createElement("div");
        row.className = "msgRow";
        const left = document.createElement("div");
        left.className = "msgLeft";
        const title = document.createElement("div");
        title.className = "msgTitle";
        title.textContent = `Message ${it.MessageGuid}`;
        const meta = document.createElement("div");
        meta.className = "msgMeta";
        meta.textContent = `LogStart: ${formatDate(it.LogStart)} — LogEnd: ${formatDate(it.LogEnd)}`;
        left.appendChild(title);
        left.appendChild(meta);

        const actions = document.createElement("div");
        actions.className = "msgActions";
        const resendBtn = document.createElement("button");
        resendBtn.textContent = "Resend";
        resendBtn.className = "smallBtn";
        resendBtn.addEventListener("click", () => onResendClick({ ...it, IntegrationFlowName: iflowName }));
        actions.appendChild(resendBtn);

        row.appendChild(left);
        row.appendChild(actions);
        messagesDiv.appendChild(row);
      }
      setStatus(`Found ${items.length} failed messages for ${iflowName}.`);
    } catch (err) {
      console.error(err);
      setStatus("Error loading failed messages: " + err.message);
    }
  }

  function formatDate(odataDate) {
  if (!odataDate) return "";
  try {
    if (typeof odataDate === "string" && odataDate.startsWith("/Date(")) {
      const ms = parseInt(odataDate.match(/\/Date\((\d+)\)\//)[1], 10);
      return new Date(ms).toLocaleString();
    }
    return new Date(odataDate).toLocaleString();
  } catch {
    return String(odataDate);
  }
}


  async function onResendClick(messageObj) {
    currentMsgContext = {
      messageGuid: messageObj.MessageGuid,
      integrationFlowName: messageObj.IntegrationFlowName,
    };
    modalInfo.textContent = `iFlow: ${currentMsgContext.integrationFlowName}\nMessage: ${currentMsgContext.messageGuid}`;
    endpointInput.value = "";
    sendResult.textContent = "";
    modal.style.display = "";
  }

  // Resend → only 3rd child input payload
  async function resendToEndpoint(context, endpointUrl) {
    setStatus(`Resending message ${context.messageGuid}...`);
    console.log("Resend starting", context, endpointUrl);
    const creds = await getCreds();

    const runs = await apiGet(`MessageProcessingLogs('${context.messageGuid}')/Runs?$format=json`);
    const runId = runs?.d?.results?.[0]?.Id;
    if (!runId) throw new Error("No run found.");

    const stepsResp = await apiGet(`MessageProcessingLogRuns('${runId}')/RunSteps?$format=json`);
    const steps = stepsResp?.d?.results || [];
    const target = steps.find((s) => s.ChildCount === 3);
    if (!target) throw new Error("No step with ChildCount=3 found.");
    console.log("target step", target);

    const tracesResp = await apiGet(`MessageProcessingLogRunSteps(RunId='${runId}',ChildCount=3)/TraceMessages?$format=json`);
    const traces = tracesResp?.d?.results || [];
    if (!traces.length) throw new Error("No trace messages for ChildCount=3.");

    const trace = traces.find((t) => t.MessageType?.toLowerCase().includes("input")) || traces[0];
    const traceId = trace.TraceId || trace.Id;
    const payload = await fetchRawPayload(traceId);

    console.log("📨 Input payload fetched successfully:\n", payload);
    setStatus("✅ Input payload fetched successfully! (check console)");

    const res = await fetch(endpointUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/xml",
        "Authorization": "Basic " + btoa(`${creds.username}:${creds.password}`),
      },
      body: payload,
    });

    const bodyText = await res.text().catch(() => "");
    console.log("POST result", res.status, res.statusText, bodyText);
    setStatus(`Resend finished: ${res.status} ${res.statusText}`);
    return { status: res.status, statusText: res.statusText, body: bodyText };
  }
});
