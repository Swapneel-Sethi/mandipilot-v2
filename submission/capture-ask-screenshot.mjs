/**
 * Captures a real, completed golden-journey run from the live production Ask
 * surface and writes it to submission/assets/shot-ask.png.
 *
 * Run from the repository root:  node submission/capture-ask-screenshot.mjs
 *
 * Uses the Chrome DevTools Protocol over the WebSocket built into Node, so it
 * adds no dependency to the project. Nothing is mocked: the page is the live
 * deployment and the screenshot is whatever the run actually produced. The run
 * must reach a recommendation with a Decision Artifact before anything is
 * written, so a failed or idle page can never be captured as evidence.
 */

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME =
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const URL_TO_OPEN = "https://mandipilot-v2.vercel.app/ask";
const PROMPT = "I have 10 tonnes of onions in Nashik. Where should I sell?";
const OUTPUT = "submission/assets/shot-ask.png";
const PORT = 9333;
const VIEWPORT = { width: 1600, height: 1000 };
const PAGE_ZOOM = 0.7;
const RUN_TIMEOUT_MS = 180_000;

const profile = mkdtempSync(join(tmpdir(), "mp-ask-"));
const chrome = spawn(
  CHROME,
  [
    "--headless=new",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
    "--hide-scrollbars",
    "--force-device-scale-factor=1",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "about:blank",
  ],
  { stdio: "ignore" },
);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function findTarget() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const targets = await response.json();
      const page = targets.find((target) => target.type === "page");
      if (page?.webSocketDebuggerUrl) {
        return page.webSocketDebuggerUrl;
      }
    } catch {
      // Chrome is still starting up.
    }
    await sleep(250);
  }
  throw new Error("Chrome did not expose a debugging target");
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(wsUrl);
    let nextId = 0;
    const pending = new Map();

    socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      const entry = pending.get(message.id);
      if (entry === undefined) {
        return;
      }
      pending.delete(message.id);
      if (message.error) {
        entry.reject(new Error(JSON.stringify(message.error)));
      } else {
        entry.resolve(message.result);
      }
    });
    socket.addEventListener("error", reject);
    socket.addEventListener("open", () => {
      const send = (method, params = {}) =>
        new Promise((res, rej) => {
          nextId += 1;
          pending.set(nextId, { resolve: res, reject: rej });
          socket.send(JSON.stringify({ id: nextId, method, params }));
        });
      resolve({ send, close: () => socket.close() });
    });
  });
}

async function evaluate(cdp, expression) {
  const result = await cdp.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result.exceptionDetails) {
    throw new Error(JSON.stringify(result.exceptionDetails));
  }
  return result.result.value;
}

async function main() {
  const cdp = await connect(await findTarget());

  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: VIEWPORT.width,
    height: VIEWPORT.height,
    deviceScaleFactor: 1,
    mobile: false,
  });

  await cdp.send("Page.navigate", { url: URL_TO_OPEN });

  for (let attempt = 0; attempt < 120; attempt += 1) {
    const ready = await evaluate(
      cdp,
      "Boolean(document.querySelector('#agent-request'))",
    );
    if (ready === true) {
      break;
    }
    await sleep(250);
  }

  await cdp.send("Page.bringToFront");

  const readPromptState = () =>
    evaluate(
      cdp,
      `(() => {
        const area = document.querySelector('#agent-request');
        const counter = document.querySelector('#agent-request-count');
        const button = Array.from(document.querySelectorAll('button')).find(
          (node) => node.textContent.trim() === 'Analyze',
        );
        return {
          value: area.value,
          counter: counter === null ? null : counter.textContent.trim(),
          buttonDisabled: button === null ? null : button.disabled,
        };
      })()`,
    );

  // Real pointer focus, then real typing.
  const areaBox = await evaluate(
    cdp,
    `(() => {
      const rect = document.querySelector('#agent-request').getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    })()`,
  );
  for (const type of ["mousePressed", "mouseReleased"]) {
    await cdp.send("Input.dispatchMouseEvent", {
      type,
      x: areaBox.x,
      y: areaBox.y,
      button: "left",
      clickCount: 1,
    });
  }
  await cdp.send("Input.insertText", { text: PROMPT });
  await sleep(700);

  let typed = await readPromptState();

  if (typed.value !== PROMPT || typed.buttonDisabled !== false) {
    // Fallback for controlled inputs that ignore synthetic text insertion.
    await evaluate(
      cdp,
      `(() => {
        const area = document.querySelector('#agent-request');
        const setter = Object.getOwnPropertyDescriptor(
          window.HTMLTextAreaElement.prototype,
          'value',
        ).set;
        setter.call(area, ${JSON.stringify(PROMPT)});
        area.dispatchEvent(new Event('input', { bubbles: true }));
        area.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`,
    );
    await sleep(700);
    typed = await readPromptState();
  }

  if (typed.value !== PROMPT || typed.buttonDisabled !== false) {
    throw new Error(`the prompt did not register: ${JSON.stringify(typed)}`);
  }


  const buttonBox = await evaluate(
    cdp,
    `(() => {
      const button = Array.from(document.querySelectorAll('button')).find(
        (node) => node.textContent.trim() === 'Analyze',
      );
      const rect = button.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    })()`,
  );
  for (const type of ["mousePressed", "mouseReleased"]) {
    await cdp.send("Input.dispatchMouseEvent", {
      type,
      x: buttonBox.x,
      y: buttonBox.y,
      button: "left",
      clickCount: 1,
    });
  }

  const deadline = Date.now() + RUN_TIMEOUT_MS;
  let snapshot = null;
  while (Date.now() < deadline) {
    await sleep(2000);
    snapshot = await evaluate(
      cdp,
      `(() => {
        const text = document.body.innerText;
        return {
          running: text.includes('Analyzing'),
          hasRoute: text.includes('Highest seller net realization in this candidate set'),
          hasDecision: /Decision Artifact ID:\\s*mpd1_/.test(text),
          hasTrace: text.includes('Tool output verified'),
          failed: text.includes('Agent request failed'),
          chars: text.length,
        };
      })()`,
    );
    if (snapshot.failed) {
      const detail = await evaluate(
        cdp,
        `(() => {
          const text = document.body.innerText;
          const at = text.indexOf('Agent request failed');
          return text.slice(at, at + 240);
        })()`,
      );
      throw new Error(`the live agent run reported a failure: ${detail}`);
    }
    if (snapshot.hasRoute && snapshot.hasDecision && !snapshot.running) {
      break;
    }
  }

  if (snapshot === null || !snapshot.hasRoute || !snapshot.hasDecision) {
    throw new Error(`the live run did not complete: ${JSON.stringify(snapshot)}`);
  }

  // Keep the question, the completed status, the explanation and the
  // deterministic recommended route in one frame. Zooming out only changes how
  // much of the live page fits into the capture; no content is altered.
  await evaluate(
    cdp,
    `(() => {
      document.documentElement.style.zoom = '${PAGE_ZOOM}';
      window.scrollTo(0, 0);
      return true;
    })()`,
  );
  await sleep(1500);
  const shot = await cdp.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false,
  });
  writeFileSync(OUTPUT, Buffer.from(shot.data, "base64"));
  console.log(`captured ${OUTPUT}`);
  console.log(`state ${JSON.stringify(snapshot)}`);

  cdp.close();
}

try {
  await main();
} finally {
  chrome.kill();
  await sleep(500);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    // The temp profile is disposable.
  }
}
