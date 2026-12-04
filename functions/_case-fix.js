/**
 * Case-insensitive addresses. Runs at Cloudflare's edge in front of every page.
 *
 *   /hard-drives, /HARD-DRIVES, /hard-drives/  ->  301 to /Hard-Drives/
 *
 * How it works: the real page is always tried first, untouched. Only when the
 * site would answer 404 does this look the lower-cased address up in
 * _case-map.js (built by tools/build_case_map.py) and redirect to the real one.
 * Anything not in the map keeps its honest 404 (/404.html).
 *
 * Password-gated folders are handled first and never looked inside: only the
 * folder's own name is case-fixed (/wespeak/camera/vcr/x -> /WeSpeak/Camera/VCR/x),
 * then the gate decides as usual. So a guessed address can't reveal which pages
 * exist behind a gate, and the gate itself still runs on every request.
 */
import { MAP, PRIVATE } from "./_case-map.js";

function decode(p) {
  try { return decodeURIComponent(p); } catch (e) { return p; }
}

function redirect(url, path) {
  const to = new URL(url);
  to.pathname = path.split("/").map(encodeURIComponent).join("/");
  return new Response(null, {
    status: 301,
    headers: { "Location": to.toString(), "Cache-Control": "public, max-age=3600" },
  });
}

/** Gated folders: the fixed list plus, on .ai, every folder locked in AAAI_KEYS. */
function gatedFolders(env) {
  const out = PRIVATE.slice();
  try {
    const keys = JSON.parse((env && env.AAAI_KEYS) || "{}");
    for (const s of Object.keys(keys)) out.push("/" + s.replace(/^\/+|\/+$/g, ""));
  } catch (e) { /* no keys: nothing extra is gated */ }
  return out.sort((a, b) => a.length - b.length);
}

export async function caseFix(context) {
  const { request, env, next } = context;
  if (request.method !== "GET" && request.method !== "HEAD") return next();

  const url = new URL(request.url);
  const path = decode(url.pathname);
  const lower = path.toLowerCase();

  // 1. Inside a gated folder: fix only the folder name's case, never look deeper.
  let fixed = path, gated = false;
  for (const g of gatedFolders(env)) {
    const lg = g.toLowerCase();
    if (lower === lg || lower.startsWith(lg + "/")) {
      gated = true;
      fixed = g + fixed.slice(g.length);
    }
  }
  if (fixed !== path) return redirect(url, fixed);
  if (gated) return next();

  // 2. Everywhere else: serve the real page; only a 404 gets a second look.
  const res = await next();
  if (res.status !== 404) return res;

  const target = MAP[lower];
  if (target && target !== path) return redirect(url, target);
  return res;
}
