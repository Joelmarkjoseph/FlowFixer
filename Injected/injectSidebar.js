console.log("🚀 FlowFixer content script loaded");

function waitForSidebar() {
  const sidebar = document.querySelector("#shell--navigationList");
  if (!sidebar) {
    console.log("⏳ Waiting for sidebar...");
    setTimeout(waitForSidebar, 1000);
    return;
  }

  console.log("✅ Sidebar found, injecting FlowFixer...");
  addFlowFixerNav(sidebar);

  // 🧩 Watch for sidebar updates
  const observer = new MutationObserver(() => {
    const flowfixerExists = document.querySelector("#flowfixerNav");
    if (!flowfixerExists) {
      console.log("🔄 Sidebar updated — reinjecting FlowFixer...");
      addFlowFixerNav(sidebar);
    }
  });
  observer.observe(sidebar, { childList: true, subtree: true });
}

function addFlowFixerNav(sidebar) {
  if (document.querySelector("#flowfixerNav")) return;

  const li = document.createElement("li");
  li.id = "flowfixerNav";
  li.innerHTML = `
    <div class="sapTntNLI sapTntNLIFirstLevel" style="cursor:pointer;">
      <a role="treeitem" title="FlowFixer" tabindex="-1" style="display:flex;align-items:center;">
        <span aria-hidden="true" class="sapTntNLIIcon" style="display:flex;align-items:center;">
          <img src="${chrome.runtime.getURL('icons/icon48.png')}" 
               alt="FlowFixer Icon"
               style="width:26px;height:26px;margin-right:6px;object-fit:contain;" />
        </span>
        <span class="sapMText sapTntNLIText sapMTextNoWrap">FlowFixer</span>
      </a>
    </div>
  `;

  li.addEventListener("click", () => toggleFlowFixer());
  sidebar.appendChild(li);
  console.log("✅ FlowFixer navigation item added.");
}

async function detectTenantUrl() {
  try {
    const url = window.location.origin;
    if (url && url.includes(".ondemand.com")) return url;
  } catch (e) {
    console.warn("⚠️ Tenant detection failed:", e);
  }
  return "";
}

async function toggleFlowFixer() {
  console.log("🟢 FlowFixer clicked");

  const existing = document.querySelector("#flowfixer-overlay");
  if (existing) {
    existing.remove();
    document.removeEventListener("click", outsideClickHandler, true);
    console.log("🟡 FlowFixer closed.");
    return;
  }

  const overlay = document.createElement("div");
  overlay.id = "flowfixer-overlay";
  overlay.style.cssText = `
    position: fixed;
    top: 52px;
    left: 260px;
    right: 0;
    bottom: 0;
    background: #fff;
    border: 1px solid #ccc;
    z-index: 2147483647;
    display: flex;
    flex-direction: column;
    font-family: "72", Arial, sans-serif;
  `;

  // Header
  const header = document.createElement("div");
  header.style.cssText = `
    background: #f5f5f5;
    border-bottom: 1px solid #ddd;
    padding: 8px 12px;
    display: flex;
    justify-content: space-between;
    align-items: center;
  `;
  header.innerHTML = `
    <h2 style="margin:0;font-weight:600;">FlowFixer Dashboard</h2>
    <button id="closeFlowFixer"
      style="background:#e0e0e0;border:none;border-radius:4px;padding:6px 12px;cursor:pointer;">
      Close
    </button>
  `;
  overlay.appendChild(header);

  // Body
  const body = document.createElement("div");
  body.style.cssText = `
    flex:1;
    background:white;
    margin:16px;
    border-radius:8px;
    box-shadow:0 1px 3px rgba(0,0,0,0.1);
    padding:16px;
    overflow:auto;
  `;

  const autoTenant = await detectTenantUrl();
  const saved = await chrome.storage.local.get(["tenantUrl", "username", "password"]);

  body.innerHTML = `
    <h3>Tenant Configuration</h3>
    <label>Tenant URL:</label><br>
    <input id="tenantUrl" style="width:100%;padding:6px;margin-bottom:8px;"
           value="${saved.tenantUrl || autoTenant || ''}" /><br>
    <label>Username:</label><br>
    <input id="username" style="width:100%;padding:6px;margin-bottom:8px;"
           value="${saved.username || ''}" /><br>
    <label>Password:</label><br>
    <input id="password" type="password" style="width:100%;padding:6px;margin-bottom:8px;"
           value="${saved.password || ''}" /><br>
    <button id="saveConfig"
      style="background:#0070f2;color:white;border:none;padding:8px 16px;border-radius:4px;cursor:pointer;margin-top:8px;">
      Save Configuration
    </button>

    <hr style="margin:20px 0;">

    <h3>Failed CPI Messages (Last Hour)</h3>
    <p class="muted">Monitor, analyze, and resend failed messages directly.</p>
    <button id="loadSummary"
      style="background:#0070f2;color:white;border:none;padding:8px 16px;border-radius:4px;cursor:pointer;margin-top:10px;">
      Load Summary
    </button>
    <div id="summaryBox" style="margin-top:10px;color:#555;">Idle...</div>
    <div id="resendSection" style="display:none;margin-top:20px;">
      <h4>Resend Payload</h4>
      <label>Endpoint URL:</label><br>
      <input id="endpointUrl" style="width:100%;padding:6px;margin-bottom:8px;"><br>
      <button id="resendBtn"
        style="background:#00a000;color:white;border:none;padding:8px 16px;border-radius:4px;cursor:pointer;">
        Resend
      </button>
      <div id="statusBox" style="margin-top:10px;color:#555;"></div>
    </div>
  `;

  overlay.appendChild(body);
  document.body.appendChild(overlay);
  const dashboardScript = document.createElement("script");
dashboardScript.src = chrome.runtime.getURL("flowfixerDashboard.js");
dashboardScript.onload = () => {
  initFlowFixerDashboard(body);
};
overlay.appendChild(dashboardScript);


  // Close when clicking outside
  function outsideClickHandler(e) {
    const isInside = overlay.contains(e.target);
    const isNav = e.target.closest("#flowfixerNav");
    if (!isInside && !isNav) {
      overlay.remove();
      document.removeEventListener("click", outsideClickHandler, true);
      console.log("🟡 Closed by clicking outside.");
    }
  }
  document.addEventListener("click", outsideClickHandler, true);

  // Close button
  document.querySelector("#closeFlowFixer").addEventListener("click", () => {
    overlay.remove();
    document.removeEventListener("click", outsideClickHandler, true);
    console.log("🟡 Closed via button.");
  });

  // Save config
  document.querySelector("#saveConfig").addEventListener("click", () => {
    const tenantUrl = document.querySelector("#tenantUrl").value.trim();
    const username = document.querySelector("#username").value.trim();
    const password = document.querySelector("#password").value.trim();
    chrome.storage.local.set({ tenantUrl, username, password }, () => {
      alert("✅ Configuration saved!");
    });
  });

  // Load summary
// Load summary with real iFlow grouping
document.querySelector("#loadSummary").addEventListener("click", async () => {
  const box = document.querySelector("#summaryBox");
  box.textContent = "🔄 Fetching iFlow summary...";

  const { tenantUrl, username, password } = await chrome.storage.local.get(["tenantUrl", "username", "password"]);
  if (!tenantUrl || !username || !password) {
    alert("⚠️ Please save your tenant credentials first!");
    return;
  }

  try {
    const endpoint = `${tenantUrl}/api/v1/MessageProcessingLogs?$format=json&$orderby=LogEnd desc&$top=25`;
    const res = await fetch(endpoint, {
      headers: {
        "Authorization": "Basic " + btoa(`${username}:${password}`)
      }
    });

    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    const grouped = {};
    for (const log of data.d.results) {
      const iflow = log.IntegrationArtifactName || "Unknown iFlow";
      if (!grouped[iflow]) grouped[iflow] = { success: 0, failed: 0, messages: [] };
      const status = log.Status.toLowerCase();
      grouped[iflow][status.includes("fail") ? "failed" : "success"]++;
      grouped[iflow].messages.push(log);
    }

    renderIflowSummary(grouped, box);
  } catch (err) {
    console.error("❌ Error loading summary:", err);
    box.textContent = `❌ Failed to load iFlow summary: ${err.message}`;
  }
});


  // Resend payload
  document.querySelector("#resendBtn").addEventListener("click", async () => {
    const endpointUrl = document.querySelector("#endpointUrl").value.trim();
    if (!endpointUrl) {
      alert("Please enter an endpoint URL!");
      return;
    }

    const xmlPayload = `<test>Sample Payload</test>`;
    const statusBox = document.querySelector("#statusBox");
    statusBox.textContent = "🚀 Sending payload...";

    chrome.runtime.sendMessage(
      {
        type: "RESEND_PAYLOAD",
        endpoint: endpointUrl,
        payload: xmlPayload,
      },
      (response) => {
        if (response?.ok) {
          statusBox.textContent = `✅ Success (${response.status})`;
          console.log("✅ Resent:", response.body);
        } else {
          statusBox.textContent = `❌ Failed: ${response?.error}`;
          console.error("❌ Resend failed:", response?.error);
        }
      }
    );
  });

  console.log("✅ FlowFixer overlay added safely.");
}

function renderIflowSummary(grouped, container) {
  container.innerHTML = ""; // clear previous summary

  Object.entries(grouped).forEach(([iflow, stats]) => {
    const section = document.createElement("div");
    section.style.cssText = `
      border:1px solid #ddd;
      border-radius:8px;
      padding:10px;
      margin-bottom:12px;
      background:#fafafa;
    `;

    section.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <h4 style="margin:0;">${iflow}</h4>
        <div>
          <span style="color:green;margin-right:8px;">✅ ${stats.success}</span>
          <span style="color:red;">❌ ${stats.failed}</span>
        </div>
      </div>
    `;

    if (stats.failed > 0) {
      const btn = document.createElement("button");
      btn.textContent = "View Failed Messages";
      btn.style.cssText = `
        background:#ff9800;color:white;border:none;padding:6px 10px;
        border-radius:4px;cursor:pointer;margin-top:8px;
      `;
      btn.addEventListener("click", () => showFailedMessages(iflow, stats.messages, container));
      section.appendChild(btn);
    }

    container.appendChild(section);
  });
}

function showFailedMessages(iflow, messages, container) {
  container.innerHTML = `<h4>${iflow} – Failed Messages</h4>`;
  messages
    .filter(m => m.Status.toLowerCase().includes("fail"))
    .forEach(msg => {
      const msgBox = document.createElement("div");
      msgBox.style.cssText = `
        border:1px solid #ccc;border-radius:6px;padding:8px;margin-bottom:10px;
      `;
      msgBox.innerHTML = `
        <p><b>Message ID:</b> ${msg.MessageGuid}</p>
        <p><b>Log End:</b> ${msg.LogEnd}</p>
        <button style="background:#0070f2;color:white;border:none;padding:6px 10px;border-radius:4px;cursor:pointer;">
          Resend
        </button>
        <div class="result" style="margin-top:6px;color:#555;"></div>
      `;

      msgBox.querySelector("button").addEventListener("click", async () => {
        const { tenantUrl, username, password } = await chrome.storage.local.get(["tenantUrl", "username", "password"]);
        const payloadUrl = `${tenantUrl}/api/v1/MessageProcessingLogs('${msg.MessageGuid}')/$value`;

        const payloadRes = await fetch(payloadUrl, {
          headers: { "Authorization": "Basic " + btoa(`${username}:${password}`) }
        });
        if (!payloadRes.ok) return alert("⚠️ Failed to fetch payload.");

        const xmlPayload = await payloadRes.text();
        const endpointUrl = prompt("Enter endpoint to resend payload:");

        if (!endpointUrl) return;
        msgBox.querySelector(".result").textContent = "🚀 Resending...";

        chrome.runtime.sendMessage(
          {
            type: "RESEND_PAYLOAD",
            endpoint: endpointUrl,
            payload: xmlPayload,
            username,
            password
          },
          (response) => {
            if (response?.ok) {
              msgBox.querySelector(".result").textContent = `✅ Sent (${response.status})`;
            } else {
              msgBox.querySelector(".result").textContent = `❌ Failed: ${response?.error}`;
            }
          }
        );
      });

      container.appendChild(msgBox);
    });
}

waitForSidebar();
