chrome.runtime.onMessage.addListener(async (message, sender, sendResponse) => {
  if (message.type === "RESEND_PAYLOAD") {
    try {
      const response = await fetch(message.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/xml",
          Authorization: "Basic " + btoa(`${message.username}:${message.password}`)
        },
        body: message.payload
      });
      const text = await response.text();
      sendResponse({
        ok: response.ok,
        status: response.status,
        body: text
      });
    } catch (err) {
      sendResponse({
        ok: false,
        error: err.message
      });
    }
    return true;
  }
});
