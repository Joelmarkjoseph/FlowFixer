console.log("🚀 FlowFixer Dashboard UI Loaded (Injected Mode)");

async function initFlowFixerDashboard(container) {
  container.innerHTML = `
    <div style="display:flex;gap:10px;margin-bottom:10px;">
      <button id="refreshBtn" style="background:#007bff;color:white;border:none;border-radius:6px;padding:6px 12px;cursor:pointer;">
        Refresh (last hour)
      </button>
      <button id="clearBtn" style="background:#ccc;border:none;border-radius:6px;padding:6px 12px;cursor:pointer;">
        Clear credentials
      </button>
    </div>
    <p style="color:#555;">Click on red numbers to view failed messages.</p>
    <h3>Failed messages (last 1 hour)</h3>
    <div id="iflowSummary"></div>
  `;

  const summaryBox = container.querySelector("#iflowSummary");

  // Load or clear credentials
  const creds = await chrome.storage.local.get(["tenantUrl", "username", "password"]);
  document.querySelector("#clearBtn").addEventListener("click", () => {
    chrome.storage.local.clear(() => alert("✅ Credentials cleared"));
  });

  // Refresh button
  document.querySelector("#refreshBtn").addEventListener("click", async () => {
    summaryBox.innerHTML = "🔄 Fetching iFlow summary...";
    const { tenantUrl, username, password } = await chrome.storage.local.get(["tenantUrl", "username", "password"]);
    if (!tenantUrl || !username || !password) {
      alert("⚠️ Please save tenant credentials first!");
      summaryBox.textContent = "";
      return;
    }

    try {
      const endpoint = `${tenantUrl}/api/v1/MessageProcessingLogs?$format=json&$orderby=LogEnd desc&$top=50`;
      const res = await fetch(endpoint, {
        headers: {
          "Authorization": "Basic " + btoa(`${username}:${password}`)
        }
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      const grouped = {};
      for (const log of data.d.results) {
        const iflow = log.IntegrationArtifactName || "Unknown_iFlow";
        if (!grouped[iflow]) grouped[iflow] = { success: 0, failed: 0, messages: [] };
        const status = log.Status.toLowerCase();
        grouped[iflow][status.includes("fail") ? "failed" : "success"]++;
        grouped[iflow].messages.push(log);
      }

      renderIflowTable(grouped, summaryBox);
    } catch (err) {
      console.error("❌ Fetch failed:", err);
      summaryBox.textContent = `❌ Error loading summary: ${err.message}`;
    }
  });
}

function renderIflowTable(grouped, container) {
  container.innerHTML = `
    <table style="width:100%;border-collapse:collapse;">
      <tbody>
        ${Object.entries(grouped)
          .map(([iflow, stats]) => `
            <tr style="border-bottom:1px solid #ddd;">
              <td style="padding:8px;">${iflow}</td>
              <td style="padding:8px;text-align:center;color:green;">✅ ${stats.success}</td>
              <td style="padding:8px;text-align:center;color:red;cursor:${stats.failed > 0 ? "pointer" : "default"};"
                  ${stats.failed > 0 ? `data-iflow="${iflow}"` : ""}>
                  ❌ ${stats.failed}
              </td>
            </tr>
          `).join("")}
      </tbody>
    </table>
  `;

  // Make failed count clickable
  container.querySelectorAll("[data-iflow]").forEach(cell => {
    cell.addEventListener("click", () => {
      const iflow = cell.getAttribute("data-iflow");
      const stats = grouped[iflow];
      showFailedMessages(iflow, stats.messages, container);
    });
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
        <p><b>End Time:</b> ${msg.LogEnd}</p>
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
