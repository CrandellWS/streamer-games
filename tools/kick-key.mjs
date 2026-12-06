#!/usr/bin/env node
// kick-key: find Kick's current public chat key (the same call kick.com's own web client makes) and print it.
//   node tools/kick-key.mjs            print the key and check that it is accepted
//   node tools/kick-key.mjs --write    also update chat/kick-key.json (keeps "disabled"/"note", stamps today's date)
//   node tools/kick-key.mjs --off "reason"   set "disabled": true in chat/kick-key.json (kill switch)
//   node tools/kick-key.mjs --on             set "disabled": false
// Needs Node 22+ (global fetch and WebSocket). Read-only against Kick: one POST, one socket that sends nothing.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const FILE = fileURLToPath(new URL("../chat/kick-key.json", import.meta.url));
const args = process.argv.slice(2), has = f => args.includes(f);
const CHANNEL_ID = process.env.KICK_CHANNEL_ID || "23890085";   // any live Kick channel id works; this is forthetwo's
const read = () => { try { return JSON.parse(readFileSync(FILE, "utf8")); } catch { return {}; } };
const save = o => writeFileSync(FILE, JSON.stringify(o, null, 2) + "\n");

if (has("--off") || has("--on")) {
  const o = read(); o.disabled = has("--off"); o.note = has("--off") ? (args[args.indexOf("--off") + 1] || "").replace(/^--.*/, "") : "";
  save(o); console.log("disabled =", o.disabled, "(now commit and publish chat/kick-key.json)"); process.exit(0);
}
const r = await fetch(`https://web.kick.com/api/v1/realtime/channels/${CHANNEL_ID}/chat/connection`, {
  method: "POST",
  headers: { "content-type": "application/json", origin: "https://kick.com", "user-agent": "Mozilla/5.0" },
  body: JSON.stringify({ client: { id: "hos-chat-play-key-check", type: "web" }, capabilities: { accepted_providers: [{ provider: "pusher" }] } }),
});
const j = await r.json().catch(() => null);
const c = j?.data?.connections?.find(x => x.provider === "pusher")?.credentials;
if (!c?.app_key) { console.error("No Pusher key in Kick's answer (HTTP " + r.status + "): " + JSON.stringify(j) + "\nKick may have dropped Pusher: switch the feature off with --off and tell Bill."); process.exit(2); }
// check it is accepted: a rejected key closes with 4001 right after connecting
const verdict = await new Promise(res => {
  const ws = new WebSocket(`wss://ws-${c.cluster}.pusher.com/app/${c.app_key}?protocol=7&client=js&version=8.4.0-rc2&flash=false`);
  const t = setTimeout(() => { ws.close(); res("timeout"); }, 8000);
  ws.onmessage = m => { try { if (JSON.parse(m.data).event === "pusher:connection_established") { clearTimeout(t); ws.close(); res("accepted"); } } catch {} };
  ws.onclose = e => { clearTimeout(t); res(e.code === 4001 ? "REJECTED (4001)" : "closed " + e.code); };
  ws.onerror = () => {};
});
console.log(`key ${c.app_key}  cluster ${c.cluster}  ${verdict}`);
if (verdict !== "accepted") process.exit(3);
if (has("--write")) {
  const o = read(), changed = o.key !== c.app_key || o.cluster !== c.cluster;
  Object.assign(o, { key: c.app_key, cluster: c.cluster, updated: new Date().toISOString().slice(0, 10), disabled: o.disabled === true, note: o.note || "" });
  save(o); console.log(changed ? "chat/kick-key.json UPDATED: git add, commit, publish." : "chat/kick-key.json already current (date stamped).");
}
