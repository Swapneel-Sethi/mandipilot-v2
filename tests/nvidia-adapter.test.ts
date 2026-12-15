import assert from "node:assert/strict";
import test from "node:test";
import { nvidiaMessages, streamNvidiaResponse, NVIDIA_BASE_URL } from "../lib/agent/nvidia.ts";

test("NVIDIA adapter preserves function calls and outputs without a server-side conversation id", async () => {
  const calls = nvidiaMessages("instructions", [{ role:"user", content:"hello" }, { type:"function_call", call_id:"c1", name:"search_markets", arguments:'{"state":"Maharashtra"}' }, { type:"function_call_output", call_id:"c1", output:'{"status":"ok"}' }]);
  assert.equal((calls[2] as { role:string }).role, "assistant");
  assert.equal((calls[3] as { role:string }).role, "tool");
  let seen: { url?: string; body?: Record<string, unknown> } = {};
  const mock: typeof fetch = async (url, init) => {
    seen = { url:String(url), body:JSON.parse(String(init?.body)) };
    return Response.json({ id:"r1", choices:[{ message:{ content:null, tool_calls:[{id:"call1",function:{name:"search_markets",arguments:'{}'}}]}}] });
  };
  const result = await streamNvidiaResponse({ apiKey:"test", model:"test-model", baseUrl:NVIDIA_BASE_URL }, { model:"test-model", instructions:"rules", input:[{role:"user",content:"find"}], tools:[{type:"function",name:"search_markets",parameters:{type:"object"}}], store:true, previous_response_id:"unused", stream:true }, {onTextDelta:()=>{},onResponse:()=>{}}, mock);
  assert.equal(seen.url, `${NVIDIA_BASE_URL}/chat/completions`);
  assert.equal("previous_response_id" in seen.body!, false);
  assert.equal(result.output[0].name, "search_markets");
});

test("NVIDIA keeps bounded prior conversational context", () => {
  const messages = nvidiaMessages("rules", [
    { role: "user", content: "Where can I sell onions?" },
    { role: "assistant", content: "Which quantity?" },
    { role: "user", content: "Ten tonnes" },
  ]) as Array<{ role: string; content: string }>;
  assert.deepEqual(messages.map(message => message.role), ["system", "user", "assistant", "user"]);
  assert.equal(messages[2].content, "Which quantity?");
});
